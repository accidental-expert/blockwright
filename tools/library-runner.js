// Runs the library build in a child process and keeps its progress for the page.
//
// The build reads and writes files synchronously for minutes at a time, so it
// runs in its own process (tools/build-library.js) and the web server stays
// responsive. Only one build runs at a time.

import { fork } from 'node:child_process';
import { parseProgress } from './build-progress.js';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const builderPath = join(dirname(fileURLToPath(import.meta.url)), 'build-library.js');

// How many output lines the page can see.
export const LOG_LINES = 200;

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
export function createLibraryRunner({ spawn = forkBuilder } = {}) {
  // progress: the build's current step for the page's progress bar,
  // { step, done, total, item, at }, or null. See build-progress.js.
  const state = { status: 'idle', log: [], error: null, startedAt: null, finishedAt: null, progress: null };
  const listeners = new Set();
  let child = null;

  function addOutput(text, partial) {
    const lines = (partial.text + text).split(/\r?\n/);
    partial.text = lines.pop();
    for (const line of lines) {
      if (!line.trim()) continue;
      const update = parseProgress(line);
      if (update) {
        state.progress = { ...update, at: new Date().toISOString() };
        continue;
      }
      state.log.push(line);
      // A heading (a line that is not indented) starts a step that may send no counts.
      if (!/^\s/.test(line) && state.status === 'running') {
        state.progress = { step: line, done: null, total: null, item: null, at: new Date().toISOString() };
      }
    }
    if (state.log.length > LOG_LINES) state.log.splice(0, state.log.length - LOG_LINES);
  }

  function finish(status, error) {
    if (state.status !== 'running') return;
    state.status = status;
    state.error = error;
    state.progress = null;
    state.finishedAt = new Date().toISOString();
    for (const listener of listeners) listener(status);
  }

  return {
    // A copy of the state, so callers cannot change it.
    get state() {
      return { ...state, log: [...state.log] };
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
      Object.assign(state, { status: 'running', log: [], error: null, startedAt: new Date().toISOString(), finishedAt: null, progress: null });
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
      current.on('exit', (code) => {
        if (!mine()) return;
        addOutput('\n', out);
        addOutput('\n', err);
        if (code === 0) finish('done', null);
        else finish('failed', `The library build stopped with exit code ${code}. The last lines of its output say why.`);
      });
      return true;
    }
  };
}
