// Worker thread for the catalog check (catalog-check.js). Reads STL files and
// sends back a hash of each one's geometry.
//
// Input (workerData):  { files: [{ key, path }] }
// Output (messages):   { key, geometry } or { key, error } for each file, then { done: true }

import { readFileSync } from 'node:fs';
import { parentPort, workerData } from 'node:worker_threads';
import { geometryHash } from './catalog-check.js';

for (const { key, path } of workerData.files) {
  try {
    parentPort.postMessage({ key, geometry: geometryHash(readFileSync(path)) });
  } catch (error) {
    parentPort.postMessage({ key, error: error.message });
  }
}
parentPort.postMessage({ done: true });
