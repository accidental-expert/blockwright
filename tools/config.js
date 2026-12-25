// Reads blockwright.config.json.
//
// Where the file is (see defaultConfigPath):
//   1. the path in the BLOCKWRIGHT_CONFIG environment variable, if set;
//   2. the project folder, if the file (or an old dblocks.config.json) is there,
//      which is where a git checkout has always kept it;
//   3. otherwise the per-user app folder: ~/.config/Blockwright on Linux,
//      %APPDATA%\Blockwright on Windows, ~/Library/Application Support/Blockwright
//      on macOS. A packaged app cannot write to its own folder, so new installs
//      keep their settings and library there. Electron uses the same folder.
//
// The file is not in git. The setup form in the page writes it (see local-api.js),
// or you can copy blockwright.config.example.json and edit it.
// Every setting has a default except stlFolder, which only the commands that
// build the library need. A relative folder is relative to the project folder.
//
//   stlFolder      the folder that holds the downloaded STL files and PDFs; only read
//   organize       true to copy the STL files and PDFs into the library folder (default: false);
//                  false serves them from stlFolder through a file map
//   libraryFolder  where the library is built and served from (default: library)
//   host           the address that `npm start` serves on (default: 127.0.0.1)
//   port           the port that `npm start` serves on (default: 8080)
//   allowedHosts   names other than localhost that the page may be opened by, such as
//                  ["blocks.home.arpa"] (default: none); an IP address always works. Other
//                  names are refused, so a web site cannot point its own name at this server.
//   checkForUpdates  false stops the desktop app from asking GitHub for a new version when it starts (default: true)
//   deployFolder   the site folder that `npm run deploy` copies the page to (optional)

import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { pathFor } from './platform-path.js';
import { fileURLToPath } from 'node:url';

export const projectDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const CONFIG_NAME = 'blockwright.config.json';
// Blockwright was called dblocks, and its settings file had this name.
export const LEGACY_CONFIG_NAME = 'dblocks.config.json';

// Renames an old dblocks.config.json beside the settings file to the new name,
// unless a new one is already there.
// The per-user folder for Blockwright's settings and library on this kind of computer.
export function appDataDir({ platform = process.platform, env = process.env, home = homedir() } = {}) {
  const { join } = pathFor(platform);
  if (platform === 'win32') return join(env.APPDATA || join(home, 'AppData', 'Roaming'), 'Blockwright');
  if (platform === 'darwin') return join(home, 'Library', 'Application Support', 'Blockwright');
  return join(env.XDG_CONFIG_HOME || join(home, '.config'), 'Blockwright');
}

// Where the settings file is read from and saved to. See the top of this file.
export function defaultConfigPath({ env = process.env, project = projectDir, ...options } = {}) {
  if (env.BLOCKWRIGHT_CONFIG) return resolve(env.BLOCKWRIGHT_CONFIG);
  const inProject = join(project, CONFIG_NAME);
  if (existsSync(inProject) || existsSync(join(project, LEGACY_CONFIG_NAME))) return inProject;
  return pathFor(options.platform).join(appDataDir({ env, ...options }), CONFIG_NAME);
}

export function moveLegacyConfig(path) {
  const legacy = join(dirname(path), LEGACY_CONFIG_NAME);
  if (!existsSync(path) && existsSync(legacy)) renameSync(legacy, path);
}

const DEFAULTS = { stlFolder: null, organize: false, libraryFolder: 'library', host: '127.0.0.1', port: 8080, deployFolder: null, slicerProfiles: {}, platesFolder: null, allowedHosts: [], checkForUpdates: true };

