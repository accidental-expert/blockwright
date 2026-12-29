// Copies one file. The system's own copy call can fail on a file that reads fine:
// on Windows, some files in a Dropbox folder end in "UNKNOWN: unknown error, copyfile".
// Such a file is read and written instead.

import { copyFileSync, readFileSync, renameSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';

// Only called for a copy that is missing or has another size than its original, so a
// copy of the right size after a failure is a leftover that may not be complete.
function removeLeftover(from, to) {
  try {
    if (statSync(to).size === statSync(from).size) rmSync(to, { force: true });
  } catch {
    // There is no leftover, or the original is gone, which the read below reports.
  }
}

// `systemCopy` and `read` are for the tests. An error from reading the original has
// `readingSource` set.
export function copyFile(from, to, { systemCopy = copyFileSync, read = readFileSync } = {}) {
  try {
    systemCopy(from, to);
    return;
  } catch (error) {
    removeLeftover(from, to);
    if (error.code === 'ENOSPC') throw error;
  }
  let data;
  let stat;
  try {
    data = read(from);
    stat = statSync(from);
  } catch (error) {
    error.readingSource = true;
    throw error;
  }
  // Renamed when complete, so a stopped build leaves no half copy under the real name.
  const part = `${to}.part`;
  try {
    writeFileSync(part, data);
    utimesSync(part, stat.atime, stat.mtime);
    renameSync(part, to);
  } catch (error) {
    rmSync(part, { force: true });
    throw error;
  }
}
