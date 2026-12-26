import { createHash } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readdirSync, mkdtempSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildLibrary, findSourceStls, moveUserFilesToSource, removeStaleCopies, planClassicGrid, storedClassicResults, storedMeasurement } from './build-library.js';
import { createSidecarFinder } from './custom-pictures.js';
import { ON_DEMAND_FILE } from './on-demand.js';
import { METHOD_VERSION } from './regrid.js';

// An ASCII STL of one triangle that spans `x` by `y` by `z` mm.
function stl(x, y, z) {
  return `solid t\nfacet normal 0 0 1\nouter loop\nvertex 0 0 0\nvertex ${x} 0 0\nvertex 0 ${y} ${z}\nendloop\nendfacet\nendsolid t\n`;
}

const sha1 = (text) => createHash('sha1').update(text).digest('hex');

let root;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'blockwright-build-'));
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
  vi.restoreAllMocks();
});

describe('storedMeasurement', () => {
  const known = { bytes: 100, mtimeMs: 5, hash: 'abc', triangles: 2, size: [1, 2, 3] };
  const stored = { files: { 'A.stl': [known, { ...known, bytes: 200, hash: 'def' }], 'B.stl': [known, { ...known, hash: 'other' }] } };

  it('uses the one stored file with the same name and size', () => {
    expect(storedMeasurement(stored, 'A.stl', { size: 100, mtimeMs: 5 })).toEqual({ bytes: 100, mtimeMs: 5, hash: 'abc', triangles: 2, size: [1, 2, 3] });
  });

  it('marks the measurement unverified when the modified time differs', () => {
    expect(storedMeasurement(stored, 'A.stl', { size: 100, mtimeMs: 9 })).toMatchObject({ hash: 'abc', mtimeMs: 9, unverified: true });
  });

  it('looks up a file that an organized library renamed under its original name', () => {
    expect(storedMeasurement(stored, 'A (older version).stl', { size: 200, mtimeMs: 5 })).toMatchObject({ hash: 'def' });
    expect(storedMeasurement(stored, 'A (older version 2).stl', { size: 100, mtimeMs: 5 })).toMatchObject({ hash: 'abc' });
    expect(storedMeasurement(stored, 'A (older version).stl', { size: 300, mtimeMs: 5 })).toBeNull();
  });

  it('returns null for a size that is not stored, a name that is not stored, or two stored files with the same size', () => {
    expect(storedMeasurement(stored, 'A.stl', { size: 300, mtimeMs: 5 })).toBeNull();
    expect(storedMeasurement(stored, 'C.stl', { size: 100, mtimeMs: 5 })).toBeNull();
    expect(storedMeasurement(stored, '__proto__', { size: 100, mtimeMs: 5 })).toBeNull();
    expect(storedMeasurement(stored, 'B.stl', { size: 100, mtimeMs: 5 })).toBeNull();
    expect(storedMeasurement(null, 'A.stl', { size: 100, mtimeMs: 5 })).toBeNull();
  });
});

describe('findSourceStls', () => {
  it('leaves out the classic grid blocks that the build makes', () => {
    mkdirSync(join(root, 'sets', 'cd', 'stl-classic'), { recursive: true });
    mkdirSync(join(root, 'sets', 'cd', 'stl'), { recursive: true });
    writeFileSync(join(root, 'sets', 'cd', 'stl', 'CD-001-NL-Ground.stl'), 'solid');
    writeFileSync(join(root, 'sets', 'cd', 'stl-classic', 'CD-001-NL-Ground (classic grid).stl'), 'solid');
    writeFileSync(join(root, 'sets', 'cd', 'stl', 'CD-002-NL-Wall (Classic Grid).STL'), 'solid');
    writeFileSync(join(root, 'notes.txt'), 'text');
    expect(findSourceStls(root)).toEqual([join(root, 'sets', 'cd', 'stl', 'CD-001-NL-Ground.stl')]);
  });
});

describe('storedClassicResults', () => {
  const classic = { ok: true, bytes: 9, triangles: 1, size: [105, 105, 18], across: 3, deep: 3 };
  const stored = { classicMethod: METHOD_VERSION, files: { 'CD-001.stl': [{ hash: 'h1', classic }, { hash: 'h2' }] } };

  it('maps source hashes to results made with the current method', () => {
    expect(storedClassicResults(stored)).toEqual(new Map([['h1', classic]]));
  });

  it('ignores results made with another method', () => {
    expect(storedClassicResults({ ...stored, classicMethod: METHOD_VERSION - 1 }).size).toBe(0);
    expect(storedClassicResults(null).size).toBe(0);
  });
});

