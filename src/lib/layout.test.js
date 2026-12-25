import { describe, expect, it, vi } from 'vitest';
import {
  addTile,
  asNewLayout,
  buildList,
  codeIndex,
  emptyLayout,
  layoutBounds,
  layoutCodeFor,
  blockLabel,
  builderCodesById,
  missingCodes,
  newLayoutId,
  overlaps,
  placeTiles,
  readLayout,
  removeLevel,
  removeTile,
  stackHeights,
  tileAt,
  tileSize,
  updateTile,
  writeLayout
} from './layout.js';

const model = (overrides) => ({ id: 'x', set: 'UD', number: '001', name: 'Wall', size: [35, 35, 49.6], alternates: [], ...overrides });

const catalog = {
  alternateSets: [{ code: 'HG2', of: 'HG' }],
  models: [
    model({ id: 'ud-001', number: '001', name: 'Wall' }),
    model({ id: 'ud-094', number: '094', name: 'Level Grid 3X3', size: [105, 105, 25.1] }),
    model({ id: 'ud-102', number: '102', name: 'Stair Without Bones' }),
    model({ id: 'ud-098', number: '098', name: 'Border Straight Line', size: [116.7, 16.5, 13.7] }),
    model({ id: 'ud-109', number: '109', name: 'Prison Cell Door 2' }),
    model({ id: 'grid', set: 'BASE', number: null, name: 'Grid 3X3', size: [105, 105, 13.8] }),
    model({ id: 'key', set: 'BASE', number: null, name: 'Key', size: [29.5, 29.5, 24.7], aliases: ['UD-108'] }),
    model({ id: 'lc-grid', set: 'LC', number: null, name: 'Level Grid 1X3', size: [35, 105, 25.1] }),
    model({ id: 'hg-001', set: 'HG', number: '001', name: 'Ground 1', size: [35, 35, 18] }),
    model({
      id: 'hg-035',
      set: 'HG',
      number: '035',
      name: 'Obelisk',
      alternates: [{ id: 'hg2-035', set: 'HG2', number: '035', name: 'Obelisk', size: [35, 35, 80], label: 'Non-denominational' }]
    }),
    model({ id: 'long', set: 'UD', number: '050', name: 'Long Wall', size: [70, 35, 49.6] })
  ]
};

describe('codeIndex', () => {
  const index = codeIndex(catalog);

  it('finds blocks by file code, alias, alternate set code and level grid size', () => {
    expect(index.get('UD-001').id).toBe('ud-001');
    expect(index.get('UD-108').id).toBe('key');
    expect(index.get('HG2-035').id).toBe('hg2-035');
    expect(index.get('HG2-001').id).toBe('hg-001');
    expect(index.get('LC-913').id).toBe('lc-grid');
  });

  it('uses builder codes over file codes', () => {
    expect(index.get('BB-001').id).toBe('grid');
    expect(index.get('BB-003').id).toBe('key');
    expect(index.get('UD-094').id).toBe('ud-102');
    expect(index.get('UD-933').id).toBe('ud-094');
  });

  it('reads BB-004, the XL Basic Grid of the builder, as XL Lock Grid', () => {
    const xl = codeIndex({ models: [model({ id: 'xl-grid', set: 'BASE', number: null, name: 'XL Lock Grid' })] });
    expect(xl.get('BB-004').id).toBe('xl-grid');
    expect(xl.get('BASE:XL Lock Grid').id).toBe('xl-grid');
    expect(layoutCodeFor(xl.get('BB-004'), xl)).toBe('BB-004');
  });

  it('finds custom blocks by their file name, also after a rename', () => {
    const renamed = codeIndex({ models: [model({ id: 'custom-tower', set: 'CUSTOM', number: null, name: 'Wizard Tower', fileTitle: 'tower' })] });
    expect(renamed.get('CUSTOM:tower').id).toBe('custom-tower');
    expect(layoutCodeFor(renamed.get('CUSTOM:tower'), renamed)).toBe('CUSTOM:tower');
  });

  it('gives back the code a layout should use', () => {
    expect(layoutCodeFor(index.get('UD-001'), index)).toBe('UD-001');
    expect(layoutCodeFor(index.get('BB-001'), index)).toBe('BB-001');
    expect(layoutCodeFor(index.get('UD-094'), index)).toBe('UD-094');
    expect(layoutCodeFor(index.get('HG2-035'), index)).toBe('HG2-035');
  });

  it('names a block whose file code the builder uses for another block', () => {
    expect(index.get('UD-098').id).toBe('ud-109');
    const border = index.get('UD:Border Straight Line');
    expect(border.id).toBe('ud-098');
    expect(layoutCodeFor(border, index)).toBe('UD:Border Straight Line');
    expect(layoutCodeFor(index.get('UD-109'), index)).toBe('UD-098');
  });
});

