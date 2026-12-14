import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createSidecarFinder, customPictureFor, imageExtension, libraryPicturePath, removeUnusedPictures, setCustomPicture, sidecarFor, stlPathFor } from './custom-pictures.js';

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 9, 9]);
const WEBP = Buffer.concat([Buffer.from('RIFF'), Buffer.from([0, 0, 0, 0]), Buffer.from('WEBPVP8 ')]);

let root;
let source;
let library;

// A library built without copies: files.json maps library paths to the source folder.
function makeLibrary(models) {
  writeFileSync(join(library, 'files.json'), JSON.stringify({ source, files: { 'sets/custom/stl/tower.stl': 'Custom Blocks/tower.stl', 'sets/ud/stl/UD-001-Wall.stl': 'UD/UD-001-Wall.stl' } }));
  writeFileSync(join(library, 'catalog.json'), JSON.stringify({ models }));
}
const catalogModel = (id) => JSON.parse(readFileSync(join(library, 'catalog.json'), 'utf8')).models.find((model) => model.id === id);

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'blockwright-pictures-'));
  source = join(root, 'stls');
  library = join(root, 'library');
  mkdirSync(join(source, 'Custom Blocks'), { recursive: true });
  mkdirSync(join(source, 'UD'), { recursive: true });
  mkdirSync(library);
  writeFileSync(join(source, 'Custom Blocks', 'tower.stl'), 'solid');
  writeFileSync(join(source, 'UD', 'UD-001-Wall.stl'), 'solid');
  makeLibrary([
    { id: 'tower', file: 'sets/custom/stl/tower.stl', picture: null },
    { id: 'ud-001-wall', file: 'sets/ud/stl/UD-001-Wall.stl', picture: 'sets/ud/images/001.jpg' }
  ]);
});

afterEach(() => rmSync(root, { recursive: true, force: true }));

describe('imageExtension', () => {
  it('knows JPEG, PNG and WebP by their bytes, and nothing else', () => {
    expect(imageExtension(JPEG)).toBe('.jpg');
    expect(imageExtension(PNG)).toBe('.png');
    expect(imageExtension(WEBP)).toBe('.webp');
    expect(imageExtension(Buffer.from('<svg></svg>'))).toBeNull();
    expect(imageExtension(Buffer.alloc(0))).toBeNull();
  });
});

describe('sidecarFor and libraryPicturePath', () => {
  it('finds the image with the STL name in any spelling of a known extension', () => {
    const stl = join(source, 'Custom Blocks', 'tower.stl');
    expect(sidecarFor(stl)).toBeNull();
    writeFileSync(join(source, 'Custom Blocks', 'tower.PNG'), PNG);
    // Windows file names ignore case, so there the lower-case spelling is found first; it opens the same file.
    expect(sidecarFor(stl)?.toLowerCase()).toBe(join(source, 'Custom Blocks', 'tower.PNG').toLowerCase());
  });

  it('names the library copy after the STL and the image hash, in the set images folder', () => {
    const path = libraryPicturePath('sets/custom/stl/My Wall #1.stl', JPEG, '.jpeg');
    expect(path).toMatch(/^sets\/custom\/images\/custom\/My_Wall_1-[0-9a-f]{8}\.jpg$/);
    expect(libraryPicturePath('sets/custom/stl/My Wall #1.stl', PNG, '.png')).not.toBe(path.replace('.jpg', '.png'));
  });

  it('finds the STL in the source folder through files.json, or else in the library', () => {
    expect(stlPathFor(library, 'sets/custom/stl/tower.stl')).toBe(join(source, 'Custom Blocks', 'tower.stl'));
    expect(stlPathFor(library, 'sets/other/stl/x.stl')).toBe(join(library, 'sets/other/stl/x.stl'));
  });
});

