// Progress updates from the library build (build-library.js) to the server
// (library-runner.js), which passes them to the page for its progress bar.
//
// The build prints one line per update: PROGRESS_PREFIX + JSON
// { step, done, total, item }, and while copying { bytesDone, bytesTotal, rate }
// (bytes a second). `total` is null when the step has no count.
// The runner takes these lines out of the log.

export const PROGRESS_PREFIX = '@@progress ';

// At most one update per this many milliseconds, except the first and last of a step.
export const PROGRESS_INTERVAL_MS = 250;

// Returns a function report(step, done, total, item) that prints throttled
// progress lines with `write`.
export function createProgressReporter({ write = (line) => console.log(line), now = Date.now } = {}) {
  let last = 0;
  let lastStep = null;
  // extra: more fields for the page, such as { bytesDone, bytesTotal, rate } while copying.
  return (step, done = null, total = null, item = null, extra = {}) => {
    const time = now();
    const edge = step !== lastStep || done === 0 || (total !== null && done >= total);
    if (!edge && time - last < PROGRESS_INTERVAL_MS) return;
    last = time;
    lastStep = step;
    write(PROGRESS_PREFIX + JSON.stringify({ step, done, total, item, ...extra }));
  };
}

// Returns the update in a progress line, or null for any other line.
export function parseProgress(line) {
  if (!line.startsWith(PROGRESS_PREFIX)) return null;
  try {
    const value = JSON.parse(line.slice(PROGRESS_PREFIX.length));
    return value && typeof value.step === 'string' ? value : null;
  } catch {
    return null;
  }
}

// Two more lines the runner takes out of the log: a file the build skipped, and
// the message of the error that stopped it.
const SKIPPED_PREFIX = '@@skipped ';
const ERROR_PREFIX = '@@error ';

export const skippedLine = (path, reason) => SKIPPED_PREFIX + JSON.stringify({ path, reason });
export const errorLine = (message) => ERROR_PREFIX + JSON.stringify({ message });

function parseLine(prefix, line) {
  if (!line.startsWith(prefix)) return null;
  try {
    return JSON.parse(line.slice(prefix.length));
  } catch {
    return null;
  }
}

// Returns { path, reason } or null.
export const parseSkipped = (line) => parseLine(SKIPPED_PREFIX, line);
// Returns the error message or null.
export const parseError = (line) => parseLine(ERROR_PREFIX, line)?.message ?? null;