describe('blockLabel', () => {
  const index = codeIndex(catalog);
  const byId = builderCodesById(index);
  it('labels blocks with the builder code and the file code when they differ', () => {
    expect(blockLabel(index.get('UD-001'), byId)).toEqual({ code: 'UD-001', file: null });
    expect(blockLabel(index.get('UD-109'), byId)).toEqual({ code: 'UD-098', file: 'UD-109' });
    expect(blockLabel(index.get('UD-933'), byId)).toEqual({ code: 'UD-933', file: 'UD-094' });
    expect(blockLabel(index.get('BB-001'), byId)).toEqual({ code: 'BB-001', file: null });
  });
  it('gives no code to a block whose file code means another block', () => {
    expect(blockLabel(index.get('UD:Border Straight Line'), byId)).toEqual({ code: '', file: 'UD-098' });
  });
});

describe('tileSize', () => {
  it('turns the footprint with odd quarter turns', () => {
    expect(tileSize({ size: [70, 35, 10] }, 0)).toEqual([2, 1]);
    expect(tileSize({ size: [70, 35, 10] }, 1)).toEqual([1, 2]);
    expect(tileSize({ size: [116.7, 16.5, 13.7] }, 0)).toEqual([3, 1]);
  });
});

describe('readLayout and writeLayout', () => {
  it('reads a builder design and writes it back in the same format', () => {
    const layout = readLayout({
      title: ' Temple ',
      id: 'abc',
      ownerId: 'someone',
      levels: [
        { index: 1, tiles: [{ element: 'UD-001', x: 1, y: 2, orientation: 5 }, { bad: true }] },
        { index: 0, tiles: [{ element: 'BB-001', x: 0, y: 0, orientation: 0 }] }
      ]
    });
    expect(layout.title).toBe('Temple');
    expect(layout.levels.map((level) => level.index)).toEqual([0, 1]);
    expect(layout.levels[1].tiles).toEqual([{ element: 'UD-001', x: 1, y: 2, orientation: 1 }]);
    const written = writeLayout(layout);
    expect(written.ownerId).toBeUndefined();
    expect(written.levels[1].tiles[0]).toEqual({ element: 'UD-001', x: 1, y: 2, orientation: 1 });
  });

  it('keeps the id and creation date of a map through edits and saves', () => {
    const layout = readLayout({ id: 'abc', creationDate: '2026-01-02T03:04:05.000Z', title: 'Keep', levels: [{ index: 0, tiles: [] }] });
    const edited = addTile(layout, 0, { element: 'UD-001', x: 0, y: 0, orientation: 0 });
    expect(writeLayout(edited)).toMatchObject({ id: 'abc', creationDate: '2026-01-02T03:04:05.000Z' });
    expect(readLayout(writeLayout(edited)).id).toBe('abc');
  });

  it('gives a map without an id one, and a copy its own', () => {
    const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
    const layout = readLayout({ title: 'Old', levels: [] });
    expect(layout.id).toMatch(uuid);
    expect(writeLayout(layout).id).toBe(layout.id);
    expect(emptyLayout().id).not.toBe(emptyLayout().id);
    const original = readLayout({ id: 'abc', creationDate: '2020', title: 'Theirs', levels: [] });
    const copy = asNewLayout(original);
    expect(copy.id).toMatch(uuid);
    expect(copy.creationDate > '2026').toBe(true);
    expect(writeLayout(copy).creationDate).toBe(copy.creationDate);
    expect(writeLayout(layout).creationDate).toBe(layout.creationDate);
    expect(copy.title).toBe('Theirs');
    vi.stubGlobal('crypto', { getRandomValues: (bytes) => bytes.fill(255) });
    expect(newLayoutId()).toMatch(uuid);
    vi.unstubAllGlobals();
  });

  it('refuses a file that is not a layout', () => {
    expect(() => readLayout({ title: 'x' })).toThrow(/no levels/);
    expect(() => readLayout(null)).toThrow();
  });
});

