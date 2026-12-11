import { describe, expect, it } from 'vitest';
import {
  addTile,
  buildList,
  codeIndex,
  layoutBounds,
  layoutCodeFor,
  missingCodes,
  overlaps,
  placeTiles,
  readLayout,
  removeLevel,
  removeTile,
  STACK_SINK_MM,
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

  it('stacks each level on the tops below it', () => {
    const heights = stackHeights(placed);
    expect(heights[0]).toBe(0);
    expect(heights[1]).toBeCloseTo(13.8 - STACK_SINK_MM);
    const third = placed.findIndex((item) => item.level === 2);
    expect(heights[third]).toBeCloseTo(13.8 - STACK_SINK_MM + 49.6 - STACK_SINK_MM);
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
    expect([0, 1, 2, 3].map(drawnTurns)).toEqual([2, 3, 0, 1]);
  });
});

describe('pegs', () => {
  // A 35 mm block body from z 12 to 50 on a 26 mm peg from z 0 to 12.
  const box = { min: [0, 0, 0], max: [35, 35, 50] };
  const points = [
    [4.5, 4.5, 0], [30.5, 30.5, 0], [4.5, 30.5, 12],
    [0, 0, 12], [35, 35, 12], [0, 35, 50], [35, 0, 50]
  ];
  const triangles = new Float32Array(points.flat());

  it('measures how far the peg reaches below the body', async () => {
    const { pegDepth } = await import('./layout.js');
    expect(pegDepth(triangles, box)).toBe(12);
    expect(pegDepth(new Float32Array([0, 0, 0, 35, 35, 0, 0, 35, 20]), { min: [0, 0, 0], max: [35, 35, 20] })).toBe(0);
  });

  it('sinks a block by its peg, or by the default without one', async () => {
    const { stackHeights, STACK_SINK_MM } = await import('./layout.js');
    const version = { id: 'v', size: [35, 35, 30] };
    const item = (level) => ({ level, x: 0, y: 0, width: 1, height: 1, version });
    const placed = [item(1), item(4)];
    expect(stackHeights(placed, (entry) => (entry.level === 4 ? 12 : null))).toEqual([0, 18]);
    expect(stackHeights(placed)).toEqual([0, 30 - STACK_SINK_MM]);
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
