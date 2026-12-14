import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { customFileName, saveCustomBlock } from './custom-blocks.js';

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

  it('uses an existing custom folder and does not replace a file unless asked', () => {
    mkdirSync(join(root, 'custom block'));
    saveCustomBlock(root, 'Crate', stl);
    expect(() => saveCustomBlock(root, 'Crate', stl)).toThrow('already a custom block');
    expect(saveCustomBlock(root, 'Crate', stl, { replace: true })).toBe('custom block/Crate.stl');
  });
});
