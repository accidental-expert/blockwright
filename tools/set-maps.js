// Official maps that come inside the set downloads, found by the library build
// so nobody has to unzip them into Maps/Official by hand.
//
// The build looks through the STL folder (but not Maps/, which the map list
// reads itself) for:
//   - builder design files (.json with levels of tiles), such as
//     "Creepy Swamp/Official Maps/01-Path Of The Lost Fang.json"
//   - zips with "map" in the name, such as "Pirate Ship Builder Maps.zip",
//     and the design files inside them
// Each map is copied into the library at maps/<set code>/<name>.json, with an
// index, maps.json:
//   { maps: [{ path: "Set downloads/CS/01-Path Of The Lost Fang.json",
//              file: "maps/CS/01-Path Of The Lost Fang.json", set: "CS",
//              source: "Creepy Swamp/Extras/CS-Maps.zip", entry: "CS-Maps/01-....json" }] }
// A map already in Maps/ (the same blocks in the same places, whatever the file
// name) is left out, and so is a second copy of one found twice (a loose file
// wins over the same map in a zip).
// The set is the set of most STL files in the same top folder as the map.

import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, relative, sep } from 'node:path';
import { unzipSync } from 'fflate';

export const SET_MAPS_INDEX = 'maps.json';
export const SET_MAPS_FOLDER = 'maps';
export const SET_MAPS_PREFIX = 'Set downloads';
const MAX_ZIP_BYTES = 100 * 1024 * 1024;
const MAX_MAP_BYTES = 4 * 1024 * 1024;
// Folders the search skips: the map list reads Maps/ itself.
const SKIP_TOP = new Set(['maps']);

const toSlash = (path) => path.split(sep).join('/');

// The design in `text`, or null when it is not a builder design file.
export function parseDesign(text) {
  try {
    const data = JSON.parse(text);
    if (!data || !Array.isArray(data.levels) || !data.levels.length) return null;
    if (!data.levels.every((level) => Array.isArray(level?.tiles))) return null;
    if (!data.levels.some((level) => level.tiles.some((tile) => typeof tile?.element === 'string'))) return null;
    return data;
  } catch {
    return null;
  }
}

// What a design is made of, ignoring its title, dates and the order of its
// tiles: two files with the same signature are the same map.
export function designSignature(design) {
  return JSON.stringify(
    design.levels
      .map((level) => [level.index ?? 0, level.tiles.map((tile) => [tile.element, tile.x, tile.y, tile.orientation ?? 0].join(',')).sort()])
      .sort((a, b) => a[0] - b[0])
  );
}

// Every file under `dir` as [absolute path, path relative to `root`].
function walk(dir, root, found = []) {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return found;
  }
  for (const entry of entries) {
    if (entry.name.startsWith('.')) continue;
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (dir === root && SKIP_TOP.has(entry.name.toLowerCase())) continue;
      walk(path, root, found);
    } else if (entry.isFile()) {
      found.push([path, toSlash(relative(root, path))]);
    }
  }
  return found;
}

// The signatures of the maps in the STL folder's Maps/ folder.
function mapsFolderSignatures(source) {
  const signatures = new Set();
  const maps = join(source, 'Maps');
  if (!existsSync(maps)) return signatures;
  for (const [path] of walk(maps, maps)) {
    if (!/\.json$/i.test(path) || statSync(path).size > MAX_MAP_BYTES) continue;
    const design = parseDesign(readFileSync(path, 'utf8'));
    if (design) signatures.add(designSignature(design));
  }
  return signatures;
}

// The set code for each top folder of the STL folder, from where its STLs are:
// `stls` is [{ relativePath, set }].
export function setsByTopFolder(stls) {
  const counts = new Map();
  for (const { relativePath, set } of stls) {
    const top = toSlash(relativePath).split('/')[0];
    if (!counts.has(top)) counts.set(top, new Map());
    const forTop = counts.get(top);
    forTop.set(set, (forTop.get(set) ?? 0) + 1);
  }
  const result = new Map();
  for (const [top, forTop] of counts) result.set(top, [...forTop].sort((a, b) => b[1] - a[1])[0][0]);
  return result;
}

