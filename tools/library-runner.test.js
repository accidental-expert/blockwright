import { EventEmitter } from 'node:events';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { describe, expect, it, vi } from 'vitest';
import { builderArgs, createLibraryRunner, LOG_LINES } from './library-runner.js';

// The fake child process has the parts of a ChildProcess the runner uses:
// `stdout` and `stderr` streams, and the 'close' (code) and 'error' (Error) events.
function fakeChild() {
  const child = new EventEmitter();
  child.stdout = new PassThrough();
  child.stderr = new PassThrough();
  return child;
}

const settings = { stlFolder: '/stls', libraryFolder: '/library' };
const flush = () => new Promise((resolve) => setImmediate(resolve));

describe('createLibraryRunner', () => {
  it('starts with no build', () => {
    expect(createLibraryRunner({ spawn: vi.fn() }).state).toMatchObject({ status: 'idle', log: [], error: null });
  });

  it('runs a build, keeps its output lines, and reports success', async () => {
    const child = fakeChild();
    const spawn = vi.fn(() => child);
    const runner = createLibraryRunner({ spawn });
    const finished = vi.fn();
    runner.onFinish(finished);

    expect(runner.start(settings)).toBe(true);
    expect(spawn).toHaveBeenCalledWith(settings);
    expect(runner.running).toBe(true);

    child.stdout.write('Measuring STL files\n  measured 100');
    child.stdout.write(' of 200\n');
    child.stderr.write('  skipped CD-002: reason\n');
    await flush();
    child.emit('close', 0);

    expect(runner.state).toMatchObject({ status: 'done', error: null, log: ['Measuring STL files', '  measured 100 of 200', '  skipped CD-002: reason'] });
    expect(runner.state.finishedAt).not.toBeNull();
    expect(finished).toHaveBeenCalledWith('done');
  });

  it('keeps progress lines out of the log, and turns headings into steps', async () => {
    const child = fakeChild();
    const runner = createLibraryRunner({ spawn: () => child });
    runner.start(settings);

    child.stdout.write('Copying STL files\n');
    await flush();
    expect(runner.state.progress).toMatchObject({ step: 'Copying STL files', done: null, total: null });

    child.stdout.write('@@progress {"step":"Copying STL files","done":5,"total":20,"item":"UD-001.stl"}\n  copied 5\n');
    await flush();
    expect(runner.state.progress).toMatchObject({ step: 'Copying STL files', done: 5, total: 20, item: 'UD-001.stl' });
    expect(runner.state.log).toEqual(['Copying STL files', '  copied 5']);

    child.emit('close', 0);
    expect(runner.state.progress).toBeNull();
  });

  it('stops a build, and ignores the stopped process when a new build runs', async () => {
    const first = fakeChild();
    first.kill = vi.fn();
    const second = fakeChild();
    const children = [first, second];
    const runner = createLibraryRunner({ spawn: () => children.shift() });
    const finished = vi.fn();
    runner.onFinish(finished);

    expect(runner.stop()).toBe(false);
    runner.start(settings);
    expect(runner.stop()).toBe(true);
    expect(first.kill).toHaveBeenCalled();
    expect(runner.state.status).toBe('stopped');
    expect(finished).toHaveBeenCalledWith('stopped');

    runner.start(settings);
    first.stdout.write('late output\n');
    await flush();
    first.emit('close', 1);
    expect(runner.state.status).toBe('running');
    expect(runner.state.log).not.toContain('late output');

    second.emit('close', 0);
    expect(runner.state.status).toBe('done');
  });

  it('keeps a last line that has no line break', async () => {
    const child = fakeChild();
    const runner = createLibraryRunner({ spawn: () => child });
    runner.start(settings);
    child.stderr.write('Error: no such file');
    await flush();
    child.emit('close', 1);
    expect(runner.state.log).toEqual(['Error: no such file']);
    expect(runner.state).toMatchObject({ status: 'failed', error: expect.stringMatching(/exit code 1/) });
  });

  it("shows the build's own error message, and lists skipped files", async () => {
    const child = fakeChild();
    const runner = createLibraryRunner({ spawn: () => child });
    runner.start(settings);
    child.stdout.write('@@skipped {"path":"a.stl","reason":"no permission"}\n@@error {"message":"The STL folder is no longer there"}\n');
    child.stderr.write('Error: stack\n');
    await flush();
    child.emit('close', 1);
    expect(runner.state).toMatchObject({ status: 'failed', error: 'The STL folder is no longer there', log: ['Error: stack'], skipped: [{ path: 'a.stl', reason: 'no permission' }], skippedCount: 1 });
  });

  it('keeps output that arrives after the process has ended', async () => {
    const child = fakeChild();
    const runner = createLibraryRunner({ spawn: () => child });
    runner.start(settings);
    child.emit('exit', 1, null);
    child.stderr.write('Error: late\n');
    await flush();
    expect(runner.running).toBe(true);
    child.emit('close', 1, null);
    expect(runner.state).toMatchObject({ status: 'failed', log: ['Error: late'] });
  });

  it('ends without the close event when the output stays open', () => {
    vi.useFakeTimers();
    try {
      const child = fakeChild();
      const runner = createLibraryRunner({ spawn: () => child });
      runner.start(settings);
      child.emit('exit', null, 'SIGKILL');
      vi.runAllTimers();
      expect(runner.state).toMatchObject({ status: 'failed', error: expect.stringMatching(/SIGKILL/) });
    } finally {
      vi.useRealTimers();
    }
  });

  it('writes the full output of the last build to the log file', async () => {
    const folder = mkdtempSync(join(tmpdir(), 'blockwright-log-'));
    try {
      const logPath = join(folder, 'new', 'library-build.log');
      const children = [fakeChild(), fakeChild()];
      const [first, second] = children;
      const runner = createLibraryRunner({ spawn: () => children.shift(), logPath });
      runner.start(settings);
      first.stdout.write('old build\n');
      await flush();
      first.emit('close', 0);
      runner.start(settings);
      second.stdout.write(Array.from({ length: LOG_LINES + 5 }, (_, index) => `line ${index}`).join('\n') + '\n');
      await flush();
      second.emit('close', 1);
      const text = readFileSync(logPath, 'utf8');
      expect(text).toMatch(/^Blockwright \d/);
      expect(text).toContain('line 0\n');
      expect(text).toMatch(/exit code 1/);
      expect(text).not.toContain('old build');
      expect(runner.state.logFile).toBe(logPath);
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  });

  it('refuses a second build while one runs, and allows one after', async () => {
    const children = [fakeChild(), fakeChild()];
    const spawn = vi.fn(() => children[spawn.mock.calls.length - 1]);
    const runner = createLibraryRunner({ spawn });
    runner.start(settings);
    expect(runner.start(settings)).toBe(false);
    expect(spawn).toHaveBeenCalledTimes(1);
    children[0].emit('close', 0);
    expect(runner.start(settings)).toBe(true);
    expect(runner.state.log).toEqual([]);
  });

  it('reports a build that cannot start', () => {
    const child = fakeChild();
    const runner = createLibraryRunner({ spawn: () => child });
    runner.start(settings);
    child.emit('error', new Error('spawn ENOENT'));
    expect(runner.state).toMatchObject({ status: 'failed', error: expect.stringMatching(/could not start: spawn ENOENT/) });
  });

  it('reports a spawn that throws', () => {
    const runner = createLibraryRunner({
      spawn: () => {
        throw new Error('no memory');
      }
    });
    expect(runner.start(settings)).toBe(true);
    expect(runner.state).toMatchObject({ status: 'failed', error: expect.stringMatching(/no memory/) });
  });

  it(`keeps only the last ${LOG_LINES} lines`, async () => {
    const child = fakeChild();
    const runner = createLibraryRunner({ spawn: () => child });
    runner.start(settings);
    child.stdout.write(Array.from({ length: LOG_LINES + 5 }, (_, index) => `line ${index}`).join('\n') + '\n');
    await flush();
    expect(runner.state.log).toHaveLength(LOG_LINES);
    expect(runner.state.log[0]).toBe('line 5');
  });

  it('gives a copy of the state', () => {
    const runner = createLibraryRunner({ spawn: () => fakeChild() });
    runner.state.log.push('changed');
    runner.state.status = 'changed';
    expect(runner.state).toMatchObject({ status: 'idle', log: [] });
  });
});

describe('builderArgs', () => {
  it('passes --copy only when organize is on', () => {
    expect(builderArgs({ stlFolder: '/stls', organize: true, libraryFolder: '/library' })).toEqual(['--source', '/stls', '--library', '/library', '--copy']);
    expect(builderArgs({ stlFolder: '/stls', organize: false, libraryFolder: '/library' })).toEqual(['--source', '/stls', '--library', '/library', '--no-copy']);
  });
});
