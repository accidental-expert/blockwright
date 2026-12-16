import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { collectionPath, readCollection, setCollection } from './collection.js';

const catalog = {
  models: [
    { id: 'ud-001-wall', set: 'UD', number: '001', name: 'Wall', alternates: [] },
    { id: 'hg-035-obelisk', set: 'HG', number: '035', name: 'Obelisk', alternates: [{ id: 'hg2-035-obelisk', set: 'HG2', number: '035', name: 'Obelisk' }] }
  ]
};

describe('collection', () => {
  let folder;
  let path;
  const now = new Date('2026-12-16T12:00:00Z');
  beforeEach(() => {
    folder = mkdtempSync(join(tmpdir(), 'collection-'));
    path = collectionPath(folder);
  });
  afterEach(() => rmSync(folder, { recursive: true, force: true }));

  it('starts empty and saves counts with code and name', () => {
    expect(readCollection(path)).toEqual({});
    const result = setCollection(path, catalog, [{ id: 'ud-001-wall', printed: 12, painted: 8 }, { id: 'hg2-035-obelisk', printed: 1 }], { now });
    expect(result.ok).toBe(true);
    expect(readCollection(path)).toEqual({
      'hg2-035-obelisk': { code: 'HG2-035', name: 'Obelisk', printed: 1, painted: 0, updated: now.toISOString() },
      'ud-001-wall': { code: 'UD-001', name: 'Wall', printed: 12, painted: 8, updated: now.toISOString() }
    });
    expect(JSON.parse(readFileSync(path, 'utf8')).version).toBe(1);
  });

  it('adds to counts and keeps painted at or under printed', () => {
    setCollection(path, catalog, [{ id: 'ud-001-wall', printed: 4, painted: 2 }], { now });
    setCollection(path, catalog, [{ id: 'ud-001-wall', addPrinted: 3 }], { now });
    expect(readCollection(path)['ud-001-wall']).toMatchObject({ printed: 7, painted: 2 });
    // More painted raises printed.
    setCollection(path, catalog, [{ id: 'ud-001-wall', addPainted: 6 }], { now });
    expect(readCollection(path)['ud-001-wall']).toMatchObject({ printed: 8, painted: 8 });
    // Fewer printed lowers painted.
    setCollection(path, catalog, [{ id: 'ud-001-wall', printed: 5 }], { now });
    expect(readCollection(path)['ud-001-wall']).toMatchObject({ printed: 5, painted: 5 });
    // Never below 0; 0 printed leaves the file.
    setCollection(path, catalog, [{ id: 'ud-001-wall', addPrinted: -50 }], { now });
    expect(readCollection(path)).toEqual({});
  });

  it('removes an entry whose block left the catalog', () => {
    writeFileSync(path, JSON.stringify({ version: 1, blocks: { 'old-id': { code: 'UD-001', name: 'Wall', printed: 2, painted: 0 } } }));
    setCollection(path, catalog, [{ id: 'old-id', remove: true }, { id: 'ud-001-wall', printed: 2 }], { now });
    expect(Object.keys(readCollection(path))).toEqual(['ud-001-wall']);
  });

  it('replaces the whole collection', () => {
    setCollection(path, catalog, [{ id: 'ud-001-wall', printed: 4 }], { now });
    setCollection(path, catalog, [{ id: 'hg-035-obelisk', printed: 2 }], { now, replace: true });
    expect(Object.keys(readCollection(path))).toEqual(['hg-035-obelisk']);
    setCollection(path, catalog, [], { now, replace: true });
    expect(readCollection(path)).toEqual({});
  });

  it('refuses unknown blocks and bad numbers without writing', () => {
    setCollection(path, catalog, [{ id: 'ud-001-wall', printed: 4 }], { now });
    expect(setCollection(path, catalog, [{ id: 'ud-001-wall', printed: 9 }, { id: 'nope', printed: 1 }]).status).toBe(404);
    expect(setCollection(path, catalog, [{ id: 'ud-001-wall', printed: 'lots' }]).status).toBe(400);
    expect(setCollection(path, catalog, [{ id: 'ud-001-wall' }]).status).toBe(400);
    expect(setCollection(path, catalog, []).status).toBe(400);
    expect(readCollection(path)['ud-001-wall'].printed).toBe(4);
  });

  it('cleans a hand-edited file and refuses a broken one', () => {
    writeFileSync(path, JSON.stringify({ blocks: { a: { printed: '3', painted: 9 }, b: { printed: 0 } } }));
    expect(readCollection(path)).toEqual({ a: { code: '', name: '', printed: 3, painted: 3, updated: '' } });
    writeFileSync(path, '{ broken');
    expect(() => readCollection(path)).toThrow();
  });
});
