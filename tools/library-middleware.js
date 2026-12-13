// Serves /library from the library folder: the catalog, pictures, STL files
// and PDFs. Used by `npm run dev` (vite.config.js) and by serve.js, which
// `npm start` and the desktop app run.
//
// The folder is read for each request, because the setup form can change it.
// Set BLOCKWRIGHT_LIBRARY (or the old DBLOCKS_LIBRARY) to use a different folder.
//
// Pictures and classic grid blocks that are not in the library yet are made
// when the page asks for them, and the rest when the server is idle (see
// on-demand.js). A HEAD request makes the file too, without sending it.

import { createReadStream, existsSync, statSync } from 'node:fs';
import { extname, resolve } from 'node:path';
import { loadConfig } from './config.js';
import { createLibraryResolver } from './library-files.js';
import { createOnDemand } from './on-demand.js';

const CONTENT_TYPES = { '.json': 'application/json', '.jpg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.pdf': 'application/pdf', '.stl': 'model/stl' };

// How often the server looks for missing files to make while it is idle.
const FILL_MS = 15000;

// The library folder of the settings at `configPath` (the default settings without it).
export function libraryDir(configPath) {
  const override = process.env.BLOCKWRIGHT_LIBRARY ?? process.env.DBLOCKS_LIBRARY;
  if (override) return resolve(override);
  try {
    return loadConfig(configPath).libraryFolder;
  } catch {
    return resolve('library');
  }
}

// Returns middleware(request, response, next) for requests under /library,
// with request.url relative to /library. It starts making missing files in
// the background when it is made, so make it only when a server starts.
export function createLibraryMiddleware({ configPath } = {}) {
  const onDemand = createOnDemand();
  const fill = () => {
    if (!onDemand.busy) onDemand.fill(libraryDir(configPath));
  };
  setTimeout(fill, 2000).unref();
  setInterval(fill, FILL_MS).unref();
  const resolveLibraryFile = createLibraryResolver();

  // Serves one file from the library, or passes the request on. A library built
  // without copies serves its STL files and PDFs from the source folder.
  return async function libraryMiddleware(request, response, next) {
    try {
      const library = libraryDir(configPath);
      const libraryPath = decodeURIComponent(request.url.split('?')[0]).replace(/^\/+/, '');
      const path = resolveLibraryFile(library, libraryPath);
      if (!path) return next();
      if (!existsSync(path) && !(await onDemand.make(library, libraryPath))) return next();
      const stat = statSync(path);
      if (!stat.isFile()) return next();
      response.setHeader('Content-Type', CONTENT_TYPES[extname(path).toLowerCase()] ?? 'application/octet-stream');
      response.setHeader('Content-Length', stat.size);
      if (request.method === 'HEAD') return response.end();
      createReadStream(path).pipe(response);
    } catch {
      next();
    }
  };
}
