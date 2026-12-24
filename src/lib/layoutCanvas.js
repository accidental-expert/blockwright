// Draws the 2D layout grid: one level at full strength, the levels below it
// faded, the levels above it hidden. A tile shows its block's top-down picture
// (see layoutBlocks.svelte.js), turned clockwise by its orientation; a tile
// still loading shows its outline and code, and a tile whose code is not in
// the catalog shows red.
//
// `view` is { cell, x, y }: the size of one cell in CSS pixels, and the CSS
// pixel position of cell (0, 0)'s top left corner.

import { CELL_MM, drawnTurns } from './layout.js';

// Levels below the edited one: the one just under it at BELOW_ALPHA, each
// further one fainter by BELOW_FADE, never under BELOW_MIN.
const BELOW_ALPHA = 0.45;
const BELOW_FADE = 0.6;
const BELOW_MIN = 0.08;

export function cellAt(view, px, py) {
  return { x: Math.floor((px - view.x) / view.cell), y: Math.floor((py - view.y) / view.cell) };
}

// Draws one tile's picture or box. `item` has x, y, width, height, tile and version.
function drawTile(ctx, view, item, block, colorFor) {
  const left = view.x + item.x * view.cell;
  const top = view.y + item.y * view.cell;
  const width = item.width * view.cell;
  const height = item.height * view.cell;
  if (!item.version) {
    ctx.fillStyle = 'rgba(192, 57, 43, 0.55)';
    ctx.fillRect(left + 1, top + 1, width - 2, height - 2);
    label(ctx, item.tile.element, left, top, width, height, '#fff');
    return;
  }
  if (block) {
    const { min, max } = block.box;
    // The picture is a square around the block's box, as wide as the box's longer side.
    const side = (Math.max(max[0] - min[0], max[1] - min[1]) / CELL_MM) * view.cell;
    ctx.save();
    ctx.translate(left + width / 2, top + height / 2);
    ctx.rotate((drawnTurns(item.tile.orientation, item.version) * Math.PI) / 2);
    // The picture is centred on the box; the block's footprint centre goes over its cells.
    // The picture has +y up, so a model y offset is drawn upside down.
    const scale = view.cell / CELL_MM;
    const offsetX = ((min[0] + max[0]) / 2 - block.center[0]) * scale;
    const offsetY = -((min[1] + max[1]) / 2 - block.center[1]) * scale;
    ctx.drawImage(block.top, offsetX - side / 2, offsetY - side / 2, side, side);
    ctx.restore();
    return;
  }
  ctx.fillStyle = colorFor(item.version) ?? '#8a7350';
  ctx.globalAlpha *= 0.5;
  ctx.fillRect(left + 1, top + 1, width - 2, height - 2);
  ctx.globalAlpha /= 0.5;
  label(ctx, item.tile.element, left, top, width, height, '#fff');
}

