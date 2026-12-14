// Kitbashing: STL parts from anywhere, set on a Dungeon Blocks base and joined
// into one printable block. The page (KitbashDialog.svelte) shows the same
// shapes these functions make, so what you see is what is built.
//
// A part is { triangles, scale, tipX, tipY, turn, x, y, z }:
//   scale        size factor (1 = as in the file)
//   tipX, tipY   quarter turns about X and Y, for models exported lying down
//   turn         degrees about the vertical axis
//   x, y         where the part's middle stands, in mm from the middle of the base
//   z            height of the part's lowest point, in mm
//   trimBelow    optional: everything of the part below this height is cut away (a catalog
//                block's own plug, since the base has one; see blockPlacement)
// The scale and tips are applied first, then the part is centred over x, y = 0
// with its lowest point at z = 0 (partShape), then turned and moved.
//
// A base is { kind: 'plain', cols, rows, top, plug } (top: height of the flat top, mm;
// plug: 'cells' for a 1x1 plug under each square, which fits the 1x1 holes of the classic
// grid, or 'xl' for one plug under the whole base, for the XL grid; a 1x1 base is the same either way)
// or { kind: 'block', triangles, turns } (a 1x1 catalog block, turned by quarter turns).

import { BASE_SKIRT_MID_Z, BASE_TOP_Z, CELL_SIZE } from './blockDimensions.js';
import { measureBlock } from './blockProfile.js';
import { buildBase, placeBlockSolid, removeSlivers, toManifold, toTriangleSoup } from './mergeGeometry.js';

// Parts are sunk this far into the base by "Set on the base", so the join is solid.
export const SINK_MM = 0.4;
export const MIN_TOP_MM = BASE_TOP_Z;
export const MAX_TOP_MM = 60;

// The part after scale and tips, centred over the origin and standing on z = 0.
export function partShape(triangles, { scale = 1, tipX = 0, tipY = 0 } = {}) {
  const out = new Float32Array(triangles.length);
  const ax = ((((tipX % 4) + 4) % 4) * Math.PI) / 2;
  const ay = ((((tipY % 4) + 4) % 4) * Math.PI) / 2;
  const cx = Math.round(Math.cos(ax)), sx = Math.round(Math.sin(ax));
  const cy = Math.round(Math.cos(ay)), sy = Math.round(Math.sin(ay));
  let minX = Infinity, minY = Infinity, minZ = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (let i = 0; i < triangles.length; i += 3) {
    let x = triangles[i] * scale, y = triangles[i + 1] * scale, z = triangles[i + 2] * scale;
    // About X: y and z turn.
    [y, z] = [y * cx - z * sx, y * sx + z * cx];
    // About Y: z and x turn.
    [x, z] = [x * cy + z * sy, -x * sy + z * cy];
    out[i] = x;
    out[i + 1] = y;
    out[i + 2] = z;
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
    if (z < minZ) minZ = z;
  }
  const mx = (minX + maxX) / 2, my = (minY + maxY) / 2;
  for (let i = 0; i < out.length; i += 3) {
    out[i] -= mx;
    out[i + 1] -= my;
    out[i + 2] -= minZ;
  }
  // Odd tips about both axes can flip the winding: both are rotations, so it stays right.
  return out;
}

// Size of a triangle soup: { x, y, z } in mm.
export function sizeOf(triangles) {
  let minX = Infinity, minY = Infinity, minZ = Infinity, maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  for (let i = 0; i < triangles.length; i += 3) {
    const x = triangles[i], y = triangles[i + 1], z = triangles[i + 2];
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
    if (z < minZ) minZ = z;
    if (z > maxZ) maxZ = z;
  }
  return { x: maxX - minX, y: maxY - minY, z: maxZ - minZ };
}

// The part placed: turned about the vertical axis and moved.
export function placedPart(shape, { turn = 0, x = 0, y = 0, z = 0 }) {
  const a = (turn * Math.PI) / 180;
  const c = Math.cos(a), s = Math.sin(a);
  const out = new Float32Array(shape.length);
  for (let i = 0; i < shape.length; i += 3) {
    const px = shape[i], py = shape[i + 1];
    out[i] = px * c - py * s + x;
    out[i + 1] = px * s + py * c + y;
    out[i + 2] = shape[i + 2] + z;
  }
  return out;
}