describe('planClassicGrid', () => {
  const xl = (name, hash) => ({ hash, path: `/stls/${name}`, libraryName: name, libraryPath: `sets/cd-colossal-dungeon/stl/${name}`, parsed: { set: 'CD' } });
  const standard = { hash: 'mt', path: '/stls/MT1-001-Ground.stl', libraryName: 'MT1-001-Ground.stl', libraryPath: 'sets/mt1/stl/MT1-001-Ground.stl', parsed: { set: 'MT1' } };
  const okResult = { ok: true, bytes: 9, triangles: 1, size: [105, 105, 18], across: 3, deep: 3 };
  const outputOf = (name) => `sets/cd-colossal-dungeon/stl-classic/${name.replace('.stl', ' (classic grid).stl')}`;

  it('lists stored results without files and converts unknown blocks', () => {
    const files = [xl('CD-001-A.stl', 'known'), xl('CD-002-B.stl', 'failed'), xl('CD-003-C.stl', 'new'), standard];
    const storedResults = new Map([['known', okResult], ['failed', { ok: false, reason: 'too thin' }]]);
    const { results, jobs } = planClassicGrid(files, root, { storedResults });
    expect(results.get(files[0].libraryPath)).toEqual({ ...okResult, file: outputOf('CD-001-A.stl') });
    expect(results.get(files[1].libraryPath)).toEqual({ ok: false, reason: 'too thin', file: outputOf('CD-002-B.stl') });
    expect(results.has(standard.libraryPath)).toBe(false);
    expect(jobs.map((job) => job.file.libraryName)).toEqual(['CD-003-C.stl']);
    expect(jobs[0]).toMatchObject({ sourcePath: '/stls/CD-003-C.stl', outputPath: join(root, outputOf('CD-003-C.stl')) });
  });

  it('with copy, converts a known block whose file is missing', () => {
    const files = [xl('CD-001-A.stl', 'known'), xl('CD-002-B.stl', 'failed')];
    const storedResults = new Map([['known', okResult], ['failed', { ok: false, reason: 'too thin' }]]);
    const { results, jobs } = planClassicGrid(files, root, { copy: true, storedResults });
    expect(results.size).toBe(2);
    expect(jobs.map((job) => job.file.libraryName)).toEqual(['CD-001-A.stl']);

    mkdirSync(join(root, 'sets/cd-colossal-dungeon/stl-classic'), { recursive: true });
    writeFileSync(join(root, outputOf('CD-001-A.stl')), 'solid');
    expect(planClassicGrid(files, root, { copy: true, storedResults }).jobs).toEqual([]);
  });

  it('prefers the library cache when its hash and method match', () => {
    const file = xl('CD-001-A.stl', 'h');
    const cached = { hash: 'h', method: METHOD_VERSION, ok: false, reason: 'cached reason' };
    expect(planClassicGrid([file], root, { cache: { [file.libraryPath]: cached }, storedResults: new Map([['h', okResult]]) }).results.get(file.libraryPath)).toMatchObject({ ok: false, reason: 'cached reason' });
    const stale = { ...cached, hash: 'old' };
    expect(planClassicGrid([file], root, { cache: { [file.libraryPath]: stale } }).jobs).toHaveLength(1);
  });
});

