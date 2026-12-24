// Several placed blocks of one level, handled together: selecting, moving,
// turning, deleting, copying and pasting in the map builder.
//
// A group is a list of placed items (see placeTiles in layout.js), each with
// { tile, version, x, y, width, height } and, once on a level, { level, position }.
// Nothing here changes the layout or the items it is given.

import { tileOrigin, tileSize, withLevel } from './layout.js';

const touches = (a, b) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

// The smallest box of cells around a group: { x, y, width, height }.
export function groupBox(items) {
  const x = Math.min(...items.map((item) => item.x));
  const y = Math.min(...items.map((item) => item.y));
  return { x, y, width: Math.max(...items.map((item) => item.x + item.width)) - x, height: Math.max(...items.map((item) => item.y + item.height)) - y };
}

// The placed items of a level that a box of cells touches. The box goes from cell `a` to cell `b`, both included, in any direction.
export function itemsInBox(placed, level, a, b) {
  const box = { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), width: Math.abs(a.x - b.x) + 1, height: Math.abs(a.y - b.y) + 1 };
  return placed.filter((item) => item.level === level && touches(item, box));
}

export const moveGroup = (items, dx, dy) => items.map((item) => ({ ...item, x: item.x + dx, y: item.y + dy }));

// The group a quarter turn clockwise as one piece. The top-left of its box stays put, so four turns give the start again.
export function turnGroup(items) {
  if (!items.length) return [];
  const box = groupBox(items);
  return items.map((item) => ({
    ...item,
    tile: { ...item.tile, orientation: (item.tile.orientation + 1) % 4 },
    x: box.x + box.height - (item.y - box.y) - item.height,
    y: box.y + (item.x - box.x),
    width: item.height,
    height: item.width
  }));
}

// The same turn with a cell as its middle: what is over that cell stays over it, for blocks held by the pointer.
export function turnGroupAround(items, cell) {
  if (!items.length) return [];
  const box = groupBox(items);
  return moveGroup(turnGroup(items), cell.x + cell.y + 1 - box.x - box.y - box.height, cell.y - cell.x + box.x - box.y);
}

// The group's items that would cover a block already on the level. `leaving` is the
// items being moved or turned, whose old places count as free. Blocks of the group
// that overlap each other may: they already did.
export function blockedItems(placed, level, items, leaving = []) {
  const gone = new Set(leaving.map((item) => item.position));
  const others = placed.filter((item) => item.level === level && !gone.has(item.position));
  return items.filter((item) => others.some((other) => touches(item, other)));
}

// The layout tile of an item at the cells it covers now.
const tileOf = ({ tile, version, x, y }) => ({ ...tile, ...tileOrigin(version, tile.orientation, x, y) });

// Copies of the layout with the group added to a level, put back at its new cells, or removed.
export const addGroup = (layout, level, items) => withLevel(layout, level, (tiles) => [...tiles, ...items.map(tileOf)]);
export function replaceGroup(layout, level, items) {
  const changed = new Map(items.map((item) => [item.position, tileOf(item)]));
  return withLevel(layout, level, (tiles) => tiles.map((tile, position) => changed.get(position) ?? tile));
}
export function removeGroup(layout, level, items) {
  const gone = new Set(items.map((item) => item.position));
  return withLevel(layout, level, (tiles) => tiles.filter((_, position) => !gone.has(position)));
}

// The group with every block swapped for `version` (its layout code is `element`), at the
// same top-left cell and turned the same way: { items, skipped }. A block is skipped when
// the new one would cover a neighbour that the old one did not. `items` are the swapped ones.
export function swapGroup(placed, level, items, version, element) {
  const now = new Map(placed.filter((item) => item.level === level).map((item) => [item.position, item]));
  const swapped = [];
  const skipped = [];
  for (const item of items) {
    const [width, height] = tileSize(version, item.tile.orientation);
    const next = { ...item, version, tile: { ...item.tile, element }, width, height };
    const covers = [...now.values()].some((other) => other.position !== item.position && touches(next, other) && !touches(item, other));
    if (covers) skipped.push(item);
    else {
      swapped.push(next);
      now.set(item.position, next); // the next blocks must fit beside the new one
    }
  }
  return { items: swapped, skipped };
}

// A copy to paste: the group without its level, its box starting at cell (0, 0).
export function copyGroup(items) {
  if (!items.length) return [];
  const box = groupBox(items);
  return items.map(({ tile, version, x, y, width, height }) => ({ tile: { ...tile }, version, x: x - box.x, y: y - box.y, width, height }));
}

// A copied group with its middle at a cell.
export function groupAt(items, cell) {
  if (!items.length) return [];
  const box = groupBox(items);
  return moveGroup(items, cell.x - box.x - Math.floor((box.width - 1) / 2), cell.y - box.y - Math.floor((box.height - 1) / 2));
}