function label(ctx, text, left, top, width, height, color) {
  if (width < 28) return;
  ctx.fillStyle = color;
  ctx.font = `${Math.max(9, Math.min(13, width / 5))}px system-ui, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, left + width / 2, top + height / 2, width - 4);
}

// A small notch on the edge a tile faces, so its turn is visible even without a picture.
function facing(ctx, view, item) {
  const left = view.x + item.x * view.cell;
  const top = view.y + item.y * view.cell;
  const width = item.width * view.cell;
  const height = item.height * view.cell;
  const size = Math.min(8, view.cell / 5);
  ctx.save();
  ctx.translate(left + width / 2, top + height / 2);
  ctx.rotate((drawnTurns(item.tile.orientation, item.version) * Math.PI) / 2);
  const [w, h] = drawnTurns(item.tile.orientation, item.version) % 2 ? [height, width] : [width, height];
  ctx.beginPath();
  ctx.moveTo(-size, h / 2 - 1);
  ctx.lineTo(size, h / 2 - 1);
  ctx.lineTo(0, h / 2 - 1 - size);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
  return w;
}

// options:
//   level        the level being edited
//   ghosts       tiles to preview where they would go: [{ x, y, width, height, tile, version, blocked }]
//   selected     the placed items that are selected
//   box          the selection box being drawn, from cell a to cell b: { a, b }, or null
//   highlight    a version id whose tiles are outlined: solid on the edited
//                level and below it, dashed above it (where tiles are hidden)
//   colorFor     version -> CSS color or null
//   showFacing   draw the facing notch on tiles of the edited level
//   showBelow    draw the levels below the edited one, faded
//   hidden       a Set of level indexes not to draw (the edited level is always drawn)
export function drawLayout(ctx, size, view, placed, blocks, { level, ghosts = [], selected = [], box = null, highlight = null, colorFor = () => null, showFacing = true, showBelow = true, hidden = null, theme }) {
  const { width, height } = size;
  ctx.clearRect(0, 0, width, height);

  // Grid lines, every cell, darker every third (one XL block).
  const firstX = Math.floor(-view.x / view.cell);
  const firstY = Math.floor(-view.y / view.cell);
  const lastX = Math.ceil((width - view.x) / view.cell);
  const lastY = Math.ceil((height - view.y) / view.cell);
  if (view.cell >= 6) {
    ctx.lineWidth = 1;
    for (let x = firstX; x <= lastX; x++) {
      ctx.strokeStyle = x % 3 === 0 ? theme.gridStrong : theme.grid;
      const px = Math.round(view.x + x * view.cell) + 0.5;
      ctx.beginPath();
      ctx.moveTo(px, 0);
      ctx.lineTo(px, height);
      ctx.stroke();
    }
    for (let y = firstY; y <= lastY; y++) {
      ctx.strokeStyle = y % 3 === 0 ? theme.gridStrong : theme.grid;
      const py = Math.round(view.y + y * view.cell) + 0.5;
      ctx.beginPath();
      ctx.moveTo(0, py);
      ctx.lineTo(width, py);
      ctx.stroke();
    }
  }

  // Lower levels first, faded, then the edited level.
  const visible = (item) => item.x + item.width >= firstX && item.x <= lastX && item.y + item.height >= firstY && item.y <= lastY;
  if (showBelow) {
    // Deepest first, so nearer levels draw over them; each level's step is counted among the levels shown.
    const below = [...new Set(placed.filter((item) => item.level < level && !hidden?.has(item.level)).map((item) => item.level))].sort((a, b) => a - b);
    below.forEach((index, n) => {
      ctx.globalAlpha = Math.max(BELOW_MIN, BELOW_ALPHA * BELOW_FADE ** (below.length - 1 - n));
      for (const item of placed) if (item.level === index && visible(item)) drawTile(ctx, view, item, item.version && blocks.get(item.version.id), colorFor);
    });
  }
  ctx.globalAlpha = 1;
  for (const item of placed) if (item.level === level && visible(item)) drawTile(ctx, view, item, item.version && blocks.get(item.version.id), colorFor);

  if (showFacing && view.cell >= 18) {
    ctx.fillStyle = theme.facing;
    for (const item of placed) if (item.level === level && visible(item)) facing(ctx, view, item);
  }

  if (highlight) {
    ctx.strokeStyle = theme.highlight;
    for (const item of placed) {
      if (item.version?.id !== highlight || !visible(item)) continue;
      const left = view.x + item.x * view.cell;
      const top = view.y + item.y * view.cell;
      const width = item.width * view.cell;
      const height = item.height * view.cell;
      if (item.level === level) {
        ctx.fillStyle = theme.highlightFill;
        ctx.fillRect(left, top, width, height);
      }
      ctx.lineWidth = item.level === level ? 3 : 1.5;
      ctx.setLineDash(item.level > level ? [4, 4] : []);
      ctx.strokeRect(left + 1.5, top + 1.5, width - 3, height - 3);
    }
    ctx.setLineDash([]);
  }

  for (const item of selected) {
    const at = [view.x + item.x * view.cell + 1, view.y + item.y * view.cell + 1, item.width * view.cell - 2, item.height * view.cell - 2];
    if (selected.length > 1) {
      ctx.globalAlpha = 0.25;
      ctx.fillStyle = theme.accent;
      ctx.fillRect(...at);
      ctx.globalAlpha = 1;
    }
    ctx.strokeStyle = theme.accent;
    ctx.lineWidth = 2;
    ctx.strokeRect(...at);
  }

  if (box) {
    const { a, b } = box;
    ctx.strokeStyle = theme.accent;
    ctx.lineWidth = 1.5;
    ctx.setLineDash([6, 4]);
    ctx.strokeRect(view.x + Math.min(a.x, b.x) * view.cell, view.y + Math.min(a.y, b.y) * view.cell, (Math.abs(a.x - b.x) + 1) * view.cell, (Math.abs(a.y - b.y) + 1) * view.cell);
    ctx.setLineDash([]);
  }

  for (const ghost of ghosts) {
    ctx.globalAlpha = 0.6;
    drawTile(ctx, view, ghost, ghost.version && blocks.get(ghost.version.id), colorFor);
    ctx.globalAlpha = 1;
    ctx.strokeStyle = ghost.blocked ? theme.danger : theme.accent;
    ctx.setLineDash([5, 4]);
    ctx.lineWidth = 2;
    ctx.strokeRect(view.x + ghost.x * view.cell + 1, view.y + ghost.y * view.cell + 1, ghost.width * view.cell - 2, ghost.height * view.cell - 2);
    ctx.setLineDash([]);
  }
}
