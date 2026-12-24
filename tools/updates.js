// Self-update of the desktop app from the GitHub releases, with electron-updater.
//
// The app looks for a newer release when it starts (unless "checkForUpdates" is
// false in the settings file) and when the owner asks. It downloads nothing until
// the owner clicks Update. electron-updater checks the download against the
// SHA-512 in the release's latest.yml or latest-linux.yml.
//
// `state` is what the page sees (GET /api/update):
//   status      'idle' | 'checking' | 'current' | 'available' | 'downloading' | 'ready' | 'failed'
//   version     the running version
//   latest      the newer version, or null
//   percent     how much is downloaded, 0 to 100
//   error       what went wrong, or null
//   canInstall  false when this copy cannot replace itself, so the page links to the release instead
//   releaseUrl  the release's page

import { accessSync, constants } from 'node:fs';
import { dirname } from 'node:path';

export const RELEASES_URL = 'https://github.com/accidental-expert/blockwright/releases';

// How this copy of the app can update: 'install' (replace itself), 'notify' (only
// say that there is a new version) or null (not at all). The Windows portable exe
// unpacks to a temporary folder, and an AppImage in a folder that the owner cannot
// write to cannot be replaced. A Linux copy that is not an AppImage belongs to a
// package manager, or was unpacked by hand.
export function updateMode({ packaged, platform = process.platform, env = process.env, writable = canWrite }) {
  if (!packaged) return null;
  if (platform === 'win32') return env.PORTABLE_EXECUTABLE_FILE ? 'notify' : 'install';
  if (platform === 'linux' && env.APPIMAGE) return writable(dirname(env.APPIMAGE)) ? 'install' : 'notify';
  return null;
}

function canWrite(folder) {
  try {
    accessSync(folder, constants.W_OK);
    return true;
  } catch {
    return false;
  }
}

// `autoUpdater` is electron-updater's; `mode` is 'install' or 'notify'.
export function createUpdates({ autoUpdater, version, mode }) {
  const state = { status: 'idle', version, latest: null, percent: 0, error: null, canInstall: mode === 'install', releaseUrl: RELEASES_URL };
  const fail = (error) => Object.assign(state, { status: 'failed', error: shortMessage(error) });

  autoUpdater.autoDownload = false;
  // An update that is downloaded but not installed goes in when the app closes.
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.on('update-available', (info) => Object.assign(state, { status: 'available', latest: info.version, releaseUrl: `${RELEASES_URL}/tag/v${info.version}` }));
  autoUpdater.on('update-not-available', () => Object.assign(state, { status: 'current', latest: null }));
  autoUpdater.on('download-progress', (progress) => (state.percent = Math.min(100, Math.floor(progress.percent))));
  autoUpdater.on('update-downloaded', () => Object.assign(state, { status: 'ready', percent: 100 }));
  autoUpdater.on('error', fail);

  return {
    state,
    async check() {
      if (['checking', 'downloading', 'ready'].includes(state.status)) return state;
      Object.assign(state, { status: 'checking', error: null });
      try {
        await autoUpdater.checkForUpdates();
      } catch (error) {
        fail(error);
      }
      return state;
    },
    // Starts the download and returns at once; `state` follows it. After a failed
    // download it can be called again.
    download() {
      if (!state.canInstall || !state.latest || !['available', 'failed'].includes(state.status)) return false;
      Object.assign(state, { status: 'downloading', percent: 0, error: null });
      Promise.resolve(autoUpdater.downloadUpdate()).catch(fail);
      return true;
    },
    // Closes the app, puts the new version in place and starts it.
    install() {
      if (state.status !== 'ready') return false;
      setTimeout(() => autoUpdater.quitAndInstall(true, true), 300); // the page gets its answer first
      return true;
    }
  };
}

// electron-updater puts whole HTTP responses in its messages.
function shortMessage(error) {
  const text = String(error?.message ?? error).split('\n')[0].trim();
  if (/ENOTFOUND|EAI_AGAIN|ERR_INTERNET_DISCONNECTED|ERR_NAME_NOT_RESOLVED|ERR_NETWORK_CHANGED/.test(text)) return 'GitHub could not be reached. Check the internet connection.';
  return text.length > 200 ? `${text.slice(0, 200)}…` : text;
}
