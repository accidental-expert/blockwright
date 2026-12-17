import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { strToU8, zipSync } from 'fflate';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { collectSetMaps, designSignature, listSetMaps, parseDesign, readSetMap, setMapEntry, setsByTopFolder } from './set-maps.js';

let root, source, library;
const design = (title, element = 'CS-001', x = 0) => ({ title, levels: [{ index: 1, tiles: [{ element, x, y: 0, orientation: 0 }] }] });
const write = (path, data) => {
  mkdirSync(join(path, '..'), { recursive: true });
  writeFileSync(path, typeof data === 'string' || Buffer.isBuffer(data) ? data : JSON.stringify(data));
};
const stls = [
  { relativePath: 'Creepy Swamp/CS-No Logo/CS-001-NL-Ground.stl', set: 'CS' },
  { relativePath: 'Creepy Swamp/CS-No Logo/CS-002-NL-Wall.stl', set: 'CS' },
  { relativePath: 'Pirate Ship/PS-001-Deck.stl', set: 'PS' }
];

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'blockwright-setmaps-'));
  source = join(root, 'stls');
  library = join(root, 'library');
  mkdirSync(library, { recursive: true });
  write(join(source, 'Creepy Swamp', 'Official Maps', '01-Path.json'), design('Path', 'CS-001', 0));
  write(join(source, 'Creepy Swamp', 'Official Maps', '02-Already.json'), design('Already', 'CS-002', 0));
  write(join(source, 'Creepy Swamp', 'notes.json'), { not: 'a map' });
  // The same maps again in a zip, plus one more.
  const zip = zipSync({
    'CS-Maps/01-Path.json': strToU8(JSON.stringify(design('Path again', 'CS-001', 0))),
    'CS-Maps/03-Docks.json': strToU8(JSON.stringify(design('Docks', 'CS-001', 5))),
    'CS-Maps/03-Docks.jpg': new Uint8Array([1, 2, 3])
  });
  write(join(source, 'Creepy Swamp', 'Extras', 'CS-Maps.zip'), Buffer.from(zip));
  write(join(source, 'Pirate Ship', 'Extras', 'PS Builder Maps.zip'), Buffer.from(zipSync({ 'Ship.json': strToU8(JSON.stringify(design('Ship', 'PS-001'))) })));
  // A zip without "map" in its name is not opened.
  write(join(source, 'Pirate Ship', 'Extras', 'PS-Unsupported.zip'), Buffer.from(zipSync({ 'Other.json': strToU8(JSON.stringify(design('Other', 'PS-001', 9))) })));
  // Maps/ already has 02, under another name, and is not searched itself.
  write(join(source, 'Maps', 'Official', 'CS', 'Already there.json'), { ...design('Already', 'CS-002', 0), creationDate: 'x' });
  // A map outside every set's folder is not a set map.
  write(join(source, 'Loose map.json'), design('Loose', 'CS-001', 7));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe('set download maps', () => {
  it('tells design files from other JSON, and matches maps by their blocks', () => {
    expect(parseDesign(JSON.stringify(design('A')))).not.toBeNull();
    expect(parseDesign('{"levels":[]}')).toBeNull();
    expect(parseDesign('{"name":"x"}')).toBeNull();
    expect(parseDesign('not json')).toBeNull();
    expect(designSignature(design('A'))).toBe(designSignature({ ...design('B'), modificationDate: 'today' }));
    expect(designSignature(design('A', 'CS-001', 0))).not.toBe(designSignature(design('A', 'CS-001', 1)));
  });

  it('gives each top folder the set of most of its STLs', () => {
    expect(setsByTopFolder(stls)).toEqual(new Map([['Creepy Swamp', 'CS'], ['Pirate Ship', 'PS']]));
  });

  it('finds loose and zipped maps in set folders, loose ones first, leaving out ones in Maps/ and second copies', () => {
    const index = collectSetMaps(source, library, stls);
    expect(index.maps.map((map) => [map.path, map.source, map.entry])).toEqual([
      ['Set downloads/CS/01-Path.json', 'Creepy Swamp/Official Maps/01-Path.json', null],
      ['Set downloads/CS/03-Docks.json', 'Creepy Swamp/Extras/CS-Maps.zip', 'CS-Maps/03-Docks.json'],
      ['Set downloads/PS/Ship.json', 'Pirate Ship/Extras/PS Builder Maps.zip', 'Ship.json']
    ]);
    expect(existsSync(join(library, 'maps', 'CS', '03-Docks.json'))).toBe(true);
  });

  it('lists, reads and looks up the maps it found', () => {
    collectSetMaps(source, library, stls);
    const listed = listSetMaps(library);
    expect(listed.map((map) => [map.kind, map.name])).toEqual([['official', 'CS/01-Path'], ['official', 'CS/03-Docks'], ['official', 'PS/Ship']]);
    expect(readSetMap(library, 'Set downloads/PS/Ship.json').title).toBe('Ship');
    expect(readSetMap(library, 'Set downloads/PS/../../secret.json')).toBeNull();
    expect(setMapEntry(library, 'Maps/Official/CS/Already there.json')).toBeNull();
  });

  it('writes nothing on a dry run, and an empty list without an index', () => {
    collectSetMaps(source, library, stls, { dryRun: true });
    expect(existsSync(join(library, 'maps.json'))).toBe(false);
    expect(listSetMaps(library)).toEqual([]);
  });
});