// Returns the settings with defaults filled in and folders made absolute.
// A missing file gives the defaults. A file that is not valid JSON, or has a
// setting of the wrong type, throws an Error that names the problem.
export function loadConfig(path = defaultConfigPath()) {
  moveLegacyConfig(path);
  let settings = {};
  if (existsSync(path)) {
    try {
      settings = JSON.parse(readFileSync(path, 'utf8'));
    } catch (error) {
      throw new Error(`${path} is not valid JSON: ${error.message}`);
    }
    if (settings === null || typeof settings !== 'object' || Array.isArray(settings)) {
      throw new Error(`${path} must hold one JSON object, such as {"stlFolder": "..."}.`);
    }
  }

  const config = { ...DEFAULTS, ...settings, found: existsSync(path), path };
  for (const key of ['stlFolder', 'libraryFolder', 'host', 'deployFolder', 'platesFolder']) {
    if (config[key] !== null && (typeof config[key] !== 'string' || config[key] === '')) {
      throw new Error(`In ${path}, "${key}" must be text.`);
    }
  }
  if (typeof config.organize !== 'boolean') {
    throw new Error(`In ${path}, "organize" must be true or false.`);
  }
  if (typeof config.checkForUpdates !== 'boolean') {
    throw new Error(`In ${path}, "checkForUpdates" must be true or false.`);
  }
  if (!Number.isInteger(config.port) || config.port < 1 || config.port > 65535) {
    throw new Error(`In ${path}, "port" must be a whole number from 1 to 65535.`);
  }

  if (!Array.isArray(config.allowedHosts) || config.allowedHosts.some((name) => typeof name !== 'string' || name.trim() === '')) {
    throw new Error(`In ${path}, "allowedHosts" must be a list of names, such as ["blocks.home.arpa"].`);
  }

  // The profile folder the owner chose for a slicer, by slicer id (see plates.js).
  const profiles = config.slicerProfiles;
  if (profiles === null || typeof profiles !== 'object' || Array.isArray(profiles) || Object.values(profiles).some((value) => typeof value !== 'string' || value === '')) {
    throw new Error(`In ${path}, "slicerProfiles" must name a folder for each slicer, such as {"bambu": "..."}.`);
  }

  const base = dirname(path);
  config.slicerProfiles = Object.fromEntries(Object.entries(profiles).map(([id, folder]) => [id, resolve(base, folder)]));
  for (const key of ['stlFolder', 'libraryFolder', 'deployFolder', 'platesFolder']) {
    if (config[key] !== null) config[key] = resolve(base, config[key]);
  }
  return config;
}

// Throws an Error that says what to do when stlFolder is not set or is not a folder.
export function checkStlFolder(config) {
  if (!config.found) {
    throw new Error(`No ${CONFIG_NAME} found. Copy blockwright.config.example.json to ${CONFIG_NAME} and set "stlFolder" to the folder that holds your STL files.`);
  }
  if (!config.stlFolder) {
    throw new Error(`Set "stlFolder" in ${config.path} to the folder that holds your STL files.`);
  }
  if (!existsSync(config.stlFolder) || !statSync(config.stlFolder).isDirectory()) {
    throw new Error(`The STL folder in ${config.path} is not a folder: ${config.stlFolder}`);
  }
}

// An example of a full path to the STL folder on this kind of computer, for the setup form.
export function pathExample(platform = process.platform) {
  if (platform === 'win32') return 'C:\\Users\\you\\Downloads\\Dungeon Blocks';
  if (platform === 'darwin') return '/Users/you/Downloads/Dungeon Blocks';
  return '/home/you/Downloads/Dungeon Blocks';
}

