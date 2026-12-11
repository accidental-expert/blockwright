// Layout files in the STL folder, for the layout editor.
//
// Two folders are read:
//   00_DB_BuilderMaps/  designs saved from dungeonblocksbuilder.com; never written
//   Layouts/            layouts saved from the editor
// Saving always writes to Layouts/, so a builder design is never overwritten:
// saving one makes a copy in Layouts/.
//
// Paths sent to and from the page are relative to the STL folder and use
// forward slashes, such as "Layouts/Temple.json".

import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';

export const SAVED_FOLDER = 'Layouts';
export const READ_FOLDERS = ['00_DB_BuilderMaps', SAVED_FOLDER];
export const MAX_LAYOUT_BYTES = 4 * 1024 * 1024;

const toSlash = (path) => path.split(sep).join('/');

// The absolute path of a layout file named by the page, or null when it is not
// a .json file inside one of READ_FOLDERS.
export function layoutPath(stlFolder, relativePath) {
  if (typeof relativePath !== 'string' || !/\.json$/i.test(relativePath)) return null;
  const absolute = resolve(stlFolder, relativePath);
  const inside = READ_FOLDERS.some((folder) => {
    const fromFolder = relative(join(stlFolder, folder), absolute);
    return fromFolder !== '' && !fromFolder.startsWith('..') && !isAbsolute(fromFolder);
  });
  return inside ? absolute : null;
}

// Every layout file: [{ folder, path, name, modified }], newest first within each folder.
export function listLayouts(stlFolder) {
  const result = [];
  for (const folder of READ_FOLDERS) {
    const root = join(stlFolder, folder);
    if (!existsSync(root)) continue;
    const files = [];
    const walk = (dir) => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const path = join(dir, entry.name);
        if (entry.isDirectory()) walk(path);
        else if (/\.json$/i.test(entry.name)) files.push({ folder, path: toSlash(relative(stlFolder, path)), name: toSlash(relative(root, path)).replace(/\.json$/i, ''), modified: statSync(path).mtimeMs });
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

// Saves a layout to Layouts/. `relativePath` is where it was opened from: a
// file in Layouts/ is replaced, anything else gets a new file named after the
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
