// Builds the organized model library and its catalog from the unsorted download folder.
//
// Usage:
//   node tools/build-library.js [--source "<download folder>"] [--library "<library folder>"] [--copy | --no-copy] [--pictures] [--dry-run]
//
// --source and --library default to stlFolder and libraryFolder in blockwright.config.json.
// --copy and --no-copy default to "organize" in blockwright.config.json, which defaults to false.
// The source folder is only read. Nothing in it is changed, moved or deleted.
//
// With --copy, the STL files and set PDFs are copied into the library, so any
// static web server can serve it. With --no-copy, the library gets files.json
// instead, which maps each library path to its file in the source folder; only
// the `npm start` and `npm run dev` servers can read it (see library-files.js).
//
// Result inside --library:
//   catalog.json                      everything the web page needs to list and search models
//   files.json                        without --copy: library paths of STL files and PDFs, mapped to the source folder
//   sets/<set slug>/stl/*.stl         with --copy: the set's STL files
//   sets/<set slug>/images/*.jpg      one picture per model, cut from the set's PDF
//   sets/<set slug>/<set PDF>.pdf     with --copy: a copy of the set's "All blocks" PDF
//   sets/<alternate slug>/...         the same, for alternate sets such as HG2
//   sets/<set slug>/stl-classic/*.stl XL blocks converted for the classic grid (see regrid.js)
//   sets/basics/stl/*.stl             grids, borders, keys and adaptors
//   maps.json, maps/<set>/*.json      official maps found in the set downloads (see set-maps.js)
//   .cache/measurements.json          STL sizes and hashes, so later runs skip unchanged files
//   .cache/classic-grid.json          conversion results, so later runs skip unchanged blocks
//   .cache/on-demand.json             the pictures and classic grid blocks the server can make (see on-demand.js)
//
// The catalog is written first, then again after each slow step (see buildLibrary).
// Measurements, picture positions and classic grid results stored in
// tools/stored/ let the first catalog appear without reading the STL files.
//
// Pictures are listed from a set's thumbs.json when it has one. Pass --pictures
// to make them again for every set. A set PDF that matches its stored picture
// positions is cut on any system (see pdf-pictures.js): during the build with
// --copy, otherwise by the server when the page asks (see on-demand.js). Any
// other set PDF needs macOS and Swift. Without them, its models get a drawn box.
// Pass --dry-run to write the catalog and pictures without copying STL or PDF files
// or converting XL blocks. Conversions from earlier runs are still listed.

import { execFileSync } from 'node:child_process';
import { collectSetMaps } from './set-maps.js';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, extname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  attachAlternates,
  footprintFor,
  heightFor,
  inCustomFolder,
  parseCustomFileName,
  HEIGHTS,
  isAlternateSet,
  matchPictures,
  parseFileName,
  PURPOSES,
  purposesFor,
  setForCode,
  slugify,
  stlStats,
  tagsFor
} from './catalog-lib.js';
import { checkStlFolder, loadConfig } from './config.js';
import { createProgressReporter, errorLine, skippedLine } from './build-progress.js';
import { copyFile } from './copy-file.js';
import { createSkippedFiles } from './skipped-files.js';
import { checkLibrary, summary } from './catalog-check.js';
import { FILE_MAP_NAME, SOURCE_MAP_NAME } from './library-files.js';
import { THUMBS_SOURCE, checkPdf, loadPositions, pictureRecords, picturesFromPositions, positionsPath, positionsStamp, writeFileAtomic } from './pdf-pictures.js';
import { PICTURE_EXTENSIONS, createSidecarFinder, customPictureFor, removeUnusedPictures } from './custom-pictures.js';
import { NOTE_EXTENSIONS, noteFileFor, readNotes } from './block-notes.js';
import { ON_DEMAND_FILE } from './on-demand.js';
import { convertBlocks } from './regrid-pool.js';
import { METHOD_VERSION } from './regrid.js';
import { ALTERNATE_SETS, BASICS, CLASSIC_GRID, CUSTOM, SETS, displayNameFor } from './sets.js';

const toolsDir = dirname(fileURLToPath(import.meta.url));
export const STORED_MEASUREMENTS = join(toolsDir, 'stored', 'measurements.json');

// Reads the command line. --source and --library fall back to the config file.
// Throws an Error that says what to do when the source folder is not usable.
export function parseArgs(argv, config = loadConfig()) {
  const args = { pictures: false, dryRun: false };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--source') args.source = argv[++i];
    else if (argv[i] === '--copy') args.copy = true;
    else if (argv[i] === '--no-copy') args.copy = false;
    else if (argv[i] === '--library') args.library = argv[++i];
    else if (argv[i] === '--pictures') args.pictures = true;
    else if (argv[i] === '--dry-run') args.dryRun = true;
  }
  if (args.source) {
    if (!existsSync(args.source) || !statSync(args.source).isDirectory()) throw new Error(`The source folder is not a folder: ${args.source}`);
  } else {
    checkStlFolder(config);
    args.source = config.stlFolder;
  }
  args.library ??= config.libraryFolder;
  args.copy ??= config.organize === true;
  return args;
}

// Lists every file in `dir` and its subfolders whose name matches `pattern`.
// A subfolder that cannot be read goes to `onError(path, error)`, when given, and is left out.
export function findFiles(dir, pattern, onError = null) {
  const found = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      try {
        for (const file of findFiles(path, pattern, onError)) found.push(file);
      } catch (error) {
        if (!onError) throw error;
        onError(path, error);
      }
    }
    else if (entry.isFile() && pattern.test(entry.name)) found.push(path);
  }
  return found;
}

// Lists the STL files in the source folder. Files that the build itself makes,
// such as "<name> (classic grid).stl", are left out, so a library folder can
// be used as the source folder.
export function findSourceStls(source, onError = null) {
  const made = `${CLASSIC_GRID.suffix}.stl`.toLowerCase();
  return findFiles(source, /\.stl$/i, onError).filter((path) => !basename(path).toLowerCase().endsWith(made));
}