// Checks the settings that the setup form sends: { stlFolder, organize, libraryFolder }.
// Without `organize`, the library folder is always "library" beside the settings
// file, because it then holds only the catalog, the pictures and the
// converted XL blocks. With `organize`, the library folder must be given.
// Spaces and quotes around a folder are removed, because Windows Explorer's
// "Copy as path" adds quotes. `~` at the start of a folder means the home folder. A relative library folder
// is relative to `base`, the folder that holds the settings file; the STL folder must be a full path.
// Returns { values, errors }: values holds absolute folders, and errors maps
// each bad setting to a message. The values are usable only when errors is empty.
export function validateSettings(input, { home = homedir(), base = projectDir, platform = process.platform } = {}) {
  const errors = {};
  const expand = (text) => (text === '~' ? home : /^~[\\/]/.test(text) ? join(home, text.slice(2)) : text);
  const text = (value) => (typeof value === 'string' ? value.trim().replace(/^(["'])(.*)\1$/, '$2').trim() : '');

  let stlFolder = expand(text(input?.stlFolder));
  if (!stlFolder) errors.stlFolder = 'Enter the folder that holds your STL files.';
  else if (!isAbsolute(stlFolder)) errors.stlFolder = `Enter the full path, such as ${pathExample(platform)}.`;
  else if (!isFolder(stlFolder)) errors.stlFolder = 'This folder does not exist.';
  else if (!containsStl(stlFolder)) errors.stlFolder = 'This folder and its subfolders have no STL files.';

  const organize = input?.organize === true;
  const libraryText = organize ? expand(text(input?.libraryFolder)) : DEFAULTS.libraryFolder;
  const libraryFolder = libraryText ? resolve(base, libraryText) : null;
  if (!libraryFolder) {
    errors.libraryFolder = 'Enter the folder for the local copy.';
  } else if (!errors.stlFolder && (isInside(libraryFolder, stlFolder) || isInside(stlFolder, libraryFolder))) {
    errors.libraryFolder = 'The library folder cannot be inside the STL folder, or hold it.';
  } else if (existsSync(libraryFolder) && !isFolder(libraryFolder)) {
    errors.libraryFolder = 'This is a file, not a folder.';
  } else if (isFolder(libraryFolder) && !isLibraryOrEmpty(libraryFolder)) {
    errors.libraryFolder = 'This folder holds other files. Choose an empty folder, a new one, or an existing library.';
  }

  // Print plates go to 3mf-Plates/ in the STL folder unless another folder is given.
  const platesText = expand(text(input?.platesFolder));
  const platesFolder = platesText || null;
  if (platesFolder) {
    if (!isAbsolute(platesFolder)) errors.platesFolder = `Enter the full path, such as ${pathExample(platform)}.`;
    else if (existsSync(platesFolder) && !isFolder(platesFolder)) errors.platesFolder = 'This is a file, not a folder.';
    else if (!existsSync(platesFolder) && !isFolder(dirname(platesFolder))) errors.platesFolder = 'Neither this folder nor the folder it would go in exists.';
  }

  if (errors.stlFolder) stlFolder = null;
  return { values: { stlFolder, organize, libraryFolder, platesFolder }, errors };
}

// Sets (or, with null, removes) the profile folder chosen for slicer `id`,
// and keeps the other settings.
export function saveSlicerProfiles(id, folder, path = defaultConfigPath()) {
  let current = {};
  try {
    current = JSON.parse(readFileSync(path, 'utf8'));
    if (current === null || typeof current !== 'object' || Array.isArray(current)) current = {};
  } catch {
    current = {};
  }
  const profiles = { ...(current.slicerProfiles && typeof current.slicerProfiles === 'object' ? current.slicerProfiles : {}) };
  if (folder) profiles[id] = folder;
  else delete profiles[id];
  const next = { ...current, slicerProfiles: profiles };
  if (!Object.keys(profiles).length) delete next.slicerProfiles;
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(next, null, 2) + '\n');
}

// Turns the check for a new version at startup on or off, and keeps the other settings.
// A settings file that is not valid JSON is left alone, and throws.
export function saveCheckForUpdates(on, path = defaultConfigPath()) {
  const next = existsSync(path) ? { ...JSON.parse(readFileSync(path, 'utf8')) } : {};
  if (on) delete next.checkForUpdates;
  else next.checkForUpdates = false;
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(next, null, 2) + '\n');
}

// Writes the settings into the config file and keeps its other settings.
// A config file that is not valid JSON is replaced.
export function saveSettings(values, path = defaultConfigPath()) {
  let current = {};
  try {
    current = JSON.parse(readFileSync(path, 'utf8'));
    if (current === null || typeof current !== 'object' || Array.isArray(current)) current = {};
  } catch {
    current = {};
  }
  const { stlFolder, organize, libraryFolder, platesFolder = null } = values;
  const next = { ...current, stlFolder, organize, libraryFolder };
  if (platesFolder) next.platesFolder = platesFolder;
  else delete next.platesFolder;
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(next, null, 2) + '\n');
}

function isFolder(path) {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

// True when `path` is `folder` or is somewhere inside it.
function isInside(path, folder) {
  const fromFolder = relative(folder, path);
  return fromFolder === '' || (!fromFolder.startsWith('..') && !isAbsolute(fromFolder));
}

// Stops at the first STL file, so a large folder is not read in full.
function containsStl(dir) {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return false;
  }
  if (entries.some((entry) => entry.isFile() && /\.stl$/i.test(entry.name))) return true;
  return entries.some((entry) => entry.isDirectory() && containsStl(join(dir, entry.name)));
}

// The library builder writes into this folder, so it must not hold anything else.
function isLibraryOrEmpty(dir) {
  const names = readdirSync(dir).filter((name) => name !== '.DS_Store');
  return names.length === 0 || names.includes('catalog.json') || names.includes('.cache');
}
