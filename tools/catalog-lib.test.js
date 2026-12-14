import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { attachAlternates, footprintFor, heightFor, inCustomFolder, parseCustomFileName, isAlternateSet, matchPictures, nameWords, parseFileName, purposesFor, setForCode, slugify, stlStats, tagsFor } from './catalog-lib.js';
import { classicGridAlternate, classicGridPath, fileMapFor, findSetPdfs, inNoLogoFolder, parseArgs, resolveDuplicates } from './build-library.js';

// Builds a binary STL: 80-byte header, triangle count, 50 bytes per triangle.
function binaryStl(triangles, header = 'binary') {
  const buffer = Buffer.alloc(84 + triangles.length * 50);
  buffer.write(header, 0, 'latin1');
  buffer.writeUInt32LE(triangles.length, 80);
  triangles.forEach((vertices, index) => {
    const offset = 84 + index * 50 + 12;
    vertices.flat().forEach((value, i) => buffer.writeFloatLE(value, offset + i * 4));
  });
  return buffer;
}

describe('parseFileName', () => {
  it('reads a numbered no-lock file', () => {
    expect(parseFileName('MT1-012-NL-Path Angle.stl')).toEqual({ set: 'MT1', number: '012', noLock: true, name: 'Path Angle' });
  });

  it('reads a numbered file without NL', () => {
    expect(parseFileName('MH-010-Medium Ruins 1.stl')).toEqual({ set: 'MH', number: '010', noLock: false, name: 'Medium Ruins 1' });
  });

  it('reads a bonus file that spells out No Logo before the number', () => {
    expect(parseFileName('UD-No Logo-101-Wall Round Angle.stl')).toEqual({ set: 'UD', number: '101', noLock: true, name: 'Wall Round Angle' });
  });

  it('reads an Infinite Spaceship file', () => {
    expect(parseFileName('IS-010-NL-Cables Wall.stl')).toEqual({ set: 'IS', number: '010', noLock: true, name: 'Cables Wall' });
  });

  it('reads a set file without a number', () => {
    expect(parseFileName('LC-Level Grid 3X6.stl')).toEqual({ set: 'LC', number: null, noLock: false, name: 'Level Grid 3X6' });
  });

  it('puts files without a known set code in the basics group', () => {
    expect(parseFileName('Grid 4x4.stl')).toEqual({ set: 'BASE', number: null, noLock: false, name: 'Grid 4x4' });
    expect(parseFileName('ZZ-001-Thing.stl').set).toBe('BASE');
  });

  it('uses the override table for known odd names', () => {
    expect(parseFileName('Torture Bed fixed.stl')).toEqual({ set: 'UD', number: '061', noLock: false, name: 'Torture Bed (fixed)' });
    expect(parseFileName('HG2-146 NL-Mausoleum Roof.stl')).toEqual({ set: 'HG2', number: '146', noLock: true, name: 'Mausoleum Roof' });
  });

  it('reads the new set codes, including codes that end in a digit', () => {
    expect(parseFileName('DE1-011-NL-Lava Angle.stl')).toEqual({ set: 'DE1', number: '011', noLock: true, name: 'Lava Angle' });
    expect(parseFileName('PS-003-NL-Hull Angle Right.stl').set).toBe('PS');
    expect(parseFileName('HG2-035-NL-Obelisk.stl').set).toBe('HG2');
  });
});

describe('stlStats', () => {
  it('measures a binary STL', () => {
    const stl = binaryStl([
      [[0, 0, 0], [35, 0, 0], [0, 35, 0]],
      [[0, 0, 0], [0, 0, 49.6], [35, 35, 10]]
    ]);
    expect(stlStats(stl)).toEqual({ triangles: 2, size: [35, 35, 49.6] });
  });

  it('treats a binary STL whose header starts with "solid" as binary', () => {
    const stl = binaryStl([[[0, 0, 0], [10, 0, 0], [0, 20, 5]]], 'solid exported');
    expect(stlStats(stl)).toEqual({ triangles: 1, size: [10, 20, 5] });
  });

  it('measures an ASCII STL', () => {
    const text = `solid test
facet normal 0 0 1
outer loop
vertex 0 0 0
vertex 2.5 0 0
vertex 0 4 1e1
endloop
endfacet
endsolid test`;
    expect(stlStats(Buffer.from(text))).toEqual({ triangles: 1, size: [2.5, 4, 10] });
  });

  it('returns zero size for an empty file', () => {
    expect(stlStats(Buffer.from('solid empty\nendsolid empty'))).toEqual({ triangles: 0, size: [0, 0, 0] });
    expect(stlStats(Buffer.alloc(0))).toEqual({ triangles: 0, size: [0, 0, 0] });
  });
});