describe('customPictureFor', () => {
  it('copies the image next to the source STL into the library', () => {
    writeFileSync(join(source, 'Custom Blocks', 'tower.jpg'), JPEG);
    const file = { path: join(source, 'Custom Blocks', 'tower.stl'), libraryPath: 'sets/custom/stl/tower.stl' };
    const picture = customPictureFor(library, file);
    expect(picture).toMatch(/^sets\/custom\/images\/custom\/tower-[0-9a-f]{8}\.jpg$/);
    expect(readFileSync(join(library, picture))).toEqual(JPEG);
  });

  it('ignores a file that is not an image', () => {
    writeFileSync(join(source, 'Custom Blocks', 'tower.jpg'), 'not an image');
    expect(customPictureFor(library, { path: join(source, 'Custom Blocks', 'tower.stl'), libraryPath: 'sets/custom/stl/tower.stl' })).toBeNull();
  });
});

describe('setCustomPicture', () => {
  it('saves the image next to the STL, copies it into the library and updates the catalog', () => {
    const result = setCustomPicture(library, 'tower', PNG);
    expect(result.ok).toBe(true);
    expect(readFileSync(join(source, 'Custom Blocks', 'tower.png'))).toEqual(PNG);
    const model = catalogModel('tower');
    expect(model.customPicture).toBe(true);
    expect(model.picture).toBe(result.model.picture);
    expect(existsSync(join(library, model.picture))).toBe(true);
  });

  it('replaces an image of another type, and removes it', () => {
    setCustomPicture(library, 'tower', PNG);
    setCustomPicture(library, 'tower', JPEG);
    expect(readdirSync(join(source, 'Custom Blocks')).sort()).toEqual(['tower.jpg', 'tower.stl']);
    expect(setCustomPicture(library, 'tower', null).ok).toBe(true);
    expect(readdirSync(join(source, 'Custom Blocks'))).toEqual(['tower.stl']);
    expect(catalogModel('tower').picture).toBeNull();
    expect(catalogModel('tower').customPicture).toBeUndefined();
  });

  it('replaces a PDF picture, and brings it back when the custom one is removed', () => {
    const set = setCustomPicture(library, 'ud-001-wall', JPEG);
    expect(set.model).toMatchObject({ customPicture: true, pdfPicture: 'sets/ud/images/001.jpg' });
    expect(existsSync(join(source, 'UD', 'UD-001-Wall.jpg'))).toBe(true);
    setCustomPicture(library, 'ud-001-wall', PNG);
    expect(catalogModel('ud-001-wall').pdfPicture).toBe('sets/ud/images/001.jpg');
    const removed = setCustomPicture(library, 'ud-001-wall', null);
    expect(removed.model).toMatchObject({ picture: 'sets/ud/images/001.jpg', customPicture: false, pdfPicture: null });
    expect(catalogModel('ud-001-wall').pdfPicture).toBeUndefined();
  });

  it('refuses an unknown block and a file that is not an image', () => {
    expect(setCustomPicture(library, 'nope', JPEG)).toMatchObject({ ok: false, status: 404 });
    expect(setCustomPicture(library, 'tower', Buffer.from('GIF89a'))).toMatchObject({ ok: false, status: 415 });
  });

  it('finds images next to STLs in any letter case, reading each folder once', () => {
    writeFileSync(join(source, 'Custom Blocks', 'tower.WEBP'), WEBP);
    const find = createSidecarFinder();
    expect(find(join(source, 'Custom Blocks', 'tower.stl'))).toBe(join(source, 'Custom Blocks', 'tower.WEBP'));
    expect(find(join(source, 'UD', 'UD-001-Wall.stl'))).toBeNull();
    expect(find(join(source, 'Nowhere', 'x.stl'))).toBeNull();
  });
});

describe('removeUnusedPictures', () => {
  it('removes custom pictures no block uses, and leaves other pictures alone', () => {
    const folder = join(library, 'sets/custom/images/custom');
    mkdirSync(folder, { recursive: true });
    mkdirSync(join(library, 'sets/ud/images'), { recursive: true });
    writeFileSync(join(folder, 'tower-aaaaaaaa.jpg'), JPEG);
    writeFileSync(join(folder, 'tower-bbbbbbbb.jpg'), JPEG);
    writeFileSync(join(library, 'sets/ud/images/001.jpg'), JPEG);
    removeUnusedPictures(library, new Set(['sets/custom/images/custom/tower-bbbbbbbb.jpg']));
    expect(readdirSync(folder)).toEqual(['tower-bbbbbbbb.jpg']);
    expect(existsSync(join(library, 'sets/ud/images/001.jpg'))).toBe(true);
  });
});
