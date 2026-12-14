// Saves a block made in the app (such as a kitbash) into the Custom Blocks folder of
// the STL folder, where the library build finds it as a custom block.

import { existsSync, mkdirSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { CUSTOM } from './sets.js';

export const CUSTOM_FOLDER_NAME = 'Custom Blocks';
export const MAX_CUSTOM_STL_BYTES = 200 * 1024 * 1024;

// The Custom Blocks folder in `stlFolder`: an existing folder whose name matches, or a new "Custom Blocks".
export function customFolder(stlFolder) {
  const found = readdirSync(stlFolder).find((name) => CUSTOM.folder.test(name) && statSync(join(stlFolder, name)).isDirectory());
  return join(stlFolder, found ?? CUSTOM_FOLDER_NAME);
}

// A file name from what the person typed: no folders, no characters file systems refuse.
export function customFileName(name) {
  const clean = String(name ?? '').trim()
    .replace(/\.stl$/i, '')
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[\s.]+/, '')
    .trim()
    .slice(0, 100);
  if (!clean) throw Object.assign(new Error('Give the block a name.'), { status: 400 });
  return `${clean}.stl`;
}

// Writes the STL. Refuses to replace a file unless `replace` is true.
// Returns the path relative to the STL folder.
export function saveCustomBlock(stlFolder, name, stl, { replace = false } = {}) {
  if (!stlFolder || !existsSync(stlFolder)) throw Object.assign(new Error('The STL folder is not set up.'), { status: 409 });
  if (!(stl instanceof Uint8Array) || stl.length < 84) throw Object.assign(new Error('The STL file is empty.'), { status: 400 });
  const folder = customFolder(stlFolder);
  const fileName = customFileName(name);
  const path = join(folder, fileName);
  if (existsSync(path) && !replace) throw Object.assign(new Error(`There is already a custom block called "${fileName}".`), { status: 409, exists: true });
  mkdirSync(folder, { recursive: true });
  writeFileSync(path, stl);
  return `${folder.slice(stlFolder.length + 1)}/${fileName}`;
}