describe('purposesFor', () => {
  it('finds every matching purpose', () => {
    expect(purposesFor('Tall Window With Glass')).toEqual(['opening']);
    expect(purposesFor('Water Bones 1')).toEqual(['water', 'remains']);
  });

  it('uses the PDF section as well as the name', () => {
    expect(purposesFor('Throne', 'Grounds')).toEqual(['floor', 'furniture']);
  });

  it('keeps grids apart from level grids, keys, locks and borders', () => {
    expect(purposesFor('Grid 4x4', '', 'BASE')).toEqual(['grid']);
    expect(purposesFor('XL Lock Grid', '', 'BASE')).toEqual(['grid']);
    expect(purposesFor('Wood Level Grid 2X3', 'Level Grids', 'MT1')).toEqual(['base']);
    expect(purposesFor('Level Grid 3X3', '', 'UD')).toEqual(['base']);
    expect(purposesFor('Key', '', 'BASE')).toEqual(['base']);
    expect(purposesFor('Stair Support', '', 'BASE')).toEqual(['elevation', 'base']);
    expect(purposesFor('Lock Border Angle', '', 'BASE')).toEqual(['base']);
  });

  it('does not count a block made to take a key as a key', () => {
    expect(purposesFor('Column Key', '', 'DE1', 99)).toEqual(['decor']);
    expect(purposesFor('Tall Angle Key', '', 'ET', 90)).toEqual(['wall']);
  });

  it('treats a grate named Grid as a floor', () => {
    expect(purposesFor('Ground Grid', '', 'UD', 26.9)).toEqual(['floor']);
    expect(purposesFor('Grid', '', 'PS', 30.9, '123')).toEqual(['floor']);
  });

  it('makes a wall from a shape word only on a tall piece', () => {
    expect(purposesFor('Lava Angle Corner 1', '', 'DE1', 18.9)).toEqual(['water']);
    expect(purposesFor('Path End', '', 'MT1', 19.6)).toEqual(['floor']);
    expect(purposesFor('Angle', '', 'UD', 49.6)).toEqual(['wall']);
    expect(purposesFor('Roof Angle', '', 'MT1', 99.5)).toEqual(['roof']);
    expect(purposesFor('Stair Angle', '', 'UD', 49.4)).toEqual(['elevation']);
  });

  it('calls a flat piece nothing else names a floor', () => {
    expect(purposesFor('Stars 1', '', 'IS', 12.9)).toEqual(['floor']);
    expect(purposesFor('Pentacle', '', 'DE1', 28.1)).toEqual(['decor']);
  });

  it('puts hillside slopes with levels', () => {
    expect(purposesFor('Low Slope Exterior', '', 'MN', 60)).toEqual(['elevation']);
  });

  it('splits joined names', () => {
    expect(purposesFor('CurvedWall_2x2_V2', '', 'CUSTOM', 49.3)).toEqual(['wall']);
    expect(purposesFor('DB_XL_Grid_Magnets', '', 'CUSTOM', 10)).toEqual(['grid']);
    expect(purposesFor('3x3-GridwMagnet', '', 'CUSTOM', 13.8)).toEqual(['grid']);
  });

  it('falls back to "other"', () => {
    expect(purposesFor('Mysterious Thing')).toEqual(['other']);
  });
});

describe('tagsFor and nameWords', () => {
  it('keeps hyphenated shapes whole', () => {
    expect(nameWords('Prison Cell U-Shaped')).toEqual(['prison', 'cell', 'u-shaped']);
  });

  it('drops numbers, filler words and duplicates', () => {
    expect(tagsFor('Wall with the Wall 2 v2')).toEqual(['wall']);
  });
});

