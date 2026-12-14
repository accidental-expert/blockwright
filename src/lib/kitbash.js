// Runs a kitbash build in a Web Worker (see kitbash.worker.js).

let worker = null;
let nextRequestId = 1;
const pending = new Map();

function startWorker() {
  worker = new Worker(new URL('./kitbash.worker.js', import.meta.url), { type: 'module' });
  worker.addEventListener('message', (event) => {
    const { type, requestId } = event.data;
    const request = pending.get(requestId);
    if (!request) return;
    if (type === 'phase') request.onPhase(event.data.label);
    else {
      pending.delete(requestId);
      if (type === 'done') request.resolve(event.data);
      else request.reject(new Error(event.data.message));
    }
  });
  worker.addEventListener('error', (event) => {
    for (const request of pending.values()) request.reject(new Error(event.message || 'The build stopped.'));
    pending.clear();
    worker.terminate();
    worker = null;
  });
}

// base: { kind: 'plain', cols, rows, top } or { kind: 'block', triangles: Float32Array, turns }
// parts: [{ label, triangles: Float32Array, scale, tipX, tipY, turn, x, y, z }]
// Resolves to { stl: ArrayBuffer, joined, loose, triangles }.
export function runKitbash(base, parts, name, onPhase = () => {}) {
  if (!worker) startWorker();
  const requestId = nextRequestId++;
  // Plain copies: Svelte state cannot be posted, and the page keeps its own meshes.
  const plainBase = base.kind === 'block' ? { kind: 'block', turns: base.turns, triangles: base.triangles.slice().buffer } : { kind: 'plain', cols: base.cols, rows: base.rows, top: base.top };
  const plainParts = parts.map((part) => ({ label: part.label, scale: part.scale, tipX: part.tipX, tipY: part.tipY, turn: part.turn, x: part.x, y: part.y, z: part.z, trimBelow: part.trimBelow ?? null, triangles: part.triangles.slice().buffer }));
  return new Promise((resolve, reject) => {
    pending.set(requestId, { resolve, reject, onPhase });
    worker.postMessage({ requestId, base: plainBase, parts: plainParts, name });
  });
}
