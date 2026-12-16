// Worker thread for print plates (plates.js): makes the compressed mesh file of
// each block it is given.
//
// Input (workerData):  { jobs: [{ key, stlPath, meshId, code }] }
// Output (messages):   { key, size, entry } for each block, or { key, error } (and it
//                      stops), then { done: true }

import { parentPort, workerData } from 'node:worker_threads';
import { blockObject } from './plates.js';

for (const job of workerData.jobs) {
  let result;
  try {
    result = blockObject(job);
  } catch (error) {
    parentPort.postMessage({ key: job.key, error: `${job.stlPath}: ${error.message}` });
    process.exit(0);
  }
  const { compressed } = result.entry;
  // The compressed bytes move to the main thread instead of being copied.
  const bytes = new Uint8Array(compressed.buffer, compressed.byteOffset, compressed.length);
  const transfer = compressed.byteOffset === 0 && compressed.length === compressed.buffer.byteLength ? [compressed.buffer] : [];
  parentPort.postMessage({ key: job.key, size: result.size, entry: { ...result.entry, compressed: transfer.length ? bytes : Uint8Array.from(bytes) } }, transfer);
}
parentPort.postMessage({ done: true });