// Finds each set's PDF among `pdfPaths`. The exact PDF that the set's stored
// picture positions were made from is tried first, by size and SHA-256 under
// any name (`stored(set)` gives { bytes, sha256 } or null). Then the path in
// sets.js, then any PDF with the same file name, so the download folder can be
// laid out in any way.
// Last, a PDF whose name starts with the set code or name and says "PDF" counts,
// such as "MT2-PDF.pdf" or "Toxic Sewer-PDF.pdf", since another version of a set
// PDF still gives the pictures of its matching pages. Builder code PDFs do not.
// When several such PDFs fit, `score(set, path)` picks the one with the most pictures.
// Returns a map from set code to PDF path.
export function findSetPdfs(sets, source, pdfPaths, { stored = () => null, score = () => 0, sizeOf = (path) => statSync(path).size, hashOf = (path) => createHash('sha256').update(readFileSync(path)).digest('hex') } = {}) {
  const found = new Map();
  const claimed = new Set();
  const take = (set, path) => {
    found.set(set.code, path);
    claimed.add(path);
  };
  for (const set of sets) {
    if (!set.pdf) continue;
    const want = stored(set);
    if (!want?.bytes || !want?.sha256) continue;
    const path = pdfPaths.find((candidate) => !claimed.has(candidate) && sizeOf(candidate) === want.bytes && hashOf(candidate) === want.sha256);
    if (path) take(set, path);
  }
  for (const set of sets) {
    if (!set.pdf || found.has(set.code)) continue;
    const exact = join(source, set.pdf);
    const path = pdfPaths.includes(exact) && !claimed.has(exact) ? exact : pdfPaths.find((candidate) => !claimed.has(candidate) && basename(candidate) === basename(set.pdf));
    if (path) take(set, path);
  }
  for (const set of sets) {
    if (!set.pdf || found.has(set.code)) continue;
    const prefixes = [set.code, set.name, set.name?.replace(/^the\s+/i, '')].filter(Boolean).map((prefix) => prefix.toLowerCase());
    const candidates = pdfPaths.filter((candidate) => {
      if (claimed.has(candidate)) return false;
      const name = basename(candidate).toLowerCase().replace(/^\d+[-_ ]+/, '');
      if (!name.includes('pdf') || name.includes('builder code')) return false;
      return prefixes.some((prefix) => name.startsWith(`${prefix}-`) || name.startsWith(`${prefix} `));
    });
    // With several, the one that gives the most pictures wins; the first on a tie.
    let best = candidates[0];
    if (candidates.length > 1) {
      let bestScore = -1;
      for (const candidate of candidates) {
        const value = score(set, candidate);
        if (value > bestScore) [best, bestScore] = [candidate, value];
      }
    }
    if (best) take(set, best);
  }
  return found;
}

// True when a file sits in a "No Logo" folder, such as "Ultimate Dungeon, The/No Logo Unsupported/UD-001-Wall.stl".
// Some sets name their No Logo files without "NL", so the folder says it instead.
export function inNoLogoFolder(relativePath) {
  return relativePath.split(/[\\/]/).slice(0, -1).some((folder) => /\bno logo\b/i.test(folder));
}

// Reads the stored measurements (see write-stored-data.js), or returns null.
export function loadStoredMeasurements(path = STORED_MEASUREMENTS) {
  return existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : null;
}

// The stored measurement for a file, when exactly one stored file has the same
// name and size. Returns a cache entry, marked `unverified` unless the
// modified time also matches. Returns null otherwise.
// A file that an organized library renamed, such as "<name> (older version).stl",
// is looked up under its original name.
export function storedMeasurement(stored, fileName, stat) {
  const storedFiles = stored?.files ?? {};
  const originalName = fileName.replace(/ \(older version(?: \d+)?\)(\.stl)$/i, '$1');
  const name = Object.hasOwn(storedFiles, fileName) ? fileName : originalName;
  const candidates = (Object.hasOwn(storedFiles, name) ? storedFiles[name] : []).filter((candidate) => candidate.bytes === stat.size);
  if (candidates.length !== 1) return null;
  const [known] = candidates;
  const entry = { bytes: stat.size, mtimeMs: stat.mtimeMs, hash: known.hash, triangles: known.triangles, size: known.size };
  if (known.mtimeMs !== stat.mtimeMs) entry.unverified = true;
  return entry;
}

// Reads an STL and returns its cache entry.
function measureFile(path, stat) {
  const buffer = readFileSync(path);
  return { bytes: stat.size, mtimeMs: stat.mtimeMs, hash: createHash('sha1').update(buffer).digest('hex'), ...stlStats(buffer) };
}

// Sends the page's progress bar its updates (see build-progress.js).
const progress = createProgressReporter();

// Gets every STL's hash, triangle count and size. Results are cached by path,
// file size and modified time. A file that matches a stored measurement is not
// read; verifyMeasurements checks it later.
// A file that cannot be read or measured is added to `skipped` and left out.
function measureAll(source, files, cachePath, stored, skipped) {
  const cache = existsSync(cachePath) ? JSON.parse(readFileSync(cachePath, 'utf8')) : {};
  const measured = [];
  let read = 0;
  console.log(`  found ${files.length} STL files`);
  for (const [index, path] of files.entries()) {
    if ((index + 1) % 250 === 0) console.log(`  looked up ${index + 1} of ${files.length}`);
    const key = relative(source, path);
    progress('Measuring STL files', index, files.length, key);
    let entry = cache[key];
    try {
      const stat = statSync(path);
      if (!entry || entry.bytes !== stat.size || entry.mtimeMs !== stat.mtimeMs) {
        entry = storedMeasurement(stored, basename(path), stat);
        if (!entry) {
          entry = measureFile(path, stat);
          read++;
          if (read % 25 === 0) console.log(`  read ${read} files that have no stored measurement`);
        }
        cache[key] = entry;
      }
    } catch (error) {
      skipped.add(path, error);
      continue;
    }
    measured.push({ path, relativePath: key, fileName: basename(path), ...entry });
  }
  mkdirSync(dirname(cachePath), { recursive: true });
  progress('Measuring STL files', files.length, files.length);
  writeFileSync(cachePath, JSON.stringify(cache));
  if (read > 0) console.log(`  read ${read} files that have no stored measurement`);
  return measured;
}

