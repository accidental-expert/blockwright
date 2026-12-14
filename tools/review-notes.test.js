import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readReviewNotes, setReviewNotes } from './review-notes.js';

describe('setReviewNotes', () => {
  let library;
  const now = new Date('2026-12-14T12:00:00Z');
  beforeEach(() => {
    library = mkdtempSync(join(tmpdir(), 'review-'));
    writeFileSync(join(library, 'catalog.json'), JSON.stringify({ models: [{ id: 'a', alternates: [{ id: 'a2' }] }, { id: 'b' }] }));
  });
  afterEach(() => rmSync(library, { recursive: true, force: true }));

  it('saves, changes and clears marks', () => {
    expect(setReviewNotes(library, [{ id: 'a', status: 'ok' }, { id: 'a2', status: 'wrong', note: ' wrong picture ' }], now).ok).toBe(true);
    expect(readReviewNotes(library)).toEqual({ a: { status: 'ok', note: '', updated: now.toISOString() }, a2: { status: 'wrong', note: 'wrong picture', updated: now.toISOString() } });
    setReviewNotes(library, [{ id: 'a', status: null }], now);
    expect(Object.keys(readReviewNotes(library))).toEqual(['a2']);
  });

  it('refuses unknown blocks and statuses', () => {
    expect(setReviewNotes(library, [{ id: 'zz', status: 'ok' }]).status).toBe(404);
    expect(setReviewNotes(library, [{ id: 'b', status: 'maybe' }]).status).toBe(400);
    expect(setReviewNotes(library, []).status).toBe(400);
    expect(readReviewNotes(library)).toEqual({});
  });
});
