import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { request as httpRequest } from 'node:http';
import { hostAllowed, staticFile, startServer } from './serve.js';

let root;
let servers;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'blockwright-serve-'));
  mkdirSync(join(root, 'build', 'assets'), { recursive: true });
  writeFileSync(join(root, 'build', 'index.html'), '<!doctype html><title>Blockwright</title>');
  writeFileSync(join(root, 'build', 'assets', 'app.js'), 'console.log(1)');
  writeFileSync(join(root, 'secret.txt'), 'outside');
  servers = [];
});
afterEach(async () => {
  for (const server of servers) await new Promise((done) => server.close(done));
  rmSync(root, { recursive: true, force: true });
});

const runner = { running: false, state: { status: 'idle', log: [] }, start: () => true, onFinish: () => {} };

describe('staticFile', () => {
  it('finds files in the build folder and never outside it', () => {
    const build = join(root, 'build');
    expect(staticFile(build, '/')).toBe(join(build, 'index.html'));
    expect(staticFile(build, '/assets/app.js?v=1')).toBe(join(build, 'assets', 'app.js'));
    expect(staticFile(build, '/missing.js')).toBeNull();
    expect(staticFile(build, '/../secret.txt')).toBeNull();
    expect(staticFile(build, '/%2e%2e/secret.txt')).toBeNull();
    expect(staticFile(build, '/assets/%00')).toBeNull();
    expect(staticFile(build, '/%E0%A4%A')).toBeNull();
  });
});

describe('startServer', () => {
  it('serves the page, the API and a 404, and moves to a free port when asked', async () => {
    const configPath = join(root, 'blockwright.config.json');
    const first = await startServer({ port: 0, configPath, runner, root: join(root, 'build') });
    servers.push(first.server);
    const page = await fetch(first.url);
    expect(page.status).toBe(200);
    expect(page.headers.get('content-type')).toMatch(/text\/html/);
    expect((await fetch(`${first.url}assets/app.js`)).headers.get('content-type')).toMatch(/javascript/);
    const status = await (await fetch(`${first.url}api/status`)).json();
    expect(status.configured).toBe(false);
    expect((await fetch(`${first.url}nothing-here`)).status).toBe(404);
    expect((await fetch(`${first.url}library/catalog.json`)).status).toBe(404);

    await expect(startServer({ port: first.port, configPath, runner, root: join(root, 'build') })).rejects.toThrow(/in use/);
    const second = await startServer({ port: first.port, configPath, runner, root: join(root, 'build'), fallbackPort: true });
    servers.push(second.server);
    expect(second.port).not.toBe(first.port);
  });

  it('refuses a Host name that is not an IP address, localhost or allowed (DNS rebinding)', async () => {
    const configPath = join(root, 'blockwright.config.json');
    const { server, port } = await startServer({ port: 0, configPath, runner, root: join(root, 'build'), allowedHosts: ['blocks.home.arpa'] });
    servers.push(server);
    // fetch cannot set Host, so this uses http.request.
    const statusFor = (host, path = '/api/status') =>
      new Promise((resolve, reject) => {
        const req = httpRequest({ host: '127.0.0.1', port, path, headers: { host } }, (res) => {
          res.resume();
          resolve(res.statusCode);
        });
        req.on('error', reject);
        req.end();
      });
    expect(await statusFor(`evil.example:${port}`)).toBe(403);
    expect(await statusFor(`evil.example:${port}`, '/')).toBe(403);
    expect(await statusFor(`127.0.0.1:${port}`)).toBe(200);
    expect(await statusFor(`localhost:${port}`)).toBe(200);
    expect(await statusFor(`blocks.home.arpa:${port}`)).toBe(200);
  });

  it('refuses to start without a built page', () => {
    expect(() => startServer({ port: 0, runner, root: join(root, 'nothing') })).toThrow(/not built/);
  });
});

describe('hostAllowed', () => {
  it('takes IP addresses, localhost and the allowed names, and nothing else', () => {
    for (const host of ['127.0.0.1:8080', '192.168.1.20', '[::1]:47615', 'localhost:8080', 'LOCALHOST', 'app.localhost:1', 'blocks.home.arpa:8080', 'Blocks.Home.Arpa.']) {
      expect(hostAllowed(host, ['blocks.home.arpa']), host).toBe(true);
    }
    for (const host of [undefined, '', 'evil.example:8080', '127.0.0.1.evil.example', 'localhost.evil.example', 'home.arpa', 'a:b:c']) {
      expect(hostAllowed(host, ['blocks.home.arpa']), String(host)).toBe(false);
    }
  });
});
