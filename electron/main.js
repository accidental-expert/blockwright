// The Blockwright desktop app: runs the same server as `npm start` (see
// tools/serve.js) inside the app, and shows the page in its own window.
//
// Run it from the project with `npm run app`, which builds the page first.
//
// The settings and the library are in the per-user app-data folder (see
// tools/config.js), which is also Electron's userData folder, unless a
// blockwright.config.json sits in the project folder or BLOCKWRIGHT_CONFIG
// names one, as for `npm start`.
//
// The server listens on 127.0.0.1 only, on APP_PORT. The page's saved state
// (the print list, layout drafts) is kept per address, so the port stays the
// same from one run to the next; another port is used only when it is taken.

import { app, BrowserWindow, dialog, nativeTheme, shell } from 'electron';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { defaultConfigPath, loadConfig } from '../tools/config.js';
import { trashWithGio } from '../tools/custom-blocks.js';
import { LOG_NAME, createLibraryRunner } from '../tools/library-runner.js';
import { readStatus } from '../tools/local-api.js';
import { startServer } from '../tools/serve.js';
import { createUpdates, updateMode } from '../tools/updates.js';

export const APP_PORT = 47615;

app.setName('Blockwright');

let window = null;
let runner = null;
let origin = null;

// Shows a file in the file manager, selected, on every system.
async function reveal(path) {
  if (!existsSync(path)) return { ok: false, message: 'The file is not there any more.' };
  shell.showItemInFolder(path);
  return { ok: true };
}

// Moves a file to the system trash (a deleted custom block), on every system.
// On KDE, Electron uses KDE's trash, which refuses some cloud drives (pCloud:
// "A trash folder could not be found or created for this location"), where gio works.
async function trash(path) {
  try {
    await shell.trashItem(path);
    return { ok: true };
  } catch (error) {
    if (process.platform === 'linux') {
      const fallback = await trashWithGio(path);
      if (fallback.ok) return fallback;
    }
    return { ok: false, message: `It could not be moved to the trash (${error.message}).` };
  }
}

function isOurs(url) {
  try {
    return new URL(url).origin === origin;
  } catch {
    return false;
  }
}

// Opens web links in the browser, never in the app's window.
function openOutside(url) {
  if (/^https?:\/\//i.test(url)) shell.openExternal(url);
}

function createWindow(url) {
  window = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 800,
    minHeight: 600,
    title: 'Blockwright',
    autoHideMenuBar: true,
    // The page's own background (--bg in styles.css), so no white flash on opening.
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#15130f' : '#f6f1e7',
    webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false }
  });
  window.webContents.setWindowOpenHandler(({ url: target }) => {
    if (isOurs(target)) return { action: 'allow' };
    openOutside(target);
    return { action: 'deny' };
  });
  window.webContents.on('will-navigate', (event, target) => {
    if (isOurs(target)) return;
    event.preventDefault();
    openOutside(target);
  });
  window.on('closed', () => (window = null));
  window.loadURL(url);
}

// The self-update, or null in a copy that cannot update (run from source, or not
// an AppImage). electron-updater is loaded only when it is used.
async function setUpUpdates() {
  const mode = updateMode({ packaged: app.isPackaged });
  if (!mode) return null;
  try {
    const { default: electronUpdater } = await import('electron-updater');
    return createUpdates({ autoUpdater: electronUpdater.autoUpdater, version: app.getVersion(), mode });
  } catch (error) {
    console.error(`Updates are off: ${error.message}`);
    return null;
  }
}

async function start() {
  const configPath = process.env.BLOCKWRIGHT_CONFIG || defaultConfigPath();
  runner = createLibraryRunner({ logPath: join(dirname(configPath), LOG_NAME) });
  const updates = await setUpUpdates();
  const { url } = await startServer({ host: '127.0.0.1', port: APP_PORT, fallbackPort: true, configPath, runner, reveal, trash, updates });
  origin = new URL(url).origin;
  console.log(`Blockwright is running at ${url}`);

  // As `npm start` does: update the library in the background when it is set up.
  let status = { configured: false };
  let checkForUpdates = true;
  try {
    ({ checkForUpdates } = loadConfig(configPath));
    status = readStatus(configPath, runner);
  } catch {
    // A broken settings file shows on the setup page.
  }
  if (status.configured) runner.start(status.settings);

  if (checkForUpdates) updates?.check();

  createWindow(url);
}

// One copy of the app at a time: a second start shows the first one's window.
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!window) return;
    if (window.isMinimized()) window.restore();
    window.focus();
  });

  // The page asks for no camera, microphone, location or notifications.
  app.on('web-contents-created', (_event, contents) => {
    contents.session.setPermissionRequestHandler((_contents, permission, callback) => callback(permission === 'clipboard-sanitized-write'));
  });

  app.whenReady().then(async () => {
    try {
      await start();
    } catch (error) {
      dialog.showErrorBox('Blockwright could not start', error.message);
      app.quit();
    }
  });

  // A build in progress stops with the app; the next start continues it.
  app.on('before-quit', () => {
    if (runner?.running) runner.stop();
  });
  app.on('window-all-closed', () => app.quit());
}
