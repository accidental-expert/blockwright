import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { fileNameFor, layoutPath, listLayouts, readLayoutFile, saveLayoutFile } from './layout-files.js';

let stl;
const design = (title) => ({ title, levels: [{ index: 0, tiles: [] }] });

beforeEach(() => {
  stl = mkdtempSync(join(tmpdir(), 'blockwright-layouts-'));
  mkdirSync(join(stl, 'Maps', 'Official', 'Sub'), { recursive: true });
  mkdirSync(join(stl, 'Maps', 'Community'), { recursive: true });
  writeFileSync(join(stl, 'Maps', 'Official', '10-Temple.json'), JSON.stringify(design('Temple')));
  writeFileSync(join(stl, 'Maps', 'Official', 'Sub', '2-Cave.json'), JSON.stringify(design('Cave')));
  writeFileSync(join(stl, 'Maps', 'Community', 'Tavern.json'), JSON.stringify(design('Tavern')));
  writeFileSync(join(stl, 'Maps', 'notes.json'), '{}');
  writeFileSync(join(stl, 'secret.json'), '{}');
});
afterEach(() => rmSync(stl, { recursive: true, force: true }));

describe('layout files', () => {
  it('lists official, community and your maps, tagged by kind, and only those', () => {
    saveLayoutFile(stl, null, design('Mine'));
    expect(listLayouts(stl).map((file) => [file.path, file.kind])).toEqual([
      ['Maps/Official/10-Temple.json', 'official'],
      ['Maps/Official/Sub/2-Cave.json', 'official'],
      ['Maps/Community/Tavern.json', 'community'],
      ['Maps/Your-Maps/Mine.json', 'yours']
    ]);
  });

  it('makes the three map folders when they are missing', () => {
    rmSync(join(stl, 'Maps'), { recursive: true, force: true });
    expect(listLayouts(stl)).toEqual([]);
    for (const folder of ['Official', 'Community', 'Your-Maps']) expect(existsSync(join(stl, 'Maps', folder))).toBe(true);
  });

  it('reads an old Layouts/ path as one in Maps/Your-Maps/', () => {
    const saved = saveLayoutFile(stl, null, design('Old'));
    expect(readLayoutFile(stl, 'Layouts/Old.json').title).toBe('Old');
    expect(saveLayoutFile(stl, 'Layouts/Old.json', design('Old again'))).toBe(saved);
  });

  it('reads only .json files inside the layout folders', () => {
    expect(readLayoutFile(stl, 'Maps/Official/10-Temple.json').title).toBe('Temple');
    expect(layoutPath(stl, 'secret.json')).toBeNull();
    expect(layoutPath(stl, 'Maps/notes.json')).toBeNull();
    expect(layoutPath(stl, 'Maps/Official/../../secret.json')).toBeNull();
    expect(layoutPath(stl, 'Maps/Official')).toBeNull();
    expect(readLayoutFile(stl, 'Maps/Your-Maps/none.json')).toBeNull();
  });

  it('saves an official or community map as a new file, and replaces your map in place', () => {
    const first = saveLayoutFile(stl, 'Maps/Official/10-Temple.json', design('Temple'));
    expect(first).toBe('Maps/Your-Maps/Temple.json');
    expect(JSON.parse(readFileSync(join(stl, 'Maps', 'Official', '10-Temple.json'), 'utf8')).title).toBe('Temple');
    expect(saveLayoutFile(stl, 'Maps/Community/Tavern.json', design('Tavern'))).toBe('Maps/Your-Maps/Tavern.json');
    expect(saveLayoutFile(stl, null, design('Temple'))).toBe('Maps/Your-Maps/Temple 2.json');
    expect(saveLayoutFile(stl, first, design('Temple renamed'))).toBe('Maps/Your-Maps/Temple.json');
    expect(readLayoutFile(stl, first).title).toBe('Temple renamed');
  });

  it('makes safe file names', () => {
    expect(fileNameFor('Xanathar: Hideout / Q12?')).toBe('Xanathar Hideout Q12.json');
    expect(fileNameFor('   ')).toBe('Untitled layout.json');
  });
});
