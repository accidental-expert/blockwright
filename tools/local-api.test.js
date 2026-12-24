import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApiHandler, refusalFor } from './local-api.js';

// The handler works on a fake request and response.
// Request: a readable stream of the body, with `method`, `url`, `headers` and
// `socket.remoteAddress`, as Node's http.IncomingMessage has.
// Response: `statusCode`, `setHeader(name, value)` and `end(text)`, as Node's
// http.ServerResponse has. `end` resolves the promise that `call` returns.
//
// The runner is a fake with the shape of createLibraryRunner(): `state`,
// `running` and `start(settings)`.

let root;
let configPath;
let stlFolder;
let runner;
let handler;

const LOCAL = { remoteAddress: '127.0.0.1' };
const HOST = '127.0.0.1:8080';
const GOOD_HEADERS = { host: HOST, origin: `http://${HOST}`, 'content-type': 'application/json' };

function call({ method = 'GET', url = '/status', headers = { host: HOST }, socket = LOCAL, body = '' } = {}) {
  const request = Readable.from([Buffer.from(body)]);
  Object.assign(request, { method, url, headers, socket });
  return new Promise((resolve) => {
    const response = {
      statusCode: 200,
      headers: {},
      setHeader(name, value) {
        this.headers[name.toLowerCase()] = value;
      },
      end(text) {
        resolve({ status: this.statusCode, headers: this.headers, body: JSON.parse(text) });
      }
    };
    handler(request, response, () => resolve({ status: 'next' }));
  });
}

const postSettings = (settings, overrides = {}) =>
  call({ method: 'POST', url: '/settings', headers: GOOD_HEADERS, body: JSON.stringify(settings), ...overrides });

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'blockwright-api-'));
  configPath = join(root, 'blockwright.config.json');
  stlFolder = join(root, 'stls');
  mkdirSync(join(stlFolder, 'Grounds'), { recursive: true });
  writeFileSync(join(stlFolder, 'Grounds', 'MT1-001-Ground.stl'), 'solid');
  runner = { running: false, state: { status: 'idle', log: [] }, start: vi.fn(() => true) };
  handler = createApiHandler({ configPath, runner });
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

describe('API from another computer', () => {
  it('answers 404 to every route, GET included, so the page there is the read-only catalog', async () => {
    for (const url of ['/status', '/layouts', '/collection', '/plates']) {
      expect((await call({ url, socket: { remoteAddress: '192.168.1.20' } })).status, url).toBe(404);
    }
  });
});

describe('POST /api/settings security', () => {
  it('refuses a request from another computer', async () => {
    const result = await postSettings({ stlFolder }, { socket: { remoteAddress: '192.168.1.20' } });
    expect(result.status).toBe(404);
    expect(runner.start).not.toHaveBeenCalled();
  });

  it('refuses a request without an Origin header, or from another site', async () => {
    for (const origin of [undefined, 'https://evil.example', `http://${HOST}.evil.example`, 'http://localhost:8080']) {
      const result = await postSettings({ stlFolder }, { headers: { ...GOOD_HEADERS, origin } });
      expect(result.status).toBe(403);
    }
    expect(runner.start).not.toHaveBeenCalled();
  });

  it('refuses a body that is not JSON by content type', async () => {
    const result = await postSettings({ stlFolder }, { headers: { ...GOOD_HEADERS, 'content-type': 'text/plain' } });
    expect(result.status).toBe(415);
    expect(runner.start).not.toHaveBeenCalled();
  });

  it('accepts IPv6 loopback', () => {
    expect(refusalFor({ socket: { remoteAddress: '::1' }, headers: GOOD_HEADERS })).toBeNull();
    expect(refusalFor({ socket: { remoteAddress: '::ffff:127.0.0.1' }, headers: GOOD_HEADERS })).toBeNull();
  });

  it('refuses a body larger than 16 KB', async () => {
    const result = await postSettings({ stlFolder, padding: 'x'.repeat(20000) });
    expect(result.status).toBe(400);
  });

  it('only accepts POST', async () => {
    expect((await call({ url: '/settings' })).status).toBe(405);
  });
});

