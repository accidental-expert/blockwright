// Serves the built page (build/), the library (/library) and the local API
// (/api) on this computer. `npm start` (start.js) and the desktop app
// (electron/main.js) both run it; neither needs Vite to serve.

import { createReadStream, existsSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, resolve, sep } from 'node:path';
import { projectDir } from './config.js';
import { createLibraryMiddleware } from './library-middleware.js';
import { createApiHandler } from './local-api.js';

export const BUILD_DIR = join(projectDir, 'build');

const CONTENT_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.wasm': 'application/wasm',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.md': 'text/markdown; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8'
};

// The file in `root` for the URL path `urlPath`, or null when there is none or
// the path leads out of `root`. "/" and folders give their index.html.
export function staticFile(root, urlPath) {
  let decoded;
  try {
    decoded = decodeURIComponent(urlPath.split('?')[0]);
  } catch {
    return null;
  }
  if (decoded.includes('\0')) return null;
  const base = resolve(root);
  let path = resolve(base, `.${decoded.startsWith('/') ? decoded : `/${decoded}`}`);
  if (path !== base && !path.startsWith(base + sep)) return null;
  if (existsSync(path) && statSync(path).isDirectory()) path = join(path, 'index.html');
  return existsSync(path) && statSync(path).isFile() ? path : null;
}

function sendStatic(request, response, path) {
  const stat = statSync(path);
  response.statusCode = 200;
  response.setHeader('Content-Type', CONTENT_TYPES[extname(path).toLowerCase()] ?? 'application/octet-stream');
  response.setHeader('Content-Length', stat.size);
  // index.html names the hashed assets, so it must not be kept; the assets can be.
  response.setHeader('Cache-Control', extname(path) === '.html' ? 'no-cache' : 'max-age=31536000, immutable');
  if (request.method === 'HEAD') return response.end();
  createReadStream(path).pipe(response);
}

function notFound(response) {
  response.statusCode = 404;
  response.setHeader('Content-Type', 'text/plain; charset=utf-8');
  response.end('Not found');
}

// True when the Host header names this server in a way no other web site can:
// an IP address, localhost (or a name under .localhost), or one of `allowedHosts`.
// A site that points its own name at this computer (DNS rebinding) sends that
// name, and is refused before it can read the API or the library.
export function hostAllowed(hostHeader, allowedHosts = []) {
  if (typeof hostHeader !== 'string' || hostHeader === '') return false;
  const match = /^(\[[0-9a-f:.]+\]|[^:\[\]]+)(?::(\d+))?$/i.exec(hostHeader.trim());
  if (!match) return false;
  const name = match[1].toLowerCase().replace(/\.$/, '');
  if (name.startsWith('[')) return true; // an IPv6 address
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(name)) return true;
  if (name === 'localhost' || name.endsWith('.localhost')) return true;
  return allowedHosts.some((allowed) => allowed.trim().toLowerCase().replace(/\.$/, '') === name);
}

// Calls `handler` with the request's URL made relative to `prefix`, as Connect
// does for middleware mounted at a path, and restores it afterwards.
function mounted(prefix, handler, request, response, next) {
  const original = request.url;
  request.url = original.slice(prefix.length) || '/';
  return handler(request, response, () => {
    request.url = original;
    next();
  });
}

// Starts the server. `runner` is the library runner (library-runner.js);
// `reveal(path)` replaces how files are shown in the file manager (see
// local-api.js); `updates` is the desktop app's self-update (updates.js). Resolves { server, url, port } once it listens. With
// `fallbackPort`, a port that is taken is replaced by any free port.
export function startServer({ host = '127.0.0.1', port = 8080, allowedHosts = [], configPath, runner, reveal, trash, updates, root = BUILD_DIR, fallbackPort = false }) {
  if (!existsSync(join(root, 'index.html'))) throw new Error(`The page is not built: ${join(root, 'index.html')} is missing. Run npm run build.`);
  const api = createApiHandler({ ...(configPath ? { configPath } : {}), runner, ...(reveal ? { reveal } : {}), ...(trash ? { trash } : {}), ...(updates ? { updates } : {}) });
  const library = createLibraryMiddleware({ configPath });

  const server = createServer((request, response) => {
    if (!hostAllowed(request.headers.host, allowedHosts)) {
      response.statusCode = 403;
      response.setHeader('Content-Type', 'text/plain; charset=utf-8');
      return response.end('Blockwright does not answer to this address. Open it by its IP address or localhost, or add the name to "allowedHosts" in the settings file.');
    }
    const path = request.url.split('?')[0];
    const fallThrough = () => notFound(response);
    if (path === '/api' || path.startsWith('/api/')) return mounted('/api', api, request, response, fallThrough);
    if (path.startsWith('/library/')) return mounted('/library', library, request, response, fallThrough);
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      response.statusCode = 405;
      return response.end();
    }
    const file = staticFile(root, path);
    return file ? sendStatic(request, response, file) : fallThrough();
  });

  return new Promise((resolvePromise, reject) => {
    const listen = (tryPort) => {
      server.once('error', (error) => {
        if (error.code === 'EADDRINUSE' && fallbackPort && tryPort !== 0) return listen(0);
        if (error.code === 'EADDRINUSE') return reject(new Error(`Port ${tryPort} is in use. Is Blockwright already running? Set "port" in blockwright.config.json to use another.`));
        reject(error);
      });
      server.listen(tryPort, host, () => {
        const actual = server.address().port;
        const shownHost = host.includes(':') ? `[${host}]` : host;
        resolvePromise({ server, port: actual, url: `http://${shownHost}:${actual}/` });
      });
    };
    listen(port);
  });
}
