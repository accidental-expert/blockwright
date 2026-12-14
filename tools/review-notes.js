// What the user found on the review page (src/components/ReviewPage.svelte):
// review-notes.json in the library, { "<block id>": { status, note, updated } }
// where status is "ok" (looks right) or "wrong" (with a note saying what).
// Claude reads this file to fix the catalog.

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { writeFileAtomic } from './pdf-pictures.js';

export const REVIEW_NOTES_NAME = 'review-notes.json';
export const MAX_REVIEW_NOTE_LENGTH = 2000;

export function readReviewNotes(library) {
  const path = join(library, REVIEW_NOTES_NAME);
  return existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : {};
}

// Saves the review of one or more blocks: [{ id, status, note }]; status null removes it.
// Returns { ok: true, notes } or { ok: false, status, message }.
export function setReviewNotes(library, changes, now = new Date()) {
  if (!Array.isArray(changes) || changes.length === 0) return { ok: false, status: 400, message: 'Say which blocks to mark.' };
  const catalog = JSON.parse(readFileSync(join(library, 'catalog.json'), 'utf8'));
  const ids = new Set(catalog.models.flatMap((model) => [model.id, ...(model.alternates ?? []).map((alternate) => alternate.id)]));
  const notes = readReviewNotes(library);
  for (const change of changes) {
    if (typeof change?.id !== 'string' || !ids.has(change.id)) return { ok: false, status: 404, message: `There is no block ${change?.id} in the catalog.` };
    if (change.status !== null && change.status !== 'ok' && change.status !== 'wrong') return { ok: false, status: 400, message: 'Mark a block "ok" or "wrong".' };
    const note = typeof change.note === 'string' ? change.note.trim().slice(0, MAX_REVIEW_NOTE_LENGTH) : '';
    if (change.status === null) delete notes[change.id];
    else notes[change.id] = { status: change.status, note, updated: now.toISOString() };
  }
  writeFileAtomic(join(library, REVIEW_NOTES_NAME), JSON.stringify(notes, null, 1));
  return { ok: true, notes };
}