// A 1x1 catalog block moved the way placeBlockSolid moves it (plug centred,
// skirt on the shared base height), then turned. For drawing and for "Set on the base".
export function alignedBlock(triangles, turns = 0) {
  const m = measureBlock(triangles);
  if (m.cellsX !== 1 || m.cellsY !== 1) throw new Error(`only 1x1 blocks can be a base; this one covers ${m.cellsX}x${m.cellsY} squares`);
  const a = (((turns % 4) + 4) % 4) * (Math.PI / 2);
  const c = Math.round(Math.cos(a)), s = Math.round(Math.sin(a));
  const dz = BASE_SKIRT_MID_Z - m.skirtMidZ;
  const out = new Float32Array(triangles.length);
  for (let i = 0; i < triangles.length; i += 3) {
    const x = triangles[i] - m.centerX, y = triangles[i + 1] - m.centerY;
    out[i] = x * c - y * s;
    out[i + 1] = x * s + y * c;
    out[i + 2] = triangles[i + 2] + dz;
  }
  return out;
}

// Half the width and depth of a base, in mm.
export function baseHalfSize(base) {
  return base.kind === 'plain' ? { x: (base.cols * CELL_SIZE) / 2, y: (base.rows * CELL_SIZE) / 2 } : { x: CELL_SIZE / 2, y: CELL_SIZE / 2 };
}

// Height of the base's top surface at (x, y): the highest triangle of `baseTriangles`
// over that point, or the plain base's top. Null when the point is off the base.
export function surfaceHeight(base, baseTriangles, x, y) {
  const half = baseHalfSize(base);
  if (Math.abs(x) > half.x || Math.abs(y) > half.y) return null;
  if (base.kind === 'plain') return base.top;
  let best = null;
  for (let i = 0; i < baseTriangles.length; i += 9) {
    const ax = baseTriangles[i], ay = baseTriangles[i + 1];
    const bx = baseTriangles[i + 3], by = baseTriangles[i + 4];
    const cx = baseTriangles[i + 6], cy = baseTriangles[i + 7];
    const area = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
    if (Math.abs(area) < 1e-9) continue;
    const w0 = ((bx - x) * (cy - y) - (by - y) * (cx - x)) / area;
    const w1 = ((cx - x) * (ay - y) - (cy - y) * (ax - x)) / area;
    const w2 = 1 - w0 - w1;
    if (w0 < 0 || w1 < 0 || w2 < 0) continue;
    const z = w0 * baseTriangles[i + 2] + w1 * baseTriangles[i + 5] + w2 * baseTriangles[i + 8];
    if (best === null || z > best) best = z;
  }
  return best;
}

// How far a placed part reaches past the base edges, in mm (0 when it stays inside).
export function overhang(base, placed) {
  const half = baseHalfSize(base);
  let worst = 0;
  for (let i = 0; i < placed.length; i += 3) {
    worst = Math.max(worst, Math.abs(placed[i]) - half.x, Math.abs(placed[i + 1]) - half.y);
  }
  return worst;
}

// The plain base: the standard plug and skirt, then a slab up to `top`.
function plainBase(wasm, { cols, rows, top, plug: style = 'cells' }) {
  const plug = buildBase(wasm, cols, rows, style === 'xl' ? 'xl' : 'cells');
  const height = Math.max(0, top - BASE_TOP_Z);
  if (height < 0.01) return plug;
  const outline = wasm.CrossSection.square([cols * CELL_SIZE, rows * CELL_SIZE], true);
  const slab = outline.extrude(height + 0.3).translate([0, 0, BASE_TOP_Z - 0.3]);
  outline.delete();
  const joined = wasm.Manifold.union([plug, slab]);
  plug.delete();
  slab.delete();
  return joined;
}

// The base as a solid.
export function baseSolid(wasm, base) {
  if (base.kind === 'plain') return plainBase(wasm, base);
  const block = placeBlockSolid(wasm, base.triangles, 'The base block', base.turns * 90, [0, 0]);
  const plug = buildBase(wasm, 1, 1, 'cells');
  const joined = wasm.Manifold.union([plug, block]);
  plug.delete();
  block.delete();
  return joined;
}