describe('heightFor', () => {
  it('classes heights by measured millimetres', () => {
    expect(heightFor(16.3)).toBe('flat');
    expect(heightFor(30)).toBe('flat');
    expect(heightFor(41.8)).toBe('low');
    expect(heightFor(49.6)).toBe('medium');
    expect(heightFor(88.9)).toBe('tall');
    expect(heightFor(200)).toBe('towering');
  });

  it('returns null when the height is unknown', () => {
    expect(heightFor(0)).toBeNull();
  });
});

describe('footprintFor', () => {
  it('counts 35 mm squares, smaller side first', () => {
    expect(footprintFor(35, 35.1)).toBe('1x1');
    expect(footprintFor(105.3, 104.7)).toBe('3x3');
    expect(footprintFor(210, 105)).toBe('3x6');
    expect(footprintFor(108.5, 108.5)).toBe('3x3');
  });

  it('never returns less than one square', () => {
    expect(footprintFor(5, 5)).toBe('1x1');
  });

  it('returns null without a size', () => {
    expect(footprintFor(0, 35)).toBeNull();
  });
});

describe('matchPictures', () => {
  const pictures = [
    { set: 'CD', number: '072', caption: 'Medium Big Stairs Angle', file: 'a.jpg' },
    { set: 'CD', number: '072', caption: 'Tall Wall', file: 'b.jpg' },
    { set: 'ET', number: '001', caption: 'Ground', file: 'c.jpg' }
  ];

  it('pairs by set and number', () => {
    const result = matchPictures([{ key: 'k', set: 'ET', number: '001', name: 'Ground' }], pictures);
    expect(result.get('k')).toBe('c.jpg');
  });

  it('uses caption words when a number repeats', () => {
    const result = matchPictures(
      [
        { key: 'wall', set: 'CD', number: '072', name: 'Tall Wall' },
        { key: 'stairs', set: 'CD', number: '072', name: 'Medium Big Stairs Angle' }
      ],
      pictures
    );
    expect(result.get('wall')).toBe('b.jpg');
    expect(result.get('stairs')).toBe('a.jpg');
  });

  it('leaves models without a number or picture unmatched', () => {
    const result = matchPictures(
      [
        { key: 'grid', set: 'LC', number: null, name: 'Level Grid 3X3' },
        { key: 'missing', set: 'ET', number: '999', name: 'Nothing' }
      ],
      pictures
    );
    expect(result.size).toBe(0);
  });

  it('falls back to the one unused picture in the set whose caption is the model name', () => {
    const misnumbered = [
      { set: 'HG2', number: '035', caption: 'Obelisk', file: '035.jpg' },
      { set: 'HG2', number: '035', caption: 'Tomb 4', file: '035-2.jpg' },
      { set: 'HG', number: '038', caption: 'Tomb 4', file: 'hg-038.jpg' },
      { set: 'HG2', number: '050', caption: 'Twin', file: 'a.jpg' },
      { set: 'HG2', number: '051', caption: 'Twin', file: 'b.jpg' },
      { set: 'RR', number: '167', caption: 'Advanced Ramparts Angle', file: 'rr-167.jpg' }
    ];
    const result = matchPictures(
      [
        { key: 'obelisk', set: 'HG2', number: '035', name: 'Obelisk' },
        { key: 'tomb', set: 'HG2', number: '038', name: 'Tomb 4' },
        { key: 'twin', set: 'HG2', number: '060', name: 'Twin' },
        { key: 'tomb-5', set: 'HG2', number: '039', name: 'Tomb 5' },
        { key: 'rr-165', set: 'RR', number: '165', name: 'Advanced Ramparts Angle' },
        { key: 'rr-167', set: 'RR', number: '167', name: 'Advanced Ramparts Angle Ladder Down' }
      ],
      misnumbered
    );
    expect(result.get('obelisk')).toBe('035.jpg');
    expect(result.get('tomb')).toBe('035-2.jpg');
    expect(result.has('twin')).toBe(false);
    expect(result.has('tomb-5')).toBe(false);
    // A picture another model got by number is not reused by name.
    expect(result.get('rr-167')).toBe('rr-167.jpg');
    expect(result.has('rr-165')).toBe(false);
  });
});