// Reads each file whose measurement came from the stored measurements without
// a check, and fixes the cache when the file differs.
// Returns the number of files that differed.
// A file that cannot be read keeps its stored measurement, and the next build tries it again.
function verifyMeasurements(source, cachePath, skipped) {
  const cache = JSON.parse(readFileSync(cachePath, 'utf8'));
  const keys = Object.keys(cache).filter((key) => cache[key].unverified);
  if (keys.length === 0) return 0;
  console.log(`Checking ${keys.length} files against the stored measurements`);
  let differed = 0;
  for (const [index, key] of keys.entries()) {
    const path = join(source, key);
    progress('Checking files against the stored measurements', index, keys.length, key);
    if (!existsSync(path)) {
      delete cache[key];
      continue;
    }
    let entry;
    try {
      entry = measureFile(path, statSync(path));
    } catch (error) {
      skipped.add(path, error);
      continue;
    }
    if (entry.hash !== cache[key].hash) {
      differed++;
      console.log(`  ${basename(path)} differs from its stored measurement`);
    }
    cache[key] = entry;
    if ((index + 1) % 100 === 0) {
      console.log(`  checked ${index + 1} of ${keys.length}`);
      writeFileSync(cachePath, JSON.stringify(cache));
    }
  }
  progress('Checking files against the stored measurements', keys.length, keys.length);
  writeFileSync(cachePath, JSON.stringify(cache));
  console.log(`  ${differed} files differed`);
  return differed;
}

// Drops byte-identical copies, and renames older copies that share a file
// name with a newer, different file. Returns one entry per distinct model.
//
// The block codes of dropped copies, such as "UD-108" for a copy of the basic
// Key, are kept in the remaining file's `aliases`, so a layout that names the
// dropped code still finds the block.
//
// When a regular set file and an alternate set file are byte-identical, the
// regular set keeps it. So an HG2 block that matches its HG block is dropped,
// and only the HG2 blocks that differ become alternates.
export function resolveDuplicates(measured) {
  const alternateLast = (file) => (isAlternateSet(parseFileName(file.fileName).set) ? 1 : 0);
  const ordered = [...measured].sort((a, b) => alternateLast(a) - alternateLast(b));
  const byHash = new Map();
  for (const file of ordered) {
    const kept = byHash.get(file.hash);
    if (!kept) {
      byHash.set(file.hash, file);
      continue;
    }
    const { set, number } = parseFileName(file.fileName);
    const code = number ? `${set}-${number}` : null;
    const keptParsed = parseFileName(kept.fileName);
    if (code && code !== `${keptParsed.set}-${keptParsed.number}`) {
      kept.aliases = [...new Set([...(kept.aliases ?? []), code])];
    }
  }
  const unique = [...byHash.values()];

  const byName = new Map();
  for (const file of unique) {
    if (!byName.has(file.fileName)) byName.set(file.fileName, []);
    byName.get(file.fileName).push(file);
  }
  for (const group of byName.values()) {
    group.sort((a, b) => b.mtimeMs - a.mtimeMs);
    group.forEach((file, index) => {
      file.libraryName = file.fileName;
      file.variant = null;
      if (index > 0) {
        const suffix = index === 1 ? 'older version' : `older version ${index}`;
        file.libraryName = file.fileName.replace(/\.stl$/i, ` (${suffix}).stl`);
        file.variant = suffix;
      }
    });
  }
  return unique;
}

// The file map that a library without copies uses: { source, files }, where
// files maps each library path to its path relative to the source folder.
// `files` holds { libraryPath, path } and `pdfs` holds { libraryPath, path },
// with `path` absolute. Paths in the map always use forward slashes.
export function fileMapFor(source, files, pdfs) {
  const map = {};
  for (const { libraryPath, path } of [...files, ...pdfs]) map[libraryPath] = relative(source, path).split(sep).join('/');
  return { source, files: map };
}

// True when `to` is missing or not the size of `from`. A copy cut off part way
// is the wrong size, so it is copied again.
function needsCopy(from, to) {
  return !(existsSync(to) && statSync(to).size === statSync(from).size);
}

// The library's copies are a cache: the owner's notes and pictures live next to the
// original STLs. Earlier versions saved notes and pictures made on the page next to the
// copies, and copied source notes there too. This moves those to the originals:
//   - a note: when the original has none, or the copy's note is newer and different
//     (it was edited on the page; an emptied one removes the original's note);
//     otherwise the copy's note is an old copy and is removed.
//   - a picture: when the original has none; otherwise the original's picture was the
//     one shown, and the copy's is removed.
// Returns { moved, removed }: what was moved to the STL folder and what was removed.
export function moveUserFilesToSource(files, library, { dryRun = false } = {}) {
  const moved = [];
  const removed = [];
  const listings = new Map();
  const namesIn = (folder) => {
    if (!listings.has(folder)) listings.set(folder, existsSync(folder) ? readdirSync(folder) : []);
    return listings.get(folder);
  };
  const sidecars = (stl, extensions) => {
    const stem = basename(stl).replace(/\.stl$/i, '').toLowerCase();
    return namesIn(dirname(stl))
      .filter((name) => extensions.some((extension) => name.toLowerCase() === stem + extension))
      .map((name) => join(dirname(stl), name));
  };
  const remove = (path) => {
    removed.push(path);
    if (!dryRun) rmSync(path, { force: true });
  };
  for (const file of files) {
    const copyStl = join(library, file.libraryPath);
    if (resolve(copyStl) === resolve(file.path)) continue;
    const stem = basename(file.path).replace(/\.stl$/i, '');

    for (const note of sidecars(copyStl, NOTE_EXTENSIONS)) {
      const original = sidecars(file.path, NOTE_EXTENSIONS)[0] ?? null;
      const text = readFileSync(note, 'utf8');
      if (original && readFileSync(original, 'utf8') === text) {
        remove(note);
      } else if (!original || statSync(note).mtimeMs > statSync(original).mtimeMs) {
        const target = original ?? join(dirname(file.path), stem + extname(note).toLowerCase());
        moved.push({ from: note, to: target });
        if (!dryRun) {
          if (text.trim()) writeFileSync(target, text);
          else if (original) rmSync(original, { force: true });
          rmSync(note, { force: true });
        }
      } else {
        remove(note);
      }
    }

    for (const picture of sidecars(copyStl, PICTURE_EXTENSIONS)) {
      if (sidecars(file.path, PICTURE_EXTENSIONS).length > 0) {
        remove(picture);
        continue;
      }
      const target = join(dirname(file.path), stem + extname(picture).toLowerCase());
      moved.push({ from: picture, to: target });
      if (!dryRun) {
        writeFileSync(target, readFileSync(picture));
        rmSync(picture, { force: true });
      }
    }
  }
  return { moved, removed };
}

