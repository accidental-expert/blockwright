// The files a library build could not read. One bad file (no permission, a cloud
// file that does not download, a file that is gone) is skipped and listed on the
// page, and the build goes on.

import { readFileSync } from 'node:fs';

const REASONS = {
  EACCES: 'no permission to read it',
  EPERM: 'no permission to read it',
  ENOENT: 'it is no longer there',
  EBUSY: 'another program is using it',
  EIO: 'the drive reported a read error',
  ETIMEDOUT: 'the drive did not answer in time',
  ERR_FS_FILE_TOO_LARGE: 'it is too large',
  ERR_STRING_TOO_LONG: 'it is too large'
};

// A short reason for the page, with the system's own code.
export function reasonFor(error) {
  const known = REASONS[error.code];
  return known ? `${known} (${error.code})` : error.message;
}

function readError(path) {
  try {
    readFileSync(path);
    return null;
  } catch (error) {
    return error;
  }
}

// `onSkip(path, reason)` is called once for each path that is skipped.
export function createSkippedFiles({ onSkip = () => {} } = {}) {
  const reasons = new Map();
  const add = (path, error) => {
    if (reasons.has(path)) return;
    reasons.set(path, reasonFor(error));
    onSkip(path, reasons.get(path));
  };
  return {
    add,
    has: (path) => reasons.has(path),
    get size() {
      return reasons.size;
    },
    get first() {
      const [entry] = reasons;
      return entry ? { path: entry[0], reason: entry[1] } : null;
    },
    // Returns action(), which reads the file at `path`. When it fails because the file
    // cannot be read, the file is skipped and `fallback` is returned. When the file
    // reads fine, the action is tried once more. The file is also skipped when that ends
    // in an error from reading it (see copy-file.js) or one the system has no name for.
    // Any other error, such as a full library drive, still stops the build.
    attempt(path, action, fallback = null) {
      try {
        return action();
      } catch {
        const unreadable = readError(path);
        if (unreadable) {
          add(path, unreadable);
          return fallback;
        }
        try {
          return action();
        } catch (error) {
          if (!error.readingSource && error.code !== 'UNKNOWN') throw error;
          add(path, error);
          return fallback;
        }
      }
    }
  };
}
