// Layout files in the STL folder, for the layout editor.
//
// Maps live in a Maps folder in the STL folder, in three folders (any
// subfolders inside them are read too):
//   Maps/Official/   official maps from the sets' downloads; never written
//   Maps/Community/  maps other people shared; never written
//   Maps/Your-Maps/  the owner's maps; the editor saves here
// Saving always writes to Maps/Your-Maps/, so an official or community map is
// never overwritten: saving one makes a copy in Maps/Your-Maps/.
//
// Paths sent to and from the page are relative to the STL folder and use
// forward slashes, such as "Maps/Your-Maps/Temple.json". A path in the old
// Layouts/ folder (an old draft or bookmark) is read as one in Maps/Your-Maps/.

import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';

export const SAVED_FOLDER = 'Maps/Your-Maps';
// Each folder read, with the kind of map it holds, as the page tags them.
export const MAP_FOLDERS = [
  { folder: 'Maps/Official', kind: 'official' },
  { folder: 'Maps/Community', kind: 'community' },
  { folder: SAVED_FOLDER, kind: 'yours' }
];
export const READ_FOLDERS = MAP_FOLDERS.map((entry) => entry.folder);
export const MAX_LAYOUT_BYTES = 4 * 1024 * 1024;

const toSlash = (path) => path.split(sep).join('/');

// The absolute path of a layout file named by the page, or null when it is not
// a .json file inside one of READ_FOLDERS.
export function layoutPath(stlFolder, relativePath) {
  if (typeof relativePath !== 'string' || !/\.json$/i.test(relativePath)) return null;
  relativePath = relativePath.replace(/^Layouts\//, `${SAVED_FOLDER}/`);
  const absolute = resolve(stlFolder, relativePath);
  const inside = READ_FOLDERS.some((folder) => {
    const fromFolder = relative(join(stlFolder, folder), absolute);
    return fromFolder !== '' && !fromFolder.startsWith('..') && !isAbsolute(fromFolder);
  });
  return inside ? absolute : null;
}

// Makes the three map folders when they are missing, so a new user finds them
// ready to fill. A folder that cannot be made (a read-only drive) is left out
// quietly: listing still works. Returns the Maps folder's absolute path.
export function ensureMapFolders(stlFolder) {
  for (const folder of READ_FOLDERS) {
    try {
      mkdirSync(join(stlFolder, folder), { recursive: true });
    } catch {}
  }
  return join(stlFolder, 'Maps');
}

// Every layout file: [{ folder, kind, path, name, modified }], by name within each folder.
// Makes the map folders first (see ensureMapFolders).
export function listLayouts(stlFolder) {
  ensureMapFolders(stlFolder);
  const result = [];
  for (const { folder, kind } of MAP_FOLDERS) {
    const root = join(stlFolder, folder);
    if (!existsSync(root)) continue;
    const files = [];
    const walk = (dir) => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const path = join(dir, entry.name);
        if (entry.isDirectory()) walk(path);
        else if (/\.json$/i.test(entry.name)) files.push({ folder, kind, path: toSlash(relative(stlFolder, path)), name: toSlash(relative(root, path)).replace(/\.json$/i, ''), modified: statSync(path).mtimeMs });
      }
    };
    walk(root);
    files.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
    result.push(...files);
  }
  return result;
}

export function readLayoutFile(stlFolder, relativePath) {
  const path = layoutPath(stlFolder, relativePath);
  if (!path || !existsSync(path)) return null;
  if (statSync(path).size > MAX_LAYOUT_BYTES) throw new Error('The layout file is larger than 4 MB.');
  return JSON.parse(readFileSync(path, 'utf8'));
}

// A file name for a layout title: letters, digits, spaces and a few marks.
export function fileNameFor(title) {
  const cleaned = String(title ?? '')
    .replace(/[^\p{L}\p{N} ._()&,'-]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 100);
  return `${cleaned || 'Untitled layout'}.json`;
}

// Saves a layout to Maps/Your-Maps/. `relativePath` is where it was opened from: a
// file in Maps/Your-Maps/ is replaced, anything else gets a new file named after the
// title, with " 2", " 3" and so on when the name is taken.
// Returns the relative path written.
export function saveLayoutFile(stlFolder, relativePath, data) {
  const text = `${JSON.stringify(data, null, 2)}\n`;
  if (Buffer.byteLength(text) > MAX_LAYOUT_BYTES) throw new Error('The layout is larger than 4 MB.');
  const savedRoot = join(stlFolder, SAVED_FOLDER);
  const existing = layoutPath(stlFolder, relativePath);
  let target;
  if (existing && toSlash(relative(stlFolder, existing)).startsWith(`${SAVED_FOLDER}/`)) {
    target = existing;
  } else {
    mkdirSync(savedRoot, { recursive: true });
    const base = fileNameFor(data.title).replace(/\.json$/, '');
    target = join(savedRoot, `${base}.json`);
    for (let n = 2; existsSync(target); n++) target = join(savedRoot, `${base} ${n}.json`);
  }
  // A plain write: the STL folder may be a cloud drive.
  writeFileSync(target, text);
  return toSlash(relative(stlFolder, target));
}
