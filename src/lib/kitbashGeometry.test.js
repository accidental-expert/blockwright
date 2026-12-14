import { beforeAll, describe, expect, it } from 'vitest';
import { BASE_TOP_Z, CELL_SIZE } from './blockDimensions.js';
import { SINK_MM, alignedBlock, blockPlacement, buildKitbash, footprintHull, hullOverhang, overhang, partShape, placedPart, plainBaseSoup, restingHeight, sizeOf, surfaceHeight } from './kitbashGeometry.js';
import { loadWasm, plainBox, syntheticBlock } from './mergeFixtures.js';
import { toManifold } from './mergeGeometry.js';

// A closed box from (0,0,0) to (w,d,h), as a triangle soup.
function box(w, d, h) {
  const p = [[0, 0, 0], [w, 0, 0], [w, d, 0], [0, d, 0], [0, 0, h], [w, 0, h], [w, d, h], [0, d, h]];
  const faces = [[0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7], [0, 1, 5], [0, 5, 4], [1, 2, 6], [1, 6, 5], [2, 3, 7], [2, 7, 6], [3, 0, 4], [3, 4, 7]];
  return new Float32Array(faces.flatMap((face) => face.flatMap((i) => p[i])));
}

let wasm;
let ground;
beforeAll(async () => {
  wasm = await loadWasm();
  ground = await syntheticBlock();
});

describe('partShape', () => {
  it('centres the part and stands it on z = 0', () => {
    const shape = partShape(box(10, 20, 30).map((v, i) => v + [100, 50, 7][i % 3]));
    const size = sizeOf(shape);
    expect(size).toEqual({ x: 10, y: 20, z: 30 });
    const xs = shape.filter((_, i) => i % 3 === 0);
    const zs = shape.filter((_, i) => i % 3 === 2);
    expect(Math.min(...xs)).toBeCloseTo(-5);
    expect(Math.min(...zs)).toBeCloseTo(0);
  });

  it('scales and tips a part lying down', () => {
    const tipped = partShape(box(10, 20, 30), { scale: 2, tipX: 1 });
    const size = sizeOf(tipped);
    expect(size.x).toBeCloseTo(20);
    expect(size.y).toBeCloseTo(60);
    expect(size.z).toBeCloseTo(40);
  });
});

describe('placedPart and overhang', () => {
  it('turns and moves a part, and measures how far it sticks out', () => {
    const shape = partShape(box(10, 40, 5));
    const placed = placedPart(shape, { turn: 90, x: 0, y: 0, z: 12 });
    const size = sizeOf(placed);
    expect(size.x).toBeCloseTo(40);
    expect(overhang({ kind: 'plain', cols: 1, rows: 1, top: 16 }, placed)).toBeCloseTo(20 - CELL_SIZE / 2);
    expect(overhang({ kind: "plain", cols: 2, rows: 1, top: 16 }, placed)).toBe(0);
  });
});

describe('surfaceHeight', () => {
  it('gives the plain base top, and nothing off the base', () => {
    const base = { kind: 'plain', cols: 1, rows: 1, top: 16 };
    expect(surfaceHeight(base, null, 0, 0)).toBe(16);
    expect(surfaceHeight(base, null, 30, 0)).toBeNull();
  });

  it('finds the top of a catalog block under a point', () => {
    const aligned = alignedBlock(ground);
    const height = surfaceHeight({ kind: 'block' }, aligned, 0, 0);
    expect(height).toBeGreaterThan(BASE_TOP_Z);
    expect(height).toBeCloseTo(Math.max(...aligned.filter((_, i) => i % 3 === 2)), 1);
  });
});

describe('buildKitbash', () => {
  it('joins a closed part to a plain base as one solid', () => {
    const base = { kind: 'plain', cols: 1, rows: 1, top: 16 };
    const result = buildKitbash(wasm, base, [{ label: 'crate', triangles: box(10, 10, 10), scale: 1, tipX: 0, tipY: 0, turn: 30, x: 0, y: 0, z: 16 - 0.4 }]);
    expect(result.joined).toEqual(['crate']);
    expect(result.loose).toEqual([]);
    const solid = toManifold(wasm, result.triangles, 'result');
    expect(solid.decompose().length).toBe(1);
    expect(sizeOf(result.triangles).z).toBeCloseTo(16 - 0.4 + 10, 1);
    solid.delete();
  });

  it('adds a part that is not a closed solid without joining it', () => {
    const open = box(10, 10, 10).slice(0, 9 * 11); // one face missing
    const result = buildKitbash(wasm, { kind: 'plain', cols: 1, rows: 1, top: 16 }, [{ label: 'open', triangles: open, scale: 1, tipX: 0, tipY: 0, turn: 0, x: 0, y: 0, z: 16 }]);
    expect(result.loose).toEqual(['open']);
    expect(result.triangles.length).toBeGreaterThan(open.length);
  });

  it('uses a catalog block as the base', () => {
    const result = buildKitbash(wasm, { kind: 'block', triangles: ground, turns: 1 }, [{ label: 'crate', triangles: box(8, 8, 8), scale: 1, tipX: 0, tipY: 0, turn: 0, x: 0, y: 0, z: 15 }]);
    expect(result.joined).toEqual(['crate']);
    const size = sizeOf(result.triangles);
    expect(size.x).toBeCloseTo(CELL_SIZE, 0);
  });
});