describe('resolveDuplicates', () => {
  it('keeps one copy of identical files', () => {
    const files = resolveDuplicates([
      { fileName: 'Key.stl', hash: 'h1', mtimeMs: 1 },
      { fileName: 'Key.stl', hash: 'h1', mtimeMs: 2 }
    ]);
    expect(files).toHaveLength(1);
    expect(files[0].libraryName).toBe('Key.stl');
    expect(files[0].variant).toBeNull();
  });

  it('keeps the newest name and renames older, different files', () => {
    const files = resolveDuplicates([
      { fileName: 'CD-154-NL-Dwarf Statue.stl', hash: 'old', mtimeMs: 1 },
      { fileName: 'CD-154-NL-Dwarf Statue.stl', hash: 'new', mtimeMs: 3 },
      { fileName: 'CD-154-NL-Dwarf Statue.stl', hash: 'oldest', mtimeMs: 0 }
    ]);
    const byHash = Object.fromEntries(files.map((file) => [file.hash, file]));
    expect(byHash.new.libraryName).toBe('CD-154-NL-Dwarf Statue.stl');
    expect(byHash.old.libraryName).toBe('CD-154-NL-Dwarf Statue (older version).stl');
    expect(byHash.oldest.libraryName).toBe('CD-154-NL-Dwarf Statue (older version 2).stl');
    expect(byHash.old.variant).toBe('older version');
  });

  it('keeps the regular set copy when an alternate set file is identical', () => {
    const files = resolveDuplicates([
      { fileName: 'HG2-001-NL-Ground 1.stl', hash: 'same', mtimeMs: 5 },
      { fileName: 'HG-001-NL-Ground 1.stl', hash: 'same', mtimeMs: 1 },
      { fileName: 'HG2-035-NL-Obelisk.stl', hash: 'alt', mtimeMs: 5 }
    ]);
    expect(files.map((file) => file.fileName)).toEqual(['HG-001-NL-Ground 1.stl', 'HG2-035-NL-Obelisk.stl']);
    expect(files[0].aliases).toEqual(['HG2-001']);
  });

  it('keeps the codes of dropped copies as aliases, once each', () => {
    const files = resolveDuplicates([
      { fileName: 'Key.stl', hash: 'key', mtimeMs: 1 },
      { fileName: 'UD-108-Key 2.stl', hash: 'key', mtimeMs: 2 },
      { fileName: 'UD-No Logo-108-Key 2.stl', hash: 'key', mtimeMs: 3 },
      { fileName: 'Key.stl', hash: 'key', mtimeMs: 4 }
    ]);
    expect(files).toHaveLength(1);
    expect(files[0].aliases).toEqual(['UD-108']);
  });
});

describe('isAlternateSet', () => {
  it('knows HG2 is an alternate set and HG is not', () => {
    expect(isAlternateSet('HG2')).toBe(true);
    expect(isAlternateSet('HG')).toBe(false);
    expect(isAlternateSet('BASE')).toBe(false);
  });
});

describe('attachAlternates', () => {
  const entry = (overrides) => ({ id: 'x', set: 'HG', number: '035', variant: null, alternates: [], ...overrides });
  const alternate = (overrides) => ({ id: 'alt', set: 'HG2', of: 'HG', label: 'Non-denominational', number: '035', ...overrides });

  it('attaches an alternate to the block with the same set and number', () => {
    const obelisk = entry({ id: 'hg-035' });
    const other = entry({ id: 'hg-036', number: '036' });
    const unmatched = attachAlternates([obelisk, other], [alternate({ id: 'hg2-035' })]);
    expect(unmatched).toEqual([]);
    expect(obelisk.alternates.map((item) => item.id)).toEqual(['hg2-035']);
    expect(other.alternates).toEqual([]);
  });

  it('prefers the current block over an older version with the same number', () => {
    const older = entry({ id: 'older', variant: 'older version' });
    const current = entry({ id: 'current' });
    attachAlternates([older, current], [alternate()]);
    expect(current.alternates).toHaveLength(1);
    expect(older.alternates).toHaveLength(0);
  });

  it('ignores blocks in other sets with the same number', () => {
    const otherSet = entry({ set: 'CS' });
    const unmatched = attachAlternates([otherSet], [alternate()]);
    expect(otherSet.alternates).toEqual([]);
    expect(unmatched.map((item) => item.id)).toEqual(['alt']);
  });

  it('returns alternates that have no number or no block', () => {
    const unmatched = attachAlternates([entry()], [alternate({ id: 'no-number', number: null }), alternate({ id: 'no-block', number: '999' })]);
    expect(unmatched.map((item) => item.id)).toEqual(['no-number', 'no-block']);
  });
});

