// Shows a block's STL in the file manager of the computer that runs the server.
//
// Linux asks the desktop's file manager to select the file over D-Bus
// (org.freedesktop.FileManager1, which Dolphin, Nautilus and others offer),
// and opens the folder with xdg-open when that fails. macOS uses `open -R` and
// Windows `explorer /select,`. No shell runs: the path is one argument.

import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { pathFor } from './platform-path.js';
import { pathToFileURL } from 'node:url';

// Runs a program without waiting for it. Resolves true when it exits with 0.
function run(command, args, { detached = false } = {}) {
  return new Promise((resolve) => {
    let child;
    try {
      child = spawn(command, args, { stdio: 'ignore', detached });
    } catch {
      resolve(false);
      return;
    }
    child.on('error', () => resolve(false));
    if (detached) {
      child.unref();
      resolve(true);
    } else {
      child.on('exit', (code) => resolve(code === 0));
    }
  });
}

// dbus-send splits an array argument at commas, so a comma in the name ("[A1, 12 plates]")
// is percent-encoded; file managers decode it.
// The programs to try in turn for `path` on `platform`: [[command, args, options]].
export function revealCommands(path, platform = process.platform) {
  if (platform === 'darwin') return [['open', ['-R', path]]];
  if (platform === 'win32') return [['explorer.exe', [`/select,${path}`], { detached: true }]];
  return [
    [
      'dbus-send',
      ['--session', '--print-reply', '--dest=org.freedesktop.FileManager1', '--type=method_call', '/org/freedesktop/FileManager1', 'org.freedesktop.FileManager1.ShowItems', `array:string:${pathToFileURL(path, { windows: false }).href.replaceAll(',', '%2C')}`, 'string:']
    ],
    ['xdg-open', [pathFor(platform).dirname(path)], { detached: true }]
  ];
}

// Shows `path` in the file manager. Resolves { ok: true } or { ok: false, message }.
export async function revealFile(path, platform = process.platform) {
  if (!existsSync(path)) return { ok: false, message: 'The file is not there any more.' };
  for (const [command, args, options] of revealCommands(path, platform)) {
    if (await run(command, args, options)) return { ok: true };
  }
  return { ok: false, message: 'No file manager could be opened on this computer.' };
}
