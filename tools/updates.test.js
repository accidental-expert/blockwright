import { EventEmitter } from 'node:events';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { RELEASES_URL, createUpdates, updateMode } from './updates.js';

// A fake with the parts of electron-updater's autoUpdater that updates.js uses.
let updater;
const make = (mode = 'install') => createUpdates({ autoUpdater: updater, version: '0.1.2', mode });

beforeEach(() => {
  updater = Object.assign(new EventEmitter(), {
    checkForUpdates: vi.fn(async () => updater.emit('update-available', { version: '0.1.3' })),
    downloadUpdate: vi.fn(async () => {}),
    quitAndInstall: vi.fn()
  });
});

describe('updateMode', () => {
  const linux = { packaged: true, platform: 'linux', env: { APPIMAGE: '/apps/B.AppImage' } };
  it('is off from source, on macOS, and on Linux without an AppImage', () => {
    expect(updateMode({ packaged: false, platform: 'win32', env: {} })).toBe(null);
    expect(updateMode({ packaged: true, platform: 'darwin', env: {} })).toBe(null);
    expect(updateMode({ packaged: true, platform: 'linux', env: {} })).toBe(null);
  });
  it('installs over an AppImage only in a folder that can be written to', () => {
    expect(updateMode({ ...linux, writable: () => true })).toBe('install');
    expect(updateMode({ ...linux, writable: () => false })).toBe('notify');
  });
  it('installs over an installed Windows app, and only notifies in the portable one', () => {
    expect(updateMode({ packaged: true, platform: 'win32', env: {} })).toBe('install');
    expect(updateMode({ packaged: true, platform: 'win32', env: { PORTABLE_EXECUTABLE_FILE: 'C:\\B.exe' } })).toBe('notify');
  });
});

describe('createUpdates', () => {
  it('finds a new version without downloading it', async () => {
    const updates = make();
    expect(updater.autoDownload).toBe(false);
    await updates.check();
    expect(updates.state).toMatchObject({ status: 'available', latest: '0.1.3', releaseUrl: `${RELEASES_URL}/tag/v0.1.3` });
    expect(updater.downloadUpdate).not.toHaveBeenCalled();
  });

  it('downloads, then installs, each only when asked and in order', async () => {
    vi.useFakeTimers();
    const updates = make();
    expect(updates.download()).toBe(false);
    await updates.check();
    expect(updates.install()).toBe(false);
    expect(updates.download()).toBe(true);
    expect(updates.download()).toBe(false);
    updater.emit('download-progress', { percent: 41.7 });
    expect(updates.state).toMatchObject({ status: 'downloading', percent: 41 });
    updater.emit('update-downloaded', {});
    expect(updates.install()).toBe(true);
    vi.runAllTimers();
    expect(updater.quitAndInstall).toHaveBeenCalledTimes(1);
    vi.useRealTimers();
  });

  it('keeps a finished download when a check is asked for again', async () => {
    const updates = make();
    await updates.check();
    updates.download();
    updater.emit('update-downloaded', {});
    await updates.check();
    expect(updates.state.status).toBe('ready');
    expect(updater.checkForUpdates).toHaveBeenCalledTimes(1);
  });

  it('never downloads in a copy that cannot replace itself', async () => {
    const updates = make('notify');
    await updates.check();
    expect(updates.state.canInstall).toBe(false);
    expect(updates.download()).toBe(false);
  });

  it('says what went wrong, and can download again after a failure', async () => {
    const updates = make();
    updater.checkForUpdates.mockRejectedValueOnce(new Error('net::ERR_INTERNET_DISCONNECTED'));
    await updates.check();
    expect(updates.state).toMatchObject({ status: 'failed', error: expect.stringContaining('could not be reached') });
    await updates.check();
    updates.download();
    updater.emit('error', new Error('sha512 checksum mismatch\nlong headers'));
    expect(updates.state).toMatchObject({ status: 'failed', error: 'sha512 checksum mismatch' });
    expect(updates.download()).toBe(true);
  });
});