describe('POST /api/settings', () => {
  it('refuses invalid JSON', async () => {
    const result = await call({ method: 'POST', url: '/settings', headers: GOOD_HEADERS, body: '{"stlFolder": ' });
    expect(result.status).toBe(400);
  });

  it('refuses while a build is running', async () => {
    runner.running = true;
    const result = await postSettings({ stlFolder });
    expect(result.status).toBe(409);
    expect(runner.start).not.toHaveBeenCalled();
  });

  it('returns the problems and writes nothing when a setting is bad', async () => {
    const result = await postSettings({ stlFolder: join(root, 'missing') });
    expect(result.status).toBe(422);
    expect(result.body.errors.stlFolder).toMatch(/does not exist/);
    expect(() => readFileSync(configPath)).toThrow();
    expect(runner.start).not.toHaveBeenCalled();
  });

  it('saves good settings, keeps the other settings, and starts a build', async () => {
    writeFileSync(configPath, JSON.stringify({ port: 9000, deployFolder: '/srv/site' }));
    const libraryFolder = join(root, 'library');
    const result = await postSettings({ stlFolder, organize: true, libraryFolder });
    expect(result.status).toBe(200);
    expect(JSON.parse(readFileSync(configPath, 'utf8'))).toEqual({ port: 9000, deployFolder: '/srv/site', stlFolder, organize: true, libraryFolder });
    expect(runner.start).toHaveBeenCalledWith({ stlFolder, organize: true, libraryFolder, platesFolder: null });
    expect(result.body).toMatchObject({ configured: true, problem: null, hasCatalog: false, settings: { stlFolder, organize: true, libraryFolder } });
  });
});

describe('GET /api/status', () => {
  it('reports no settings before the config file exists', async () => {
    const result = await call();
    expect(result.status).toBe(200);
    expect(result.headers['cache-control']).toBe('no-store');
    expect(result.body).toMatchObject({ configured: false, problem: null, hasCatalog: false, build: { status: 'idle' } });
  });

  it('reports a config file that is not valid JSON', async () => {
    writeFileSync(configPath, '{');
    const result = await call();
    expect(result.body.configured).toBe(false);
    expect(result.body.problem).toMatch(/not valid JSON/);
  });

  it('reports an STL folder that no longer exists', async () => {
    writeFileSync(configPath, JSON.stringify({ stlFolder: join(root, 'gone') }));
    const result = await call();
    expect(result.body).toMatchObject({ configured: false, problem: 'This folder does not exist.' });
  });

  it('reports a library that has a catalog', async () => {
    mkdirSync(join(root, 'library'));
    writeFileSync(join(root, 'library', 'catalog.json'), '{}');
    writeFileSync(configPath, JSON.stringify({ stlFolder, organize: true, libraryFolder: 'library' }));
    const result = await call();
    expect(result.body).toMatchObject({ configured: true, hasCatalog: true, settings: { stlFolder, organize: true, libraryFolder: join(root, 'library') } });
    expect(result.body.catalogTime).toBe(statSync(join(root, 'library', 'catalog.json')).mtimeMs);
  });

  it('reports no catalog time without a catalog', async () => {
    writeFileSync(configPath, JSON.stringify({ stlFolder }));
    expect((await call()).body.catalogTime).toBeNull();
  });

  it('only accepts GET', async () => {
    expect((await call({ method: 'POST', headers: GOOD_HEADERS })).status).toBe(405);
  });
});

it('passes other paths on', async () => {
  expect((await call({ url: '/other' })).status).toBe('next');
});

describe('POST /api/picture', () => {
  const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
  let library;

  beforeEach(() => {
    library = join(root, 'library');
    mkdirSync(library);
    writeFileSync(configPath, JSON.stringify({ stlFolder, libraryFolder: library }));
    writeFileSync(join(library, 'files.json'), JSON.stringify({ source: stlFolder, files: { 'sets/mt1/stl/MT1-001-Ground.stl': 'Grounds/MT1-001-Ground.stl' } }));
    writeFileSync(join(library, 'catalog.json'), JSON.stringify({ models: [{ id: 'mt1-001-ground', file: 'sets/mt1/stl/MT1-001-Ground.stl', picture: null }] }));
  });

  const postPicture = (body, overrides = {}) => call({ method: 'POST', url: '/picture', headers: GOOD_HEADERS, body: JSON.stringify(body), ...overrides });

  it('saves a picture sent as a data URL next to the STL', async () => {
    const answer = await postPicture({ id: 'mt1-001-ground', image: `data:image/jpeg;base64,${JPEG.toString('base64')}` });
    expect(answer.status).toBe(200);
    expect(answer.body.customPicture).toBe(true);
    expect(readFileSync(join(stlFolder, 'Grounds', 'MT1-001-Ground.jpg'))).toEqual(JPEG);
    const removed = await postPicture({ id: 'mt1-001-ground', remove: true });
    expect(removed.body.picture).toBeNull();
  });

  it('refuses other computers, a running build, a missing id and a file that is not an image', async () => {
    const image = JPEG.toString('base64');
    expect((await postPicture({ id: 'mt1-001-ground', image }, { socket: { remoteAddress: '10.0.0.5' } })).status).toBe(404);
    expect((await postPicture({ image })).status).toBe(400);
    expect((await postPicture({ id: 'mt1-001-ground', image: Buffer.from('hello').toString('base64') })).status).toBe(415);
    runner.running = true;
    expect((await postPicture({ id: 'mt1-001-ground', image })).status).toBe(409);
  });
});

