// Talks to the setup API that `npm start` adds to the local server (tools/local-api.js).
//
// A static copy of the page, or `npm run dev`, has no API. There, /api/status
// gives a 404 or the page's own HTML, and fetchStatus returns null.

const STATUS_URL = './api/status';
const SETTINGS_URL = './api/settings';

// Returns the server status, or null when there is no setup API:
//   { configured, problem, settings: { stlFolder, libraryFolder }, hasCatalog, pathExample,
//     build: { status: 'idle' | 'running' | 'done' | 'failed', log, error, startedAt, finishedAt,
//              skipped: [{ path, reason }], skippedCount, about, logFile } }
export async function fetchStatus() {
  try {
    const response = await fetch(STATUS_URL, { cache: 'no-store' });
    if (!response.ok || !/application\/json/.test(response.headers.get('content-type') ?? '')) return null;
    return await response.json();
  } catch {
    return null;
  }
}

// Sends { stlFolder, libraryFolder }. Returns { ok: true, status } when the
// server saved them and started a build, or { ok: false, message, errors },
// where errors maps a setting to the problem with it.
export async function saveSettings(settings) {
  let response;
  try {
    response = await fetch(SETTINGS_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(settings)
    });
  } catch (error) {
    return { ok: false, message: `The catalog server did not answer (${error.message}). Is npm start still running?`, errors: {} };
  }
  const body = await response.json().catch(() => ({}));
  if (response.ok) return { ok: true, status: body };
  return { ok: false, message: body.message ?? `The settings were not saved (HTTP ${response.status}).`, errors: body.errors ?? {} };
}

// Lists a folder on the computer that runs the server, for the folder picker.
// Returns { ok: true, listing: { path, parent, folders, stlFiles, pdfFiles, places, problem } }
// or { ok: false, message }.
// With newFolder, the server first makes that folder inside path, and lists the new folder.
// With hidden, hidden folders are listed too.
export async function listFolders(path, newFolder, hidden = false) {
  let response;
  try {
    response = await fetch('./api/folders', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path, ...(newFolder === undefined ? {} : { newFolder }), ...(hidden ? { hidden } : {}) }) });
  } catch (error) {
    return { ok: false, message: `The Blockwright server did not answer (${error.message}). Is it still running?` };
  }
  const body = await response.json().catch(() => ({}));
  if (response.ok) return { ok: true, listing: body };
  return { ok: false, message: body.message ?? `The folder could not be listed (HTTP ${response.status}).` };
}

async function postJson(url, body) {
  let response;
  try {
    response = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  } catch (error) {
    return { ok: false, message: `The Blockwright server did not answer (${error.message}). Is it still running?` };
  }
  const answer = await response.json().catch(() => ({}));
  if (response.ok) return { ok: true, body: answer };
  return { ok: false, message: answer.message ?? `The request failed (HTTP ${response.status}).` };
}

// Adds up the STL and PDF files in the STL folder, before organize copies them.
// Returns { ok: true, body: { stlFiles, pdfFiles, bytes, freeBytes } } or { ok: false, message }.
export function folderSize(path, libraryFolder) {
  return postJson('./api/folder-size', { path, libraryFolder });
}

// Stops the running library build. Returns { ok: true, body: status } or { ok: false, message }.
export function stopBuild() {
  return postJson('./api/build/stop', {});
}

const UPDATE_URL = './api/update';

// The desktop app's self-update state (see tools/updates.js), or null when this copy does not update itself.
export async function fetchUpdate() {
  try {
    const response = await fetch(UPDATE_URL, { cache: 'no-store' });
    if (!response.ok || !/application\/json/.test(response.headers.get('content-type') ?? '')) return null;
    return await response.json();
  } catch {
    return null;
  }
}

// Sends { action: 'check' | 'download' | 'install' } or { auto }. Returns { ok: true, body: state } or { ok: false, message }.
export function sendUpdate(request) {
  return postJson(UPDATE_URL, request);
}

// Bytes as "61.2 GB" or "350 MB".
export function formatBytes(bytes) {
  if (bytes >= 1e9) return `${(bytes / 1e9).toFixed(1)} GB`;
  if (bytes >= 1e6) return `${Math.round(bytes / 1e6)} MB`;
  return `${Math.max(0, Math.round(bytes / 1e3))} KB`;
}

