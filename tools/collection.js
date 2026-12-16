// The owner's collection: how many of each block are printed, and how many of
// those are painted. One file in the STL folder, so it is backed up and moves
// with the STLs, like the notes and layouts:
//
//   <STL folder>/Blockwright collection.json
//   { "version": 1,
//     "blocks": { "<block id>": { "code": "UD-001", "name": "Wall", "printed": 12, "painted": 8, "updated": "<ISO time>" } } }
//
// Blocks are kept by catalog id (each version of a block has its own id, as
// an HG2 obelisk is a different print from an HG one). The code and name are
// kept too, so an entry can be matched again if its file is renamed and its id
// changes (see src/lib/collection.js). Painted is never more than printed: a
// painted block was printed first.

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { writeFileAtomic } from './pdf-pictures.js';
import { modelCode } from '../src/lib/catalog.js';

export const COLLECTION_NAME = 'Blockwright collection.json';
export const MAX_COUNT = 9999;
export const MAX_CHANGES = 20000;

export const collectionPath = (stlFolder) => join(stlFolder, COLLECTION_NAME);

// The collection's blocks, { id: entry }. A missing file is an empty collection;
// a broken one is an error, so it is never written over.
export function readCollection(path) {
  if (!existsSync(path)) return {};
  const data = JSON.parse(readFileSync(path, 'utf8'));
  const blocks = data && typeof data.blocks === 'object' && !Array.isArray(data.blocks) ? data.blocks : {};
  const clean = {};
  for (const [id, entry] of Object.entries(blocks)) {
    const printed = count(entry?.printed);
    const painted = Math.min(count(entry?.painted), printed);
    if (printed > 0) clean[id] = { code: String(entry.code ?? ''), name: String(entry.name ?? ''), printed, painted, updated: String(entry.updated ?? '') };
  }
  return clean;
}

// A whole number from 0 to MAX_COUNT, or 0.
function count(value) {
  const number = Math.round(Number(value));
  return Number.isFinite(number) ? Math.max(0, Math.min(MAX_COUNT, number)) : 0;
}

// The id of every version of every block in a catalog, with its version.
export function catalogVersions(catalog) {
  return new Map(catalog.models.flatMap((model) => [{ ...model, versionSet: model.set }, ...(model.alternates ?? []).map((alternate) => ({ ...alternate, versionSet: alternate.set }))]).map((version) => [version.id, version]));
}

// Changes the collection. Each change names a block by `id` and either sets
// counts ({ printed, painted }, either one) or adds to them ({ addPrinted,
// addPainted }, which may be negative). Counts stay between 0 and MAX_COUNT,
// and painted never goes past printed: more painted raises printed, fewer
// printed lowers painted. A block at 0 printed leaves the file.
// { id, remove: true } removes an entry, whether or not its block is in the catalog.
// `replace: true` empties the collection first (an import that replaces it).
// Returns { ok: true, blocks } or { ok: false, status, message }; nothing is
// written unless every change is good.
export function setCollection(path, catalog, changes, { replace = false, now = new Date() } = {}) {
  if (!Array.isArray(changes) || (changes.length === 0 && !replace)) return { ok: false, status: 400, message: 'Say which blocks to change.' };
  if (changes.length > MAX_CHANGES) return { ok: false, status: 400, message: `Change at most ${MAX_CHANGES} blocks at once.` };
  const versions = catalogVersions(catalog);
  const blocks = replace ? {} : readCollection(path);
  const updated = now.toISOString();
  for (const change of changes) {
    // { id, remove: true } drops an entry, even one whose block left the catalog (a renamed file).
    if (change?.remove === true && typeof change.id === 'string') {
      delete blocks[change.id];
      continue;
    }
    const version = versions.get(change?.id);
    if (!version) return { ok: false, status: 404, message: `There is no block ${change?.id} in the catalog.` };
    const numbers = ['printed', 'painted', 'addPrinted', 'addPainted'].filter((key) => change[key] !== undefined);
    if (!numbers.length || numbers.some((key) => !Number.isFinite(Number(change[key])))) return { ok: false, status: 400, message: `Give a number for ${version.name}.` };
    const before = blocks[change.id] ?? { printed: 0, painted: 0 };
    let printed = change.printed !== undefined ? count(change.printed) : before.printed;
    let painted = change.painted !== undefined ? count(change.painted) : before.painted;
    if (change.addPrinted !== undefined) printed = count(printed + Number(change.addPrinted));
    if (change.addPainted !== undefined) painted = count(painted + Number(change.addPainted));
    // More painted than printed: a change to painted raises printed; otherwise printed lowers painted.
    if (painted > printed) {
      if (change.painted !== undefined || change.addPainted !== undefined) printed = painted;
      else painted = printed;
    }
    if (printed === 0) delete blocks[change.id];
    else blocks[change.id] = { code: modelCode(version) || version.versionSet, name: version.name, printed, painted, updated };
  }
  const sorted = Object.fromEntries(Object.entries(blocks).sort(([a], [b]) => a.localeCompare(b)));
  writeFileAtomic(path, JSON.stringify({ version: 1, blocks: sorted }, null, 1) + '\n');
  return { ok: true, blocks: sorted };
}