function formatBytes(bytes) {
  return bytes >= 1e9 ? `${(bytes / 1e9).toFixed(1)} GB` : `${Math.round(bytes / 1e6)} MB`;
}

function copyIfChanged(from, to) {
  if (!needsCopy(from, to)) return false;
  mkdirSync(dirname(to), { recursive: true });
  copyFile(from, to);
  return true;
}

// The picture extractor uses macOS Vision, so it runs only on macOS with Swift installed.
function canExtractPictures() {
  if (process.platform !== 'darwin') return false;
  try {
    execFileSync('swift', ['--version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

// Lists the pictures of each set that has a PDF, without cutting any.
//
// - A set whose images folder has a thumbs.json keeps those pictures, unless `force`.
// - A set whose PDF matches its stored picture positions (tools/stored/pictures/)
//   lists the pictures from the positions. With `copy`, they are cut later in
//   the build; otherwise the server cuts each one when the page asks for it
//   (see on-demand.js).
// - Any other set needs the Swift picture extractor, which needs macOS.
//
// Returns { pictures, toCut, onDemand, needVision }:
//   pictures   { set, number, caption, section, file } with file relative to the library
//   toCut      the sets to cut from their positions
//   onDemand   { "<library path>": { pdfPath, positionsPath, page } } for on-demand.json
//   needVision the sets for the Swift picture extractor
// A PDF that cannot be read is added to `skipped`, and its set gets no new pictures.
export function listPictures(pdfFor, library, { force = false, positionsDir, skipped = createSkippedFiles() } = {}) {
  const result = { pictures: [], toCut: [], onDemand: {}, needVision: [] };
  for (const set of [...SETS, ...ALTERNATE_SETS].filter((candidate) => pdfFor.has(candidate.code))) {
    const imagesDir = join(library, 'sets', set.slug, 'images');
    const listPath = join(imagesDir, 'thumbs.json');
    let records = null;
    if (!force && existsSync(listPath) && thumbsOutdated(imagesDir, loadPositions(set, positionsDir))) {
      console.log(`  ${set.code}: the stored picture positions changed, so its pictures are cut again`);
      removeCutPictures(imagesDir);
    }
    if (!force && existsSync(listPath) && skipped.attempt(pdfFor.get(set.code), () => hasMorePictures(listPath, loadPositions(set, positionsDir), pdfFor.get(set.code)), false)) {
      console.log(`  ${set.code}: the PDF has more pictures than before, so its pictures are cut again`);
      removeCutPictures(imagesDir);
    }
    if (!force && existsSync(listPath)) {
      records = JSON.parse(readFileSync(listPath, 'utf8'));
    } else {
      const positions = loadPositions(set, positionsDir);
      const check = skipped.attempt(pdfFor.get(set.code), () => checkPdf(positions, readFileSync(pdfFor.get(set.code))));
      if (!check) continue;
      if (check.ok) {
        if (force) rmSync(imagesDir, { recursive: true, force: true });
        if (check.partial) console.log(`  ${set.code}: another version of the PDF; ${check.partial.pages} of ${check.partial.of} picture pages match, ${check.partial.dropped} pictures left out`);
        records = pictureRecords(check.positions);
        result.toCut.push(set);
        for (const record of records) {
          result.onDemand[`sets/${set.slug}/images/${record.file}`] = { pdfPath: pdfFor.get(set.code), positionsPath: positionsPath(set, positionsDir), page: record.page };
        }
      } else {
        console.log(`  ${set.code}: ${check.reason}`);
        result.needVision.push(set);
      }
    }
    for (const record of records ?? []) result.pictures.push({ ...record, set: set.code, file: `sets/${set.slug}/images/${record.file}` });
  }
  return result;
}

// True when thumbs.json was cut from stored positions other than `positions`.
// A thumbs.json with no thumbs.source and no stored positions came from the
// Swift extractor and is kept.
export function thumbsOutdated(imagesDir, positions) {
  if (!positions) return false;
  const stampPath = join(imagesDir, THUMBS_SOURCE);
  return !existsSync(stampPath) || readFileSync(stampPath, 'utf8').trim() !== positionsStamp(positions);
}

// True when `pdfPath` gives more pictures than thumbs.json lists: the pictures were
// cut from another version of the PDF, without all pages, and the owner added a
// newer one. The PDF is only read when some pictures are missing.
function hasMorePictures(listPath, positions, pdfPath) {
  if (!positions) return false;
  const count = JSON.parse(readFileSync(listPath, 'utf8')).length;
  if (count >= positions.pictures.length) return false;
  const check = checkPdf(positions, readFileSync(pdfPath));
  return check.ok && check.positions.pictures.length > count;
}

// Removes the pictures cut from a PDF (listed in thumbs.json) and the list itself.
// Custom pictures (images/custom/) stay.
function removeCutPictures(imagesDir) {
  const listPath = join(imagesDir, 'thumbs.json');
  for (const record of JSON.parse(readFileSync(listPath, 'utf8'))) rmSync(join(imagesDir, record.file), { force: true });
  rmSync(listPath, { force: true });
  rmSync(join(imagesDir, THUMBS_SOURCE), { force: true });
}

// Runs the Swift picture extractor for `sets`, when this system can.
// Returns true when it ran.
function runVision(sets, pdfFor, library) {
  if (!canExtractPictures()) {
    console.warn(`  finding the pictures for ${sets.map((set) => set.code).join(', ')} needs macOS with Swift (xcode-select --install); their models get a drawn box`);
    return false;
  }
  const pairs = sets.map((set) => `${set.slug}/images=${pdfFor.get(set.code)}`);
  console.log(`  finding pictures with text recognition for ${sets.map((set) => set.code).join(', ')}`);
  try {
    execFileSync('swift', [join(toolsDir, 'extract-pdf-thumbs.swift'), join(library, 'sets'), ...pairs], { stdio: 'inherit' });
    return true;
  } catch (error) {
    console.warn(`  picture extraction failed (exit status ${error.status ?? error.code}); models without a picture get a drawn box`);
    return false;
  }
}

// Where the library keeps a set's PDF: in the set folder, under the PDF's own file name.
function libraryPdfPath(set) {
  return `sets/${set.slug}/${basename(set.pdf)}`;
}

function sectionLabel(section) {
  if (!section) return null;
  return section.toLowerCase().replace(/\b\w/g, (letter) => letter.toUpperCase());
}

// Where the library keeps the classic grid version of an XL block.
export function classicGridPath(file, set) {
  return `sets/${set.slug}/${CLASSIC_GRID.folder}/${file.libraryName.replace(/\.stl$/i, `${CLASSIC_GRID.suffix}.stl`)}`;
}

// The stored classic grid results by source file hash, when they were made with
// the current conversion method. Each is { ok: true, bytes, triangles, size,
// across, deep } or { ok: false, reason }.
export function storedClassicResults(stored) {
  const results = new Map();
  if (stored?.classicMethod !== METHOD_VERSION) return results;
  for (const entries of Object.values(stored.files)) {
    for (const entry of entries) if (entry.classic) results.set(entry.hash, entry.classic);
  }
  return results;
}

// Finds the classic grid result of each XL block, from an earlier run or the
// stored results, and lists the blocks that still need converting.
// Without `copy`, a block whose result is known need not have its file yet;
// the server converts it when the page asks for it (see on-demand.js).
// With `copy`, every converted file must be in the library, so a missing one is converted.
// Returns { results, jobs }: results maps a block's library path to
// { ok: true, file, bytes, triangles, size } or { ok: false, reason }.
export function planClassicGrid(files, library, { copy = false, storedResults = new Map(), cache = {} } = {}) {
  const results = new Map();
  const jobs = [];
  for (const file of files.filter((candidate) => setForCode(candidate.parsed.set).scale === 'xl')) {
    const outputFile = classicGridPath(file, setForCode(file.parsed.set));
    const cached = cache[file.libraryPath];
    const known = cached?.hash === file.hash && cached.method === METHOD_VERSION ? cached : storedResults.has(file.hash) ? { ...storedResults.get(file.hash), file: outputFile } : null;
    const needsFile = known?.ok && copy && !existsSync(join(library, outputFile));
    if (known) results.set(file.libraryPath, { ...known, file: outputFile });
    if (!known || needsFile) jobs.push({ file, outputFile, sourcePath: file.path, outputPath: join(library, outputFile) });
  }
  return { results, jobs };
}

function classicCachePath(library) {
  return join(library, '.cache', 'classic-grid.json');
}

function readClassicCache(library) {
  const path = classicCachePath(library);
  return existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : {};
}

// Converts the blocks in `jobs` (from planClassicGrid) and saves the results in the cache.
async function runConversions(jobs, library) {
  const cachePath = classicCachePath(library);
  const cache = readClassicCache(library);
  console.log(`Converting ${jobs.length} XL blocks for the classic grid`);
  const started = Date.now();
  progress('Converting XL blocks for the classic grid', 0, jobs.length);
  await convertBlocks(jobs, {
    onDone: (job, result, done) => {
      progress('Converting XL blocks for the classic grid', done, jobs.length, job.file.libraryName);
      // A crash may not happen again, for example when fewer blocks convert at once, so it is not saved.
      if (!result.crashed) cache[job.file.libraryPath] = { hash: job.file.hash, method: METHOD_VERSION, ...(result.ok ? { ...result, file: job.outputFile } : result) };
      if (!result.ok) console.warn(`  skipped ${job.file.libraryName}: ${result.reason}`);
      if (done % 25 === 0 || done === jobs.length) {
        console.log(`  converted ${done} of ${jobs.length} in ${Math.round((Date.now() - started) / 1000)} s`);
        // Saved as it goes, so an interrupted run keeps its finished blocks.
        mkdirSync(dirname(cachePath), { recursive: true });
        writeFileSync(cachePath, JSON.stringify(cache));
      }
    }
  });
}

// The label of a block's earlier release that had another number (see FILE_OVERRIDES).
const OLDER_VERSION = 'older version';

// The classic grid version of a catalog entry, in the form of an alternate.
// It keeps the block's name, picture and tags. `codeSet` keeps the code on
// the card as the block's own code, such as "CD-013".
export function classicGridAlternate(entry, result) {
  const { alternates, ...block } = entry;
  return {
    ...block,
    id: `${entry.id}-classic-grid`,
    set: CLASSIC_GRID.code,
    codeSet: entry.set,
    of: CLASSIC_GRID.of,
    label: CLASSIC_GRID.label,
    file: result.file,
    bytes: result.bytes,
    triangles: result.triangles,
    size: result.size,
    height: heightFor(result.size[2])
  };
}

function measurementsPath(library) {
  return join(library, '.cache', 'measurements.json');
}

// Builds or updates the library in `library` from the STL files and PDFs in `source`.
// With `copy`, the STL files and PDFs are copied into the library; otherwise the
// library gets a file map that points at them in `source`.
//
// The catalog is written as soon as the files are listed, so the page can show
// it, and written again after each slow step that changes it:
//   1. Converting XL blocks whose classic grid result is not known yet.
//   2. Finding pictures with text recognition, for PDFs without stored positions.
//   3. With `copy`, cutting the pictures from the stored positions.
//   4. Reading the files whose measurements came from the stored measurements,
//      and fixing the catalog when one differs.
// Without `copy`, the server makes the missing pictures and classic grid blocks
// when the page asks for them (see on-demand.js).
// A file that cannot be read is skipped and passed to `onSkip(path, reason)`, with `path`
// relative to `source`, and the build goes on (see skipped-files.js).
export async function buildLibrary({ source, library, copy = false, pictures: forcePictures = false, dryRun = false, stored = loadStoredMeasurements(), positionsDir, onSkip = () => {} }) {
  mkdirSync(library, { recursive: true });
  const skipped = createSkippedFiles({
    onSkip: (path, reason) => {
      const shown = relative(source, path);
      console.log(`  skipped ${shown}: ${reason}`);
      onSkip(shown, reason);
    }
  });
  const options = { source, library, copy, dryRun, stored, positionsDir, skipped, forcePictures: false };
  let work = await writeCatalog({ ...options, forcePictures });

  const convert = async () => {
    if (work.classicJobs.length === 0) return;
    if (dryRun) {
      console.log(`  dry run: ${work.classicJobs.length} XL blocks not converted`);
      return;
    }
    await runConversions(work.classicJobs, library);
    work = await writeCatalog(options);
  };

  await convert();
  if (work.needVision.length > 0 && runVision(work.needVision, work.pdfFor, library)) work = await writeCatalog(options);
  if (copy && !dryRun && work.toCut.length > 0) {
    console.log('Cutting pictures from the stored picture positions');
    for (const [index, set] of work.toCut.entries()) {
      progress('Cutting pictures from the set PDFs', index, work.toCut.length, set.name ?? set.code);
      const pdfPath = work.pdfFor.get(set.code);
      const result = skipped.attempt(pdfPath, () => picturesFromPositions(loadPositions(set, positionsDir), pdfPath, join(library, 'sets', set.slug, 'images')), { ok: false, reason: 'the PDF could not be read' });
      console.log(`  ${set.code}: ${result.ok ? `${result.count} pictures` : result.reason}`);
    }
    work = await writeCatalog(options);
  }
  if (verifyMeasurements(source, measurementsPath(library), skipped) > 0) {
    work = await writeCatalog(options);
    await convert();
  }
  work.report();
  // A copy whose original could not be read this time is not stale, so nothing is removed then.
  if (copy && !dryRun && skipped.size === 0) {
    const removed = removeStaleCopies(library);
    if (removed.length > 0) console.log(`  removed ${removed.length} STL copies whose original is gone or was renamed`);
  }
  if (!dryRun) {
    console.log('Checking the catalog');
    const checked = await checkLibrary(library, { onProgress: (done, total, item) => progress('Checking the catalog', done, total, item) });
    console.log(summary(checked));
  }
  if (skipped.size > 0) console.log(`${skipped.size} files or folders could not be read and were skipped`);
}

// A custom block's categories chosen in its note file (see block-notes.js) replace the
// automatic ones, which are kept as autoPurposes so the choice can be undone.
export function purposesWithChoice(automatic, chosen) {
  const known = new Set(PURPOSES.map((purpose) => purpose.id));
  const valid = (chosen ?? []).filter((category) => known.has(category));
  return valid.length ? { purposes: valid, autoPurposes: automatic } : { purposes: automatic };
}

// Every library path of an STL file that catalog.json or on-demand.json names.
function referencedStls(library) {
  const used = new Set();
  const collect = (value) => {
    if (Array.isArray(value)) value.forEach(collect);
    else if (value && typeof value === 'object') Object.entries(value).forEach(([key, inner]) => (collect(key), collect(inner)));
    else if (typeof value === 'string' && /\.stl$/i.test(value)) used.add(value);
  };
  for (const name of ['catalog.json', ON_DEMAND_FILE]) {
    const path = join(library, name);
    if (existsSync(path)) collect(JSON.parse(readFileSync(path, 'utf8')));
  }
  return used;
}

// The library's copies are a cache (see moveUserFilesToSource): an STL copy that the
// catalog no longer names, because its original was deleted or renamed, is removed.
// Only STL files in sets/<set>/<folder>/ are touched, and nothing when the catalog is
// missing or empty. Returns the library paths removed.
export function removeStaleCopies(library) {
  const sets = join(library, 'sets');
  const used = referencedStls(library);
  if (used.size === 0 || !existsSync(sets)) return [];
  const removed = [];
  for (const set of readdirSync(sets, { withFileTypes: true })) {
    if (!set.isDirectory()) continue;
    for (const folder of readdirSync(join(sets, set.name), { withFileTypes: true })) {
      if (!folder.isDirectory()) continue;
      for (const name of readdirSync(join(sets, set.name, folder.name))) {
        const libraryPath = `sets/${set.name}/${folder.name}/${name}`;
        if (!/\.stl$/i.test(name) || used.has(libraryPath)) continue;
        rmSync(join(library, libraryPath), { force: true });
        removed.push(libraryPath);
      }
    }
  }
  return removed;
}

// Writes catalog.json and on-demand.json from what is known now.
// Returns the slow work that is left: { toCut, needVision, classicJobs, pdfFor, report }.
async function writeCatalog({ source, library, copy, dryRun, stored, positionsDir, skipped, forcePictures }) {
  console.log('Measuring STL files');
  const measured = measureAll(source, findSourceStls(source, skipped.add), measurementsPath(library), stored, skipped);
  // A drive that went away must not empty the catalog.
  if (!existsSync(source)) throw new Error(`The STL folder is no longer there: ${source}`);
  if (measured.length === 0 && skipped.size > 0) {
    throw new Error(`None of the STL files could be read. The first one was ${relative(source, skipped.first.path)}: ${skipped.first.reason}`);
  }
  let files = resolveDuplicates(measured);
  console.log(`  ${measured.length} files, ${files.length} distinct models`);

  const findSidecar = createSidecarFinder();
  console.log(copy ? 'Copying STL files' : 'Listing STL files');
  for (const file of files) {
    file.parsed = parseFileName(file.fileName);
    if (!file.parsed.noLock && inNoLogoFolder(relative(source, file.path))) file.parsed = { ...file.parsed, noLock: true };
    if (inCustomFolder(relative(source, file.path))) file.parsed = parseCustomFileName(file.fileName);
    const set = setForCode(file.parsed.set);
    file.libraryPath = `sets/${set.slug}/stl/${file.libraryName}`;
  }
  if (copy && !dryRun) {
    // Only files that are missing or a different size are copied, so a stopped
    // build continues where it stopped. The sizes give the page a time estimate.
    const toCopy = files.filter((file) => skipped.attempt(file.path, () => needsCopy(file.path, join(library, file.libraryPath)), false));
    const bytesTotal = toCopy.reduce((sum, file) => sum + file.bytes, 0);
    if (toCopy.length > 0) console.log(`  ${toCopy.length} of ${files.length} files to copy, ${formatBytes(bytesTotal)}`);
    const started = Date.now();
    let bytesDone = 0;
    const bytes = () => ({ bytesDone, bytesTotal, rate: bytesDone / Math.max(0.001, (Date.now() - started) / 1000) });
    for (const [index, file] of toCopy.entries()) {
      progress('Copying STL files', index, toCopy.length, file.relativePath, bytes());
      skipped.attempt(file.path, () => copyIfChanged(file.path, join(library, file.libraryPath)));
      bytesDone += file.bytes;
      if ((index + 1) % 50 === 0) console.log(`  copied ${index + 1} of ${toCopy.length}`);
    }
    progress('Copying STL files', toCopy.length, toCopy.length, null, bytes());
    console.log(`  copied ${toCopy.length} new or changed files`);
    // A block whose file could not be copied is left out until a later build copies it.
    const hasCopy = (file) => {
      const path = join(library, file.libraryPath);
      return existsSync(path) && statSync(path).size === file.bytes;
    };
    files = files.filter((file) => !skipped.has(file.path) || hasCopy(file));
    if (files.length === 0 && skipped.size > 0) {
      throw new Error(`None of the STL files could be copied. The first one was ${relative(source, skipped.first.path)}: ${skipped.first.reason}`);
    }
    const userFiles = moveUserFilesToSource(files, library);
    if (userFiles.moved.length > 0) console.log(`  moved ${userFiles.moved.length} notes and pictures from the library to the STL folder`);
    if (userFiles.removed.length > 0) console.log(`  removed ${userFiles.removed.length} old copies of notes and pictures from the library`);
  }

  console.log(copy ? 'Copying PDFs' : 'Listing PDFs');
  const pdfFor = findSetPdfs([...SETS, ...ALTERNATE_SETS], source, findFiles(source, /\.pdf$/i, skipped.add), {
    sizeOf: (path) => skipped.attempt(path, () => statSync(path).size),
    hashOf: (path) => skipped.attempt(path, () => createHash('sha256').update(readFileSync(path)).digest('hex')),
    stored: (set) => loadPositions(set, positionsDir)?.pdf ?? null,
    score: (set, path) => {
      const check = skipped.attempt(path, () => checkPdf(loadPositions(set, positionsDir), readFileSync(path)));
      return check?.ok ? check.positions.pictures.length : 0;
    }
  });
  const pdfs = [...SETS, ...ALTERNATE_SETS].filter((set) => pdfFor.has(set.code)).map((set) => ({ libraryPath: libraryPdfPath(set), path: pdfFor.get(set.code) }));
  for (const [index, pdf] of pdfs.entries()) {
    if (copy) progress('Copying PDFs', index, pdfs.length, basename(pdf.path));
    if (copy && !dryRun) skipped.attempt(pdf.path, () => copyIfChanged(pdf.path, join(library, pdf.libraryPath)));
  }
  if (copy) progress('Copying PDFs', pdfs.length, pdfs.length);
  console.log(`  found ${pdfFor.size} set PDFs`);

  console.log('Finding maps in the set downloads');
  try {
    const setMaps = collectSetMaps(source, library, files.filter((file) => file.parsed.set && file.parsed.set !== 'BASE').map((file) => ({ relativePath: file.relativePath, set: file.parsed.set })), { dryRun });
    console.log(`  found ${setMaps.maps.length} maps that are not in Maps/ already`);
  } catch (error) {
    console.log(`  the maps could not be listed: ${error.message}`);
  }

  // A library without copies serves the files from the source folder through the map.
  // A library with copies must not keep an old map, which would win over the copies.
  const mapPath = join(library, FILE_MAP_NAME);
  if (copy) rmSync(mapPath, { force: true });
  else writeFileAtomic(mapPath, JSON.stringify(fileMapFor(source, files, pdfs)));
  // Where each original is, with copies or without (see SOURCE_MAP_NAME).
  if (!dryRun) writeFileAtomic(join(library, SOURCE_MAP_NAME), JSON.stringify(fileMapFor(source, files, pdfs)));
  const hasPdf = (set) => (copy ? existsSync(join(library, libraryPdfPath(set))) : pdfFor.has(set.code));

  console.log('Listing pictures');
  const listed = listPictures(pdfFor, library, { force: forcePictures, positionsDir, skipped });
  const pictures = listed.pictures;
  const models = files.map((file) => ({
    key: file.libraryPath,
    set: file.parsed.set,
    number: file.parsed.number,
    name: file.parsed.name
  }));
  const pictureFor = matchPictures(models, pictures);
  const sectionFor = new Map(pictures.map((picture) => [picture.file, sectionLabel(picture.section)]));

  const usedIds = new Set();
  const entryFor = (file) => {
    const { set: setCode, number, noLock, name } = file.parsed;
    const pdfPicture = pictureFor.get(file.libraryPath) ?? null;
    const section = pdfPicture ? sectionFor.get(pdfPicture) : null;
    // An image next to the STL wins over the PDF picture (see custom-pictures.js).
    const customPicture = dryRun ? null : skipped.attempt(findSidecar(file.path) ?? file.path, () => customPictureFor(library, file, findSidecar));
    const picture = customPicture ?? pdfPicture;
    // Notes, and a custom block's new name, from the text file next to the original STL (see block-notes.js).
    const libraryNote = () => noteFileFor(join(library, file.libraryPath));
    const sourceNote = () => findSidecar(file.path, NOTE_EXTENSIONS);
    const noted = dryRun ? null : skipped.attempt(sourceNote() ?? libraryNote(), () => readNotes(sourceNote() ?? libraryNote()));
    const shownName = noted?.name && setCode === CUSTOM.code ? noted.name : displayNameFor(relative(source, file.path)) ?? name;
    // A renumbered older version keeps the id of its own file name, so saved counts and links still find it.
    const title = file.parsed.olderVersion ? file.fileName.replace(/\.stl$/i, '') : `${setCode}-${number ?? ''}-${name}`;
    let id = slugify(`${title}${file.variant ? `-${file.variant}` : ''}`);
    while (usedIds.has(id)) id += '-x';
    usedIds.add(id);
    const scale = setForCode(setCode).scale === 'xl' || /\bXL\b/.test(name) ? 'xl' : 'standard';
    return {
      id,
      set: setCode,
      number,
      name: shownName,
      ...(shownName !== name ? { fileTitle: name } : {}),
      ...(noted?.notes ? { notes: noted.notes } : {}),
      ...(noted?.tags.length ? { userTags: noted.tags } : {}),
      variant: file.variant,
      noLock,
      scale,
      section,
      file: file.libraryPath,
      bytes: file.bytes,
      triangles: file.triangles,
      size: file.size,
      height: heightFor(file.size[2]),
      footprint: footprintFor(file.size[0], file.size[1]),
      ...purposesWithChoice(purposesFor(setCode === CUSTOM.code ? shownName : name, section ?? '', setCode, file.size?.[2], number), setCode === CUSTOM.code ? noted?.categories : null),
      tags: tagsFor(name),
      picture,
      ...(customPicture ? { customPicture: true } : {}),
      ...(customPicture && pdfPicture ? { pdfPicture } : {}),
      ...(file.aliases?.length ? { aliases: file.aliases } : {})
    };
  };

  const isAlternate = (file) => isAlternateSet(file.parsed.set) || file.parsed.olderVersion;
  const entries = files.filter((file) => !isAlternate(file)).map((file) => ({ ...entryFor(file), alternates: [] }));
  const alternates = files
    .filter(isAlternate)
    .map((file) => {
      if (file.parsed.olderVersion) return { ...entryFor(file), of: file.parsed.set, label: OLDER_VERSION };
      const alternateSet = setForCode(file.parsed.set);
      return { ...entryFor(file), of: alternateSet.of, label: alternateSet.label };
    });
  // An alternate without a matching block is listed on its own, in the set it belongs to.
  for (const alternate of attachAlternates(entries, alternates)) {
    console.warn(`  ${alternate.file} has no block to replace, so it is listed on its own`);
    const { of, label, ...entry } = alternate;
    entries.push({ ...entry, set: of, variant: label, alternates: [] });
  }

  const { results: classicResults, jobs: classicJobs } = planClassicGrid(files, library, { copy, storedResults: storedClassicResults(stored), cache: readClassicCache(library) });
  const classicAlternates = [];
  const classicSources = {};
  for (const entry of entries) {
    const result = classicResults.get(entry.file);
    if (!result?.ok) continue;
    const alternate = classicGridAlternate(entry, result);
    entry.alternates.push(alternate);
    classicAlternates.push(alternate);
    classicSources[alternate.file] = files.find((file) => file.libraryPath === entry.file).path;
  }

  // Sets appear in the order of SETS, then the basics, then custom blocks.
  const setOrder = new Map([...SETS, BASICS, CUSTOM].map((set, index) => [set.code, index]));
  entries.sort((a, b) => setOrder.get(a.set) - setOrder.get(b.set) || (a.number ?? '999').localeCompare(b.number ?? '999') || a.name.localeCompare(b.name));

  const allSets = [...SETS, BASICS, CUSTOM];
  const catalog = {
    generated: new Date().toISOString(),
    sets: allSets
      .map((set) => ({
        code: set.code,
        name: set.name,
        slug: set.slug,
        scale: set.scale,
        pdf: set.pdf && hasPdf(set) ? libraryPdfPath(set) : null,
        count: entries.filter((entry) => entry.set === set.code).length
      }))
      .filter((set) => set.count > 0),
    // Known sets with no files in the STL folder, so the sidebar can list them as not owned.
    missingSets: SETS.filter((set) => !entries.some((entry) => entry.set === set.code)).map((set) => ({ code: set.code, name: set.name, scale: set.scale })),
    alternateSets: ALTERNATE_SETS.map((set) => ({
      code: set.code,
      of: set.of,
      label: set.label,
      name: set.name,
      pdf: set.pdf && hasPdf(set) ? libraryPdfPath(set) : null,
      count: alternates.filter((alternate) => alternate.set === set.code).length
    }))
      .concat({
        code: CLASSIC_GRID.code,
        of: CLASSIC_GRID.of,
        label: CLASSIC_GRID.label,
        name: CLASSIC_GRID.name,
        pdf: null,
        count: classicAlternates.length
      })
      .filter((set) => set.count > 0),
    // Every category, for choosing a custom block's categories on the page.
    purposeChoices: PURPOSES.map(({ id, label }) => ({ id, label })),
    purposes: [...PURPOSES.map(({ id, label }) => ({ id, label })), { id: 'other', label: 'Other' }].filter((purpose) =>
      entries.some((entry) => entry.purposes.includes(purpose.id))
    ),
    heights: HEIGHTS.map(({ id, label, maxMm }) => ({ id, label, maxMm: Number.isFinite(maxMm) ? maxMm : null })),
    models: entries
  };
  writeFileAtomic(join(library, 'catalog.json'), JSON.stringify(catalog));

  // How the server makes the pictures and classic grid blocks that are not in the library yet.
  // Only the pictures of models in the catalog are listed.
  const used = new Set([...entries, ...alternates].map((entry) => entry.picture).filter(Boolean));
  // A PDF picture behind a custom one is still made, so removing the custom one shows it at once.
  for (const entry of [...entries, ...alternates]) if (entry.pdfPicture) used.add(entry.pdfPicture);
  if (!dryRun) removeUnusedPictures(library, used);
  const onDemandPictures = Object.fromEntries(Object.entries(listed.onDemand).filter(([path]) => used.has(path)));
  mkdirSync(join(library, '.cache'), { recursive: true });
  writeFileAtomic(join(library, ON_DEMAND_FILE), JSON.stringify({ pictures: onDemandPictures, classic: classicSources }));
  console.log(`Wrote catalog.json: ${entries.length} models`);

  return { toCut: listed.toCut, needVision: listed.needVision, classicJobs, pdfFor, report: () => report(entries, alternates, classicAlternates, catalog) };
}

// Prints how many models each set has, and how many have no picture.
function report(entries, alternates, classicAlternates, catalog) {
  const withPicture = entries.filter((entry) => entry.picture).length;
  console.log(`The catalog has ${entries.length} models, ${withPicture} with pictures`);
  for (const set of catalog.sets) {
    const missing = entries.filter((entry) => entry.set === set.code && !entry.picture).length;
    console.log(`  ${set.code.padEnd(4)} ${String(set.count).padStart(4)} models, ${missing} without a picture`);
  }
  for (const set of ALTERNATE_SETS) {
    const own = alternates.filter((alternate) => alternate.set === set.code);
    const missing = own.filter((alternate) => !alternate.picture).length;
    console.log(`  ${set.code.padEnd(4)} ${String(own.length).padStart(4)} alternates of ${set.of}, ${missing} without a picture`);
  }
  console.log(`  ${classicAlternates.length} classic grid versions of XL blocks`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  let args;
  try {
    args = parseArgs(process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
  try {
    await buildLibrary({ ...args, onSkip: (path, reason) => console.log(skippedLine(path, reason)) });
  } catch (error) {
    // The runner shows the message on the page; the stack is for the log.
    console.error(error.stack ?? String(error));
    console.log(errorLine(error.message ?? String(error)));
    // Not process.exit(), which can cut off output that is still being written.
    process.exitCode = 1;
    setTimeout(() => process.exit(1), 2000).unref();
  }
}