const PICTURE_URL = './api/picture';
// Pictures are made at most this many pixels on their longer side before they are sent.
const PICTURE_MAX_SIDE = 1200;

// Shrinks an image file to PICTURE_MAX_SIDE and encodes it as WebP, which keeps
// transparency. Returns a data URL.
async function shrinkPicture(file) {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, PICTURE_MAX_SIDE / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/webp', 0.9));
  if (!blob) throw new Error('the browser could not encode the picture');
  return await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

// Sets the custom picture of block `id` from an image File, or removes it when
// `file` is null. Returns { ok: true, picture } or { ok: false, message }.
export async function savePicture(id, file) {
  let body;
  try {
    body = file ? { id, image: await shrinkPicture(file) } : { id, remove: true };
  } catch (error) {
    return { ok: false, message: `The picture could not be read (${error.message}). Try a JPEG, PNG or WebP image.` };
  }
  let response;
  try {
    response = await fetch(PICTURE_URL, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  } catch (error) {
    return { ok: false, message: `The catalog server did not answer (${error.message}). Is npm start still running?` };
  }
  const answer = await response.json().catch(() => ({}));
  if (response.ok) return { ok: true, picture: answer.picture };
  return { ok: false, message: answer.message ?? `The picture was not saved (HTTP ${response.status}).` };
}

// The layout files in the STL folder: [{ folder, path, name, modified }], or null without the API.
export async function listLayoutFiles() {
  try {
    const response = await fetch('./api/layouts', { cache: 'no-store' });
    if (!response.ok) return null;
    return (await response.json()).layouts;
  } catch {
    return null;
  }
}

// One layout file as parsed JSON. Throws an Error with the server's message.
export async function readLayoutFile(path) {
  const response = await fetch(`./api/layout?path=${encodeURIComponent(path)}`, { cache: 'no-store' });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.message ?? `HTTP ${response.status}`);
  return body;
}

// Saves a layout to Maps/Your-Maps/ in the STL folder. `path` is where it was opened
// from, or null. Returns { ok: true, path } or { ok: false, message }.
export async function saveLayoutFile(path, layout) {
  try {
    const response = await fetch('./api/layout', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path, layout }) });
    const body = await response.json().catch(() => ({}));
    return response.ok ? { ok: true, path: body.path } : { ok: false, message: body.message ?? `HTTP ${response.status}` };
  } catch (error) {
    return { ok: false, message: `The catalog server did not answer (${error.message}).` };
  }
}

// Saves a block's notes and the owner's tags, and a custom block's new name ('' keeps the file name)
// and categories (empty goes back to the automatic ones).
// Returns { ok: true, model: { name, notes } } or { ok: false, message }.
export async function saveNotes(id, notes, name = null, tags = [], categories = []) {
  try {
    const response = await fetch('./api/notes', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id, notes, name, tags, categories }) });
    const body = await response.json().catch(() => ({}));
    return response.ok ? { ok: true, model: body } : { ok: false, message: body.message ?? `HTTP ${response.status}` };
  } catch (error) {
    return { ok: false, message: `The catalog server did not answer (${error.message}).` };
  }
}

// Asks the server to show a block's STL in this computer's file manager.
// Returns { ok: true } or { ok: false, message }.
export function revealBlock(id) {
  return reveal({ id });
}

// Shows a layout file (a path from listLayoutFiles or saveLayoutFile) in the file manager.
export function revealLayout(path) {
  return reveal({ layout: path });
}

// Opens the Maps folder in the STL folder (made if missing) in the file manager.
export function revealMaps() {
  return reveal({ maps: true });
}

async function reveal(request) {
  try {
    const response = await fetch('./api/reveal', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(request) });
    const body = await response.json().catch(() => ({}));
    return response.ok ? { ok: true } : { ok: false, message: body.message ?? `HTTP ${response.status}` };
  } catch (error) {
    return { ok: false, message: `The catalog server did not answer (${error.message}).` };
  }
}

// The printers plates can be made for: { margin, printers: [{ id, label, slicer, slicerId, vendor,
// profiles, chosen, problem }] }, or null without the server. `profiles` is the folder of the
// slicer's printer profiles, or null with `problem` saying why.
export async function plateOptions() {
  try {
    const response = await fetch('./api/plates');
    return response.ok ? await response.json() : null;
  } catch {
    return null;
  }
}

