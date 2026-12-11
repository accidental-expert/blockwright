// Notes on blocks, and new names for custom blocks.
//
// They are kept in a text file next to the block's STL, with the same name:
// "Custom Blocks/tower.stl" gets "Custom Blocks/tower.md". A ".txt" file is
// read too. A new name goes in a front matter block at the top:
//
//   ---
//   name: Wizard Tower
//   ---
//   Print at 0.16 mm; the roof needs supports.
//
// The STL keeps its file name, so layouts, queued downloads and links that
// name the block keep working. Only custom blocks can be renamed: the other
// blocks are named by their set.

import { existsSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, extname, join } from 'node:path';
import { writeFileAtomic } from './pdf-pictures.js';
import { stlPathFor } from './custom-pictures.js';
import { CUSTOM } from './sets.js';

export const NOTE_EXTENSIONS = ['.md', '.txt'];
export const MAX_NOTES_LENGTH = 20000;
export const MAX_NAME_LENGTH = 100;

const stemOf = (stlPath) => basename(stlPath, extname(stlPath));

// The note file next to an STL, or null.
export function noteFileFor(stlPath) {
  const base = join(dirname(stlPath), stemOf(stlPath));
  for (const extension of NOTE_EXTENSIONS) {
    for (const spelled of [extension, extension.toUpperCase()]) if (existsSync(base + spelled)) return base + spelled;
  }
  return null;
}

// Splits a note file's text into { name, notes }. `name` is null without front matter.
export function parseNoteText(text) {
  const match = String(text).replace(/^﻿/, '').match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  if (!match) return { name: null, notes: String(text).trim() };
  const nameLine = match[1].split(/\r?\n/).find((line) => /^name\s*:/i.test(line));
  const name = nameLine ? nameLine.replace(/^name\s*:\s*/i, '').trim().replace(/^(["'])(.*)\1$/, '$2') : '';
  return { name: name || null, notes: match[2].trim() };
}

export function noteText({ name, notes }) {
  const body = (notes ?? '').trim();
  if (!name) return body ? `${body}\n` : '';
  return `---\nname: ${name}\n---\n${body ? `${body}\n` : ''}`;
}

// Reads a note file: { name, notes }, or null when it is empty, missing or too large.
export function readNotes(noteFile) {
  if (!noteFile || statSync(noteFile).size > MAX_NOTES_LENGTH * 4) return null;
  const parsed = parseNoteText(readFileSync(noteFile, 'utf8'));
  return parsed.name || parsed.notes ? parsed : null;
}

// Saves the notes of block `id`, and its new name when it is a custom block.
// `name` empty or null keeps the name from the file. Empty notes and no name
// remove the note file. Returns { ok: true, model } or { ok: false, status, message }.
export function setBlockNotes(library, id, { notes, name }) {
  if (typeof notes !== 'string' || notes.length > MAX_NOTES_LENGTH) return { ok: false, status: 400, message: `Notes must be text of at most ${MAX_NOTES_LENGTH} characters.` };
  const cleanName = typeof name === 'string' ? name.replace(/[\r\n]+/g, ' ').trim().slice(0, MAX_NAME_LENGTH) : '';
  const catalogPath = join(library, 'catalog.json');
  const catalog = JSON.parse(readFileSync(catalogPath, 'utf8'));
  const model = catalog.models.find((entry) => entry.id === id);
  if (!model) return { ok: false, status: 404, message: 'There is no block with that id in the catalog.' };
  if (cleanName && model.set !== CUSTOM.code) return { ok: false, status: 409, message: 'Only custom blocks can be renamed.' };

  const fileTitle = model.fileTitle ?? model.name;
  const newName = cleanName && cleanName !== fileTitle ? cleanName : null;
  const stlPath = stlPathFor(library, model.file);
  const existing = noteFileFor(stlPath);
  const text = noteText({ name: newName, notes });
  if (text) {
    // A plain write: the STL folder may be a cloud drive.
    writeFileSync(existing ?? join(dirname(stlPath), `${stemOf(stlPath)}.md`), text);
  } else if (existing) {
    rmSync(existing, { force: true });
  }

  const trimmed = notes.trim();
  if (trimmed) model.notes = trimmed;
  else delete model.notes;
  if (newName) {
    model.fileTitle = fileTitle;
    model.name = newName;
  } else {
    model.name = fileTitle;
    delete model.fileTitle;
  }
  writeFileAtomic(catalogPath, JSON.stringify(catalog));
  return { ok: true, model: { id: model.id, name: model.name, notes: model.notes ?? '', fileTitle: model.fileTitle ?? null } };
}