describe('POST /api/reveal for a layout', () => {
  beforeEach(() => {
    writeFileSync(configPath, JSON.stringify({ stlFolder, libraryFolder: join(root, 'library') }));
  });

  const postReveal = (body, overrides = {}) => call({ method: 'POST', url: '/reveal', headers: GOOD_HEADERS, body: JSON.stringify(body), ...overrides });

  it('only shows layout files inside the layout folders', async () => {
    expect((await postReveal({ layout: '../blockwright.config.json' })).status).toBe(404);
    expect((await postReveal({ layout: 'Maps/Your-Maps/../../secret.json' })).status).toBe(404);
    expect((await postReveal({ layout: 'Maps/Your-Maps/map.txt' })).status).toBe(404);
  });

  it('opens the Maps folder, making its three folders first', async () => {
    const reveal = vi.fn(async () => ({ ok: true }));
    handler = createApiHandler({ configPath, runner, reveal });
    expect((await postReveal({ maps: true })).status).toBe(200);
    expect(reveal).toHaveBeenCalledWith(join(stlFolder, 'Maps', 'Official'));
    for (const folder of ['Official', 'Community', 'Your-Maps']) expect(existsSync(join(stlFolder, 'Maps', folder))).toBe(true);
  });

  it('refuses other sites', async () => {
    expect((await postReveal({ layout: 'Maps/Your-Maps/map.json' }, { headers: { ...GOOD_HEADERS, origin: 'http://evil.example' } })).status).toBe(403);
  });
});

describe('POST /api/slicer-profiles', () => {
  const postProfiles = (body, overrides = {}) => call({ method: 'POST', url: '/slicer-profiles', headers: GOOD_HEADERS, body: JSON.stringify(body), ...overrides });
  const profile = (folder, name, data = {}) => {
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, `${name}.json`), JSON.stringify({ name, ...data }));
  };

  it('saves a folder that has the profiles, refuses one without, and can forget it', async () => {
    const elegoo = join(root, 'Elegoo');
    profile(join(elegoo, 'machine'), 'Elegoo Centauri Carbon 0.4 nozzle');
    profile(join(elegoo, 'process'), '0.20mm Standard @Elegoo CC 0.4 nozzle');
    profile(join(elegoo, 'filament'), 'Elegoo PLA @ECC');

    const refused = await postProfiles({ slicer: 'elegoo', path: join(root, 'stls') });
    expect(refused.status).toBe(400);
    expect(refused.body.message).toMatch(/does not have the Elegoo Centauri Carbon profiles/);
    expect((await postProfiles({ slicer: 'cura', path: elegoo })).status).toBe(400);
    expect((await postProfiles({ slicer: 'elegoo', path: 'relative' })).status).toBe(400);
    expect((await postProfiles({ slicer: 'elegoo', path: elegoo }, { headers: { host: HOST } })).status).not.toBe(200);

    const saved = await postProfiles({ slicer: 'elegoo', path: elegoo });
    expect(saved.status).toBe(200);
    expect(JSON.parse(readFileSync(configPath, 'utf8')).slicerProfiles).toEqual({ elegoo });
    expect(saved.body.printers.find((printer) => printer.id === 'cc')).toMatchObject({ profiles: elegoo, chosen: true, problem: null });

    const forgot = await postProfiles({ slicer: 'elegoo', path: null });
    expect(forgot.status).toBe(200);
    expect(JSON.parse(readFileSync(configPath, 'utf8')).slicerProfiles).toBeUndefined();
  });
});