// Uses `path` as the folder of slicer `slicer`'s printer profiles, or with null
// goes back to looking in the usual places. Returns { ok: true, body } with
// the printers as plateOptions gives them, or { ok: false, message }.
export function setSlicerProfiles(slicer, path) {
  return postJson('./api/slicer-profiles', { slicer, path });
}

// Packs blocks onto print plates and writes a 3MF and a plate list to 3mf-Plates/<title>/.
// `blocks` and `skipped` are [{ id, qty }]. Returns { ok: true, folder, file, list, plates }
// or { ok: false, message }.
export async function makePlates(title, printer, blocks, skipped) {
  try {
    const response = await fetch('./api/plates', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ title, printer, blocks, skipped }) });
    const body = await response.json().catch(() => ({}));
    return response.ok ? { ok: true, ...body } : { ok: false, message: body.message ?? `HTTP ${response.status}` };
  } catch (error) {
    return { ok: false, message: `The catalog server did not answer (${error.message}).` };
  }
}

// Shows a file in 3mf-Plates/ (a path relative to 3mf-Plates/) in the file manager.
export function revealBuild(path) {
  return reveal({ build: path });
}

// Saves review marks: changes = [{ id, status: 'ok' | 'wrong' | null, note }].
// Returns { ok: true, notes } or { ok: false, message }.
export async function saveReview(changes) {
  try {
    const response = await fetch('./api/review', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ changes }) });
    const answer = await response.json().catch(() => ({}));
    return response.ok ? { ok: true, notes: answer.notes } : { ok: false, message: answer.message ?? `The review was not saved (HTTP ${response.status}).` };
  } catch (error) {
    return { ok: false, message: `The catalog server did not answer (${error.message}).` };
  }
}

// Saves a block made in the app to Custom Blocks/ in the STL folder; the server then rebuilds the library.
// `stl` is an ArrayBuffer. Returns { ok: true, path } or { ok: false, message, exists }.
// `categories` are category ids written to the block's note file (see block-notes.js).
export async function saveCustomBlock(name, stl, replace = false, categories = []) {
  const bytes = new Uint8Array(stl);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  try {
    const response = await fetch('./api/custom-block', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name, stl: btoa(binary), replace, categories }) });
    const body = await response.json().catch(() => ({}));
    return response.ok ? { ok: true, path: body.path } : { ok: false, message: body.message ?? `HTTP ${response.status}`, exists: body.exists === true };
  } catch (error) {
    return { ok: false, message: `The catalog server did not answer (${error.message}).` };
  }
}

// Moves a custom block's STL, notes and picture to the system trash; the server then rebuilds the library.
// Returns { ok: true, moved } or { ok: false, message }.
export async function deleteCustomBlock(id) {
  try {
    const response = await fetch('./api/custom-block/delete', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id }) });
    const body = await response.json().catch(() => ({}));
    return response.ok ? { ok: true, moved: body.moved ?? [] } : { ok: false, message: body.message ?? `HTTP ${response.status}` };
  } catch (error) {
    return { ok: false, message: `The catalog server did not answer (${error.message}).` };
  }
}

// The owner's collection (see tools/collection.js). Returns { ok: true, blocks } or { ok: false, message }.
export async function fetchCollection() {
  try {
    const response = await fetch('./api/collection', { cache: 'no-store' });
    const answer = await response.json().catch(() => ({}));
    return response.ok ? { ok: true, blocks: answer.blocks ?? {} } : { ok: false, message: answer.message ?? `The collection could not be read (HTTP ${response.status}).` };
  } catch (error) {
    return { ok: false, message: `The catalog server did not answer (${error.message}).` };
  }
}

// Changes the collection: changes = [{ id, printed, painted } | { id, remove: true }];
// replace empties it first. Returns { ok: true, blocks } or { ok: false, message }.
export async function saveCollection(changes, replace = false) {
  try {
    const response = await fetch('./api/collection', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ changes, replace }) });
    const answer = await response.json().catch(() => ({}));
    return response.ok ? { ok: true, blocks: answer.blocks } : { ok: false, message: answer.message ?? `The collection was not saved (HTTP ${response.status}).` };
  } catch (error) {
    return { ok: false, message: `The catalog server did not answer (${error.message}).` };
  }
}