describe('placing, listing and stacking', () => {
  const index = codeIndex(catalog);
  const layout = readLayout({
    levels: [
      { index: 0, tiles: [{ element: 'BB-001', x: 0, y: 0, orientation: 0 }] },
      {
        index: 1,
        tiles: [
          { element: 'UD-001', x: 0, y: 0, orientation: 0 },
          { element: 'UD-001', x: 1, y: 0, orientation: 2 },
          { element: 'UD-050', x: 0, y: 1, orientation: 1 },
          { element: 'XX-999', x: 5, y: 5, orientation: 0 }
        ]
      },
      { index: 2, tiles: [{ element: 'UD-001', x: 0, y: 0, orientation: 0 }] }
    ]
  });
  const placed = placeTiles(layout, index);

  it('finds each tile its block and cells', () => {
    expect(placed).toHaveLength(6);
    expect(placed.find((item) => item.tile.element === 'UD-050')).toMatchObject({ width: 1, height: 2 });
    expect(missingCodes(placed)).toEqual(new Map([['XX-999', 1]]));
  });

  it('counts the blocks to print', () => {
    expect(buildList(placed).map(({ version, count }) => [version.id, count])).toEqual([
      ['ud-001', 3],
      ['grid', 1],
      ['long', 1]
    ]);
  });

  it('stands blocks whose STL is still loading on the tops below them', () => {
    const heights = stackHeights(placed);
    expect(heights[0]).toBe(0);
    expect(heights[1]).toBeCloseTo(13.8);
    const third = placed.findIndex((item) => item.level === 2);
    expect(heights[third]).toBeCloseTo(13.8 + 49.6);
  });

  it('knows when a footprint would cover a tile of the same level', () => {
    expect(overlaps(placed, 1, 0, 0, 1, 1)).toBe(true);
    expect(overlaps(placed, 1, 3, 3, 1, 1)).toBe(false);
    expect(overlaps(placed, 3, 0, 0, 1, 1)).toBe(false);
    const long = placed.find((item) => item.tile.element === 'UD-050');
    expect(overlaps(placed, 1, long.x, long.y, long.width, long.height, long)).toBe(false);
    expect(overlaps(placed, 1, 1, 1, 1, 1)).toBe(false);
    expect(overlaps(placed, 1, 0, 2, 1, 1)).toBe(true);
  });

  it('finds the tile under a cell and the bounds', () => {
    expect(tileAt(placed, 1, 0, 2).tile.element).toBe('UD-050');
    expect(tileAt(placed, 1, 3, 3)).toBeNull();
    expect(layoutBounds(placed)).toEqual({ minX: 0, minY: 0, maxX: 6, maxY: 6 });
  });
});

describe('editing', () => {
  it('returns changed copies and leaves the layout alone', () => {
    const start = readLayout({ levels: [{ index: 0, tiles: [] }] });
    const added = addTile(start, 2, { element: 'UD-001', x: 0, y: 0, orientation: 0 });
    expect(start.levels).toHaveLength(1);
    expect(added.levels.map((level) => level.index)).toEqual([0, 2]);
    const turned = updateTile(added, 2, 0, { orientation: 3 });
    expect(turned.levels[1].tiles[0].orientation).toBe(3);
    expect(removeTile(turned, 2, 0).levels[1].tiles).toEqual([]);
    expect(removeLevel(removeLevel(turned, 2), 0).levels).toEqual([{ index: 0, tiles: [] }]);
  });
});