// A file name for a map found in `name` (a path inside a zip or the STL folder).
const mapFileName = (name) => basename(name).replace(/[^\p{L}\p{N} ._()&,'’-]+/gu, ' ').replace(/\s+/g, ' ').trim() || 'Map.json';

// Finds the maps in the set downloads under `source` and copies them into
// `library`. `stls` is [{ relativePath, set }] for the set of each top folder.
// Returns the index written.
export function collectSetMaps(source, library, stls, { dryRun = false } = {}) {
  const setFor = setsByTopFolder(stls);
  const known = mapsFolderSignatures(source);
  const found = [];
  const take = (text, set, sourcePath, entry = null) => {
    const design = parseDesign(text);
    if (!design) return;
    const signature = designSignature(design);
    if (known.has(signature)) return;
    known.add(signature);
    found.push({ set, text, source: sourcePath, entry, name: mapFileName(entry ?? sourcePath) });
  };
  // Loose files first, so a map that is also in a zip is listed from the file you can open.
  const isZip = (rel) => /\.zip$/i.test(rel);
  const files = walk(source, source).sort((a, b) => isZip(a[1]) - isZip(b[1]) || a[1].localeCompare(b[1]));
  for (const [path, rel] of files) {
    const set = setFor.get(rel.split('/')[0]);
    if (!set) continue; // only inside a set's folder
    if (/\.json$/i.test(rel)) {
      if (statSync(path).size <= MAX_MAP_BYTES) take(readFileSync(path, 'utf8'), set, rel);
    } else if (/\.zip$/i.test(rel) && /map/i.test(basename(rel)) && statSync(path).size <= MAX_ZIP_BYTES) {
      let files;
      try {
        files = unzipSync(readFileSync(path), { filter: (file) => /\.json$/i.test(file.name) && !/(^|\/)__MACOSX\//.test(file.name) && file.originalSize <= MAX_MAP_BYTES });
      } catch {
        continue; // a broken zip
      }
      for (const name of Object.keys(files).sort()) take(new TextDecoder().decode(files[name]), set, rel, name);
    }
  }

  const maps = [];
  const used = new Set();
  for (const map of found) {
    let name = map.name;
    for (let n = 2; used.has(`${map.set}/${name}`.toLowerCase()); n++) name = map.name.replace(/(\.json)?$/i, ` ${n}.json`);
    used.add(`${map.set}/${name}`.toLowerCase());
    maps.push({ path: `${SET_MAPS_PREFIX}/${map.set}/${name}`, file: `${SET_MAPS_FOLDER}/${map.set}/${name}`, set: map.set, source: map.source, entry: map.entry, text: map.text });
  }
  const index = { maps: maps.map(({ text, ...entry }) => entry) };
  if (!dryRun) {
    rmSync(join(library, SET_MAPS_FOLDER), { recursive: true, force: true });
    for (const map of maps) {
      mkdirSync(dirname(join(library, map.file)), { recursive: true });
      writeFileSync(join(library, map.file), map.text);
    }
    writeFileSync(join(library, SET_MAPS_INDEX), JSON.stringify(index));
  }
  return index;
}

function readIndex(library) {
  try {
    return JSON.parse(readFileSync(join(library, SET_MAPS_INDEX), 'utf8')).maps ?? [];
  } catch {
    return [];
  }
}

// The maps found in set downloads, for the map list: [{ folder, kind, path, name, set, source }].
export function listSetMaps(library) {
  return readIndex(library).map((map) => ({
    folder: SET_MAPS_PREFIX,
    kind: 'official',
    path: map.path,
    name: map.path.slice(SET_MAPS_PREFIX.length + 1).replace(/\.json$/i, ''),
    set: map.set,
    source: map.source
  }));
}

// The index entry for a map list path, or null when it is not a set download map.
export function setMapEntry(library, path) {
  if (typeof path !== 'string' || !path.startsWith(`${SET_MAPS_PREFIX}/`)) return null;
  return readIndex(library).find((map) => map.path === path) ?? null;
}

// Reads a set download map by its map list path, or null.
export function readSetMap(library, path) {
  const entry = setMapEntry(library, path);
  if (!entry) return null;
  return JSON.parse(readFileSync(join(library, entry.file), 'utf8'));
}
