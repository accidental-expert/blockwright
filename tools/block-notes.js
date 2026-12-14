// Notes and tags on blocks, and new names for custom blocks.
//
// They are kept in a text file next to the block's STL, with the same name:
// "Custom Blocks/tower.stl" gets "Custom Blocks/tower.md". A ".txt" file is
// read too. A new name and the owner's tags go in a front matter block at the top:
//
//   ---
//   name: Wizard Tower
//   tags: printed, boss room
//   ---
//   Print at 0.16 mm; the roof needs supports.
//
// The STL keeps its file name, so layouts, queued downloads and links that
// name the block keep working. Only custom blocks can be renamed: the other
// blocks are named by their set.

import { existsSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, extname, join, relative, resolve, isAbsolute } from 'node:path';
import { writeFileAtomic } from './pdf-pictures.js';
import { sourcePathFor } from './custom-pictures.js';
import { CUSTOM } from './sets.js';

export const NOTE_EXTENSIONS = ['.md', '.txt'];
export const MAX_NOTES_LENGTH = 20000;
export const MAX_NAME_LENGTH = 100;
export const MAX_TAGS = 30;
export const MAX_TAG_LENGTH = 40;

const stemOf = (stlPath) => basename(stlPath, extname(stlPath));

function isInside(folder, path) {
  const rel = relative(resolve(folder), resolve(path));
  return rel !== '' && !rel.startsWith('..') && !isAbsolute(rel);
}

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
  if (!match) return { name: null, tags: [], categories: [], notes: String(text).trim() };
  const field = (key) => {
    const line = match[1].split(/\r?\n/).find((entry) => new RegExp(`^${key}\\s*:`, 'i').test(entry));
    return line ? line.replace(new RegExp(`^${key}\\s*:\\s*`, 'i'), '').trim().replace(/^(["'])(.*)\1$/, '$2') : '';
  };
  const list = (key) => field(key).replace(/^\[|\]$/g, '').split(',');
  return { name: field('name') || null, tags: cleanTags(list('tags')), categories: cleanTags(list('categories')), notes: match[2].trim() };
}

// Tags: trimmed, lower case, without commas or line breaks, each once, at most MAX_TAGS.
export function cleanTags(tags) {
  if (!Array.isArray(tags)) return [];
  const seen = new Set();
  for (const tag of tags) {
    if (typeof tag !== 'string') continue;
    const clean = tag.replace(/[,\r\n]+/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase().slice(0, MAX_TAG_LENGTH);
    if (clean) seen.add(clean);
    if (seen.size >= MAX_TAGS) break;
  }
  return [...seen];
}

// `categories` are category ids (see PURPOSES in catalog-lib.js) chosen by hand for a
// custom block; they replace the ones the build works out from the name.
export function noteText({ name, tags = [], categories = [], notes }) {
  const body = (notes ?? '').trim();
  const lines = [];
  if (name) lines.push(`name: ${name}`);
  if (tags.length) lines.push(`tags: ${tags.join(', ')}`);
  if (categories.length) lines.push(`categories: ${categories.join(', ')}`);
  if (!lines.length) return body ? `${body}\n` : '';
  return `---\n${lines.join('\n')}\n---\n${body ? `${body}\n` : ''}`;
}

// Reads a note file: { name, notes }, or null when it is empty, missing or too large.
export function readNotes(noteFile) {
  if (!noteFile || statSync(noteFile).size > MAX_NOTES_LENGTH * 4) return null;
  const parsed = parseNoteText(readFileSync(noteFile, 'utf8'));
  return parsed.name || parsed.notes || parsed.tags.length || parsed.categories.length ? parsed : null;
}

// Saves the notes of block `id`, and its new name when it is a custom block.
// `name` empty or null keeps the name from the file. Empty notes and no name
// remove the note file. Returns { ok: true, model } or { ok: false, status, message }.
// `categories`: category ids for a custom block; empty goes back to the automatic ones.
// `known` are the category ids that exist.
export function setBlockNotes(library, id, { notes, name, tags = [], categories = [], known = null }) {
  if (typeof notes !== 'string' || notes.length > MAX_NOTES_LENGTH) return { ok: false, status: 400, message: `Notes must be text of at most ${MAX_NOTES_LENGTH} characters.` };
  const cleanName = typeof name === 'string' ? name.replace(/[\r\n]+/g, ' ').trim().slice(0, MAX_NAME_LENGTH) : '';
  const catalogPath = join(library, 'catalog.json');
  const catalog = JSON.parse(readFileSync(catalogPath, 'utf8'));
  const model = catalog.models.find((entry) => entry.id === id);
  if (!model) return { ok: false, status: 404, message: 'There is no block with that id in the catalog.' };
  if (cleanName && model.set !== CUSTOM.code) return { ok: false, status: 409, message: 'Only custom blocks can be renamed.' };

  const fileTitle = model.fileTitle ?? model.name;
  const newName = cleanName && cleanName !== fileTitle ? cleanName : null;
  const stlPath = sourcePathFor(library, model.file);
  const existing = noteFileFor(stlPath);
  const cleanList = cleanTags(tags);
  const chosen = model.set === CUSTOM.code ? cleanTags(categories).filter((category) => !known || known.includes(category)) : [];
  const text = noteText({ name: newName, tags: cleanList, categories: chosen, notes });
  if (text) {
    // A plain write: the STL folder may be a cloud drive.
    writeFileSync(existing ?? join(dirname(stlPath), `${stemOf(stlPath)}.md`), text);
  } else if (existing && isInside(library, existing)) {
    // A note next to a copy in the library is emptied, not removed: the build
    // copies a note from the STL folder to a copy that has none (see copyNotes).
    writeFileSync(existing, '');
  } else if (existing) {
    rmSync(existing, { force: true });
  }

  const trimmed = notes.trim();
  if (trimmed) model.notes = trimmed;
  else delete model.notes;
  if (cleanList.length) model.userTags = cleanList;
  else delete model.userTags;
  if (chosen.length) {
    if (!model.autoPurposes) model.autoPurposes = model.purposes ?? ['other'];
    model.purposes = chosen;
  } else if (model.autoPurposes) {
    model.purposes = model.autoPurposes;
    delete model.autoPurposes;
  }
  if (newName) {
    model.fileTitle = fileTitle;
    model.name = newName;
  } else {
    model.name = fileTitle;
    delete model.fileTitle;
  }
  writeFileAtomic(catalogPath, JSON.stringify(catalog));
  return { ok: true, model: { id: model.id, name: model.name, notes: model.notes ?? '', tags: model.userTags ?? [], fileTitle: model.fileTitle ?? null, purposes: model.purposes, autoPurposes: model.autoPurposes ?? null } };
}
