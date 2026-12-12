// Loads the blocks a layout uses: the STL triangles for the 3D view, and a
// top-down picture for the 2D grid. Each block is read once, a few at a time.

import { SvelteMap } from 'svelte/reactivity';
import { libraryUrl } from './catalog.js';
import { blockSurface, modelCenter } from './layout.js';
import { parseStl } from './stl.js';
import { createTopViewRenderer } from './topView.js';

const PARALLEL = 4;

// Returns:
//   blocks    SvelteMap of version id -> { triangles, box, center, top, surface } once loaded, where
//             box is { min: [x, y, z], max: [x, y, z] } and top is an ImageBitmap
//             looking straight down with +Y up, square, around the box centre,
//             center is the [x, y] that goes over the middle of its cells (see modelCenter),
//             and surface is its top and bottom surfaces, for stacking (see surfaceMaps)
//   errors    SvelteMap of version id -> message
//   load(version)   queues a block; asking again does nothing
//   pending   the number of blocks still loading
//   destroy()
export function createLayoutBlocks() {
  const blocks = new SvelteMap();
  const errors = new SvelteMap();
  const queued = new Set();
  const waiting = [];
  let running = 0;
  let renderer = null;
  let drawing = Promise.resolve();
  let destroyed = false;
  const state = $state({ pending: 0 });

  async function read(version) {
    const response = await fetch(libraryUrl(version.file));
    if (!response.ok) throw new Error(`the STL could not be downloaded (HTTP ${response.status})`);
    const triangles = parseStl(await response.arrayBuffer());
    const min = [Infinity, Infinity, Infinity];
    const max = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < triangles.length; i += 3) {
      for (let axis = 0; axis < 3; axis++) {
        const value = triangles[i + axis];
        if (value < min[axis]) min[axis] = value;
        if (value > max[axis]) max[axis] = value;
      }
    }
    const blob = await (drawing = drawing.then(() => {
      renderer ??= createTopViewRenderer();
      return renderer.render(triangles);
    }));
    const top = await createImageBitmap(blob);
    const center = modelCenter(version, triangles, { min, max });
    return { triangles, box: { min, max }, center, top, surface: blockSurface(version, triangles, { min, max }, center) };
  }

  function pump() {
    while (running < PARALLEL && waiting.length && !destroyed) {
      const version = waiting.shift();
      running++;
      read(version)
        .then(
          (block) => !destroyed && blocks.set(version.id, block),
          (error) => !destroyed && errors.set(version.id, error.message)
        )
        .finally(() => {
          running--;
          state.pending--;
          pump();
        });
    }
  }

  function load(version) {
    if (!version || queued.has(version.id)) return;
    queued.add(version.id);
    state.pending++;
    waiting.push(version);
    pump();
  }

  function destroy() {
    destroyed = true;
    waiting.length = 0;
    for (const block of blocks.values()) block.top.close?.();
    renderer?.dispose();
  }

  return {
    blocks,
    errors,
    load,
    destroy,
    get pending() {
      return state.pending;
    }
  };
}
