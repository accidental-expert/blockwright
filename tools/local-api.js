// The setup API that `npm start` adds to the local server.
//
//   GET  /api/status    the settings, whether a library exists, and the build progress
//   POST /api/build/stop  stops a running library build (the next build continues from there)
//   POST /api/folder-size { path, libraryFolder } adds up the STL and PDF sizes in path, and the free space at libraryFolder
//   POST /api/folders   { path } lists the subfolders of a folder, for the folder picker;
//                       { path, newFolder } makes the folder newFolder in path first
//   POST /api/settings  checks { stlFolder, organize, libraryFolder }, writes them to the
//                       config file, and starts a library build
//   POST /api/picture   { id, image } sets the custom picture of a block without one from
//                       its set PDF; image is a JPEG, PNG or WebP image as base64 or a data
//                       URL. { id, remove: true } removes it. See custom-pictures.js.
//   POST /api/notes     { id, notes, name, tags, categories } saves a block's notes and tags, and a custom block's name and categories
//                       (see block-notes.js)
//   POST /api/review    { changes: [{ id, status: "ok" | "wrong" | null, note }] } saves what the
//                       review page found (see review-notes.js); answers { notes }
//   POST /api/reveal    { id } or { layout: path } shows the block's STL, or a layout file
//                       ({ maps: true }: the Maps folder; a set download map: its file or zip),
//                       in this computer's file manager
//   GET  /api/layouts   the layout files in the STL folder (see layout-files.js)
//   GET  /api/layout?path=<relative path>   one layout file
//   POST /api/layout    { path, layout } saves a layout to Maps/Your-Maps/; answers { path }
//   GET  /api/plates    the printers plates can be made for, and where their slicer profiles are
//   POST /api/plates    { title, printer, blocks: [{ id, qty }], skipped: [{ id, qty }] } packs the
//                       blocks onto print plates and writes a project 3MF and a plate list to
//                       3mf-Plates/<title>/ in the STL folder, or <platesFolder>/<title>/ (see
//                       plates.js); answers { folder, build, file, list, plates }
//   POST /api/slicer-profiles { slicer, path } uses the folder `path` for the slicer's printer
//                       profiles (null goes back to looking in the usual places); answers like
//                       GET /api/plates
//   POST /api/custom-block { name, stl, replace } saves a block made in the app (stl: base64 of a
//                       binary STL) to Custom Blocks/ in the STL folder and rebuilds the library
//                       (see custom-blocks.js); answers { path }. 409 with exists: true when the name is taken.
//   POST /api/custom-block/delete { id } moves a custom block's STL, notes and picture to the
//                       system trash and rebuilds the library; answers { moved }
//   POST /api/reveal    { build: path } shows a file in 3mf-Plates/ (path relative to 3mf-Plates/)
//   GET  /api/collection  the owner's printed and painted counts (see collection.js): { blocks, file }
//   POST /api/collection  { changes: [{ id, printed, painted } or { id, addPrinted, addPainted }], replace }
//                       changes them; answers { blocks }
//   GET  /api/update    the desktop app's self-update (see updates.js): its state and { auto }, whether
//                       it checks at startup. 404 when this copy cannot update itself, as under `npm start`
//   POST /api/update    { action: "check" | "download" | "install" } or { auto: true | false }; answers like GET
//
// The API exists only under `npm start`. A static copy of the page gets a 404
// for /api/status and then loads the library directly. So does a device on the
// network when the server is open to it: the API answers this computer only,
// since it names folders and holds the owner's layouts and collection.
//
// The POST routes write files, so they only accept a request that:
//   - comes from this computer (a loopback address), even when the server is open to the network
//   - has an Origin header that matches the server, so other web sites cannot send it
//   - is JSON, which a cross-site form cannot send without a CORS preflight

