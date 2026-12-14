// Worker thread for the catalog check (catalog-check.js). Reads STL files,
// hashes each one's geometry and draws its review picture when it has none.
//
// Input (workerData):  { files: [{ key, path }], renderDir }
// Output (messages):   { key, geometry } or { key, error } for each file, then { done: true }

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parentPort, threadId, workerData } from 'node:worker_threads';
import { geometryHash } from './catalog-check.js';
import { renderStl } from './render-stl.js';

mkdirSync(workerData.renderDir, { recursive: true });
for (const { key, path } of workerData.files) {
  try {
    const buffer = readFileSync(path);
    const geometry = geometryHash(buffer);
    const picture = join(workerData.renderDir, `${geometry}.jpg`);
    if (!existsSync(picture)) {
      // Two blocks with the same model may be drawn at once: each worker writes its own temporary file.
      const temporary = `${picture}.${process.pid}-${threadId}.part`;
      writeFileSync(temporary, renderStl(buffer));
      renameSync(temporary, picture);
    }
    parentPort.postMessage({ key, geometry });
  } catch (error) {
    parentPort.postMessage({ key, error: error.message });
  }
}
parentPort.postMessage({ done: true });
