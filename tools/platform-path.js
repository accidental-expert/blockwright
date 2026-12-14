// Node's path functions for `platform`: Windows rules for 'win32', and
// POSIX rules for the rest. Code that works out a path for a given system,
// such as a settings folder, uses these, so the answer is the same on any
// computer, which also keeps the tests the same on Windows and Linux.

import { posix, win32 } from 'node:path';

export const pathFor = (platform = process.platform) => (platform === 'win32' ? win32 : posix);
