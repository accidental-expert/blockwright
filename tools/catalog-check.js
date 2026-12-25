// Checks the catalog for blocks that are probably wrong, and writes the
// findings to catalog-report.json in the library. Run by the library build
// after the catalog is written, or on its own:
//
//   node tools/catalog-check.js --library "<library folder>"
//
// The checks:
//   same-model     different blocks whose STL files hold the same model
//   known          the same, for files known to be published that way (KNOWN_SAME_MODEL)
//                  (UD-087 Column Skulls was a copy of UD-090 Column Square Key)
//   size-in-name   a size in the name ("Level Grid 2X3") that is not the measured footprint
//   tall-in-name   a "Tall X" block no taller than the set's "X"
//   no-picture     blocks with no picture
//   other          blocks no category fits
//
// Reading every STL takes a while, so each file's geometry hash is kept in
// .cache/geometry.json by size and modification time; later runs read only
// new and changed files. The library's own copies are read when it has them
// (organize), otherwise the files in the STL folder.

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, statSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Worker } from 'node:worker_threads';
import { createLibraryResolver } from './library-files.js';
import { writeFileAtomic } from './pdf-pictures.js';

export const REPORT_NAME = 'catalog-report.json';
// The review pictures, one per model, named by geometry hash (see render-stl.js).
export const RENDER_DIR = 'review';
const CACHE_NAME = join('.cache', 'geometry.json');
const workerUrl = new URL('./check-worker.js', import.meta.url);

// A hash of the triangles of an STL, binary or ASCII. Only the corner points
// count: two files with the same model but a different header, normals or
// spare bytes hash the same.
export function geometryHash(buffer) {
  const hash = createHash('sha1');
  const binary = buffer.length >= 84 && buffer.length === 84 + buffer.readUInt32LE(80) * 50;
  if (binary) {
    const triangles = buffer.readUInt32LE(80);
    for (let i = 0; i < triangles; i++) {
      const offset = 84 + i * 50 + 12;
      hash.update(buffer.subarray(offset, offset + 36));
    }
  } else {
    const vertex = /vertex\s+(\S+)\s+(\S+)\s+(\S+)/g;
    const text = buffer.toString('latin1');
    const point = Buffer.alloc(12);
    let match;
    while ((match = vertex.exec(text)) !== null) {
      point.writeFloatLE(Number(match[1]), 0);
      point.writeFloatLE(Number(match[2]), 4);
      point.writeFloatLE(Number(match[3]), 8);
      hash.update(point);
    }
  }
  return hash.digest('hex');
}

// Every version of every block the check looks at: standard blocks and
// alternate sets such as HG2. Classic grid conversions are made by the build
// from the XL blocks, so they are left out.
export function versionsToCheck(catalog) {
  const versions = [];
  for (const model of catalog.models) {
    versions.push(model);
    for (const alternate of model.alternates ?? []) if (alternate.set !== 'CLASSIC') versions.push(alternate);
  }
  return versions;
}

// Problems that are in the files as published, confirmed against a fresh
// download, so downloading the same file again will not fix them. They are listed apart, not
// flagged again on every check.
export const KNOWN_SAME_MODEL = [
  {
    codes: ['CS-061', 'CS-062'],
    note: 'Published this way: the CS-061 Raised Dock Corridor Lit Torch file holds the CS-062 Raised Dock Straight Unlit Torch model (checked against a fresh download, 2026-12-14). Only the author can fix it.'
  },
  {
    codes: ['ET-154', 'ET-157'],
    note: 'Published this way: the ET-154 Tall Opened Entrance file holds the same model as ET-157 (by its shape, the Tall Angle Ladder; checked against a fresh download, 2026-12-14). The right ET-154 is in the set\'s bonus download, "DB9 - Bonus.7z": put that file in place of this one.'
  }
];

// Findings the user checked and found right, by check id and block code.
export const CHECKED_OK = {
  // Same height (90.7 mm), different pieces: MT1-067 has a low wall behind the fireplace,
  // MT1-100 a high one; the chimney reaches the same height (checked 2026-12-14).
  'tall-in-name': ['MT1-100']
};