describe('slugify', () => {
  it('makes a URL-safe id', () => {
    expect(slugify('Ramparts & Ruins')).toBe('ramparts-ruins');
    expect(slugify('  CD-154 Dwarf (older version) ')).toBe('cd-154-dwarf-older-version');
  });
});

describe('classic grid versions', () => {
  const entry = {
    id: 'cd-013-well-bucket',
    set: 'CD',
    number: '013',
    name: 'Well Bucket',
    variant: null,
    scale: 'xl',
    file: 'sets/cd-colossal-dungeon/stl/CD-013-NL-Well Bucket.stl',
    bytes: 1000,
    triangles: 20,
    size: [105, 105, 49],
    height: 'tall',
    picture: 'sets/cd-colossal-dungeon/images/013.jpg',
    alternates: []
  };

  it('keeps the converted file next to the set folder', () => {
    expect(classicGridPath({ libraryName: 'CD-013-NL-Well Bucket.stl' }, { slug: 'cd-colossal-dungeon' })).toBe(
      'sets/cd-colossal-dungeon/stl-classic/CD-013-NL-Well Bucket (classic grid).stl'
    );
  });

  it('makes an alternate that keeps the block code, name and picture', () => {
    const result = { file: 'sets/cd-colossal-dungeon/stl-classic/w.stl', bytes: 900, triangles: 30, size: [105, 105, 8] };
    const alternate = classicGridAlternate(entry, result);
    expect(alternate).toMatchObject({
      id: 'cd-013-well-bucket-classic-grid',
      set: 'CLASSIC',
      codeSet: 'CD',
      of: 'XL',
      label: 'Classic grid',
      number: '013',
      name: 'Well Bucket',
      picture: entry.picture,
      file: result.file,
      bytes: 900,
      triangles: 30,
      size: [105, 105, 8],
      height: heightFor(8)
    });
    expect(alternate).not.toHaveProperty('alternates');
  });
});

