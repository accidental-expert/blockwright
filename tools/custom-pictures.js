// Pictures that the owner adds to blocks the set PDFs have no picture for,
// such as custom blocks and level grids.
//
// A custom picture is kept as an image next to the block's STL file, with the
// same name: "Custom Blocks/tower.stl" gets "Custom Blocks/tower.jpg" (or .png,
// .webp). It stays with the STL, so a new library build finds it again, and
// an image put there by hand works the same way.
//
// The build copies it into the library as
//   sets/<set slug>/images/custom/<stl name>-<first 8 hex of its SHA-1>.<ext>
// The hash changes with the image, so a browser never shows an old copy.
//
// A picture from a set PDF always wins over a custom one.

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, extname, join, resolve } from 'node:path';
import { FILE_MAP_NAME } from './library-files.js';
import { writeFileAtomic } from './pdf-pictures.js';

export const PICTURE_EXTENSIONS = ['.jpg', '.jpeg', '.png', '.webp'];
export const MAX_PICTURE_BYTES = 10 * 1024 * 1024;
export const CUSTOM_FOLDER = 'custom';

const stemOf = (stlPath) => basename(stlPath, extname(stlPath));

// The image next to an STL file, or null when there is none.
export function sidecarFor(stlPath) {
  const base = join(dirname(stlPath), stemOf(stlPath));
  for (const extension of PICTURE_EXTENSIONS) {
    for (const spelled of [extension, extension.toUpperCase()]) {
      if (existsSync(base + spelled)) return base + spelled;
    }
  }
  return null;
}

// The file extension for an image's bytes, or null when it is not a JPEG, PNG or WebP image.
export function imageExtension(bytes) {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return '.jpg';
  if (bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return '.png';
  if (bytes.length >= 12 && bytes.toString('latin1', 0, 4) === 'RIFF' && bytes.toString('latin1', 8, 12) === 'WEBP') return '.webp';
  return null;
}

// The library path of a custom picture for the STL at `libraryStlPath`, such as
// "sets/custom/stl/tower.stl" -> "sets/custom/images/custom/tower-1a2b3c4d.jpg".
export function libraryPicturePath(libraryStlPath, bytes, extension) {
  const setFolder = dirname(dirname(libraryStlPath));
  const hash = createHash('sha1').update(bytes).digest('hex').slice(0, 8);
  const stem = stemOf(libraryStlPath).replace(/[^\w.-]+/g, '_');
  return `${setFolder}/images/${CUSTOM_FOLDER}/${stem}-${hash}${extension === '.jpeg' ? '.jpg' : extension}`;
}

// Copies the image `sidecar` into the library for the STL at `libraryStlPath`.
// Returns its library path, or null when the image is not one the page can show.
export function importPicture(library, libraryStlPath, sidecar) {
  if (statSync(sidecar).size > MAX_PICTURE_BYTES) return null;
  const bytes = readFileSync(sidecar);
  const extension = imageExtension(bytes);
  if (!extension) return null;
  const libraryPath = libraryPicturePath(libraryStlPath, bytes, extension);
  const target = join(library, libraryPath);
  if (!existsSync(target)) {
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, bytes);
  }
  return libraryPath;
}

// The custom picture for a block: the image next to its source STL, or else the
// image next to its copy in the library. Returns its library path or null.
export function customPictureFor(library, file) {
  const sidecar = sidecarFor(file.path) ?? sidecarFor(join(library, file.libraryPath));
  return sidecar ? importPicture(library, file.libraryPath, sidecar) : null;
}

// Removes custom pictures in the library that no block uses any more.
export function removeUnusedPictures(library, used) {
  const sets = join(library, 'sets');
  if (!existsSync(sets)) return;
  for (const set of readdirSync(sets)) {
    const folder = join(sets, set, 'images', CUSTOM_FOLDER);
    if (!existsSync(folder)) continue;
    for (const name of readdirSync(folder)) {
      if (!used.has(`sets/${set}/images/${CUSTOM_FOLDER}/${name}`)) rmSync(join(folder, name), { force: true });
    }
  }
}

// Where to keep the image for a block: next to its STL in the source folder
// when the library maps files there, or else next to the STL copy in the library.
export function stlPathFor(library, libraryStlPath) {
  const mapPath = join(library, FILE_MAP_NAME);
  if (existsSync(mapPath)) {
    const map = JSON.parse(readFileSync(mapPath, 'utf8'));
    const relativePath = map.files?.[libraryStlPath];
    if (relativePath) return resolve(map.source, relativePath);
  }
  return join(library, libraryStlPath);
}

// Sets, replaces or removes the custom picture of the block `id` in the catalog.
// `bytes` is the image, or null to remove the picture.
// Returns { ok: true, model } or { ok: false, status, message }.
export function setCustomPicture(library, id, bytes) {
  const catalogPath = join(library, 'catalog.json');
  const catalog = JSON.parse(readFileSync(catalogPath, 'utf8'));
  const model = catalog.models.find((entry) => entry.id === id);
  if (!model) return { ok: false, status: 404, message: 'There is no block with that id in the catalog.' };
  if (model.picture && !model.customPicture) return { ok: false, status: 409, message: 'This block has a picture from its set PDF.' };

  let extension = null;
  if (bytes) {
    if (bytes.length > MAX_PICTURE_BYTES) return { ok: false, status: 413, message: 'The picture is larger than 10 MB.' };
    extension = imageExtension(bytes);
    if (!extension) return { ok: false, status: 415, message: 'The picture must be a JPEG, PNG or WebP image.' };
  }

  const stlPath = stlPathFor(library, model.file);
  const base = join(dirname(stlPath), stemOf(stlPath));
  for (let sidecar = sidecarFor(stlPath); sidecar; sidecar = sidecarFor(stlPath)) rmSync(sidecar, { force: true });

  if (bytes) {
    // A plain write: the STL folder may be a cloud drive, and the page never reads this file.
    writeFileSync(base + extension, bytes);
    model.picture = importPicture(library, model.file, base + extension);
    model.customPicture = true;
  } else {
    model.picture = null;
    delete model.customPicture;
  }
  writeFileAtomic(catalogPath, JSON.stringify(catalog));
  return { ok: true, model: { id: model.id, picture: model.picture, customPicture: Boolean(model.customPicture) } };
}
