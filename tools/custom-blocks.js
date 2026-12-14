// Saves a block made in the app (such as a kitbash) into the Custom Blocks folder of
// the STL folder, where the library build finds it as a custom block.

import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve, sep } from 'node:path';
import { NOTE_EXTENSIONS } from './block-notes.js';
import { PICTURE_EXTENSIONS, stlPathFor } from './custom-pictures.js';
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

// Moves a file to the system trash where `gio` can (Linux desktops); the desktop
// app passes Electron's shell.trashItem instead, which works on every system.
export function trashWithGio(path) {
  return new Promise((resolvePromise) => {
    execFile('gio', ['trash', path], (error) => resolvePromise(error ? { ok: false, message: `It could not be moved to the trash (${error.message}).` } : { ok: true }));
  });
}

// Moves the custom block `id` to the trash: its STL in Custom Blocks, and its notes and
// picture beside it. Removes the library's copy of the STL. Only custom blocks can go.
// `trash(path)` resolves { ok, message }. Returns the paths moved to the trash.
export async function deleteCustomBlock({ library, stlFolder, id, trash = trashWithGio }) {
  const catalog = JSON.parse(readFileSync(join(library, 'catalog.json'), 'utf8'));
  const model = catalog.models.flatMap((entry) => [entry, ...(entry.alternates ?? [])]).find((entry) => entry.id === id);
  if (!model) throw Object.assign(new Error('There is no block with that id in the catalog.'), { status: 404 });
  if (model.set !== CUSTOM.code) throw Object.assign(new Error('Only custom blocks can be deleted here.'), { status: 400 });
  const source = resolve(stlPathFor(library, model.file));
  const folder = resolve(customFolder(stlFolder));
  if (!source.startsWith(folder + sep)) throw Object.assign(new Error('The block\'s STL is not in the Custom Blocks folder.'), { status: 400 });
  if (!existsSync(source)) throw Object.assign(new Error('The STL file is not there any more.'), { status: 404 });

  const stem = basename(source).replace(/\.stl$/i, '').toLowerCase();
  const sidecars = readdirSync(dirname(source))
    .filter((name) => [...NOTE_EXTENSIONS, ...PICTURE_EXTENSIONS].some((extension) => name.toLowerCase() === stem + extension))
    .map((name) => join(dirname(source), name));
  const moved = [];
  for (const path of [source, ...sidecars]) {
    const result = await trash(path);
    if (!result.ok) throw Object.assign(new Error(`${basename(path)}: ${result.message}`), { status: 500 });
    moved.push(path);
  }
  const copy = join(library, model.file);
  if (resolve(copy) !== source) rmSync(copy, { force: true });
  return moved;
}
