import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { folderPlaces, listFolders, makeFolder } from './folders.js';

let root;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'blockwright-folders-'));
  mkdirSync(join(root, 'Set 10'));
  mkdirSync(join(root, 'Set 2'));
  mkdirSync(join(root, '.hidden'));
  writeFileSync(join(root, 'a.stl'), '');
  writeFileSync(join(root, 'b.STL'), '');
  writeFileSync(join(root, 'guide.pdf'), '');
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

describe('listFolders', () => {
  it('lists subfolders in natural order, without hidden ones, and counts STL and PDF files', () => {
    const result = listFolders(root);
    expect(result).toMatchObject({ path: root, folders: ['Set 2', 'Set 10'], stlFiles: 2, pdfFiles: 1, problem: null });
    expect(result.parent).toBe(join(root, '..'));
  });

  it('starts at home for an empty path and expands ~', () => {
    expect(listFolders('', { home: root }).path).toBe(root);
    expect(listFolders('~/Set 2', { home: root }).path).toBe(join(root, 'Set 2'));
  });

  it('removes quotes from a pasted path', () => {
    expect(listFolders(`"${root}"`).path).toBe(root);
  });

  it('falls back to the nearest folder above a missing one', () => {
    const result = listFolders(join(root, 'Set 2', 'gone', 'deeper'));
    expect(result.path).toBe(join(root, 'Set 2'));
    expect(result.problem).toMatch(/is not a folder/);
  });

  it('has no parent at the root', () => {
    expect(listFolders('/').parent).toBeNull();
  });
});

describe('folderPlaces', () => {
  it('lists drive letters on Windows', () => {
    const exists = (path) => ['C:\\', 'E:\\'].includes(path);
    const places = folderPlaces({ platform: 'win32', home: 'C:\\Users\\you', exists });
    expect(places.map((place) => place.label)).toEqual(['Home', 'C:', 'E:']);
  });

  it('lists mount folders that hold something on Linux', () => {
    const exists = (path) => ['/home/you/Downloads', '/mnt', '/media'].includes(path);
    const list = (path) => (path === '/mnt' ? ['disk'] : []);
    const places = folderPlaces({ platform: 'linux', home: '/home/you', exists, list });
    expect(places.map((place) => place.path)).toEqual(['/home/you', '/home/you/Downloads', '/mnt', '/']);
  });
});

describe('makeFolder', () => {
  it('makes a folder inside another', () => {
    expect(makeFolder(root, ' Organized ')).toEqual({ path: join(root, 'Organized') });
    expect(listFolders(root).folders).toContain('Organized');
  });

  it('refuses an empty name, a path, a name that exists, and a missing parent', () => {
    expect(makeFolder(root, '  ').problem).toMatch(/Enter a name/);
    expect(makeFolder(root, 'a/b').problem).toMatch(/cannot hold/);
    expect(makeFolder(root, '..').problem).toMatch(/cannot hold/);
    expect(makeFolder(root, 'Set 2').problem).toMatch(/already exists/);
    expect(makeFolder(join(root, 'gone'), 'x').problem).toMatch(/does not exist/);
    expect(makeFolder('relative', 'x').problem).toMatch(/does not exist/);
  });
});
