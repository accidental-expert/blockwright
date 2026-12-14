// Saves a block made in the app (such as a kitbash) into the Custom Blocks folder of
// the STL folder, where the library build finds it as a custom block.

import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve, sep } from 'node:path';
import { NOTE_EXTENSIONS, noteFileFor, noteText, parseNoteText } from './block-notes.js';
import { PICTURE_EXTENSIONS, sourcePathFor } from './custom-pictures.js';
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
// `categories` (category ids) go in the block's note file, keeping what else it says.
// Returns the path relative to the STL folder.
export function saveCustomBlock(stlFolder, name, stl, { replace = false, categories = [] } = {}) {
  if (!stlFolder || !existsSync(stlFolder)) throw Object.assign(new Error('The STL folder is not set up.'), { status: 409 });
  if (!(stl instanceof Uint8Array) || stl.length < 84) throw Object.assign(new Error('The STL file is empty.'), { status: 400 });
  const folder = customFolder(stlFolder);
  const fileName = customFileName(name);
  const path = join(folder, fileName);
  if (existsSync(path) && !replace) throw Object.assign(new Error(`There is already a custom block called "${fileName}".`), { status: 409, exists: true });
  mkdirSync(folder, { recursive: true });
  writeFileSync(path, stl);
  if (categories.length) {
    const note = noteFileFor(path) ?? path.replace(/\.stl$/i, '.md');
    const kept = existsSync(note) ? parseNoteText(readFileSync(note, 'utf8')) : { name: null, tags: [], notes: '' };
    writeFileSync(note, noteText({ ...kept, categories }));
  }
  return `${folder.slice(stlFolder.length + 1)}/${fileName}`;
}

// Moves a file to the system trash where `gio` can (Linux desktops); the desktop
// app passes Electron's shell.trashItem instead, which works on every system.
export function trashWithGio(path) {
  return new Promise((resolvePromise) => {
    // Without the library paths an AppImage sets, so gio loads the system's own libraries.
    const env = { ...process.env };
    delete env.LD_LIBRARY_PATH;
    delete env.LD_PRELOAD;
    execFile('gio', ['trash', path], { env }, (error) => resolvePromise(error ? { ok: false, message: `It could not be moved to the trash (${error.message}).` } : { ok: true }));
  });
}

// Every STL file under `folder`, as full paths.
function stlFilesIn(folder) {
  return readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    const path = join(folder, entry.name);
    if (entry.isDirectory()) return stlFilesIn(path);
    return /\.stl$/i.test(entry.name) ? [path] : [];
  });
}

// The source STL of a custom block in the Custom Blocks folder `folder`, or null.
// Every library build records each block's original (sourcePathFor). A library built
// before that, with copies, has no record, so the source is the file with the copy's
// name and size, or else the file with the same bytes (the build renames a copy when
// two files share a name).
function findCustomSource(library, folder, model) {
  const mapped = resolve(sourcePathFor(library, model.file));
  if (mapped.startsWith(folder + sep)) return existsSync(mapped) ? mapped : null;
  if (!existsSync(folder)) return null;
  const files = stlFilesIn(folder);
  const size = model.bytes ?? (existsSync(mapped) ? statSync(mapped).size : null);
  const name = basename(model.file).toLowerCase();
  const byName = files.find((path) => basename(path).toLowerCase() === name && (size === null || statSync(path).size === size));
  if (byName) return byName;
  if (!existsSync(mapped)) return null;
  const bytes = readFileSync(mapped);
  return files.find((path) => statSync(path).size === bytes.length && readFileSync(path).equals(bytes)) ?? null;
}

// Moves the custom block `id` to the trash: its STL in Custom Blocks, and its notes and
// picture beside it. Removes the library's copy of the STL. Only custom blocks can go.
// `trash(path)` resolves { ok, message }. Returns the paths moved to the trash.
export async function deleteCustomBlock({ library, stlFolder, id, trash = trashWithGio }) {
  const catalog = JSON.parse(readFileSync(join(library, 'catalog.json'), 'utf8'));
  const model = catalog.models.flatMap((entry) => [entry, ...(entry.alternates ?? [])]).find((entry) => entry.id === id);
  if (!model) throw Object.assign(new Error('There is no block with that id in the catalog.'), { status: 404 });
  if (model.set !== CUSTOM.code) throw Object.assign(new Error('Only custom blocks can be deleted here.'), { status: 400 });
  const folder = resolve(customFolder(stlFolder));
  const source = findCustomSource(library, folder, model);
  if (!source) throw Object.assign(new Error('Its STL file was not found in the Custom Blocks folder.'), { status: 404 });

  // Notes and pictures sit next to the source STL, or, in a library with copies, next to
  // the copy (where the app saves them); there they are the only copy, so they go to the trash too.
  const copy = join(library, model.file);
  const sidecarsOf = (stl) => {
    if (!existsSync(dirname(stl))) return [];
    const stem = basename(stl).replace(/\.stl$/i, '').toLowerCase();
    return readdirSync(dirname(stl))
      .filter((name) => [...NOTE_EXTENSIONS, ...PICTURE_EXTENSIONS].some((extension) => name.toLowerCase() === stem + extension))
      .map((name) => join(dirname(stl), name));
  };
  const sidecars = [...new Set([...sidecarsOf(source), ...(resolve(copy) !== source ? sidecarsOf(copy) : [])])];
  const moved = [];
  for (const path of [source, ...sidecars]) {
    const result = await trash(path);
    if (!result.ok) throw Object.assign(new Error(`${basename(path)}: ${result.message}`), { status: 500 });
    moved.push(path);
  }
  if (resolve(copy) !== source) rmSync(copy, { force: true });
  return moved;
}