describe('parseArgs', () => {
  const withFolder = (test) => {
    const root = mkdtempSync(join(tmpdir(), 'blockwright-args-'));
    mkdirSync(join(root, 'stls'));
    try {
      test(root);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  };
  const config = (root, settings = {}) => ({ found: true, path: join(root, 'blockwright.config.json'), stlFolder: null, libraryFolder: join(root, 'library'), ...settings });

  it('uses the folders from the command line', () =>
    withFolder((root) => {
      const args = parseArgs(['--source', join(root, 'stls'), '--library', '/srv/library', '--pictures', '--dry-run'], config(root));
      expect(args).toEqual({ source: join(root, 'stls'), library: '/srv/library', copy: false, pictures: true, dryRun: true });
    }));

  it('falls back to stlFolder and libraryFolder from the config', () =>
    withFolder((root) => {
      const args = parseArgs([], config(root, { stlFolder: join(root, 'stls') }));
      expect(args).toEqual({ source: join(root, 'stls'), library: join(root, 'library'), copy: false, pictures: false, dryRun: false });
    }));

  it('copies when the config says organize, and --copy or --no-copy wins', () =>
    withFolder((root) => {
      const organized = config(root, { stlFolder: join(root, 'stls'), organize: true });
      expect(parseArgs([], organized).copy).toBe(true);
      expect(parseArgs(['--no-copy'], organized).copy).toBe(false);
      expect(parseArgs(['--copy'], config(root, { stlFolder: join(root, 'stls') })).copy).toBe(true);
    }));

  it('refuses a source folder that does not exist', () =>
    withFolder((root) => {
      expect(() => parseArgs(['--source', join(root, 'missing')], config(root))).toThrow(/not a folder/);
      expect(() => parseArgs([], config(root, { stlFolder: join(root, 'missing') }))).toThrow(/not a folder/);
    }));

  it('asks for stlFolder when there is no --source and the config has none', () =>
    withFolder((root) => {
      expect(() => parseArgs([], config(root))).toThrow(/Set "stlFolder"/);
    }));
});

describe('findSetPdfs', () => {
  const sets = [
    { code: 'AA', pdf: 'ToBuild/AA-PDF.pdf' },
    { code: 'BB', pdf: 'BB PDF.pdf' },
    { code: 'CC', pdf: 'CC.pdf' },
    { code: 'DD', pdf: null }
  ];

  it('prefers the path in sets.js, falls back to the same file name anywhere, and skips sets without a PDF', () => {
    // Paths as findFiles gives them on this computer.
    const src = (...parts) => join('/src', ...parts);
    const found = findSetPdfs(sets, src(), [src('Other', 'AA-PDF.pdf'), src('ToBuild', 'AA-PDF.pdf'), src('Sets', 'BB', 'BB PDF.pdf')]);
    expect([...found]).toEqual([
      ['AA', src('ToBuild', 'AA-PDF.pdf')],
      ['BB', src('Sets', 'BB', 'BB PDF.pdf')]
    ]);
  });
});

describe('inCustomFolder', () => {
  it('is true only below a Custom Blocks folder at the top of the STL folder', () => {
    expect(inCustomFolder('Custom Blocks/Downloaded/Arch Wall.stl')).toBe(true);
    expect(inCustomFolder('Custom Blocks/tower.stl')).toBe(true);
    expect(inCustomFolder('Haunted Graveyard/Extras/Basic Elements/Unsupported/Key.stl')).toBe(false);
    expect(inCustomFolder('Pirate Ship/Custom Blocks/Thing.stl')).toBe(false);
    expect(inCustomFolder('Custom Blocks.stl')).toBe(false);
  });
  it('has its own set', () => {
    expect(setForCode('CUSTOM').name).toBe('Custom Blocks');
  });
});

describe('inNoLogoFolder', () => {
  it('is true for files in a No Logo folder, and false for the folder name in the file name or elsewhere', () => {
    expect(inNoLogoFolder('Ultimate Dungeon, The/No Logo Unsupported/UD-001-Wall.stl')).toBe(true);
    expect(inNoLogoFolder('Lost Cave/LC-No Logo/LC-Level Grid 1X1.stl')).toBe(true);
    expect(inNoLogoFolder('Ultimate Dungeon, The/Extras/Unsupported/UD-001-Wall.stl')).toBe(false);
    expect(inNoLogoFolder('Ultimate Dungeon, The/UD-No Logo-101-Wall Round Angle.stl')).toBe(false);
  });
});

describe('findSetPdfs fallbacks', () => {
  const sets = [
    { code: 'UD', name: 'The Ultimate Dungeon', pdf: 'Ultimate Dungeon PDF.pdf' },
    { code: 'TS', name: 'The Toxic Sewer', pdf: 'ToBuild/TS-PDF.pdf' },
    { code: 'MT2', name: 'Medieval Town II', pdf: 'MT2 PDF.pdf' },
    { code: 'MH', name: 'Majestic Highlands', pdf: 'MH-PDF (HD).pdf' }
  ];
  const sizes = { '/src/UD/01-Ultimate Dungeon-PDF V2.pdf': 100, '/src/UD/Builder Code (Ultimate Dungeon).pdf': 100, '/src/TS/Toxic Sewer-PDF.pdf': 7, '/src/MT2/MT2-PDF.pdf': 8, '/src/MH/MH-Builder Code.pdf': 9 };
  const hashes = { '/src/UD/01-Ultimate Dungeon-PDF V2.pdf': 'ud', '/src/UD/Builder Code (Ultimate Dungeon).pdf': 'other' };
  const options = { stored: (set) => (set.code === 'UD' ? { bytes: 100, sha256: 'ud' } : null), sizeOf: (path) => sizes[path], hashOf: (path) => hashes[path] ?? 'x' };

  it('finds a renamed PDF by its stored size and hash, and others by set code or name, but not builder code PDFs', () => {
    const found = findSetPdfs(sets, '/src', Object.keys(sizes), options);
    expect(Object.fromEntries(found)).toEqual({
      UD: '/src/UD/01-Ultimate Dungeon-PDF V2.pdf',
      TS: '/src/TS/Toxic Sewer-PDF.pdf',
      MT2: '/src/MT2/MT2-PDF.pdf'
    });
  });

  it('prefers the exact stored PDF under another name over an older PDF with the expected name', () => {
    const paths = ['/src/MT1/MT1-PDF V2.pdf', '/src/MT1/04-Medieval Town 1-PDF V2.pdf'];
    const found = findSetPdfs([{ code: 'MT1', name: 'Medieval Town Part I', pdf: 'MT1-PDF V2.pdf' }], '/src', paths, {
      stored: () => ({ bytes: 5, sha256: 'new' }),
      sizeOf: () => 5,
      hashOf: (path) => (path.includes('04-') ? 'new' : 'old')
    });
    expect(found.get('MT1')).toBe('/src/MT1/04-Medieval Town 1-PDF V2.pdf');
  });

  it('picks the name match that gives the most pictures', () => {
    const paths = ['/src/RR/RR-PDF.pdf', '/src/RR/08-Ramparts & Ruins-PDF V2.pdf'];
    const found = findSetPdfs([{ code: 'RR', name: 'Ramparts & Ruins', pdf: 'RR-PDF V2.pdf' }], '/src', paths, {
      sizeOf: () => 1,
      score: (set, path) => (path.includes('V2') ? 180 : 163)
    });
    expect(found.get('RR')).toBe('/src/RR/08-Ramparts & Ruins-PDF V2.pdf');
  });

  it('hashes only PDFs of the stored size', () => {
    const hashed = [];
    findSetPdfs(sets, '/src', Object.keys(sizes), { ...options, hashOf: (path) => { hashed.push(path); return hashes[path] ?? 'x'; } });
    expect(hashed).toEqual(['/src/UD/01-Ultimate Dungeon-PDF V2.pdf']);
  });
});

describe('fileMapFor', () => {
  it('maps library paths of STL files and PDFs to paths relative to the source folder', () => {
    const source = join('/', 'downloads', 'stls');
    const map = fileMapFor(
      source,
      [{ libraryPath: 'sets/mt1/stl/MT1-012-NL-Path Angle.stl', path: join(source, '01-Grounds', 'MT1-012-NL-Path Angle.stl') }],
      [{ libraryPath: 'sets/mt1/MT1-PDF V2.pdf', path: join(source, 'MT1-PDF V2.pdf') }]
    );
    expect(map).toEqual({
      source,
      files: { 'sets/mt1/stl/MT1-012-NL-Path Angle.stl': '01-Grounds/MT1-012-NL-Path Angle.stl', 'sets/mt1/MT1-PDF V2.pdf': 'MT1-PDF V2.pdf' }
    });
  });
});

describe('displayNameFor', () => {
  it('names the Infinite Spaceship borders apart from the other borders', async () => {
    const { displayNameFor } = await import('./sets.js');
    expect(displayNameFor('Infinite Spaceship/Extras/IS-Unsupported/Border.stl')).toBe('Sci-Fi Border');
    expect(displayNameFor('Infinite Spaceship/Extras/IS-Unsupported/Border Angle.stl')).toBe('Sci-Fi Border Angle');
    expect(displayNameFor('Ultimate Dungeon/Basic Elements/Border.stl')).toBeNull();
    expect(displayNameFor('Infinite Spaceship/IS-001-Wall.stl')).toBeNull();
  });
});

describe('parseCustomFileName', () => {
  it('keeps a custom block custom when its name starts with a set code', () => {
    expect(parseFileName('UD-064 Ground Grid + Ground Stones 2.stl').set).toBe('UD');
    expect(parseCustomFileName('UD-064 Ground Grid + Ground Stones 2.stl')).toEqual({ set: 'CUSTOM', number: null, noLock: false, name: 'UD-064 Ground Grid + Ground Stones 2' });
  });
});

describe('purposesFor storage and vaults', () => {
  it('knows storage pieces and vaulted ceilings by name', () => {
    expect(purposesFor('Grid Tower for Storage', '', 'CUSTOM', 244)).toEqual(['storage']);
    expect(purposesFor('Vaulted Ceiling', '', 'CUSTOM', 99.9)).toEqual(['roof']);
  });
});
