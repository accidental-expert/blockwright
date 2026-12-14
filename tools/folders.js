// Lists folders for the setup form's folder picker (POST /api/folders).
//
// The page cannot read real folder paths from the browser, so the server,
// which runs on the same computer, lists them. Only names are sent: the
// subfolders of one folder, and how many STL and PDF files it holds directly.

import { existsSync, mkdirSync, readdirSync, statfsSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, parse, resolve } from 'node:path';
import { pathFor } from './platform-path.js';

// Places to start from: home, Downloads, and the drives or mount points.
export function folderPlaces({ platform = process.platform, home = homedir(), exists = existsSync, list = safeList } = {}) {
  const places = [{ label: 'Home', path: home }];
  const downloads = pathFor(platform).join(home, 'Downloads');
  if (exists(downloads)) places.push({ label: 'Downloads', path: downloads });
  if (platform === 'win32') {
    for (const letter of 'CDEFGHIJKLMNOPQRSTUVWXYZ') {
      const drive = `${letter}:\\`;
      if (exists(drive)) places.push({ label: `${letter}:`, path: drive });
    }
  } else if (platform === 'darwin') {
    if (exists('/Volumes')) places.push({ label: 'Volumes', path: '/Volumes' });
    places.push({ label: 'Computer', path: '/' });
  } else {
    const user = home.split('/').pop();
    for (const mounts of ['/mnt', '/media', `/media/${user}`, `/run/media/${user}`]) {
      if (exists(mounts) && list(mounts).length > 0) places.push({ label: mounts, path: mounts });
    }
    places.push({ label: 'Computer', path: '/' });
  }
  return places;
}

function safeList(folder) {
  try {
    return readdirSync(folder, { withFileTypes: true });
  } catch {
    return [];
  }
}

function isFolder(path) {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

// Returns { path, parent, folders: [name], stlFiles, pdfFiles, places, problem }.
// An empty or relative path starts at home. A path that is not a folder lists
// its nearest folder above, with `problem` saying why. Hidden folders are
// left out unless `hidden` is true.
export function listFolders(input, { platform = process.platform, home = homedir(), hidden = false } = {}) {
  const text = (input ?? '').trim().replace(/^(["'])(.*)\1$/, '$2');
  const expanded = text === '~' ? home : /^~[\\/]/.test(text) ? join(home, text.slice(2)) : text;
  let path = expanded && isAbsolute(expanded) ? resolve(expanded) : home;
  let problem = null;
  if (expanded && !isFolder(path)) {
    problem = `${path} is not a folder.`;
    while (!isFolder(path) && dirname(path) !== path) path = dirname(path);
  }

  const entries = safeList(path);
  const folders = [];
  let stlFiles = 0;
  let pdfFiles = 0;
  for (const entry of entries) {
    if (entry.name.startsWith('.') && !hidden) continue;
    // A link to a folder counts as a folder.
    const folder = entry.isDirectory() || (entry.isSymbolicLink() && isFolder(join(path, entry.name)));
    if (folder) folders.push(entry.name);
    else if (/\.stl$/i.test(entry.name)) stlFiles++;
    else if (/\.pdf$/i.test(entry.name)) pdfFiles++;
  }
  folders.sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }));

  const root = parse(path).root;
  return {
    path,
    parent: path === root ? null : dirname(path),
    folders,
    stlFiles,
    pdfFiles,
    places: folderPlaces({ platform, home }),
    problem
  };
}

// Makes the folder `name` inside the folder `parent`, for the picker's New folder button.
// Returns { path } or { problem }. The name must be one folder, not a path.
export function makeFolder(parent, name) {
  const clean = typeof name === 'string' ? name.trim() : '';
  if (!clean) return { problem: 'Enter a name for the new folder.' };
  if (/[\\/]/.test(clean) || clean === '.' || clean === '..') return { problem: 'A folder name cannot hold / or \\, or be . or ..' };
  if (process.platform === 'win32' && /[<>:"|?*]/.test(clean)) return { problem: 'A folder name cannot hold < > : " | ? or *.' };
  if (typeof parent !== 'string' || !isAbsolute(parent) || !isFolder(parent)) return { problem: 'The folder to make it in does not exist.' };
  const path = join(parent, clean);
  if (existsSync(path)) return { problem: `${clean} already exists here.` };
  try {
    mkdirSync(path);
  } catch (error) {
    return { problem: `The folder could not be made: ${error.message}` };
  }
  return { path };
}

// Free space in bytes on the drive that holds `path`, or of its nearest
// existing folder above. Null when it cannot be read.
// The folder itself, or its nearest parent that exists: the one whose drive a new folder would be on.
export function nearestFolder(path) {
  let folder = path;
  while (folder && !isFolder(folder) && dirname(folder) !== folder) folder = dirname(folder);
  return folder;
}

export function freeSpace(path) {
  const folder = nearestFolder(path);
  try {
    const stats = statfsSync(folder);
    return stats.bavail * stats.bsize;
  } catch {
    return null;
  }
}

// Adds up the STL and PDF files in `path` and all its subfolders, for the
// setup form's warning before it copies them. Reads sizes only, not files.
// Returns { stlFiles, pdfFiles, bytes } or { problem }.
export function folderSize(path) {
  if (typeof path !== 'string' || !isAbsolute(path) || !isFolder(path)) return { problem: 'Choose an existing STL folder first.' };
  let stlFiles = 0;
  let pdfFiles = 0;
  let bytes = 0;
  const walk = (folder) => {
    for (const entry of safeList(folder)) {
      if (entry.name.startsWith('.')) continue;
      const full = join(folder, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (/\.(stl|pdf)$/i.test(entry.name)) {
        try {
          bytes += statSync(full).size;
        } catch {
          continue;
        }
        if (/\.stl$/i.test(entry.name)) stlFiles++;
        else pdfFiles++;
      }
    }
  };
  walk(path);
  return { stlFiles, pdfFiles, bytes };
}