describe('buildLibrary with stored measurements', () => {
  it('lists only the files the source folder has, uses stored measurements first, and fixes one that differs', async () => {
    const source = join(root, 'stls');
    const library = join(root, 'library');
    mkdirSync(join(source, 'Medieval Town'), { recursive: true });
    const ground = stl(35, 35, 10);
    const wall = stl(35, 10, 50);
    writeFileSync(join(source, 'Medieval Town', 'MT1-001-Ground.stl'), ground);
    writeFileSync(join(source, 'Medieval Town', 'MT1-002-Wall.stl'), wall);
    const groundStat = statSync(join(source, 'Medieval Town', 'MT1-001-Ground.stl'));

    // The stored ground has the same name and size but another hash and other measurements,
    // as a seller's changed file with the same triangle count would. The wall has no stored
    // measurement. MT1-003 and the CD block are in the stored data but not in the source folder.
    const stored = {
      classicMethod: METHOD_VERSION,
      files: {
        'MT1-001-Ground.stl': [{ bytes: groundStat.size, mtimeMs: 1, hash: 'stored-hash', triangles: 1, size: [70, 70, 99] }],
        'MT1-003-Door.stl': [{ bytes: 10, mtimeMs: 1, hash: 'door', triangles: 1, size: [35, 35, 50] }],
        'CD-001-NL-Ground.stl': [{ bytes: 10, mtimeMs: 1, hash: 'cd', triangles: 1, size: [105, 105, 18], classic: { ok: true, bytes: 1, triangles: 1, size: [105, 105, 18], across: 3, deep: 3 } }]
      }
    };

    const lines = [];
    vi.spyOn(console, 'log').mockImplementation((line) => lines.push(line));
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    await buildLibrary({ source, library, stored, positionsDir: join(root, 'no-positions') });

    expect(lines).toContain('  read 1 files that have no stored measurement');
    expect(lines).toContain('  MT1-001-Ground.stl differs from its stored measurement');
    // The catalog is written from the stored measurement, then again after the check.
    expect(lines.filter((line) => line?.startsWith?.('Wrote catalog.json'))).toHaveLength(2);

    const catalog = JSON.parse(readFileSync(join(library, 'catalog.json'), 'utf8'));
    expect(catalog.models.map((model) => model.name).sort()).toEqual(['Ground', 'Wall']);
    expect(catalog.sets.map((set) => set.code)).toEqual(['MT1']);
    expect(catalog.alternateSets).toEqual([]);
    expect(catalog.missingSets.map((set) => set.code)).not.toContain('MT1');
    expect(catalog.missingSets.map((set) => set.code)).toContain('UD');
    expect(catalog.missingSets.find((set) => set.code === 'MH')).toEqual({ code: 'MH', name: 'Majestic Highlands', scale: 'xl' });
    // After the check, the ground has its real measurements.
    expect(catalog.models.find((model) => model.name === 'Ground').size).toEqual([35, 35, 10]);

    const cache = JSON.parse(readFileSync(join(library, '.cache', 'measurements.json'), 'utf8'));
    expect(Object.values(cache).every((entry) => !entry.unverified)).toBe(true);
    expect(cache[join('Medieval Town', 'MT1-001-Ground.stl')].hash).toBe(sha1(ground));

    expect(JSON.parse(readFileSync(join(library, ON_DEMAND_FILE), 'utf8'))).toEqual({ pictures: {}, classic: {} });
  });

  it('writes the catalog once when every stored measurement is verified by its modified time', async () => {
    const source = join(root, 'stls');
    const library = join(root, 'library');
    mkdirSync(source);
    writeFileSync(join(source, 'MT1-001-Ground.stl'), stl(35, 35, 10));
    const stat = statSync(join(source, 'MT1-001-Ground.stl'));
    const stored = { classicMethod: METHOD_VERSION, files: { 'MT1-001-Ground.stl': [{ bytes: stat.size, mtimeMs: stat.mtimeMs, hash: 'h', triangles: 1, size: [70, 35, 20] }] } };
    const lines = [];
    vi.spyOn(console, 'log').mockImplementation((line) => lines.push(line));
    await buildLibrary({ source, library, stored, positionsDir: join(root, 'no-positions') });
    expect(lines.filter((line) => line?.startsWith?.('Wrote catalog.json'))).toHaveLength(1);
    expect(lines.some((line) => /read \d+ files/.test(line ?? ''))).toBe(false);
    // The stored measurement is used as is.
    expect(JSON.parse(readFileSync(join(library, 'catalog.json'), 'utf8')).models[0]).toMatchObject({ size: [70, 35, 20], footprint: '1x2' });
  });
});

