import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { fileNameFor, layoutPath, listLayouts, readLayoutFile, saveLayoutFile } from './layout-files.js';

let stl;
const design = (title) => ({ title, levels: [{ index: 0, tiles: [] }] });

beforeEach(() => {
  stl = mkdtempSync(join(tmpdir(), 'blockwright-layouts-'));
  mkdirSync(join(stl, '00_DB_BuilderMaps', 'Sub'), { recursive: true });
  writeFileSync(join(stl, '00_DB_BuilderMaps', '10-Temple.json'), JSON.stringify(design('Temple')));
  writeFileSync(join(stl, '00_DB_BuilderMaps', 'Sub', '2-Cave.json'), JSON.stringify(design('Cave')));
  writeFileSync(join(stl, 'secret.json'), '{}');
});
afterEach(() => rmSync(stl, { recursive: true, force: true }));

describe('layout files', () => {
  it('lists the builder designs and saved layouts, and only those', () => {
    saveLayoutFile(stl, null, design('Mine'));
    expect(listLayouts(stl).map((file) => file.path)).toEqual(['00_DB_BuilderMaps/10-Temple.json', '00_DB_BuilderMaps/Sub/2-Cave.json', 'Layouts/Mine.json']);
  });

  it('reads only .json files inside the layout folders', () => {
    expect(readLayoutFile(stl, '00_DB_BuilderMaps/10-Temple.json').title).toBe('Temple');
    expect(layoutPath(stl, 'secret.json')).toBeNull();
    expect(layoutPath(stl, '00_DB_BuilderMaps/../secret.json')).toBeNull();
    expect(layoutPath(stl, '00_DB_BuilderMaps')).toBeNull();
    expect(readLayoutFile(stl, 'Layouts/none.json')).toBeNull();
  });

  it('saves a builder design as a new file, and replaces a saved layout in place', () => {
    const first = saveLayoutFile(stl, '00_DB_BuilderMaps/10-Temple.json', design('Temple'));
    expect(first).toBe('Layouts/Temple.json');
    expect(JSON.parse(readFileSync(join(stl, '00_DB_BuilderMaps', '10-Temple.json'), 'utf8')).title).toBe('Temple');
    expect(saveLayoutFile(stl, null, design('Temple'))).toBe('Layouts/Temple 2.json');
    expect(saveLayoutFile(stl, first, design('Temple renamed'))).toBe('Layouts/Temple.json');
    expect(readLayoutFile(stl, first).title).toBe('Temple renamed');
  });

  it('makes safe file names', () => {
    expect(fileNameFor('Xanathar: Hideout / Q12?')).toBe('Xanathar Hideout Q12.json');
    expect(fileNameFor('   ')).toBe('Untitled layout.json');
  });
});