import { existsSync, readFileSync, statSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, resolve, sep } from 'node:path';
import { MAX_CUSTOM_STL_BYTES, deleteCustomBlock, saveCustomBlock, trashWithGio } from './custom-blocks.js';
import { defaultConfigPath, loadConfig, pathExample, saveCheckForUpdates, saveSettings, saveSlicerProfiles, validateSettings } from './config.js';
import { folderSize, freeSpace, listFolders, makeFolder } from './folders.js';
import { MAX_PICTURE_BYTES, setCustomPicture, sourcePathFor, stlPathFor } from './custom-pictures.js';
import { MAX_NOTES_LENGTH, setBlockNotes } from './block-notes.js';
import { PURPOSES } from './catalog-lib.js';
import { MAX_REVIEW_NOTE_LENGTH, setReviewNotes } from './review-notes.js';
import { COLLECTION_NAME, collectionPath, readCollection, setCollection } from './collection.js';
import { revealFile } from './reveal-file.js';
import { listSetMaps, readSetMap, setMapEntry } from './set-maps.js';
import { ensureMapFolders, layoutPath, listLayouts, MAX_LAYOUT_BYTES, readLayoutFile, saveLayoutFile } from './layout-files.js';
import { PRINTERS, MARGIN_MM, SLICERS, findProfiles, missingProfilesMessage, safeName, slicerFolder, writePlates } from './plates.js';
import { modelCode } from '../src/lib/catalog.js';

export const PLATES_FOLDER = '3mf-Plates';

// Where print plates go: platesFolder when set, or else 3mf-Plates/ in the STL folder.
export const platesRoot = (config) => config.platesFolder ?? join(config.stlFolder, PLATES_FOLDER);

const MAX_BODY_BYTES = 16 * 1024;
// Base64 makes an image a third larger.
const MAX_PICTURE_BODY_BYTES = Math.ceil(MAX_PICTURE_BYTES * 1.4) + 1024;
const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);

function catalogTime(libraryFolder) {
  try {
    return statSync(join(libraryFolder, 'catalog.json')).mtimeMs;
  } catch {
    return null;
  }
}

// Reads the config file and checks it. Returns the status that GET /api/status sends.
export function readStatus(configPath, runner) {
  let config;
  try {
    config = loadConfig(configPath);
  } catch (error) {
    return { configured: false, problem: error.message, settings: { stlFolder: '', organize: false, libraryFolder: '', platesFolder: '' }, hasCatalog: false, pathExample: pathExample(), build: runner.state };
  }
  const settings = { stlFolder: config.stlFolder ?? '', organize: config.organize, libraryFolder: config.libraryFolder, platesFolder: config.platesFolder ?? '' };
  let problem = null;
  if (config.found && config.stlFolder) {
    const { errors } = validateSettings(settings, { base: dirname(configPath) });
    problem = errors.stlFolder ?? errors.libraryFolder ?? null;
  }
  return {
    configured: config.found && !!config.stlFolder && !problem,
    problem,
    settings,
    hasCatalog: existsSync(join(config.libraryFolder, 'catalog.json')),
    // Changes each time the build writes the catalog, so the page knows to load it again.
    catalogTime: catalogTime(config.libraryFolder),
    pathExample: pathExample(),
    // Where the library goes when organize is off: "library" beside the settings file.
    defaultLibraryFolder: join(dirname(configPath), 'library'),
    build: runner.state
  };
}

function send(response, status, body) {
  response.statusCode = status;
  response.setHeader('Content-Type', 'application/json');
  response.setHeader('Cache-Control', 'no-store');
  response.end(JSON.stringify(body));
}

function readBody(request, limit = MAX_BODY_BYTES) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    request.on('data', (chunk) => {
      size += chunk.length;
      if (size > limit) {
        reject(new Error('too large'));
        request.destroy();
      } else chunks.push(chunk);
    });
    request.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    request.on('error', reject);
  });
}

// Returns the reason to refuse a POST, or null to accept it.
export function refusalFor(request) {
  if (!LOOPBACK.has(request.socket?.remoteAddress)) return [403, 'Changes can only be made from the computer that runs the catalog.'];
  const origin = request.headers.origin;
  if (!origin || origin !== `http://${request.headers.host}`) return [403, 'This request did not come from the catalog page.'];
  if (!/^application\/json\b/i.test(request.headers['content-type'] ?? '')) return [415, 'Send the request as JSON.'];
  return null;
}

// Returns a connect middleware for the /api routes. The paths it sees have /api removed.
// The printers plates can be made for, and where each one's slicer profiles
// were found: { id, label, slicer, slicerId, vendor, profiles, chosen, problem, lookIn }.
// `lookIn` is where to start looking for missing profiles.
function printerList(chosen) {
  return Object.entries(PRINTERS).map(([id, printer]) => {
    const found = findProfiles(printer, { chosen });
    return {
      id,
      label: printer.label,
      slicer: printer.slicer,
      slicerId: printer.slicerId,
      vendor: SLICERS[printer.slicerId].vendor,
      profiles: found?.folder ?? null,
      chosen: Boolean(chosen[printer.slicerId]),
      lookIn: found ? null : (chosen[printer.slicerId] ?? slicerFolder(SLICERS[printer.slicerId])),
      problem: found ? null : missingProfilesMessage(printer, chosen)
    };
  });
}