// Windows and root ignore these permissions.
describe.skipIf(process.platform === 'win32' || process.getuid?.() === 0)('files that cannot be read', () => {
  const setUp = () => {
    const source = join(root, 'stls');
    mkdirSync(join(source, 'Custom Blocks'), { recursive: true });
    mkdirSync(join(source, 'Locked'));
    writeFileSync(join(source, 'Custom Blocks', 'Good.stl'), stl(35, 35, 10));
    writeFileSync(join(source, 'Custom Blocks', 'Bad.stl'), stl(35, 35, 20));
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    return { source, library: join(root, 'library'), bad: join(source, 'Custom Blocks', 'Bad.stl'), stored: { files: {} }, positionsDir: join(root, 'no-positions') };
  };
  const names = (library) => JSON.parse(readFileSync(join(library, 'catalog.json'), 'utf8')).models.map((model) => model.name).sort();

  it('are skipped and reported, and the other blocks are listed', async () => {
    const { source, library, bad, ...options } = setUp();
    chmodSync(bad, 0o000);
    chmodSync(join(source, 'Locked'), 0o000);
    const onSkip = vi.fn();
    try {
      await buildLibrary({ source, library, ...options, onSkip });
    } finally {
      chmodSync(join(source, 'Locked'), 0o755);
    }
    expect(names(library)).toEqual(['Good']);
    expect(onSkip.mock.calls.map(([path]) => path).sort()).toEqual([join('Custom Blocks', 'Bad.stl'), 'Locked']);
    expect(onSkip.mock.calls[0][1]).toMatch(/no permission/);
    // The next build picks the file up.
    chmodSync(bad, 0o644);
    await buildLibrary({ source, library, ...options });
    expect(names(library)).toEqual(['Bad', 'Good']);
  });

  it('keep their copy in a library with copies', async () => {
    const { source, library, bad, ...options } = setUp();
    await buildLibrary({ source, library, copy: true, ...options });
    const copied = join(library, 'sets', 'custom', 'stl', 'Bad.stl');
    expect(existsSync(copied)).toBe(true);
    writeFileSync(bad, stl(35, 35, 200));
    chmodSync(bad, 0o000);
    await buildLibrary({ source, library, copy: true, ...options });
    expect(names(library)).toEqual(['Good']);
    expect(existsSync(copied)).toBe(true);
  });

  it('stop the build when no STL file can be read', async () => {
    const { source, library, bad, ...options } = setUp();
    chmodSync(bad, 0o000);
    chmodSync(join(source, 'Custom Blocks', 'Good.stl'), 0o000);
    await expect(buildLibrary({ source, library, ...options })).rejects.toThrow(/None of the STL files could be read/);
    expect(existsSync(join(library, 'catalog.json'))).toBe(false);
  });
});

describe('a block that was renumbered', () => {
  const build = async (names) => {
    const source = join(root, 'stls');
    const library = join(root, 'library');
    mkdirSync(source);
    names.forEach((name, index) => writeFileSync(join(source, name), stl(35, 35, 80 + index)));
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    await buildLibrary({ source, library, positionsDir: join(root, 'no-positions') });
    return JSON.parse(readFileSync(join(library, 'catalog.json'), 'utf8')).models;
  };

  it('is the older version of its block, not a block with the wrong number', async () => {
    const models = await build(['UD-055-Prison Cell Wall.stl', 'UD-055-Prison Cell Angle.stl', 'UD-056-Prison Cell Angle.stl']);
    expect(models.map((model) => model.id)).toEqual(['ud-055-prison-cell-wall', 'ud-056-prison-cell-angle']);
    expect(models[1].alternates).toMatchObject([{ id: 'ud-055-prison-cell-angle', number: '056', label: 'older version', file: 'sets/ud-ultimate-dungeon/stl/UD-055-Prison Cell Angle.stl' }]);
  });

  it('is listed on its own when the newer file is not there', async () => {
    const models = await build(['UD-055-Prison Cell Angle.stl']);
    expect(models).toMatchObject([{ id: 'ud-055-prison-cell-angle', set: 'UD', number: '056', variant: 'older version' }]);
  });
});