describe('plainBaseSoup and restingHeight', () => {
  it('draws the plain base as a closed solid up to its top', async () => {
    const { BASE_PROFILE } = await import('./blockDimensions.js');
    const soup = plainBaseSoup({ cols: 2, rows: 1, top: 20 }, BASE_PROFILE);
    const size = sizeOf(soup);
    expect(size).toEqual({ x: 70, y: 35, z: 20 });
    const solid = toManifold(wasm, soup, 'base');
    expect(solid.volume()).toBeGreaterThan(70 * 35 * 9);
    solid.delete();
  });

  it('draws a plug under each square for the classic grid, one plug for the XL grid', async () => {
    const { BASE_PROFILE } = await import('./blockDimensions.js');
    const lowest = (soup) => {
      const xs = [];
      for (let i = 0; i < soup.length; i += 3) if (soup[i + 2] === 0) xs.push(soup[i]);
      return [Math.min(...xs), Math.max(...xs), new Set(xs.map((x) => x.toFixed(2))).size];
    };
    // Classic: two plugs, so four different x values at the bottom; XL: one plug, two.
    expect(lowest(plainBaseSoup({ cols: 2, rows: 1, top: 20, plug: 'cells' }, BASE_PROFILE))[2]).toBe(4);
    expect(lowest(plainBaseSoup({ cols: 2, rows: 1, top: 20, plug: 'xl' }, BASE_PROFILE))[2]).toBe(2);
  });

  it('builds the XL plug as one plug under the whole base', () => {
    const cells = buildKitbash(wasm, { kind: 'plain', cols: 2, rows: 1, top: 16, plug: 'cells' }, []);
    const xl = buildKitbash(wasm, { kind: 'plain', cols: 2, rows: 1, top: 16, plug: 'xl' }, []);
    const volume = (t) => {
      const solid = toManifold(wasm, t, 'v');
      const v = solid.volume();
      solid.delete();
      return v;
    };
    // The XL plug fills the gap between the two classic plugs.
    expect(volume(xl.triangles)).toBeGreaterThan(volume(cells.triangles) + 50);
  });

  it('sets a part on the plain base, sunk in a little', () => {
    const base = { kind: 'plain', cols: 1, rows: 1, top: 16 };
    const rest = restingHeight(base, null, partShape(box(10, 10, 10)), { x: 0, y: 0 });
    expect(rest).toEqual({ z: 16 - SINK_MM, touches: true });
    expect(restingHeight(base, null, partShape(box(10, 10, 10)), { x: 100, y: 0 }).touches).toBe(false);
  });
});

describe('footprintHull and hullOverhang', () => {
  it('matches the overhang of the whole mesh', () => {
    const shape = partShape(box(10, 40, 5));
    const hull = footprintHull(shape);
    expect(hull.length).toBe(8);
    const place = { turn: 30, x: 5, y: -3, z: 0 };
    expect(hullOverhang({ kind: 'plain', cols: 1, rows: 1 }, hull, place)).toBeCloseTo(overhang({ kind: 'plain', cols: 1, rows: 1 }, placedPart(shape, place)), 4);
  });
});

describe('blockPlacement', () => {
  it('stands a block at its grid height and cuts its plug off', async () => {
    const wall = await syntheticBlock({ plugExtension: 6.75 });
    const place = blockPlacement(wall);
    expect(place.trimBelow).toBe(BASE_TOP_Z);
    expect(place.z).toBeCloseTo(-6.75, 1);
    const result = buildKitbash(wasm, { kind: 'plain', cols: 1, rows: 1, top: 18.5 }, [{ label: 'wall', triangles: wall, scale: 1, tipX: 0, tipY: 0, turn: 0, ...place }]);
    const zs = result.triangles.filter((_, i) => i % 3 === 2);
    // Nothing below the base's own bottom.
    expect(Math.min(...zs)).toBeGreaterThan(-0.01);
  });

  it('is null for a mesh without a plug', () => {
    expect(blockPlacement(box(10, 10, 10))).toBeNull();
  });
});