const codeOf = (block) => (block.number ? `${block.set}-${block.number}` : block.set);
const blockRef = (block) => ({ id: block.id, code: codeOf(block), name: block.name, file: block.file });

// The checks that need only the catalog. `geometry` maps a library path to its hash.
export function findProblems(catalog, geometry = new Map()) {
  const versions = versionsToCheck(catalog);
  const checks = [];

  const byGeometry = new Map();
  for (const block of versions) {
    const hash = geometry.get(block.file);
    if (!hash) continue;
    if (!byGeometry.has(hash)) byGeometry.set(hash, []);
    byGeometry.get(hash).push(block);
  }
  const groups = [...byGeometry.values()].filter((blocks) => blocks.length > 1);
  const knownFor = (blocks) => {
    const codes = blocks.map(codeOf).sort().join();
    return KNOWN_SAME_MODEL.find((known) => [...known.codes].sort().join() === codes);
  };
  checks.push({
    id: 'same-model',
    title: 'Different blocks with the same model',
    about: 'Their STL files hold exactly the same triangles. Usually one file is wrong: compare each with its picture.',
    items: groups.filter((blocks) => !knownFor(blocks)).map((blocks) => ({ blocks: blocks.map(blockRef), detail: `${blocks.length} files, one model` }))
  });
  checks.push({
    id: 'known',
    title: 'Known problems in the published files',
    about: 'Checked against a fresh download: the files are published this way.',
    items: groups.filter((blocks) => knownFor(blocks)).map((blocks) => ({ blocks: blocks.map(blockRef), detail: knownFor(blocks).note }))
  });

  checks.push({
    id: 'size-in-name',
    title: 'Size in the name is not the measured size',
    about: 'The name says a size in squares, the STL measures something else.',
    items: versions.flatMap((block) => {
      const match = block.name.match(/(\d+)\s*x\s*(\d+)/i);
      if (!match || !block.footprint) return [];
      const named = [Number(match[1]), Number(match[2])].sort((a, b) => a - b).join('x');
      return named === block.footprint ? [] : [{ blocks: [blockRef(block)], detail: `name says ${named}, measures ${block.footprint} (${block.size.join(' × ')} mm)` }];
    })
  });

  // "Tall X" against "X" of the same set: "Tall Grass" or a "Tall Bar" counter
  // need not be tall, but a Tall version is always taller than its own short one.
  const byName = new Map(versions.map((block) => [`${block.set}|${block.name.toLowerCase()}`, block]));
  checks.push({
    id: 'tall-in-name',
    title: '"Tall" version not taller than the short one',
    about: 'A block named "Tall …" should stand higher than the block of the same name without "Tall".',
    items: versions.flatMap((block) => {
      const match = block.name.match(/^tall\s+(.+)$/i);
      const short = match && byName.get(`${block.set}|${match[1].toLowerCase()}`);
      if (!short || block.size[2] > short.size[2] + 1 || CHECKED_OK['tall-in-name'].includes(codeOf(block))) return [];
      return [{ blocks: [blockRef(block), blockRef(short)], detail: `${block.size[2]} mm against ${short.size[2]} mm` }];
    })
  });

  checks.push({
    id: 'no-picture',
    title: 'No picture',
    about: 'Add one with "Use this view" or "Add picture" in the viewer.',
    items: versions.filter((block) => !block.picture).map((block) => ({ blocks: [blockRef(block)], detail: '' }))
  });

  checks.push({
    id: 'other',
    title: 'No category',
    about: 'No category fits the name. Tell Claude which one it belongs in.',
    items: catalog.models.filter((block) => block.purposes.join() === 'other').map((block) => ({ blocks: [blockRef(block)], detail: '' }))
  });

  return checks;
}

