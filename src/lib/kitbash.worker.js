// Builds a kitbashed block with manifold-3d in a background thread (see kitbashGeometry.js).
//
// Message in:   { requestId, base, parts }
//               base.triangles and each part's triangles are ArrayBuffers of triangle soups
// Messages out: { type: 'phase', requestId, label }
//               { type: 'done', requestId, stl: ArrayBuffer, joined, loose, triangles }
//               { type: 'error', requestId, message }

import Module from 'manifold-3d';
import wasmUrl from 'manifold-3d/manifold.wasm?url';
import { buildKitbash } from './kitbashGeometry.js';
import { writeBinaryStl } from './stl.js';

let wasmPromise = null;

function loadWasm() {
  if (!wasmPromise) {
    wasmPromise = Module({ locateFile: () => wasmUrl })
      .then((wasm) => {
        wasm.setup();
        return wasm;
      })
      .catch((error) => {
        wasmPromise = null;
        throw error;
      });
  }
  return wasmPromise;
}

self.addEventListener('message', async (event) => {
  const { requestId, base, parts, name } = event.data;
  const phase = (label) => self.postMessage({ type: 'phase', requestId, label });
  try {
    phase('Loading the geometry library');
    const wasm = await loadWasm();
    const result = buildKitbash(
      wasm,
      base.kind === 'block' ? { ...base, triangles: new Float32Array(base.triangles) } : base,
      parts.map((part) => ({ ...part, triangles: new Float32Array(part.triangles) })),
      phase
    );
    phase('Writing the STL file');
    const stl = writeBinaryStl(result.triangles, `Kitbash ${name ?? ''}`.trim());
    self.postMessage({ type: 'done', requestId, stl, joined: result.joined, loose: result.loose, triangles: result.triangles.length / 9 }, [stl]);
  } catch (error) {
    self.postMessage({ type: 'error', requestId, message: error instanceof Error ? error.message : String(error) });
  }
});
