// Runs the library build in a child process and keeps its progress for the page.
//
// The build reads and writes files synchronously for minutes at a time, so it
// runs in its own process (tools/build-library.js) and the web server stays
// responsive. Only one build runs at a time.

import { fork } from 'node:child_process';
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { parseError, parseProgress, parseSkipped } from './build-progress.js';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const builderPath = join(dirname(fileURLToPath(import.meta.url)), 'build-library.js');

// How many output lines the page can see.
export const LOG_LINES = 200;

// How many skipped files the page can list; skippedCount counts them all.
export const SKIPPED_FILES = 200;
// The full output of the last build, beside the settings file.
export const LOG_NAME = 'library-build.log';
// How long to wait for the last output after the build process has ended.
const LAST_OUTPUT_MS = 2000;

// The version and system, for a log someone sends with a problem.
function about() {
  let version = '';
  try {
    version = ` ${JSON.parse(readFileSync(join(dirname(builderPath), '..', 'package.json'), 'utf8')).version}`;
  } catch {
    // The log then has no version.
  }
  return `Blockwright${version}, ${process.platform} ${process.arch}`;
}

// The command line for tools/build-library.js.
export function builderArgs({ stlFolder, organize, libraryFolder }) {
  return ['--source', stlFolder, '--library', libraryFolder, organize ? '--copy' : '--no-copy'];
}

// Starts tools/build-library.js. Returns a ChildProcess with stdout and stderr streams.
function forkBuilder(settings) {
  return fork(builderPath, builderArgs(settings), { silent: true });
}

// `spawn` starts a build for { stlFolder, organize, libraryFolder } and returns an
// EventEmitter with `stdout` and `stderr` streams that emits 'exit' (code) and
// 'error' (Error). Tests pass a fake one.
// `logPath` is the file that gets the full output of the last build, or null for none.
export function createLibraryRunner({ spawn = forkBuilder, logPath = null } = {}) {
  // progress: the build's current step for the page's progress bar,
  // { step, done, total, item, at }, or null. See build-progress.js.
  const state = { status: 'idle', log: [], error: null, startedAt: null, finishedAt: null, progress: null, skipped: [], skippedCount: 0, about: about(), logFile: null };
  const listeners = new Set();
  let child = null;
  let failure = null; // the build's own error message

  // Starts the log file again. A log that cannot be written never stops a build.
  function startLog() {
    state.logFile = null;
    if (!logPath) return;
    try {
      mkdirSync(dirname(logPath), { recursive: true });
      writeFileSync(logPath, `${state.about}\nLibrary build started ${state.startedAt}\n\n`);
      state.logFile = logPath;
    } catch {
      // The page still has the last lines.
    }
  }

  function writeLog(lines) {
    if (!state.logFile || lines.length === 0) return;
    try {
      appendFileSync(state.logFile, `${lines.join('\n')}\n`);
    } catch {
      state.logFile = null;
    }
  }

  function addOutput(text, partial) {
    const lines = (partial.text + text).split(/\r?\n/);
    partial.text = lines.pop();
    const logged = [];
    for (const line of lines) {
      if (!line.trim()) continue;
      const update = parseProgress(line);
      if (update) {
        state.progress = { ...update, at: new Date().toISOString() };
        continue;
      }
      const skip = parseSkipped(line);
      if (skip) {
        state.skippedCount++;
        if (state.skipped.length < SKIPPED_FILES) state.skipped.push(skip);
        continue;
      }
      const message = parseError(line);
      if (message) {
        failure = message;
        continue;
      }
      state.log.push(line);
      logged.push(line);
      // A heading (a line that is not indented) starts a step that may send no counts.
      if (!/^\s/.test(line) && state.status === 'running') {
        state.progress = { step: line, done: null, total: null, item: null, at: new Date().toISOString() };
      }
    }
    writeLog(logged);
    if (state.log.length > LOG_LINES) state.log.splice(0, state.log.length - LOG_LINES);
  }

  function finish(status, error) {
    if (state.status !== 'running') return;
    state.status = status;
    state.error = error;
    state.progress = null;
    state.finishedAt = new Date().toISOString();
    writeLog(['', `${status} ${state.finishedAt}`, ...(error ? [error] : [])]);
    for (const listener of listeners) listener(status);
  }

  return {
    // A copy of the state, so callers cannot change it.
    get state() {
      return { ...state, log: [...state.log], skipped: [...state.skipped] };
    },

    get running() {
      return state.status === 'running';
    },

    // Stops a running build. Copies and caches are written as the build goes,
    // and the next build skips what is done, so it continues from here.
    // Returns false when no build is running.
    stop() {
      if (state.status !== 'running') return false;
      state.log.push('Stopped. The next build continues where this one stopped.');
      try {
        child?.kill?.();
      } catch {
        // The process may already have ended.
      }
      child = null;
      finish('stopped', null);
      return true;
    },

    // Calls `listener(status)` when a build ends with 'done', 'failed' or 'stopped'.
    onFinish(listener) {
      listeners.add(listener);
    },

    // Starts a build. Returns false, and starts nothing, while a build is running.
    start(settings) {
      if (state.status === 'running') return false;
      Object.assign(state, { status: 'running', log: [], error: null, startedAt: new Date().toISOString(), finishedAt: null, progress: null, skipped: [], skippedCount: 0 });
      failure = null;
      startLog();
      let current;
      try {
        current = spawn(settings);
      } catch (error) {
        finish('failed', `The library build could not start: ${error.message}`);
        return true;
      }
      child = current;
      // A stopped build's process can still send output or exit after a new
      // build has started; only the current process may change the state.
      const mine = () => child === current;
      const out = { text: '' };
      const err = { text: '' };
      current.stdout?.setEncoding?.('utf8');
      current.stderr?.setEncoding?.('utf8');
      current.stdout?.on('data', (text) => mine() && addOutput(text, out));
      current.stderr?.on('data', (text) => mine() && addOutput(text, err));
      current.on('error', (error) => mine() && finish('failed', `The library build could not start: ${error.message}`));
      let ended = false;
      const end = (code, signal) => {
        if (ended || !mine()) return;
        ended = true;
        addOutput('\n', out);
        addOutput('\n', err);
        if (code === 0) finish('done', null);
        else if (failure) finish('failed', failure);
        else if (signal) finish('failed', `The library build was ended by the system (${signal}).`);
        else finish('failed', `The library build stopped with exit code ${code}. The log says why.`);
      };
      // 'close' comes after the last output, 'exit' may come before it. A process the
      // build started can keep the output open, so 'close' is not waited for forever.
      current.on('close', end);
      current.on('exit', (code, signal) => setTimeout(() => end(code, signal), LAST_OUTPUT_MS).unref());
      return true;
    }
  };
}