/**
 * Builds the kitbashed block. Parts that are closed solids are joined to the
 * base; a part that is not (holes, loose faces) is added to the file as it is,
 * which slicers print the same. Returns { triangles, joined: [labels], loose: [labels] }.
 */
export function buildKitbash(wasm, base, parts, onProgress = () => {}) {
  onProgress('Making the base');
  const solids = [baseSolid(wasm, base)];
  const joined = [];
  const loose = [];
  const looseTriangles = [];
  try {
    for (const [index, part] of parts.entries()) {
      const label = part.label ?? `Part ${index + 1}`;
      onProgress(`Placing ${label}`);
      const placed = placedPart(partShape(part.triangles, part), part);
      try {
        let solid = toManifold(wasm, placed, label);
        if (part.trimBelow != null) {
          const trimmed = solid.trimByPlane([0, 0, 1], part.trimBelow);
          solid.delete();
          solid = trimmed;
        }
        solids.push(solid);
        joined.push(label);
      } catch {
        loose.push(label);
        looseTriangles.push(placed);
      }
    }
    onProgress('Joining the parts and the base');
    const merged = wasm.Manifold.union(solids);
    const cleaned = removeSlivers(wasm, merged);
    merged.delete();
    const solid = toTriangleSoup(cleaned);
    cleaned.delete();
    const total = solid.length + looseTriangles.reduce((sum, t) => sum + t.length, 0);
    const triangles = new Float32Array(total);
    triangles.set(solid, 0);
    let offset = solid.length;
    for (const t of looseTriangles) {
      triangles.set(t, offset);
      offset += t.length;
    }
    return { triangles, joined, loose };
  } finally {
    for (const s of solids) s.delete();
  }
}

// A triangle soup of a lofted rectangle (cols x rows squares) through `rings` [{ z, inset }],
// closed at the bottom and top. Used to draw the plain base on the page.
export function loftSoup(cols, rows, rings) {
  const hx = (cols * CELL_SIZE) / 2, hy = (rows * CELL_SIZE) / 2;
  const ring = ({ z, inset }) => [[-hx + inset, -hy + inset, z], [hx - inset, -hy + inset, z], [hx - inset, hy - inset, z], [-hx + inset, hy - inset, z]];
  const out = [];
  const tri = (a, b, c) => out.push(...a, ...b, ...c);
  const loops = rings.map(ring);
  for (let r = 0; r + 1 < loops.length; r++) {
    const lo = loops[r], hi = loops[r + 1];
    for (let k = 0; k < 4; k++) {
      const n = (k + 1) % 4;
      tri(lo[k], lo[n], hi[n]);
      tri(lo[k], hi[n], hi[k]);
    }
  }
  const bottom = loops[0], top = loops[loops.length - 1];
  tri(bottom[0], bottom[2], bottom[1]);
  tri(bottom[0], bottom[3], bottom[2]);
  tri(top[0], top[1], top[2]);
  tri(top[0], top[2], top[3]);
  return new Float32Array(out);
}

// The plain base as drawn: the plug and skirt (one per square, or one for the XL grid),
// then straight up to `top`.
export function plainBaseSoup({ cols, rows, top, plug = 'cells' }, profile) {
  const fullZ = profile[profile.length - 1].z;
  const topRing = { z: Math.max(top, fullZ + 0.01), inset: 0 };
  if (plug === 'xl' || cols * rows === 1) return loftSoup(cols, rows, [...profile, topRing]);
  const pieces = [];
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      const square = loftSoup(1, 1, [...profile, { z: fullZ, inset: 0 }]);
      const dx = (col - (cols - 1) / 2) * CELL_SIZE, dy = ((rows - 1) / 2 - row) * CELL_SIZE;
      for (let i = 0; i < square.length; i += 3) {
        square[i] += dx;
        square[i + 1] += dy;
      }
      pieces.push(square);
    }
  }
  pieces.push(loftSoup(cols, rows, [{ z: fullZ, inset: 0 }, topRing]));
  const out = new Float32Array(pieces.reduce((n, piece) => n + piece.length, 0));
  let offset = 0;
  for (const piece of pieces) {
    out.set(piece, offset);
    offset += piece.length;
  }
  return out;
}