// Hashes the geometry of every file in `files` ([{ key, path }]) with worker threads,
// and draws the review picture of each one into renderDir.
async function hashFiles(files, renderDir, { onProgress = () => {}, concurrency = Math.max(1, Math.min(8, availableParallelism() - 1)) } = {}) {
  const results = new Map();
  if (files.length === 0) return results;
  // Deal the files out by size so each worker gets a fair share.
  const chunks = Array.from({ length: Math.min(concurrency, files.length) }, () => ({ bytes: 0, files: [] }));
  for (const file of [...files].sort((a, b) => b.bytes - a.bytes)) {
    const smallest = chunks.reduce((a, b) => (b.bytes < a.bytes ? b : a));
    smallest.files.push(file);
    smallest.bytes += file.bytes;
  }
  let done = 0;
  await Promise.all(
    chunks.map(
      (chunk) =>
        new Promise((resolvePromise, reject) => {
          const worker = new Worker(workerUrl, { workerData: { files: chunk.files.map(({ key, path }) => ({ key, path })), renderDir } });
          worker.on('message', (message) => {
            if (message.done) return resolvePromise();
            done++;
            results.set(message.key, message);
            onProgress(done, files.length, message.key);
          });
          worker.on('error', reject);
          worker.on('exit', (code) => (code === 0 ? resolvePromise() : reject(new Error(`check worker stopped with code ${code}`))));
        })
    )
  );
  return results;
}

// Runs every check on the library's catalog and writes catalog-report.json.
// Returns the report.
export async function checkLibrary(library, { onProgress } = {}) {
  const catalog = JSON.parse(readFileSync(join(library, 'catalog.json'), 'utf8'));
  const resolveFile = createLibraryResolver();
  const cachePath = join(library, CACHE_NAME);
  const cache = existsSync(cachePath) ? JSON.parse(readFileSync(cachePath, 'utf8')) : {};
  const geometry = new Map();
  const toRead = [];
  const unreadable = [];
  for (const block of versionsToCheck(catalog)) {
    const path = resolveFile(library, block.file);
    let stat = null;
    try {
      stat = path && statSync(path);
    } catch {
      stat = null;
    }
    if (!stat) {
      unreadable.push(blockRef(block));
      continue;
    }
    const cached = cache[block.file];
    const fresh = cached && cached.size === stat.size && cached.mtimeMs === stat.mtimeMs && existsSync(join(library, RENDER_DIR, `${cached.geometry}.jpg`));
    if (fresh) geometry.set(block.file, cached.geometry);
    else toRead.push({ key: block.file, path, bytes: stat.size, mtimeMs: stat.mtimeMs });
  }

  const read = await hashFiles(toRead, join(library, RENDER_DIR), { onProgress });
  for (const file of toRead) {
    const result = read.get(file.key);
    if (!result?.geometry) continue;
    geometry.set(file.key, result.geometry);
    cache[file.key] = { size: file.bytes, mtimeMs: file.mtimeMs, geometry: result.geometry };
  }
  mkdirSync(dirname(cachePath), { recursive: true });
  writeFileAtomic(cachePath, JSON.stringify(cache));

  const checks = findProblems(catalog, geometry);
  if (unreadable.length) checks.unshift({ id: 'unreadable', title: 'Files that could not be read', about: 'The catalog lists them, but the file is missing.', items: unreadable.map((block) => ({ blocks: [block], detail: block.file })) });
  // The review picture of each block, by block id.
  const renders = Object.fromEntries(versionsToCheck(catalog).filter((block) => geometry.has(block.file)).map((block) => [block.id, `${RENDER_DIR}/${geometry.get(block.file)}.jpg`]));
  const report = { generated: new Date().toISOString(), blocks: versionsToCheck(catalog).length, checks, renders };
  writeFileAtomic(join(library, REPORT_NAME), JSON.stringify(report, null, 1));
  return report;
}

// Prints a short summary of a report.
export function summary(report) {
  return report.checks.map((check) => `  ${check.title}: ${check.items.length}`).join('\n');
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const at = process.argv.indexOf('--library');
  const library = at > 0 ? resolve(process.argv[at + 1]) : null;
  if (!library) {
    console.error('Usage: node tools/catalog-check.js --library "<library folder>"');
    process.exit(2);
  }
  let last = 0;
  const report = await checkLibrary(library, {
    onProgress: (done, total) => {
      if (Date.now() - last > 2000 || done === total) {
        last = Date.now();
        console.log(`  read ${done} of ${total}`);
      }
    }
  });
  console.log(`Checked ${report.blocks} blocks:\n${summary(report)}\nReport: ${join(library, REPORT_NAME)}`);
}
