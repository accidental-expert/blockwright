import { describe, expect, it } from 'vitest';
import { codeIndex, placeTiles } from './layout.js';
import { addGroup, blockedItems, copyGroup, groupAt, itemsInBox, moveGroup, removeGroup, replaceGroup, swapGroup, turnGroup, turnGroupAround } from './layoutGroup.js';

const catalog = {
  models: [
    { id: 'wall', set: 'UD', number: '001', name: 'Wall', size: [35, 35, 49], alternates: [] },
    { id: 'long', set: 'UD', number: '002', name: 'Long', size: [105, 35, 20], alternates: [] }
  ]
};
const index = codeIndex(catalog);
const tile = (element, x, y, orientation = 0) => ({ element, x, y, orientation });
// Level 1: a long block on cells 0-2,0 with a wall under its left end, a wall far off, and an unknown block.
const layout = {
  title: 'T',
  levels: [
    { index: 0, tiles: [tile('UD-001', 0, 0)] },
    { index: 1, tiles: [tile('UD-002', 0, 0), tile('UD-001', 0, 1, 1), tile('UD-001', 6, 0), tile('ZZ-009', 3, 1)] }
  ]
};
const place = (l) => placeTiles(l, index);
const at = (l, level = 1) => place(l).filter((item) => item.level === level);
const cells = (items) => items.map((item) => [item.x, item.y, item.width, item.height, item.tile.orientation]);

describe('a group of blocks', () => {
  it('is what a box touches on one level, drawn in any direction', () => {
    expect(itemsInBox(place(layout), 1, { x: 2, y: 1 }, { x: 0, y: 0 }).map((item) => item.position)).toEqual([0, 1]);
    expect(itemsInBox(place(layout), 1, { x: 2, y: 0 }, { x: 2, y: 0 }).map((item) => item.position)).toEqual([0]);
  });

  it('moves together and leaves the rest and the original alone', () => {
    const before = structuredClone(layout);
    const group = at(layout).slice(0, 2);
    const next = replaceGroup(layout, 1, moveGroup(group, 1, 2));
    expect(cells(at(next))).toEqual([[1, 2, 3, 1, 0], [1, 3, 1, 1, 1], [6, 0, 1, 1, 0], [3, 1, 1, 1, 0]]);
    expect(at(next, 0)).toEqual(at(layout, 0));
    expect(layout).toEqual(before);
  });

  it('turns as one piece, and four turns give the start again, long blocks included', () => {
    let group = at(layout).slice(0, 2);
    const once = replaceGroup(layout, 1, turnGroup(group));
    // The long block now stands on the right, the wall at the top left.
    expect(cells(at(once)).slice(0, 2)).toEqual([[1, 0, 1, 3, 1], [0, 0, 1, 1, 2]]);
    let turned = layout;
    for (let i = 0; i < 4; i++) turned = replaceGroup(turned, 1, turnGroup(at(turned).slice(0, 2)));
    expect(turned).toEqual(layout);
  });

  it('turns around a held cell, which keeps the same block on it', () => {
    const group = at(layout).slice(0, 2);
    // Held at the right end of the long block, then at the wall below its left end.
    expect(cells(turnGroupAround(group, { x: 2, y: 0 }))).toEqual([[2, -2, 1, 3, 1], [1, -2, 1, 1, 2]]);
    expect(cells(turnGroupAround(group, { x: 0, y: 1 }))).toEqual([[1, 1, 1, 3, 1], [0, 1, 1, 1, 2]]);
    let turned = group;
    for (let i = 0; i < 4; i++) turned = turnGroupAround(turned, { x: 2, y: 0 });
    expect(turned).toEqual(group);
  });

  it('is blocked by other blocks of the level, not by its own old places', () => {
    const placed = place(layout);
    const group = at(layout).slice(0, 2);
    expect(blockedItems(placed, 1, moveGroup(group, 1, 0), group)).toEqual([]);
    expect(blockedItems(placed, 1, moveGroup(group, 3, 0), group).map((item) => item.position)).toEqual([0, 1].slice(1));
    expect(blockedItems(placed, 1, moveGroup(group, 4, 0), group).map((item) => item.position)).toEqual([0]);
  });

  it('pastes on another level, keeping codes the catalog does not have', () => {
    const copy = copyGroup(moveGroup(at(layout), 5, 5));
    expect(cells(copy)).toEqual(cells(at(layout)));
    const pasted = addGroup(layout, 0, groupAt(copy, { x: 13, y: 10 }));
    expect(cells(at(pasted, 0)).slice(1)).toEqual([[10, 10, 3, 1, 0], [10, 11, 1, 1, 1], [16, 10, 1, 1, 0], [13, 11, 1, 1, 0]]);
    expect(pasted.levels[0].tiles.at(-1).element).toBe('ZZ-009');
  });

  it('swaps blocks in place, turned the same way, but not over a neighbour', () => {
    const [long, wall] = [index.get('UD-002'), index.get('UD-001')];
    // The turned wall at 0,1 becomes long downwards; the one at 6,0 to the right; the unknown block at 3,1 too.
    const all = swapGroup(place(layout), 1, at(layout).slice(1), long, 'UD-002');
    expect(cells(all.items)).toEqual([[0, 1, 1, 3, 1], [6, 0, 3, 1, 0], [3, 1, 3, 1, 0]]);
    expect(all.skipped).toEqual([]);
    expect(cells(at(replaceGroup(layout, 1, all.items))).slice(1)).toEqual(cells(all.items));
    // Two walls side by side: the first cannot grow over the second, the second can grow.
    const row = { title: 'R', levels: [{ index: 1, tiles: [tile('UD-001', 0, 0), tile('UD-001', 1, 0)] }] };
    const grown = swapGroup(place(row), 1, at(row), long, 'UD-002');
    expect([cells(grown.skipped), cells(grown.items)]).toEqual([[[0, 0, 1, 1, 0]], [[1, 0, 3, 1, 0]]]);
    // Blocks that overlap in the design already can still be swapped.
    const over = { title: 'O', levels: [{ index: 1, tiles: [tile('UD-002', 0, 0), tile('UD-001', 1, 0)] }] };
    expect(swapGroup(place(over), 1, at(over), wall, 'UD-001').skipped).toEqual([]);
  });

  it('is removed in one go', () => {
    const [a, , c] = at(layout);
    expect(at(removeGroup(layout, 1, [a, c])).map((item) => item.tile.element)).toEqual(['UD-001', 'ZZ-009']);
  });
});