describe('drawn turns', () => {
  it('draws models a half turn from the builder orientation', async () => {
    const { drawnTurns } = await import('./layout.js');
    expect([0, 1, 2, 3].map((o) => drawnTurns(o))).toEqual([2, 3, 0, 1]);
    expect(drawnTurns(0, { set: 'MH', number: '040' })).toBe(0);
    expect(drawnTurns(1, { set: 'MH', number: '039' })).toBe(3);
  });

  it('swaps the cells of a block whose builder model lies the other way', async () => {
    const { tileSize, anchorOffset, drawnTurns } = await import('./layout.js');
    const bridge = { set: 'UD', number: '019', size: [105, 35, 45] };
    expect(tileSize(bridge, 0)).toEqual([1, 3]);
    expect(tileSize(bridge, 1)).toEqual([3, 1]);
    expect(anchorOffset(bridge, 1)).toEqual([-2, 0]);
    expect(drawnTurns(0, bridge)).toBe(3);
    expect(drawnTurns(0, { set: 'LC', number: '010', size: [35, 35, 50] })).toBe(0);
    expect(drawnTurns(0, { set: 'RR', number: '095', size: [35, 35, 50] })).toBe(3);
    expect(drawnTurns(0, { set: 'RR', number: '998', size: [70, 35, 50] })).toBe(2);
    const grid = { set: 'UD', number: '097', name: 'Level Grid 3X6', size: [210, 105, 25] };
    expect(tileSize(grid, 0)).toEqual([3, 6]);
    expect(tileSize({ ...grid, set: 'MT2', number: '936', size: [104.8, 209.6, 25] }, 0)).toEqual([3, 6]);
  });
});

describe('stacking by contact', () => {
  // Flat rectangles, two triangles each, seen from above or below; walls do not matter.
  const rect = (x0, y0, x1, y1, z) => [x0, y0, z, x1, y0, z, x1, y1, z, x0, y0, z, x1, y1, z, x0, y1, z];
  const mesh = (...parts) => {
    const triangles = new Float32Array(parts.flat());
    const min = [Infinity, Infinity, Infinity];
    const max = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < triangles.length; i += 3) for (let a = 0; a < 3; a++) {
      min[a] = Math.min(min[a], triangles[i + a]);
      max[a] = Math.max(max[a], triangles[i + a]);
    }
    return { triangles, box: { min, max } };
  };
  // A grid cell 20 mm high with a 26 mm socket whose floor is `floor` mm up.
  const socket = (floor) =>
    mesh(rect(-17.5, -17.5, 17.5, 17.5, 0), rect(-17.5, -17.5, 17.5, -13, 20), rect(-17.5, 13, 17.5, 17.5, 20), rect(-17.5, -13, -13, 13, 20), rect(13, -13, 17.5, 13, 20), rect(-13, -13, 13, 13, floor));
  // A block with a 24 mm peg 12 mm long under a body 38 mm high.
  const pegged = mesh(rect(-12, -12, 12, 12, 0), rect(-17.5, -17.5, 17.5, -12, 12), rect(-17.5, 12, 17.5, 17.5, 12), rect(-17.5, -12, -12, 12, 12), rect(12, -12, 17.5, 12, 12), rect(-17.5, -17.5, 17.5, 17.5, 50));

  const stand = async (lower) => {
    const { stackHeights, surfaceMaps } = await import('./layout.js');
    const surfaces = new Map([['lower', surfaceMaps(lower.triangles, lower.box)], ['upper', surfaceMaps(pegged.triangles, pegged.box)]]);
    const tile = (id, level) => ({ level, x: 0, y: 0, width: 1, height: 1, tile: { orientation: 0 }, version: { id, size: [35, 35, 50] } });
    return stackHeights([tile('lower', 1), tile('upper', 4)], (item) => surfaces.get(item.version.id))[1];
  };

  it('rests the body on the cell when the socket is deep enough for the peg', async () => {
    expect(await stand(socket(6))).toBeCloseTo(8);
  });

  it('rests the peg on the socket floor when the socket is shallow', async () => {
    expect(await stand(socket(10))).toBeCloseTo(10);
  });

  it('maps top and bottom surfaces on samples between whole millimetres', async () => {
    const { surfaceMaps } = await import('./layout.js');
    const { half, size, top, bottom } = surfaceMaps(pegged.triangles, pegged.box);
    // Sample (i, j) is at (i + 0.5, j + 0.5) mm from the centre.
    const at = (i, j) => (j + half) * size + (i + half);
    expect(top[at(0, 0)]).toBeCloseTo(50);
    expect(bottom[at(0, 0)]).toBeCloseTo(0);
    expect(bottom[at(11, 0)]).toBeCloseTo(0); // 11.5 mm out: still on the peg
    expect(bottom[at(12, 0)]).toBeCloseTo(12); // 12.5 mm out: under the body
  });

  it('centres a block on what it stands on, not on its box', async () => {
    const { footprintCenter } = await import('./layout.js');
    // A 35 mm block with a part sticking out 7 mm on +y above its bottom.
    const block = mesh(rect(-17.5, -17.5, 17.5, 17.5, 0), rect(-17.5, -17.5, 17.5, 24.5, 50));
    expect(footprintCenter(block.triangles, block.box)).toEqual([0, 0]);
  });
});

