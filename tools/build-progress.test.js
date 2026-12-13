import { describe, expect, it } from 'vitest';
import { createProgressReporter, parseProgress, PROGRESS_PREFIX } from './build-progress.js';

describe('createProgressReporter', () => {
  it('throttles updates within a step but always sends the first and last', () => {
    const lines = [];
    let time = 0;
    const report = createProgressReporter({ write: (line) => lines.push(parseProgress(line)), now: () => time });
    report('Copying', 0, 3, 'a');
    time = 10;
    report('Copying', 1, 3, 'b');
    time = 20;
    report('Copying', 3, 3, 'c');
    time = 30;
    report('Listing');
    expect(lines.map((line) => [line.step, line.done])).toEqual([['Copying', 0], ['Copying', 3], ['Listing', null]]);
  });

  it('sends an update again once the interval has passed', () => {
    const lines = [];
    let time = 0;
    const report = createProgressReporter({ write: (line) => lines.push(line), now: () => time });
    report('Measuring', 1, 100);
    time = 300;
    report('Measuring', 2, 100);
    expect(lines).toHaveLength(2);
  });
});

describe('parseProgress', () => {
  it('reads progress lines and ignores the rest', () => {
    expect(parseProgress(`${PROGRESS_PREFIX}{"step":"Copying","done":1,"total":2,"item":"x.stl"}`)).toEqual({ step: 'Copying', done: 1, total: 2, item: 'x.stl' });
    expect(parseProgress('Copying STL files')).toBeNull();
    expect(parseProgress(`${PROGRESS_PREFIX}not json`)).toBeNull();
  });
});