describe('moveUserFilesToSource', () => {
  // A custom block "tower" whose copy in the library has a note and a picture made on
  // the page, and a block "wall" whose copy holds an old copy of the original's note.
  function setUp() {
    const source = join(root, 'stls');
    const library = join(root, 'library');
    const stls = join(library, 'sets', 'custom', 'stl');
    mkdirSync(join(source, 'Custom Blocks'), { recursive: true });
    mkdirSync(stls, { recursive: true });
    for (const name of ['tower.stl', 'wall.stl', 'door.stl']) writeFileSync(join(source, 'Custom Blocks', name), 'solid');
    writeFileSync(join(source, 'Custom Blocks', 'wall.md'), 'Same note.');
    writeFileSync(join(source, 'Custom Blocks', 'door.md'), 'Old note.');
    writeFileSync(join(stls, 'tower (older version).md'), 'Made on the page.');
    writeFileSync(join(stls, 'tower (older version).webp'), 'picture');
    writeFileSync(join(stls, 'wall.md'), 'Same note.');
    writeFileSync(join(stls, 'door.md'), 'Edited on the page.');
    const later = new Date(Date.now() + 60000);
    utimesSync(join(stls, 'door.md'), later, later);
    const files = ['tower', 'wall', 'door'].map((name) => ({
      path: join(source, 'Custom Blocks', `${name}.stl`),
      libraryPath: `sets/custom/stl/${name === 'tower' ? 'tower (older version)' : name}.stl`
    }));
    return { source, stls, files, library };
  }

  it('moves notes and pictures made on the page to the originals, and removes old copies', () => {
    const { source, stls, files, library } = setUp();
    const result = moveUserFilesToSource(files, library);
    const custom = join(source, 'Custom Blocks');
    expect(readFileSync(join(custom, 'tower.md'), 'utf8')).toBe('Made on the page.');
    expect(readFileSync(join(custom, 'tower.webp'), 'utf8')).toBe('picture');
    expect(readFileSync(join(custom, 'wall.md'), 'utf8')).toBe('Same note.');
    expect(readFileSync(join(custom, 'door.md'), 'utf8')).toBe('Edited on the page.');
    expect(readdirSync(stls)).toEqual([]);
    expect(result.moved).toHaveLength(3);
    expect(result.removed).toHaveLength(1);
  });

  it('keeps a newer original note, and changes nothing in a dry run', () => {
    const { source, stls, files, library } = setUp();
    const later = new Date(Date.now() + 120000);
    utimesSync(join(source, 'Custom Blocks', 'door.md'), later, later);
    expect(moveUserFilesToSource(files, library, { dryRun: true }).moved).toHaveLength(2);
    expect(readdirSync(stls)).toHaveLength(4);
    moveUserFilesToSource(files, library);
    expect(readFileSync(join(source, 'Custom Blocks', 'door.md'), 'utf8')).toBe('Old note.');
  });
});


describe('removeStaleCopies', () => {
  it('removes STL copies the catalog and on-demand list do not name, and nothing else', () => {
    const library = join(root, 'library');
    for (const folder of ['sets/ud/stl', 'sets/ud/stl-classic', 'sets/ud/images', '.cache']) mkdirSync(join(library, folder), { recursive: true });
    for (const file of ['sets/ud/stl/UD-001-Wall.stl', 'sets/ud/stl/Renamed.stl', 'sets/ud/stl-classic/XL (classic grid).stl', 'sets/ud/stl-classic/Old (classic grid).stl', 'sets/ud/images/a.webp', 'sets/ud/stl/notes.md']) {
      writeFileSync(join(library, file), 'x');
    }
    writeFileSync(join(library, 'catalog.json'), JSON.stringify({ models: [{ file: 'sets/ud/stl/UD-001-Wall.stl', alternates: [] }] }));
    writeFileSync(join(library, '.cache', 'on-demand.json'), JSON.stringify({ pictures: {}, classic: { 'sets/ud/stl-classic/XL (classic grid).stl': { source: 'x' } } }));
    expect(removeStaleCopies(library).sort()).toEqual(['sets/ud/stl-classic/Old (classic grid).stl', 'sets/ud/stl/Renamed.stl']);
    expect(existsSync(join(library, 'sets/ud/stl/UD-001-Wall.stl'))).toBe(true);
    expect(existsSync(join(library, 'sets/ud/stl-classic/XL (classic grid).stl'))).toBe(true);
    expect(existsSync(join(library, 'sets/ud/images/a.webp'))).toBe(true);
    expect(existsSync(join(library, 'sets/ud/stl/notes.md'))).toBe(true);
  });

  it('does nothing without a catalog', () => {
    const library = join(root, 'library');
    mkdirSync(join(library, 'sets', 'ud', 'stl'), { recursive: true });
    writeFileSync(join(library, 'sets', 'ud', 'stl', 'a.stl'), 'x');
    expect(removeStaleCopies(library)).toEqual([]);
    expect(existsSync(join(library, 'sets', 'ud', 'stl', 'a.stl'))).toBe(true);
  });
});
