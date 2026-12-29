// Whole builds on a system whose own copy call always fails, as with some Dropbox
// folders on Windows (see copy-file.js).

import * as fs from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { buildLibrary } from './build-library.js';

// Names of the files that cannot be written either.
const blocked = vi.hoisted(() => new Set());

vi.mock('node:fs', async (importOriginal) => {
  const real = await importOriginal();
  const unknown = (call) => Object.assign(new Error(`UNKNOWN: unknown error, ${call}`), { code: 'UNKNOWN' });
  const mocked = {
    ...real,
    copyFileSync: () => {
      throw unknown('copyfile');
    },
    renameSync: (from, to) => {
      if ([...blocked].some((name) => to.endsWith(name))) throw unknown('rename');
      real.renameSync(from, to);
    }
  };
  return { ...mocked, default: mocked };
});

const stl = (z) => `solid t\nfacet normal 0 0 1\nouter loop\nvertex 0 0 0\nvertex 35 0 0\nvertex 0 35 ${z}\nendloop\nendfacet\nendsolid t\n`;

let root;
let options;
const onSkip = vi.fn();
const copies = join('sets', 'custom', 'stl');
const names = () => JSON.parse(fs.readFileSync(join(options.library, 'catalog.json'), 'utf8')).models.map((model) => model.name).sort();

beforeEach(() => {
  root = fs.mkdtempSync(join(tmpdir(), 'blockwright-copy-'));
  options = { source: join(root, 'stls'), library: join(root, 'library'), copy: true, stored: { files: {} }, positionsDir: join(root, 'no-positions'), onSkip };
  fs.mkdirSync(join(options.source, 'Custom Blocks'), { recursive: true });
  fs.writeFileSync(join(options.source, 'Custom Blocks', 'One.stl'), stl(10));
  fs.writeFileSync(join(options.source, 'Custom Blocks', 'Two.stl'), stl(20));
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => {
  blocked.clear();
  onSkip.mockClear();
  vi.restoreAllMocks();
  fs.rmSync(root, { recursive: true, force: true });
});

it('copies every file by reading and writing it', async () => {
  await buildLibrary(options);
  expect(onSkip).not.toHaveBeenCalled();
  expect(names()).toEqual(['One', 'Two']);
  expect(fs.readFileSync(join(options.library, copies, 'One.stl'), 'utf8')).toBe(stl(10));
});

it('skips one file that cannot be copied at all, and the next build picks it up', async () => {
  blocked.add('Two.stl');
  await buildLibrary(options);
  expect(onSkip.mock.calls).toEqual([[join('Custom Blocks', 'Two.stl'), 'UNKNOWN: unknown error, rename']]);
  expect(names()).toEqual(['One']);
  expect(fs.readdirSync(join(options.library, copies))).toEqual(['One.stl']);
  blocked.clear();
  await buildLibrary(options);
  expect(names()).toEqual(['One', 'Two']);
});

it('stops when no file can be copied, and writes no empty catalog', async () => {
  blocked.add('.stl');
  await expect(buildLibrary(options)).rejects.toThrow(/None of the STL files could be copied/);
  expect(fs.existsSync(join(options.library, 'catalog.json'))).toBe(false);
});