// `reveal(path)` shows a file in the file manager and resolves { ok, message };
// the desktop app passes Electron's own (see electron/main.js).
export function createApiHandler({ configPath = defaultConfigPath(), runner, reveal = revealFile, trash = trashWithGio, updates = null }) {
  let platesBusy = false; // one set of plates at a time: each reads hundreds of MB of STLs
  return async (request, response, next) => {
    if (!LOOPBACK.has(request.socket?.remoteAddress)) return send(response, 404, { message: 'The setup API answers only the computer that runs Blockwright.' });
    const [path, query = ''] = request.url.split('?');

    if (path === '/status') {
      if (request.method !== 'GET') return send(response, 405, { message: 'Use GET.' });
      return send(response, 200, readStatus(configPath, runner));
    }

    if (path === '/update') {
      if (!updates) return send(response, 404, { message: 'This copy of Blockwright does not update itself.' });
      const answer = () => {
        let auto = true;
        try {
          auto = loadConfig(configPath).checkForUpdates;
        } catch {
          // A broken settings file shows on the setup page.
        }
        return send(response, 200, { ...updates.state, auto });
      };
      if (request.method === 'GET') return answer();
      if (request.method !== 'POST') return send(response, 405, { message: 'Use GET or POST.' });
      const refusal = refusalFor(request);
      if (refusal) return send(response, refusal[0], { message: refusal[1] });
      let input;
      try {
        input = JSON.parse(await readBody(request));
      } catch {
        return send(response, 400, { message: 'The request was not valid JSON.' });
      }
      if (typeof input?.auto === 'boolean') {
        try {
          saveCheckForUpdates(input.auto, configPath);
        } catch (error) {
          return send(response, 500, { message: `The setting was not saved: ${error.message}` });
        }
        return answer();
      }
      if (input?.action === 'check') {
        await updates.check();
        return answer();
      }
      if (input?.action === 'download') return updates.download() ? answer() : send(response, 409, { message: 'There is no update to download.' });
      if (input?.action === 'install') {
        if (platesBusy) return send(response, 409, { message: 'Print plates are being made. Wait for them to finish, then restart.' });
        return updates.install() ? answer() : send(response, 409, { message: 'The update is not downloaded yet.' });
      }
      return send(response, 400, { message: 'Say what to do: check, download or install.' });
    }

    if (path === '/settings') {
      if (request.method !== 'POST') return send(response, 405, { message: 'Use POST.' });
      const refusal = refusalFor(request);
      if (refusal) return send(response, refusal[0], { message: refusal[1] });
      if (runner.running) return send(response, 409, { message: 'The library is being built. Wait for it to finish, then save again.' });

      let input;
      try {
        input = JSON.parse(await readBody(request));
      } catch {
        return send(response, 400, { message: 'The settings were not valid JSON.' });
      }
      const { values, errors } = validateSettings(input, { base: dirname(configPath) });
      if (Object.keys(errors).length > 0) return send(response, 422, { message: 'Some settings need a change.', errors });

      try {
        saveSettings(values, configPath);
      } catch (error) {
        return send(response, 500, { message: `The settings could not be saved: ${error.message}` });
      }
      runner.start(values);
      return send(response, 200, readStatus(configPath, runner));
    }

    if (path === '/custom-block') {
      if (request.method !== 'POST') return send(response, 405, { message: 'Use POST.' });
      const refusal = refusalFor(request);
      if (refusal) return send(response, refusal[0], { message: refusal[1] });
      if (runner.running) return send(response, 409, { message: 'The library is being built. Wait for it to finish, then save again.' });
      let input;
      try {
        input = JSON.parse(await readBody(request, Math.ceil(MAX_CUSTOM_STL_BYTES * 1.4)));
      } catch {
        return send(response, 400, { message: 'The block was too large or not valid JSON.' });
      }
      if (typeof input?.stl !== 'string') return send(response, 400, { message: 'Send the STL file.' });
      try {
        const config = loadConfig(configPath);
        const known = PURPOSES.map((purpose) => purpose.id);
        const categories = (Array.isArray(input.categories) ? input.categories : []).filter((id) => known.includes(id));
        const saved = saveCustomBlock(config.stlFolder, input.name, new Uint8Array(Buffer.from(input.stl, 'base64')), { replace: input.replace === true, categories });
        runner.start(config);
        return send(response, 200, { path: saved });
      } catch (error) {
        return send(response, error.status ?? 500, { message: error.message, ...(error.exists ? { exists: true } : {}) });
      }
    }

    if (path === '/custom-block/delete') {
      if (request.method !== 'POST') return send(response, 405, { message: 'Use POST.' });
      const refusal = refusalFor(request);
      if (refusal) return send(response, refusal[0], { message: refusal[1] });
      if (runner.running) return send(response, 409, { message: 'The library is being built. Wait for it to finish, then try again.' });
      let input;
      try {
        input = JSON.parse(await readBody(request));
      } catch {
        return send(response, 400, { message: 'The request was not valid JSON.' });
      }
      try {
        const config = loadConfig(configPath);
        const moved = await deleteCustomBlock({ library: config.libraryFolder, stlFolder: config.stlFolder, id: input?.id, trash });
        runner.start(config);
        return send(response, 200, { moved: moved.map((file) => basename(file)) });
      } catch (error) {
        return send(response, error.status ?? 500, { message: error.message });
      }
    }

    if (path === '/build/stop') {
      if (request.method !== 'POST') return send(response, 405, { message: 'Use POST.' });
      const refusal = refusalFor(request);
      if (refusal) return send(response, refusal[0], { message: refusal[1] });
      runner.stop();
      return send(response, 200, readStatus(configPath, runner));
    }

    if (path === '/folder-size') {
      if (request.method !== 'POST') return send(response, 405, { message: 'Use POST.' });
      const refusal = refusalFor(request);
      if (refusal) return send(response, refusal[0], { message: refusal[1] });
      let input;
      try {
        input = JSON.parse(await readBody(request));
      } catch {
        return send(response, 400, { message: 'The request was not valid JSON.' });
      }
      const size = folderSize(typeof input?.path === 'string' ? input.path.trim() : '');
      if (size.problem) return send(response, 422, { message: size.problem });
      const target = typeof input?.libraryFolder === 'string' && input.libraryFolder.trim() ? input.libraryFolder.trim() : null;
      return send(response, 200, { ...size, freeBytes: target ? freeSpace(target) : null });
    }

    if (path === '/folders') {
      // POST, not GET, so the loopback and same-page checks apply: folder names are private.
      if (request.method !== 'POST') return send(response, 405, { message: 'Use POST.' });
      const refusal = refusalFor(request);
      if (refusal) return send(response, refusal[0], { message: refusal[1] });
      let input;
      try {
        input = JSON.parse(await readBody(request));
      } catch {
        return send(response, 400, { message: 'The request was not valid JSON.' });
      }
      if (input?.newFolder !== undefined) {
        const made = makeFolder(input.path, input.newFolder);
        if (made.problem) return send(response, 422, { message: made.problem });
        return send(response, 200, listFolders(made.path, { hidden: input.hidden === true }));
      }
      return send(response, 200, listFolders(typeof input?.path === 'string' ? input.path : '', { hidden: input?.hidden === true }));
    }

    if (path === '/layouts' || path === '/layout') {
      const stlFolder = (() => {
        try {
          return loadConfig(configPath).stlFolder;
        } catch {
          return null;
        }
      })();
      if (!stlFolder) return send(response, 409, { message: 'Choose the STL folder in the settings first.' });

      if (path === '/layouts') {
        if (request.method !== 'GET') return send(response, 405, { message: 'Use GET.' });
        try {
          // The maps in Maps/, then the official maps the library build found in the set downloads.
          return send(response, 200, { layouts: [...listLayouts(stlFolder), ...listSetMaps(loadConfig(configPath).libraryFolder)] });
        } catch (error) {
          return send(response, 500, { message: `The layouts could not be listed: ${error.message}` });
        }
      }

      if (request.method === 'GET') {
        const wanted = new URLSearchParams(query).get('path');
        let data;
        try {
          data = readLayoutFile(stlFolder, wanted) ?? readSetMap(loadConfig(configPath).libraryFolder, wanted);
        } catch (error) {
          return send(response, 422, { message: `The layout could not be read: ${error.message}` });
        }
        return data ? send(response, 200, data) : send(response, 404, { message: 'There is no such layout file.' });
      }

      if (request.method !== 'POST') return send(response, 405, { message: 'Use GET or POST.' });
      const refusal = refusalFor(request);
      if (refusal) return send(response, refusal[0], { message: refusal[1] });
      let input;
      try {
        input = JSON.parse(await readBody(request, MAX_LAYOUT_BYTES + 1024));
      } catch {
        return send(response, 400, { message: 'The request was not valid JSON, or the layout is larger than 4 MB.' });
      }
      if (!input?.layout || !Array.isArray(input.layout.levels)) return send(response, 400, { message: 'Send the layout to save.' });
      try {
        return send(response, 200, { path: saveLayoutFile(stlFolder, input.path, input.layout) });
      } catch (error) {
        return send(response, 500, { message: `The layout was not saved: ${error.message}` });
      }
    }

    if (path === '/plates') {
      if (request.method === 'GET') {
        let config = { slicerProfiles: {}, platesFolder: null };
        try {
          config = loadConfig(configPath);
        } catch {
          // A broken settings file shows on the setup page; look in the usual places.
        }
        return send(response, 200, { margin: MARGIN_MM, printers: printerList(config.slicerProfiles), platesFolder: config.platesFolder });
      }
      if (request.method !== 'POST') return send(response, 405, { message: 'Use GET or POST.' });
      const refusal = refusalFor(request);
      if (refusal) return send(response, refusal[0], { message: refusal[1] });
      if (runner.running) return send(response, 409, { message: 'The library is being built. Wait for it to finish, then try again.' });
      if (platesBusy) return send(response, 409, { message: 'Plates are already being made. Wait for them to finish.' });
      let input;
      try {
        input = JSON.parse(await readBody(request, 256 * 1024));
      } catch {
        return send(response, 400, { message: 'The request was not valid JSON.' });
      }
      if (!PRINTERS[input?.printer]) return send(response, 400, { message: 'Choose a printer.' });
      if (!Array.isArray(input.blocks) || input.blocks.length === 0) return send(response, 400, { message: 'Choose at least one block to print.' });
      platesBusy = true;
      try {
        const config = loadConfig(configPath);
        const library = config.libraryFolder;
        const catalog = JSON.parse(readFileSync(join(library, 'catalog.json'), 'utf8'));
        const versions = new Map(catalog.models.flatMap((entry) => [entry, ...(entry.alternates ?? [])]).map((entry) => [entry.id, entry]));
        const describe = (entry) => {
          const version = versions.get(entry?.id);
          if (!version) throw Object.assign(new Error(`There is no block "${entry?.id}" in the catalog.`), { status: 400 });
          const qty = Math.round(Number(entry.qty));
          if (!(qty >= 1 && qty <= 10000)) throw Object.assign(new Error(`Say how many of ${version.name} to print.`), { status: 400 });
          return { key: version.id, code: modelCode(version) || version.set, name: version.name, qty, stlPath: stlPathFor(library, version.file) };
        };
        const blocks = input.blocks.map(describe);
        const skipped = (Array.isArray(input.skipped) ? input.skipped : []).map(describe);
        const title = typeof input.title === 'string' && input.title.trim() ? input.title.trim().slice(0, 120) : 'Untitled layout';
        const folderName = safeName(title);
        const folder = join(platesRoot(config), folderName);
        const result = await writePlates({ title, printerId: input.printer, blocks, skipped, folder, profiles: config.slicerProfiles });
        // `folder` is shown on the page; `build` is the 3MF's path for /api/reveal.
        return send(response, 200, { folder: config.platesFolder ? join(config.platesFolder, folderName) : `${PLATES_FOLDER}/${folderName}`, build: `${folderName}/${result.file}`, ...result });
      } catch (error) {
        return send(response, error.status ?? 500, { message: `The plates were not made: ${error.message}`, ...(error.slicer ? { slicer: error.slicer } : {}) });
      } finally {
        platesBusy = false;
      }
    }

    if (path === '/slicer-profiles') {
      if (request.method !== 'POST') return send(response, 405, { message: 'Use POST.' });
      const refusal = refusalFor(request);
      if (refusal) return send(response, refusal[0], { message: refusal[1] });
      let input;
      try {
        input = JSON.parse(await readBody(request, 16 * 1024));
      } catch {
        return send(response, 400, { message: 'The request was not valid JSON.' });
      }
      const slicer = SLICERS[input?.slicer];
      if (!slicer) return send(response, 400, { message: 'Choose a slicer.' });
      const folder = input.path === null ? null : typeof input.path === 'string' ? input.path.trim() : '';
      if (folder !== null) {
        if (!folder || !isAbsolute(folder)) return send(response, 400, { message: 'Choose a folder.' });
        // The folder must hold the profiles of every printer this slicer prints for.
        const printers = Object.values(PRINTERS).filter((printer) => printer.slicerId === input.slicer);
        const missing = printers.filter((printer) => !findProfiles(printer, { chosen: { [input.slicer]: folder } }));
        if (missing.length) return send(response, 400, { message: missingProfilesMessage(missing[0], { [input.slicer]: folder }) });
      }
      try {
        saveSlicerProfiles(input.slicer, folder, configPath);
        return send(response, 200, { margin: MARGIN_MM, printers: printerList(loadConfig(configPath).slicerProfiles) });
      } catch (error) {
        return send(response, 500, { message: `The folder was not saved: ${error.message}` });
      }
    }

    if (path === '/reveal') {
      if (request.method !== 'POST') return send(response, 405, { message: 'Use POST.' });
      const refusal = refusalFor(request);
      if (refusal) return send(response, refusal[0], { message: refusal[1] });
      let input;
      try {
        input = JSON.parse(await readBody(request));
      } catch {
        return send(response, 400, { message: 'The request was not valid JSON.' });
      }
      try {
        if (typeof input?.build === 'string') {
          // Only a file inside the plates folder: 3mf-Plates/ in the STL folder, or platesFolder.
          const builds = resolve(platesRoot(loadConfig(configPath)));
          const file = resolve(builds, input.build);
          if (!file.startsWith(builds + sep) || !existsSync(file)) return send(response, 404, { message: 'That is not a file in the plates folder.' });
          const result = await reveal(file);
          return result.ok ? send(response, 200, { ok: true }) : send(response, 500, { message: result.message });
        }
        if (input?.maps === true) {
          // The Maps folder, opened with Official selected so its three folders show.
          const maps = ensureMapFolders(loadConfig(configPath).stlFolder);
          const result = await reveal(join(maps, 'Official'));
          return result.ok ? send(response, 200, { ok: true }) : send(response, 500, { message: result.message });
        }
        if (typeof input?.layout === 'string') {
          // Only a layout file inside the STL folder's layout folders (see layout-files.js).
          // A map found in a set download shows its file, or the zip it came in.
          const config = loadConfig(configPath);
          const setMap = setMapEntry(config.libraryFolder, input.layout);
          const file = setMap ? join(config.stlFolder, setMap.source) : layoutPath(config.stlFolder, input.layout);
          if (!file) return send(response, 404, { message: 'That is not a layout file.' });
          const result = await reveal(file);
          return result.ok ? send(response, 200, { ok: true }) : send(response, 500, { message: result.message });
        }
        const library = loadConfig(configPath).libraryFolder;
        const catalog = JSON.parse(readFileSync(join(library, 'catalog.json'), 'utf8'));
        const model = catalog.models.flatMap((entry) => [entry, ...(entry.alternates ?? [])]).find((entry) => entry.id === input?.id);
        if (!model) return send(response, 404, { message: 'There is no block with that id in the catalog.' });
        // The original in the STL folder, which is where the owner's files are; a library copy if it is gone.
        const original = sourcePathFor(library, model.file);
        const result = await reveal(existsSync(original) ? original : stlPathFor(library, model.file));
        return result.ok ? send(response, 200, { ok: true }) : send(response, 500, { message: result.message });
      } catch (error) {
        return send(response, 500, { message: `The folder was not opened: ${error.message}` });
      }
    }

    if (path === '/collection') {
      let config;
      try {
        config = loadConfig(configPath);
      } catch (error) {
        return send(response, 409, { message: `The settings could not be read: ${error.message}` });
      }
      if (!config.stlFolder) return send(response, 409, { message: 'Choose the STL folder first.' });
      const file = collectionPath(config.stlFolder);
      if (request.method === 'GET') {
        try {
          return send(response, 200, { blocks: readCollection(file), file: COLLECTION_NAME });
        } catch (error) {
          return send(response, 500, { message: `${COLLECTION_NAME} in the STL folder could not be read (${error.message}). Fix or move it, then reload.`, broken: true });
        }
      }
      if (request.method !== 'POST') return send(response, 405, { message: 'Use GET or POST.' });
      const refusal = refusalFor(request);
      if (refusal) return send(response, refusal[0], { message: refusal[1] });
      let input;
      try {
        input = JSON.parse(await readBody(request, 4 * 1024 * 1024));
      } catch {
        return send(response, 400, { message: 'The request was not valid JSON, or too long.' });
      }
      try {
        const catalog = JSON.parse(readFileSync(join(config.libraryFolder, 'catalog.json'), 'utf8'));
        const result = setCollection(file, catalog, input?.changes, { replace: input?.replace === true });
        return result.ok ? send(response, 200, { blocks: result.blocks }) : send(response, result.status, { message: result.message });
      } catch (error) {
        return send(response, 500, { message: `The collection was not saved: ${error.message}` });
      }
    }

    if (path === '/review') {
      if (request.method !== 'POST') return send(response, 405, { message: 'Use POST.' });
      const refusal = refusalFor(request);
      if (refusal) return send(response, refusal[0], { message: refusal[1] });
      let input;
      try {
        input = JSON.parse(await readBody(request, (MAX_REVIEW_NOTE_LENGTH * 4 + 512) * 300));
      } catch {
        return send(response, 400, { message: 'The request was not valid JSON, or too long.' });
      }
      let result;
      try {
        result = setReviewNotes(loadConfig(configPath).libraryFolder, input?.changes);
      } catch (error) {
        return send(response, 500, { message: `The review was not saved: ${error.message}` });
      }
      return result.ok ? send(response, 200, { notes: result.notes }) : send(response, result.status, { message: result.message });
    }

    if (path === '/notes') {
      if (request.method !== 'POST') return send(response, 405, { message: 'Use POST.' });
      const refusal = refusalFor(request);
      if (refusal) return send(response, refusal[0], { message: refusal[1] });
      if (runner.running) return send(response, 409, { message: 'The library is being built. Wait for it to finish, then try again.' });
      let input;
      try {
        input = JSON.parse(await readBody(request, MAX_NOTES_LENGTH * 4 + 4096));
      } catch {
        return send(response, 400, { message: 'The request was not valid JSON, or the notes are too long.' });
      }
      if (typeof input?.id !== 'string') return send(response, 400, { message: 'Say which block the notes are for.' });
      let result;
      try {
        result = setBlockNotes(loadConfig(configPath).libraryFolder, input.id, {
          notes: input.notes ?? '',
          name: input.name ?? null,
          tags: Array.isArray(input.tags) ? input.tags : [],
          categories: Array.isArray(input.categories) ? input.categories : [],
          known: PURPOSES.map((purpose) => purpose.id)
        });
      } catch (error) {
        return send(response, 500, { message: `The notes were not saved: ${error.message}` });
      }
      return result.ok ? send(response, 200, result.model) : send(response, result.status, { message: result.message });
    }

    if (path === '/picture') {
      if (request.method !== 'POST') return send(response, 405, { message: 'Use POST.' });
      const refusal = refusalFor(request);
      if (refusal) return send(response, refusal[0], { message: refusal[1] });
      if (runner.running) return send(response, 409, { message: 'The library is being built. Wait for it to finish, then try again.' });

      let input;
      try {
        input = JSON.parse(await readBody(request, MAX_PICTURE_BODY_BYTES));
      } catch {
        return send(response, 400, { message: 'The request was not valid JSON, or the picture is larger than 10 MB.' });
      }
      if (typeof input?.id !== 'string') return send(response, 400, { message: 'Say which block the picture is for.' });
      let bytes = null;
      if (input.remove !== true) {
        if (typeof input.image !== 'string') return send(response, 400, { message: 'Send the picture as base64.' });
        bytes = Buffer.from(input.image.replace(/^data:[^,]*,/, ''), 'base64');
      }

      let result;
      try {
        result = setCustomPicture(loadConfig(configPath).libraryFolder, input.id, bytes);
      } catch (error) {
        return send(response, 500, { message: `The picture was not saved: ${error.message}` });
      }
      return result.ok ? send(response, 200, result.model) : send(response, result.status, { message: result.message });
    }

    next();
  };
}