describe('builder anchors', () => {
  it('swings a long block clockwise around its own corner cell', async () => {
    const { anchorOffset, placeTiles, tileOrigin } = await import('./layout.js');
    const long = { id: 'm', size: [35, 70, 95] }; // 1 wide, 2 deep
    expect([0, 1, 2, 3].map((o) => anchorOffset(long, o))).toEqual([[0, 0], [-1, 0], [0, -1], [0, 0]]);
    // The Hidden Treasure: a mausoleum at (2, -5) facing 1 covers (1, -5) and (2, -5).
    const layout = { levels: [{ index: 1, tiles: [{ element: 'M', x: 2, y: -5, orientation: 1 }] }] };
    const [item] = placeTiles(layout, new Map([['M', long]]));
    expect([item.x, item.y, item.width, item.height]).toEqual([1, -5, 2, 1]);
    expect(tileOrigin(long, 1, 1, -5)).toEqual({ x: 2, y: -5 });
  });
});

describe('base cells', () => {
  it('counts only the cells an overhanging block stands on', async () => {
    const { tileSize, drawnTurns } = await import('./layout.js');
    const arch = { set: 'RR', number: '072', size: [69.8, 35.1, 103.7] };
    expect(tileSize(arch, 0)).toEqual([1, 1]);
    expect(drawnTurns(0, arch)).toBe(3); // the RR set's quarter turn applies: its base is square
    expect(tileSize({ set: 'RR', number: '162', size: [70, 104.8, 68.8] }, 0)).toEqual([3, 2]);
  });
});

describe('shared codes', () => {
  it('reads UD-055 as the Prison Cell Wall whichever comes first', async () => {
    const { codeIndex } = await import('./layout.js');
    const catalog = { models: [
      { id: 'ud-055-prison-cell-angle', set: 'UD', number: '055', name: 'Prison Cell Angle', alternates: [] },
      { id: 'ud-055-prison-cell-wall', set: 'UD', number: '055', name: 'Prison Cell Wall', alternates: [] },
    ] };
    expect(codeIndex(catalog).get('UD-055').id).toBe('ud-055-prison-cell-wall');
  });
});

