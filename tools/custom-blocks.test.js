import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { customFileName, deleteCustomBlock, saveCustomBlock } from './custom-blocks.js';
import { FILE_MAP_NAME } from './library-files.js';

let root;
beforeEach(() => (root = mkdtempSync(join(tmpdir(), 'custom-blocks-'))));
afterEach(() => rmSync(root, { recursive: true, force: true }));
const stl = new Uint8Array(84 + 50);

describe('customFileName', () => {
  it('keeps the name readable and safe', () => {
    expect(customFileName(' Crate on ground.stl ')).toBe('Crate on ground.stl');
    expect(customFileName('../a/b:c')).toBe('a b c.stl');
    expect(() => customFileName('  ')).toThrow('Give the block a name.');
  });
});

describe('saveCustomBlock', () => {
  it('makes the Custom Blocks folder and writes the file', () => {
    expect(saveCustomBlock(root, 'Crate', stl)).toBe('Custom Blocks/Crate.stl');
    expect(readFileSync(join(root, 'Custom Blocks', 'Crate.stl')).length).toBe(stl.length);
  });

  it('writes the categories to a note next to the block, keeping its notes', () => {
    saveCustomBlock(root, 'Clock', stl, { categories: ['furniture'] });
    expect(readFileSync(join(root, 'Custom Blocks', 'Clock.md'), 'utf8')).toBe('---\ncategories: furniture\n---\n');
    writeFileSync(join(root, 'Custom Blocks', 'Clock.md'), 'Paint it brass.\n');
    saveCustomBlock(root, 'Clock', stl, { replace: true, categories: ['furniture', 'decor'] });
    expect(readFileSync(join(root, 'Custom Blocks', 'Clock.md'), 'utf8')).toBe('---\ncategories: furniture, decor\n---\nPaint it brass.\n');
  });

  it('uses an existing custom folder and does not replace a file unless asked', () => {
    mkdirSync(join(root, 'custom block'));
    saveCustomBlock(root, 'Crate', stl);
    expect(() => saveCustomBlock(root, 'Crate', stl)).toThrow('already a custom block');
    expect(saveCustomBlock(root, 'Crate', stl, { replace: true })).toBe('custom block/Crate.stl');
  });
});

describe('deleteCustomBlock', () => {
  // An STL folder with one custom block (and its notes and picture) and one set block, and a library that copied them.
  function setUp() {
    const source = join(root, 'stls');
    const library = join(root, 'library');
    mkdirSync(join(source, 'Custom Blocks'), { recursive: true });
    mkdirSync(join(source, 'UD'), { recursive: true });
    for (const name of ['Crate.stl', 'Crate.md', 'crate.webp', 'Crates.stl']) writeFileSync(join(source, 'Custom Blocks', name), 'x');
    writeFileSync(join(source, 'UD', 'UD-001-Wall.stl'), 'x');
    mkdirSync(join(library, 'sets', 'custom', 'stl'), { recursive: true });
    writeFileSync(join(library, 'sets', 'custom', 'stl', 'Crate.stl'), 'x');
    const models = [
      { id: 'custom-crate', set: 'CUSTOM', file: 'sets/custom/stl/Crate.stl' },
      { id: 'ud-001-wall', set: 'UD', file: 'sets/ud/stl/UD-001-Wall.stl' }
    ];
    writeFileSync(join(library, 'catalog.json'), JSON.stringify({ models }));
    writeFileSync(join(library, FILE_MAP_NAME), JSON.stringify({ source, files: { 'sets/custom/stl/Crate.stl': 'Custom Blocks/Crate.stl', 'sets/ud/stl/UD-001-Wall.stl': 'UD/UD-001-Wall.stl' } }));
    const trashed = [];
    const trash = async (path) => {
      trashed.push(path);
      rmSync(path);
      return { ok: true };
    };
    return { source, library, trashed, trash };
  }

  it('moves the STL, its notes and picture to the trash and removes the library copy', async () => {
    const { source, library, trashed, trash } = setUp();
    const moved = await deleteCustomBlock({ library, stlFolder: source, id: 'custom-crate', trash });
    expect(moved.map((path) => path.split('/').pop()).sort()).toEqual(['Crate.md', 'Crate.stl', 'crate.webp']);
    expect(trashed).toEqual(moved);
    expect(existsSync(join(source, 'Custom Blocks', 'Crates.stl'))).toBe(true);
    expect(existsSync(join(library, 'sets', 'custom', 'stl', 'Crate.stl'))).toBe(false);
  });

  it('finds the source in a library with copies (no file map), by name or by bytes', async () => {
    const { source, library, trashed, trash } = setUp();
    rmSync(join(library, FILE_MAP_NAME));
    writeFileSync(join(source, 'Custom Blocks', 'Tower.stl'), 'tower');
    writeFileSync(join(library, 'sets', 'custom', 'stl', 'Tower (older version).stl'), 'tower');
    writeFileSync(join(library, 'sets', 'custom', 'stl', 'Tower (older version).webp'), 'picture saved by the app');
    const catalog = JSON.parse(readFileSync(join(library, 'catalog.json'), 'utf8'));
    catalog.models.push({ id: 'custom-tower', set: 'CUSTOM', file: 'sets/custom/stl/Tower (older version).stl', bytes: 5 });
    catalog.models[0].bytes = 1;
    writeFileSync(join(library, 'catalog.json'), JSON.stringify(catalog));
    await deleteCustomBlock({ library, stlFolder: source, id: 'custom-crate', trash });
    await deleteCustomBlock({ library, stlFolder: source, id: 'custom-tower', trash });
    expect(trashed.map((path) => path.split('/').pop()).sort()).toEqual(['Crate.md', 'Crate.stl', 'Tower (older version).webp', 'Tower.stl', 'crate.webp']);
    expect(existsSync(join(library, 'sets', 'custom', 'stl', 'Crate.stl'))).toBe(false);
  });

  it('refuses blocks that are not custom', async () => {
    const { source, library, trash } = setUp();
    await expect(deleteCustomBlock({ library, stlFolder: source, id: 'ud-001-wall', trash })).rejects.toThrow('Only custom blocks');
    expect(existsSync(join(source, 'UD', 'UD-001-Wall.stl'))).toBe(true);
  });
});