describe('/api/collection', () => {
  beforeEach(() => {
    const library = join(root, 'library');
    mkdirSync(library);
    writeFileSync(configPath, JSON.stringify({ stlFolder, libraryFolder: library }));
    writeFileSync(join(library, 'catalog.json'), JSON.stringify({ models: [{ id: 'mt1-001-ground', set: 'MT1', number: '001', name: 'Ground', file: 'x.stl' }] }));
  });

  const postCollection = (body, overrides = {}) => call({ method: 'POST', url: '/collection', headers: GOOD_HEADERS, body: JSON.stringify(body), ...overrides });

  it('reads and saves counts in the STL folder', async () => {
    expect((await call({ url: '/collection' })).body.blocks).toEqual({});
    const saved = await postCollection({ changes: [{ id: 'mt1-001-ground', printed: 3, painted: 1 }] });
    expect(saved.status).toBe(200);
    expect(saved.body.blocks['mt1-001-ground']).toMatchObject({ code: 'MT1-001', printed: 3, painted: 1 });
    expect(JSON.parse(readFileSync(join(stlFolder, 'Blockwright collection.json'), 'utf8')).blocks['mt1-001-ground'].printed).toBe(3);
    expect((await call({ url: '/collection' })).body.blocks['mt1-001-ground'].painted).toBe(1);
  });

  it('refuses other sites, unknown blocks and a broken file', async () => {
    expect((await postCollection({ changes: [{ id: 'mt1-001-ground', printed: 1 }] }, { headers: { ...GOOD_HEADERS, origin: 'http://evil.example' } })).status).toBe(403);
    expect((await postCollection({ changes: [{ id: 'nope', printed: 1 }] })).status).toBe(404);
    writeFileSync(join(stlFolder, 'Blockwright collection.json'), '{ broken');
    expect((await call({ url: '/collection' })).body.broken).toBe(true);
    expect((await postCollection({ changes: [{ id: 'mt1-001-ground', printed: 1 }] })).status).toBe(500);
    expect(readFileSync(join(stlFolder, 'Blockwright collection.json'), 'utf8')).toBe('{ broken');
  });
});

describe('set download maps in the map list', () => {
  beforeEach(() => {
    const library = join(root, 'library');
    mkdirSync(join(library, 'maps', 'PS'), { recursive: true });
    writeFileSync(join(library, 'maps', 'PS', 'Ship.json'), JSON.stringify({ title: 'Ship', levels: [{ index: 1, tiles: [{ element: 'PS-001', x: 0, y: 0, orientation: 0 }] }] }));
    writeFileSync(join(library, 'maps.json'), JSON.stringify({ maps: [{ path: 'Set downloads/PS/Ship.json', file: 'maps/PS/Ship.json', set: 'PS', source: 'Pirate Ship/Maps.zip', entry: 'Ship.json' }] }));
    writeFileSync(configPath, JSON.stringify({ stlFolder, libraryFolder: library }));
  });

  it('lists them after the Maps/ maps, as official, and opens them', async () => {
    const list = await call({ url: '/layouts' });
    expect(list.body.layouts.map((file) => [file.path, file.kind])).toEqual([['Set downloads/PS/Ship.json', 'official']]);
    const map = await call({ url: `/layout?path=${encodeURIComponent('Set downloads/PS/Ship.json')}` });
    expect(map.status).toBe(200);
    expect(map.body.title).toBe('Ship');
    expect((await call({ url: `/layout?path=${encodeURIComponent('Set downloads/PS/../../../secret.json')}` })).status).toBe(404);
  });
});

describe('/api/update', () => {
  const post = (body, headers = GOOD_HEADERS) => call({ method: 'POST', url: '/update', headers, body: JSON.stringify(body) });
  let updates;
  beforeEach(() => {
    updates = { state: { status: 'available', version: '0.1.2', latest: '0.1.3' }, check: vi.fn(async () => {}), download: vi.fn(() => true), install: vi.fn(() => false) };
    handler = createApiHandler({ configPath, runner, updates });
  });

  it('answers 404 in a copy that does not update itself', async () => {
    handler = createApiHandler({ configPath, runner });
    expect((await call({ url: '/update' })).status).toBe(404);
  });

  it('sends the state, and passes on what the page asks', async () => {
    expect((await call({ url: '/update' })).body).toMatchObject({ latest: '0.1.3', auto: true });
    expect((await post({ action: 'check' })).status).toBe(200);
    expect(updates.check).toHaveBeenCalled();
    expect((await post({ action: 'download' })).status).toBe(200);
    expect((await post({ action: 'install' })).status).toBe(409);
    expect((await post({ action: 'other' })).status).toBe(400);
  });

  it('refuses another site', async () => {
    expect((await post({ action: 'download' }, { ...GOOD_HEADERS, origin: 'https://example.com' })).status).toBe(403);
    expect(updates.download).not.toHaveBeenCalled();
  });

  it('turns the startup check off and on, and keeps the other settings', async () => {
    writeFileSync(configPath, JSON.stringify({ stlFolder, port: 9000 }));
    expect((await post({ auto: false })).body.auto).toBe(false);
    expect(JSON.parse(readFileSync(configPath, 'utf8'))).toEqual({ stlFolder, port: 9000, checkForUpdates: false });
    expect((await post({ auto: true })).body.auto).toBe(true);
    expect(JSON.parse(readFileSync(configPath, 'utf8'))).toEqual({ stlFolder, port: 9000 });
  });
});
