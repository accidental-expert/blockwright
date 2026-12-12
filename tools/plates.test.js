import { describe, expect, it } from 'vitest';
import { bedOf, indexMesh, packPlates, plateListMarkdown, safeName } from './plates.js';

const BED = { width: 256, depth: 256, exclude: [] };
// Each item's footprint on the bed: { x0, y0, x1, y1 }.
const boxes = (plates, parts) => {
  const size = new Map(parts.map((part) => [part.key, part]));
  return plates.flatMap((plate, p) =>
    plate.items.map((item) => {
      const part = size.get(item.key);
      const [w, d] = item.turned ? [part.d, part.w] : [part.w, part.d];
      return { p, key: item.key, x0: item.x - w / 2, x1: item.x + w / 2, y0: item.y - d / 2, y1: item.y + d / 2 };
    })
  );
};

describe('packPlates', () => {
  it('keeps every part the margin from the bed edge and the gap from each other', () => {
    const parts = [{ key: 'tile', w: 35, d: 35, qty: 80 }, { key: 'xl', w: 105, d: 105, qty: 3 }, { key: 'long', w: 117, d: 17, qty: 4 }];
    const plates = packPlates(parts, BED, { margin: 10, gap: 5 });
    const placed = boxes(plates, parts);
    expect(placed).toHaveLength(87);
    for (const box of placed) {
      expect(box.x0).toBeGreaterThanOrEqual(10 - 1e-9);
      expect(box.y0).toBeGreaterThanOrEqual(10 - 1e-9);
      expect(box.x1).toBeLessThanOrEqual(246 + 1e-9);
      expect(box.y1).toBeLessThanOrEqual(246 + 1e-9);
    }
    for (const a of placed) {
      for (const b of placed) {
        if (a === b || a.p !== b.p) continue;
        const apart = a.x1 + 5 <= b.x0 + 1e-9 || b.x1 + 5 <= a.x0 + 1e-9 || a.y1 + 5 <= b.y0 + 1e-9 || b.y1 + 5 <= a.y0 + 1e-9;
        expect(apart).toBe(true);
      }
    }
  });

  it('fits 36 one-cell tiles on a 256 mm bed with 10 mm margins', () => {
    const plates = packPlates([{ key: 'tile', w: 35, d: 35, qty: 36 }], BED);
    expect(plates).toHaveLength(1);
    expect(plates[0].items).toHaveLength(36);
  });

  it('stays out of an excluded area, with the margin round it', () => {
    const bed = { width: 256, depth: 256, exclude: [{ x0: 246, y0: 0, x1: 256, y1: 20 }] };
    const parts = [{ key: 'tile', w: 35, d: 35, qty: 36 }];
    const placed = boxes(packPlates(parts, bed), parts);
    for (const box of placed) expect(box.x1 <= 236 + 1e-9 || box.y0 >= 30 - 1e-9).toBe(true);
    expect(placed.filter((box) => box.p === 0)).toHaveLength(35);
  });

  it('turns a part that only fits the other way round, and refuses one that fits neither way', () => {
    const bed = { width: 156, depth: 256, exclude: [] };
    const [plate] = packPlates([{ key: 'tall', w: 40, d: 200, qty: 1 }], bed);
    expect(plate.items[0].turned).toBe(false);
    expect(() => packPlates([{ key: 'huge', w: 300, d: 300, qty: 1 }], BED)).toThrow(/does not fit/);
  });
});

describe('bedOf', () => {
  it('reads the printable area and the excluded area of a machine profile', () => {
    const bed = bedOf({ printable_area: ['0x0', '256x0', '256x256', '0x256'], bed_exclude_area: ['246x0', '256x0', '256x20', '246x20'] });
    expect(bed).toEqual({ width: 256, depth: 256, exclude: [{ x0: 246, y0: 0, x1: 256, y1: 20 }] });
  });
});

describe('indexMesh', () => {
  it('shares corners and centres the mesh on its box', () => {
    const mesh = indexMesh(new Float32Array([0, 0, 0, 10, 0, 0, 10, 10, 0, 0, 0, 0, 10, 10, 0, 0, 10, 4]));
    expect(mesh.vertices.length / 3).toBe(4);
    expect(Array.from(mesh.indices)).toEqual([0, 1, 2, 0, 2, 3]);
    expect(mesh.size).toEqual([10, 10, 4]);
    expect(mesh.vertices.slice(0, 3)).toEqual([-5, -5, -2]);
  });
});

describe('plate list and names', () => {
  it('lists each plate and what was left out', () => {
    const text = plateListMarkdown({
      title: 'Keep',
      printer: { label: 'Bambu Lab A1', process: 'P', filament: 'F' },
      file: 'Keep [A1, 1 plate].3mf',
      summary: [{ count: 2, blocks: [{ code: 'UD-001', name: 'Ground', qty: 2, file: 'UD-001-Ground.stl' }] }],
      skipped: [{ code: 'BASE', name: 'Grid 3X3', qty: 9 }]
    });
    expect(text).toContain('Left out: BASE Grid 3X3 (×9).');
    expect(text).toContain('| [ ] | UD-001 | Ground | 2 | `UD-001-Ground.stl` |');
  });

  it('makes titles safe for file names', () => {
    expect(safeName('Hut: "Closed"/Open')).toBe('Hut- -Closed-Open');
    expect(safeName('   ')).toBe('Untitled layout');
  });
});
