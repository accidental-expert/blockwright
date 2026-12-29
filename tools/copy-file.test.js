import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { copyFile } from './copy-file.js';
import { createSkippedFiles } from './skipped-files.js';

const failure = (code) => Object.assign(new Error(`${code}: copyfile`), { code });
const failing = (code) => () => {
  throw failure(code);
};

let root;
let from;
let to;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'copy-file-'));
  from = join(root, 'from.stl');
  to = join(root, 'to.stl');
  writeFileSync(from, 'the model');
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe('copyFile', () => {
  it("uses the system's copy", () => {
    const read = vi.fn();
    copyFile(from, to, { read });
    expect(readFileSync(to, 'utf8')).toBe('the model');
    expect(read).not.toHaveBeenCalled();
  });

  it("reads and writes the file when the system's copy fails", () => {
    const time = new Date('2024-01-02T03:04:05Z');
    utimesSync(from, time, time);
    writeFileSync(to, 'old');
    copyFile(from, to, { systemCopy: failing('UNKNOWN') });
    expect(readFileSync(to, 'utf8')).toBe('the model');
    expect(statSync(to).mtimeMs).toBe(time.getTime());
    expect(readdirSync(root).sort()).toEqual(['from.stl', 'to.stl']);
  });

  it('does not try again when the disk is full', () => {
    const read = vi.fn();
    expect(() => copyFile(from, to, { systemCopy: failing('ENOSPC'), read })).toThrow(/ENOSPC/);
    expect(read).not.toHaveBeenCalled();
  });

  it('leaves no incomplete copy of the right size, and keeps an older copy', () => {
    const systemCopy = () => {
      writeFileSync(to, '         ');
      throw failure('UNKNOWN');
    };
    expect(() => copyFile(from, to, { systemCopy, read: failing('UNKNOWN') })).toThrow(/UNKNOWN/);
    expect(existsSync(to)).toBe(false);
    writeFileSync(to, 'old');
    expect(() => copyFile(from, to, { systemCopy: failing('UNKNOWN'), read: failing('UNKNOWN') })).toThrow();
    expect(readFileSync(to, 'utf8')).toBe('old');
  });
});

describe('a file that reads fine on its own but cannot be copied', () => {
  it('is skipped when the copy cannot read it, or fails with an unknown error', () => {
    const skipped = createSkippedFiles();
    skipped.attempt(from, () => copyFile(from, to, { systemCopy: failing('UNKNOWN'), read: failing('EIO') }));
    expect(skipped.first).toEqual({ path: from, reason: 'the drive reported a read error (EIO)' });
    const other = createSkippedFiles();
    expect(other.attempt(from, failing('UNKNOWN'), 'fallback')).toBe('fallback');
    expect(other.has(from)).toBe(true);
  });

  it('stops the build when the library drive is the problem', () => {
    for (const code of ['ENOSPC', 'EROFS', 'EACCES']) {
      const skipped = createSkippedFiles();
      expect(() => skipped.attempt(from, failing(code))).toThrow(code);
      expect(skipped.size).toBe(0);
    }
  });
});
