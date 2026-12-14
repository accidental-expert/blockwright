import { describe, expect, it } from 'vitest';
import { findProblems, geometryHash } from './catalog-check.js';

// A binary STL with the given triangles (each 9 numbers) and header text.
function stl(triangles, header = '') {
  const buffer = Buffer.alloc(84 + triangles.length * 50);
  buffer.write(header, 0, 'latin1');
  buffer.writeUInt32LE(triangles.length, 80);
  triangles.forEach((points, i) => points.forEach((value, j) => buffer.writeFloatLE(value, 84 + i * 50 + 12 + j * 4)));
  return buffer;
}

const block = (overrides) => ({ id: 'x', set: 'UD', number: '001', name: 'Wall', file: 'a.stl', size: [35, 35, 49.6], footprint: '1x1', height: 'medium', picture: 'p.jpg', purposes: ['wall'], alternates: [], ...overrides });

describe('geometryHash', () => {
  const triangle = [0, 0, 0, 1, 0, 0, 0, 1, 0];
  it('ignores the header and normals', () => {
    const a = stl([triangle], 'exported by one program');
    const b = stl([triangle], 'another header');
    b.writeFloatLE(1, 84);
    expect(geometryHash(a)).toBe(geometryHash(b));
  });
  it('tells different models apart', () => {
    expect(geometryHash(stl([triangle]))).not.toBe(geometryHash(stl([[0, 0, 0, 2, 0, 0, 0, 1, 0]])));
  });
  it('reads ASCII files', () => {
    const ascii = Buffer.from('solid x\nfacet normal 0 0 1\nouter loop\nvertex 0 0 0\nvertex 1 0 0\nvertex 0 1 0\nendloop\nendfacet\nendsolid x\n');
    expect(geometryHash(ascii)).toBe(geometryHash(stl([triangle])));
  });
});

describe('findProblems', () => {
  const check = (catalog, geometry) => Object.fromEntries(findProblems(catalog, geometry).map((c) => [c.id, c.items]));

  it('finds different blocks with the same model', () => {
    const catalog = { models: [block({ id: 'a', number: '087', file: 'a.stl' }), block({ id: 'b', number: '090', file: 'b.stl' }), block({ id: 'c', number: '091', file: 'c.stl' })] };
    const items = check(catalog, new Map([['a.stl', 'h1'], ['b.stl', 'h1'], ['c.stl', 'h2']]))['same-model'];
    expect(items).toHaveLength(1);
    expect(items[0].blocks.map((b) => b.code)).toEqual(['UD-087', 'UD-090']);
  });

  it('lists files known to be published with the same model apart', () => {
    const catalog = { models: [block({ id: 'a', set: 'CS', number: '061', file: 'a.stl' }), block({ id: 'b', set: 'CS', number: '062', file: 'b.stl' })] };
    const items = check(catalog, new Map([['a.stl', 'h1'], ['b.stl', 'h1']]));
    expect(items['same-model']).toEqual([]);
    expect(items.known[0].blocks.map((b) => b.code)).toEqual(['CS-061', 'CS-062']);
  });

  it('checks a size in the name against the footprint', () => {
    const catalog = { models: [block({ name: 'Level Grid 2X3', footprint: '2x3' }), block({ id: 'b', name: 'Level Grid 3X3', footprint: '2x3' })] };
    expect(check(catalog)['size-in-name'].map((item) => item.blocks[0].id)).toEqual(['b']);
  });

  it('flags a Tall block no taller than its short one', () => {
    const catalog = { models: [block({ id: 's', name: 'Bed', size: [35, 35, 86] }), block({ id: 't', name: 'Tall Bed', size: [35, 35, 86.5] }), block({ id: 'w', name: 'Wall' }), block({ id: 'tw', name: 'Tall Wall', size: [35, 35, 89] })] };
    expect(check(catalog)['tall-in-name'].map((item) => item.blocks[0].id)).toEqual(['t']);
  });

  it('skips findings checked by hand', () => {
    const catalog = { models: [block({ id: 's', set: 'MT1', number: '067', name: 'Skull Fireplace', size: [35, 35, 90.7] }), block({ id: 't', set: 'MT1', number: '100', name: 'Tall Skull Fireplace', size: [35, 35, 90.7] })] };
    expect(check(catalog)['tall-in-name']).toEqual([]);
  });

  it('lists blocks with no picture and no category', () => {
    const catalog = { models: [block({ id: 'a', picture: null }), block({ id: 'b', purposes: ['other'] })] };
    const items = check(catalog);
    expect(items['no-picture'].map((item) => item.blocks[0].id)).toEqual(['a']);
    expect(items.other.map((item) => item.blocks[0].id)).toEqual(['b']);
  });
});