describe('level names', () => {
  it('names the base, the grid and every third level above as layers', async () => {
    const { levelName } = await import('./layout.js');
    expect([0, 1, 4, 7, 10].map((i) => levelName(i))).toEqual(['Base', 'Grid', 'Layer 1', 'Layer 2', 'Layer 3']);
    expect(levelName(2)).toBe('Level 2');
    // Named by place among the layout's levels: the lowest is always the Grid.
    expect([0, 1, 4, 7, 10, 13].map((i) => levelName(i, [0, 1, 4, 13, 10, 7]))).toEqual(['Grid', 'Layer 1', 'Layer 2', 'Layer 3', 'Layer 4', 'Layer 5']);
    expect(levelName(4, [1, 4])).toBe('Layer 1');
  });

  it('adds the next layer up', async () => {
    const { nextLevel } = await import('./layout.js');
    expect([0, 1, 2, 3, 4, 7].map(nextLevel)).toEqual([1, 4, 4, 4, 7, 10]);
  });
});

describe('open risers', () => {
  it('gives a 3x3 level ring rim strips round its middle cells, but not a grid or a level with a hole', async () => {
    const { isOpenRiser, blockSurface } = await import('./layout.js');
    expect(isOpenRiser({ name: 'High Light Level', size: [105, 105, 82.8] })).toBe(true);
    expect(isOpenRiser({ name: 'Level Grid 3X3', size: [105, 105, 13] })).toBe(false);
    expect(isOpenRiser({ name: 'Medium Level Hole', size: [105, 105, 57.7] })).toBe(false);
    expect(isOpenRiser({ name: 'Level', size: [35, 35, 41] })).toBe(false);
    // A ring 5 mm wide round a 105 mm square, 80 mm high, open in the middle.
    const rect = (x0, y0, x1, y1, z) => [x0, y0, z, x1, y0, z, x1, y1, z, x0, y0, z, x1, y1, z, x0, y1, z];
    const tri = new Float32Array([rect(-52.5, -52.5, 52.5, -47.5, 80), rect(-52.5, 47.5, 52.5, 52.5, 80), rect(-52.5, -47.5, -47.5, 47.5, 80), rect(47.5, -47.5, 52.5, 47.5, 80)].flat());
    const box = { min: [-52.5, -52.5, 0], max: [52.5, 52.5, 80] };
    const at = (map, surface, x, y) => map[(y + surface.half) * surface.size + x + surface.half];
    const riser = blockSurface({ name: 'High Light Level', size: [105, 105, 80] }, tri, box, [0, 0]);
    expect(at(riser.rim, riser, 16, 0)).toBeCloseTo(80); // the middle cell's edge
    expect(at(riser.rim, riser, 0, 0)).toBeNaN(); // the middle of the middle cell, where the pegs go
    expect(at(riser.rim, riser, 18, 0)).toBeNaN(); // the rim cell's side of that border
    expect(at(riser.top, riser, 16, 0)).toBeNaN(); // top itself is left alone
    expect(blockSurface({ name: 'Medium Level Hole', size: [105, 105, 80] }, tri, box, [0, 0]).rim).toBeUndefined();
    // A level with a floor in its middle, like a CD level room, has no strips: tiles stand on the floor.
    const floored = new Float32Array([...tri, ...rect(-47.5, -47.5, 47.5, 47.5, 16)]);
    expect(blockSurface({ name: 'Level Room', size: [105, 105, 80] }, floored, box, [0, 0]).rim).toBeUndefined();
  });
});

describe('socket play', () => {
  it('lets only socket-centred blocks have play round their sockets', async () => {
    const { blockSurface } = await import('./layout.js');
    const tri = new Float32Array([-17, -17, 0, 17, -17, 0, 17, 17, 0, -17, -17, 0, 17, 17, 0, -17, 17, 0, -17, -17, 5, 17, -17, 5, 17, 17, 5]);
    const box = { min: [-17, -17, 0], max: [17, 17, 5] };
    expect(blockSurface({ set: 'CS', number: '152' }, tri, box, [0, 0]).play).toBe(true);
    expect(blockSurface({ set: 'CS', number: '151' }, tri, box, [0, 0]).play).toBe(false);
  });
});
