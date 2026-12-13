import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cloudDrive, folderPlaces, folderSize, freeSpace, listFolders, makeFolder } from './folders.js';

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

describe('folderSize', () => {
  it('adds up the STL and PDF files in all subfolders', () => {
    writeFileSync(join(root, 'Set 2', 'c.stl'), '12345');
    writeFileSync(join(root, '.hidden', 'd.stl'), '123');
    expect(folderSize(root, { mounts: () => [] })).toEqual({ stlFiles: 3, pdfFiles: 1, bytes: 5, cloud: null });
  });

  it('refuses a folder that does not exist', () => {
    expect(folderSize(join(root, 'gone')).problem).toMatch(/Choose an existing/);
  });
});

describe('cloudDrive', () => {
  it('knows cloud folders by name', () => {
    expect(cloudDrive('/home/you/pCloudDrive/STLs')).toBe('pCloudDrive');
    expect(cloudDrive('C:\\Users\\you\\OneDrive - Work\\STLs', { platform: 'win32' })).toBe('OneDrive - Work');
    expect(cloudDrive('/home/you/Downloads', { platform: 'darwin' })).toBeNull();
  });

  it('knows network and FUSE mounts on Linux, but not local ones', () => {
    const mounts = () => [
      { point: '/', type: 'btrfs' },
      { point: '/mnt/nas', type: 'cifs' },
      { point: '/mnt/cloud', type: 'fuse' },
      { point: '/mnt/cloud/local', type: 'ext4' }
    ];
    expect(cloudDrive('/mnt/nas/STLs', { platform: 'linux', mounts })).toBe('a network or cloud drive');
    expect(cloudDrive('/mnt/cloud/x', { platform: 'linux', mounts })).toBe('a network or cloud drive');
    expect(cloudDrive('/mnt/cloud/local/x', { platform: 'linux', mounts })).toBeNull();
    expect(cloudDrive('/mnt/nasty', { platform: 'linux', mounts })).toBeNull();
  });
});

describe('freeSpace', () => {
  it('reads the free space of a folder, or of its nearest existing folder', () => {
    expect(freeSpace(root)).toBeGreaterThan(0);
    expect(freeSpace(join(root, 'not', 'yet'))).toBe(freeSpace(root));
  });
});