// The base surface under a placed part: the height its bottom should sit at so it
// stands on the base, sunk SINK_MM in. Samples the base under the part's footprint and
// takes the mean, so a part on rough ground sits into the bumps and rests on the hollows.
// Returns { z, touches } (touches false when the part is off the base).
export function restingHeight(base, baseTriangles, shape, { turn = 0, x = 0, y = 0 }) {
  const size = sizeOf(shape);
  const a = (turn * Math.PI) / 180;
  const c = Math.cos(a), s = Math.sin(a);
  const heights = [];
  const steps = 5;
  for (let i = 0; i < steps; i++) {
    for (let j = 0; j < steps; j++) {
      // Inner 70% of the footprint, so a part whose sides lean in is not held up by its outline.
      const u = ((i / (steps - 1)) - 0.5) * size.x * 0.7;
      const v = ((j / (steps - 1)) - 0.5) * size.y * 0.7;
      const h = surfaceHeight(base, baseTriangles, x + u * c - v * s, y + u * s + v * c);
      if (h !== null) heights.push(h);
    }
  }
  if (heights.length === 0) return { z: base.kind === 'plain' ? base.top - SINK_MM : BASE_TOP_Z, touches: false };
  const mean = heights.reduce((sum, h) => sum + h, 0) / heights.length;
  return { z: mean - SINK_MM, touches: true };
}

// The outline of a part seen from above: the convex hull of its corners, as [x, y, x, y, ...].
// Kept per part, so checking the edges while dragging does not walk the whole mesh.
export function footprintHull(shape) {
  const points = [];
  const seen = new Set();
  for (let i = 0; i < shape.length; i += 3) {
    const x = Math.round(shape[i] * 100) / 100, y = Math.round(shape[i + 1] * 100) / 100;
    const key = x * 1e6 + y;
    if (seen.has(key)) continue;
    seen.add(key);
    points.push([x, y]);
  }
  points.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (points.length < 3) return points.flat();
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower = [];
  for (const p of points) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop();
    lower.push(p);
  }
  const upper = [];
  for (let i = points.length - 1; i >= 0; i--) {
    const p = points[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) upper.pop();
    upper.push(p);
  }
  return [...lower.slice(0, -1), ...upper.slice(0, -1)].flat();
}

// How far a part reaches past the base edges, from its outline (see footprintHull), in mm.
export function hullOverhang(base, hull, { turn = 0, x = 0, y = 0 }) {
  const half = baseHalfSize(base);
  const a = (turn * Math.PI) / 180;
  const c = Math.cos(a), s = Math.sin(a);
  let worst = 0;
  for (let i = 0; i < hull.length; i += 2) {
    const px = hull[i] * c - hull[i + 1] * s + x;
    const py = hull[i] * s + hull[i + 1] * c + y;
    worst = Math.max(worst, Math.abs(px) - half.x, Math.abs(py) - half.y);
  }
  return worst;
}

// Where a Dungeon Blocks block goes when it is added as a part: at the height it has on
// a grid (its skirt lined up with the base's), with its plug over the middle of the base.
// Its own plug is then cut away at the top of the base's skirt (trimBelow), so a wall's
// longer plug does not poke out under the base.
// Returns { x, y, z, trimBelow }, or null when the mesh has no plug and skirt.
export function blockPlacement(triangles) {
  let m;
  try {
    m = measureBlock(triangles);
  } catch {
    return null;
  }
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (let i = 0; i < triangles.length; i += 3) {
    if (triangles[i] < minX) minX = triangles[i];
    if (triangles[i] > maxX) maxX = triangles[i];
    if (triangles[i + 1] < minY) minY = triangles[i + 1];
    if (triangles[i + 1] > maxY) maxY = triangles[i + 1];
  }
  const round = (v) => Math.round(v * 100) / 100;
  return {
    x: round((minX + maxX) / 2 - m.centerX),
    y: round((minY + maxY) / 2 - m.centerY),
    z: round(m.zMin + BASE_SKIRT_MID_Z - m.skirtMidZ),
    trimBelow: BASE_TOP_Z
  };
}
