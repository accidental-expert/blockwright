// Draws an STL as a small shaded picture, seen from the open side and above
// like the pictures in the set PDFs, for the review page (see catalog-check.js).
// A plain z-buffer rasteriser: no GPU, so it runs in the library build.

import jpeg from 'jpeg-js';

const AZIMUTH = (55 * Math.PI) / 180; // walls at the back, like the PDF pictures
const ELEVATION = (30 * Math.PI) / 180;
// Light from the upper left, in view space (x right, y up, z toward the viewer).
const LIGHT = normalize([-0.45, 0.6, 0.66]);
const BACKGROUND = [242, 239, 232];
const COLOR = [196, 178, 148];

function normalize([x, y, z]) {
  const length = Math.hypot(x, y, z) || 1;
  return [x / length, y / length, z / length];
}

// The triangle corners of a binary or ASCII STL as a Float32Array of x, y, z.
export function stlPoints(buffer) {
  if (buffer.length >= 84 && buffer.length === 84 + buffer.readUInt32LE(80) * 50) {
    const triangles = buffer.readUInt32LE(80);
    const points = new Float32Array(triangles * 9);
    for (let i = 0; i < triangles; i++) {
      const offset = 84 + i * 50 + 12;
      for (let j = 0; j < 9; j++) points[i * 9 + j] = buffer.readFloatLE(offset + j * 4);
    }
    return points;
  }
  const values = [];
  const vertex = /vertex\s+(\S+)\s+(\S+)\s+(\S+)/g;
  const text = buffer.toString('latin1');
  let match;
  while ((match = vertex.exec(text)) !== null) values.push(Number(match[1]), Number(match[2]), Number(match[3]));
  return new Float32Array(values.slice(0, values.length - (values.length % 9)));
}

// Returns a JPEG of the model, `size` pixels square.
export function renderStl(buffer, { size = 256, quality = 82 } = {}) {
  const points = stlPoints(buffer);
  const scale = 2; // drawn at twice the size, then averaged down, for smooth edges
  const width = size * scale;
  const count = points.length / 3;
  // View space: turn around the vertical axis, then tilt down.
  const cosA = Math.cos(AZIMUTH);
  const sinA = Math.sin(AZIMUTH);
  const cosE = Math.cos(ELEVATION);
  const sinE = Math.sin(ELEVATION);
  const view = new Float32Array(points.length);
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (let i = 0; i < count; i++) {
    const x = points[i * 3];
    const y = points[i * 3 + 1];
    const z = points[i * 3 + 2];
    const x1 = x * cosA - y * sinA;
    const y1 = x * sinA + y * cosA;
    const sx = x1;
    const sy = z * cosE + y1 * sinE;
    const depth = y1 * cosE - z * sinE; // larger is further away
    view[i * 3] = sx;
    view[i * 3 + 1] = sy;
    view[i * 3 + 2] = depth;
    if (sx < minX) minX = sx;
    if (sx > maxX) maxX = sx;
    if (sy < minY) minY = sy;
    if (sy > maxY) maxY = sy;
  }
  const margin = width * 0.06;
  const fit = Math.min((width - 2 * margin) / (maxX - minX || 1), (width - 2 * margin) / (maxY - minY || 1));
  const offsetX = (width - (maxX - minX) * fit) / 2;
  const offsetY = (width - (maxY - minY) * fit) / 2;
  for (let i = 0; i < count; i++) {
    view[i * 3] = (view[i * 3] - minX) * fit + offsetX;
    view[i * 3 + 1] = width - ((view[i * 3 + 1] - minY) * fit + offsetY); // screen y goes down
    view[i * 3 + 2] *= fit; // same scale as x and y, so the normals stay true
  }

  const depthBuffer = new Float32Array(width * width).fill(Infinity);
  const shade = new Float32Array(width * width).fill(-1);
  for (let t = 0; t < count / 3; t++) {
    const a = t * 9;
    const ax = view[a], ay = view[a + 1], az = view[a + 2];
    const bx = view[a + 3], by = view[a + 4], bz = view[a + 5];
    const cx = view[a + 6], cy = view[a + 7], cz = view[a + 8];
    // Face normal in view space, from the original points turned the same way.
    const ux = bx - ax, uy = by - ay, uz = bz - az;
    const vx = cx - ax, vy = cy - ay, vz = cz - az;
    // Screen y is flipped and depth points away, so flip both to get a right-handed frame.
    let nx = -(uy * vz - uz * vy);
    let ny = uz * vx - ux * vz;
    let nz = -(ux * vy - uy * vx);
    const length = Math.hypot(nx, ny, nz) || 1;
    nx /= length;
    ny /= length;
    nz /= length;
    // Winding is not reliable in every file: light both sides.
    const light = 0.28 + 0.72 * Math.abs(nx * LIGHT[0] + ny * LIGHT[1] + nz * LIGHT[2]);

    const x0 = Math.max(0, Math.floor(Math.min(ax, bx, cx)));
    const x1 = Math.min(width - 1, Math.ceil(Math.max(ax, bx, cx)));
    const y0 = Math.max(0, Math.floor(Math.min(ay, by, cy)));
    const y1 = Math.min(width - 1, Math.ceil(Math.max(ay, by, cy)));
    const area = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
    if (Math.abs(area) < 1e-9 || x1 - x0 <= 1 && y1 - y0 <= 1) {
      // Smaller than a pixel: mark the pixel it falls in.
      const px = Math.round((ax + bx + cx) / 3);
      const py = Math.round((ay + by + cy) / 3);
      if (px < 0 || py < 0 || px >= width || py >= width) continue;
      const depth = (az + bz + cz) / 3;
      const index = py * width + px;
      if (depth < depthBuffer[index]) {
        depthBuffer[index] = depth;
        shade[index] = light;
      }
      continue;
    }
    for (let py = y0; py <= y1; py++) {
      for (let px = x0; px <= x1; px++) {
        const x = px + 0.5;
        const y = py + 0.5;
        const w0 = ((bx - x) * (cy - y) - (by - y) * (cx - x)) / area;
        const w1 = ((cx - x) * (ay - y) - (cy - y) * (ax - x)) / area;
        const w2 = 1 - w0 - w1;
        if (w0 < 0 || w1 < 0 || w2 < 0) continue;
        const depth = w0 * az + w1 * bz + w2 * cz;
        const index = py * width + px;
        if (depth < depthBuffer[index]) {
          depthBuffer[index] = depth;
          shade[index] = light;
        }
      }
    }
  }

  // Average each scale x scale square into one pixel.
  const data = Buffer.alloc(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const sum = [0, 0, 0];
      for (let dy = 0; dy < scale; dy++) {
        for (let dx = 0; dx < scale; dx++) {
          const s = shade[(y * scale + dy) * width + x * scale + dx];
          for (let c = 0; c < 3; c++) sum[c] += s < 0 ? BACKGROUND[c] : Math.min(255, COLOR[c] * s * 1.15);
        }
      }
      const offset = (y * size + x) * 4;
      for (let c = 0; c < 3; c++) data[offset + c] = Math.round(sum[c] / (scale * scale));
      data[offset + 3] = 255;
    }
  }
  return jpeg.encode({ width: size, height: size, data }, quality).data;
}
