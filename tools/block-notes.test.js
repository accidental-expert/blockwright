import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cleanTags, noteText, parseNoteText, readNotes, setBlockNotes } from './block-notes.js';

let root;
let source;
let library;
const catalogModel = (id) => JSON.parse(readFileSync(join(library, 'catalog.json'), 'utf8')).models.find((model) => model.id === id);

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'blockwright-notes-'));
  source = join(root, 'stls');
  library = join(root, 'library');
  mkdirSync(join(source, 'Custom Blocks'), { recursive: true });
  mkdirSync(join(source, 'UD'), { recursive: true });
  mkdirSync(library);
  writeFileSync(join(library, 'files.json'), JSON.stringify({ source, files: { 'sets/custom/stl/tower.stl': 'Custom Blocks/tower.stl', 'sets/ud/stl/UD-001-Wall.stl': 'UD/UD-001-Wall.stl' } }));
  writeFileSync(
    join(library, 'catalog.json'),
    JSON.stringify({ models: [{ id: 'custom-tower', set: 'CUSTOM', name: 'tower', file: 'sets/custom/stl/tower.stl' }, { id: 'ud-001', set: 'UD', name: 'Wall', file: 'sets/ud/stl/UD-001-Wall.stl' }] })
  );
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe('note text', () => {
  it('reads and writes front matter with a name', () => {
    expect(parseNoteText('---\nname: "Wizard Tower"\n---\nRoof needs supports.\n')).toEqual({ name: 'Wizard Tower', tags: [], categories: [], notes: 'Roof needs supports.' });
    expect(parseNoteText('Just notes\n')).toEqual({ name: null, tags: [], categories: [], notes: 'Just notes' });
    expect(parseNoteText('---\ntags: [Printed, boss room, printed]\n---\n')).toEqual({ name: null, tags: ['printed', 'boss room'], categories: [], notes: '' });
    expect(parseNoteText('---\ncategories: Storage, furniture\n---\n').categories).toEqual(['storage', 'furniture']);
    expect(noteText({ name: null, categories: ['storage'], notes: '' })).toBe('---\ncategories: storage\n---\n');
    expect(noteText({ name: null, tags: ['printed'], notes: 'x' })).toBe('---\ntags: printed\n---\nx\n');
    expect(noteText({ name: 'A', notes: 'b' })).toBe('---\nname: A\n---\nb\n');
    expect(noteText({ name: null, notes: '  ' })).toBe('');
  });
});

describe('setBlockNotes', () => {
  it('writes notes next to any STL, and removes the file when they are cleared', () => {
    expect(setBlockNotes(library, 'ud-001', { notes: 'Painted grey.', name: null }).ok).toBe(true);
    expect(readFileSync(join(source, 'UD', 'UD-001-Wall.md'), 'utf8')).toBe('Painted grey.\n');
    expect(catalogModel('ud-001').notes).toBe('Painted grey.');
    setBlockNotes(library, 'ud-001', { notes: '', name: null });
    expect(existsSync(join(source, 'UD', 'UD-001-Wall.md'))).toBe(false);
    expect(catalogModel('ud-001').notes).toBeUndefined();
  });

  it('empties a note next to a copy in the library instead of removing it', () => {
    rmSync(join(library, 'files.json'));
    mkdirSync(join(library, 'sets', 'ud', 'stl'), { recursive: true });
    writeFileSync(join(library, 'sets', 'ud', 'stl', 'UD-001-Wall.stl'), 'solid');
    setBlockNotes(library, 'ud-001', { notes: 'Painted grey.', name: null });
    const note = join(library, 'sets', 'ud', 'stl', 'UD-001-Wall.md');
    expect(readFileSync(note, 'utf8')).toBe('Painted grey.\n');
    setBlockNotes(library, 'ud-001', { notes: '', name: null });
    expect(readFileSync(note, 'utf8')).toBe('');
    expect(readNotes(note)).toBeNull();
  });

  it('sets a custom block\'s categories, and goes back to the automatic ones', () => {
    const before = catalogModel('custom-tower').purposes ?? ['other'];
    const known = ['storage', 'furniture', 'wall'];
    const result = setBlockNotes(library, 'custom-tower', { notes: '', name: null, categories: ['storage', 'made-up'], known });
    expect(result.model.purposes).toEqual(['storage']);
    expect(catalogModel('custom-tower')).toMatchObject({ purposes: ['storage'], autoPurposes: before });
    expect(readNotes(join(source, 'Custom Blocks', 'tower.md')).categories).toEqual(['storage']);
    setBlockNotes(library, 'custom-tower', { notes: '', name: null, categories: [], known });
    expect(catalogModel('custom-tower').purposes).toEqual(before);
    expect(catalogModel('custom-tower').autoPurposes).toBeUndefined();
  });

  it('does not set categories on a set block', () => {
    setBlockNotes(library, 'ud-001', { notes: 'x', name: null, categories: ['storage'], known: ['storage'] });
    expect(catalogModel('ud-001').purposes).not.toEqual(['storage']);
  });

  it('renames a custom block without renaming its file, and can go back', () => {
    const result = setBlockNotes(library, 'custom-tower', { notes: '', name: 'Wizard Tower' });
    expect(result.model).toMatchObject({ name: 'Wizard Tower', fileTitle: 'tower' });
    expect(readNotes(join(source, 'Custom Blocks', 'tower.md'))).toEqual({ name: 'Wizard Tower', tags: [], categories: [], notes: '' });
    setBlockNotes(library, 'custom-tower', { notes: '', name: '' });
    expect(catalogModel('custom-tower')).toMatchObject({ name: 'tower' });
    expect(catalogModel('custom-tower').fileTitle).toBeUndefined();
    expect(existsSync(join(source, 'Custom Blocks', 'tower.md'))).toBe(false);
  });

  it('keeps writing to a .txt note file someone made by hand', () => {
    writeFileSync(join(source, 'UD', 'UD-001-Wall.txt'), 'old');
    setBlockNotes(library, 'ud-001', { notes: 'new', name: null });
    expect(readFileSync(join(source, 'UD', 'UD-001-Wall.txt'), 'utf8')).toBe('new\n');
    expect(existsSync(join(source, 'UD', 'UD-001-Wall.md'))).toBe(false);
  });

  it('refuses to rename a block from a set, and an unknown block', () => {
    expect(setBlockNotes(library, 'ud-001', { notes: '', name: 'Fancy' })).toMatchObject({ ok: false, status: 409 });
    expect(setBlockNotes(library, 'nope', { notes: 'x', name: null })).toMatchObject({ ok: false, status: 404 });
    expect(setBlockNotes(library, 'ud-001', { notes: 5, name: null })).toMatchObject({ ok: false, status: 400 });
  });
});

describe('tags', () => {
  it('cleans tags and saves them for any block', () => {
    expect(cleanTags([' Printed ', 'a,b', 'printed', 5, ''])).toEqual(['printed', 'a b']);
    const result = setBlockNotes(library, 'ud-001', { notes: '', name: null, tags: ['Painted', 'lava'] });
    expect(result.model.tags).toEqual(['painted', 'lava']);
    expect(readFileSync(join(source, 'UD', 'UD-001-Wall.md'), 'utf8')).toBe('---\ntags: painted, lava\n---\n');
    expect(catalogModel('ud-001').userTags).toEqual(['painted', 'lava']);
    setBlockNotes(library, 'ud-001', { notes: '', name: null, tags: [] });
    expect(catalogModel('ud-001').userTags).toBeUndefined();
    expect(existsSync(join(source, 'UD', 'UD-001-Wall.md'))).toBe(false);
  });
});
