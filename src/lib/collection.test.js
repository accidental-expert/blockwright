import { describe, expect, it } from 'vitest';
import { indexVersions } from './catalog.js';
import { codeIndex } from './layout.js';
import { blockTotals, builderCollection, collectionCsv, countChanges, haveValues, importBuilderCollection, importCollectionFile, importCsv, listNeeds, matchesHave, ownStatus, parseCsv, resolveCollection, setProgress } from './collection.js';

const models = [
  { id: 'ud-001-wall', set: 'UD', number: '001', name: 'Wall', alternates: [] },
  { id: 'ud-002-door', set: 'UD', number: '002', name: 'Door, "big"', alternates: [] },
  { id: 'hg-035-obelisk', set: 'HG', number: '035', name: 'Obelisk', alternates: [{ id: 'hg2-035-obelisk', set: 'HG2', number: '035', name: 'Obelisk', label: 'Non-denominational', of: 'HG' }] },
  { id: 'mt1-010-a', set: 'MT1', number: '010', name: 'Barrel', alternates: [] },
  { id: 'mt1-010-b', set: 'MT1', number: '010', name: 'Crate', alternates: [] }
];
const sets = [
  { code: 'UD', name: 'Ultimate Dungeon' },
  { code: 'HG', name: 'Haunted Graveyard' },
  { code: 'MT1', name: 'Medieval Town 1' }
];
const versions = indexVersions(models);

describe('ownStatus and the filter', () => {
  it('names the status of counts', () => {
    expect(ownStatus({ printed: 0, painted: 0 })).toBe('none');
    expect(ownStatus({ printed: 3, painted: 1 })).toBe('unpainted');
    expect(ownStatus({ printed: 3, painted: 3 })).toBe('painted');
  });
  it('matches the filter choices', () => {
    expect(matchesHave({ printed: 0, painted: 0 }, 'none')).toBe(true);
    expect(matchesHave({ printed: 2, painted: 0 }, 'printed')).toBe(true);
    expect(matchesHave({ printed: 2, painted: 2 }, 'unpainted')).toBe(false);
    expect(matchesHave({ printed: 2, painted: 2 }, 'any')).toBe(true);
    expect(haveValues({ printed: 2, painted: 1 })).toEqual(['printed', 'unpainted']);
  });
});

describe('resolveCollection', () => {
  it('keeps known ids and matches renamed ones by code, then code and name', () => {
    const { byId, orphans } = resolveCollection(
      {
        'ud-001-wall': { code: 'UD-001', name: 'Wall', printed: 4, painted: 1 },
        'old-door': { code: 'UD-002', name: 'Door', printed: 2, painted: 0 },
        'old-crate': { code: 'MT1-010', name: 'Crate', printed: 5, painted: 5 },
        'old-mystery': { code: 'MT1-010', name: 'Chest', printed: 1, painted: 0 },
        'gone': { code: 'XX-001', name: 'Gone', printed: 1, painted: 0 }
      },
      versions
    );
    expect(byId.get('ud-001-wall')).toEqual({ printed: 4, painted: 1, storedId: 'ud-001-wall' });
    expect(byId.get('ud-002-door').storedId).toBe('old-door');
    expect(byId.get('mt1-010-b').printed).toBe(5);
    expect(orphans.map((entry) => entry.id)).toEqual(['old-mystery', 'gone']);
  });

  it('does not let an old entry hide the current one', () => {
    const { byId, orphans } = resolveCollection({ 'ud-001-wall': { code: 'UD-001', printed: 1, painted: 0 }, 'old-wall': { code: 'UD-001', printed: 9, painted: 0 } }, versions);
    expect(byId.get('ud-001-wall').printed).toBe(1);
    expect(orphans).toHaveLength(1);
  });

  it('moves a matched entry to its new id when saved', () => {
    const { byId } = resolveCollection({ 'old-door': { code: 'UD-002', printed: 2, painted: 0 } }, versions);
    expect(countChanges('ud-002-door', { printed: 3, painted: 0 }, byId)).toEqual([{ id: 'old-door', remove: true }, { id: 'ud-002-door', printed: 3, painted: 0 }]);
    expect(countChanges('ud-001-wall', { printed: 1, painted: 0 }, byId)).toEqual([{ id: 'ud-001-wall', printed: 1, painted: 0 }]);
  });
});

describe('totals, needs and progress', () => {
  const { byId } = resolveCollection(
    {
      'hg-035-obelisk': { printed: 1, painted: 1 },
      'hg2-035-obelisk': { printed: 2, painted: 0 },
      'ud-001-wall': { printed: 10, painted: 10 },
      'ud-002-door': { printed: 2, painted: 1 }
    },
    versions
  );

  it('adds up every version of a block', () => {
    expect(blockTotals(models[2], byId)).toEqual({ printed: 3, painted: 1 });
  });

  it('says what a map still needs', () => {
    const needs = listNeeds(
      [
        { version: versions.get('ud-001-wall'), count: 14 },
        { version: versions.get('ud-002-door'), count: 1 },
        { version: versions.get('mt1-010-a'), count: 3 }
      ],
      byId
    );
    expect(needs.map(({ toPrint, toPaint }) => [toPrint, toPaint])).toEqual([
      [4, 0],
      [0, 0],
      [3, 0]
    ]);
    const unpainted = listNeeds([{ version: versions.get('ud-002-door'), count: 2 }], byId);
    expect(unpainted[0].toPaint).toBe(1);
  });

  it('shows each set\'s progress', () => {
    const rows = setProgress(models, sets, byId);
    expect(rows.find((row) => row.code === 'UD')).toEqual({ code: 'UD', name: 'Ultimate Dungeon', kinds: 2, printedKinds: 2, paintedKinds: 1, printed: 12, painted: 11 });
    expect(rows.find((row) => row.code === 'HG')).toMatchObject({ kinds: 1, printedKinds: 1, paintedKinds: 0 });
    expect(rows.find((row) => row.code === 'MT1')).toMatchObject({ kinds: 2, printedKinds: 0 });
  });
});

describe('CSV', () => {
  it('writes and reads back the same counts', () => {
    const { byId } = resolveCollection({ 'ud-002-door': { printed: 2, painted: 1 }, 'hg2-035-obelisk': { printed: 1, painted: 0 } }, versions);
    const text = collectionCsv(byId, versions, new Map(sets.map((set) => [set.code, set.name])));
    expect(text.split('\r\n')[0]).toBe('code,name,set,printed,painted,id');
    expect(text).toContain('UD-002,"Door, ""big""",Ultimate Dungeon,2,1,ud-002-door');
    expect(text).toContain('HG2-035,Obelisk,HG2,1,0,hg2-035-obelisk');
    const back = importCsv(text, versions);
    expect(back.problem).toBeNull();
    expect(back.changes).toEqual([
      { id: 'hg2-035-obelisk', printed: 1, painted: 0 },
      { id: 'ud-002-door', printed: 2, painted: 1 }
    ]);
  });

  it('reads a hand-made sheet with semicolons, other column names and unknown rows', () => {
    const result = importCsv('Code;Owned;Painted\nud-001;12;14\nMT1-010;3;0\nZZ-9;1;0\nUD-002;1;0\nUD-002;2;1\n', versions);
    expect(result.changes).toEqual([
      { id: 'ud-001-wall', printed: 14, painted: 14 },
      { id: 'ud-002-door', printed: 3, painted: 1 }
    ]);
    // MT1-010 is two blocks and there is no name column; ZZ-9 is not a block.
    expect(result.unmatched).toEqual(['MT1-010, 3, 0', 'ZZ-9, 1, 0']);
  });

  it('falls back to builder codes only for codes that are no file code', () => {
    const builder = new Map([
      ['BB-001', versions.get('ud-001-wall')],
      ['UD-002', versions.get('ud-001-wall')]
    ]);
    const result = importCsv('code,printed\nBB-001,2\nUD-002,1\n', versions, builder);
    expect(result.changes).toEqual([
      { id: 'ud-001-wall', printed: 2, painted: 0 },
      { id: 'ud-002-door', printed: 1, painted: 0 }
    ]);
  });

  it('says what is wrong with a file it cannot read', () => {
    expect(importCsv('code,printed\n', versions).problem).toMatch(/no rows/);
    expect(importCsv('name,printed\nWall,1\n', versions).problem).toMatch(/code/);
    expect(importCsv('code,notes\nUD-001,hi\n', versions).problem).toMatch(/printed/);
  });

  it('parses quotes and line breaks inside cells', () => {
    expect(parseCsv('a,"b\nc","d""e"\r\n\r\n1,2,3')).toEqual([
      ['a', 'b\nc', 'd"e'],
      ['1', '2', '3']
    ]);
  });
});

describe('the dungeonblocksbuilder.com collection file', () => {
  // The site's UD-094 is the file UD-102; the file UD-094 is a level grid the site calls UD-933.
  const catalog = {
    models: [
      { id: 'wall', set: 'UD', number: '001', name: 'Wall', alternates: [] },
      { id: 'grid', set: 'UD', number: '094', name: 'Level Grid 3X3', alternates: [] },
      { id: 'stair', set: 'UD', number: '102', name: 'Stair Without Bones', alternates: [] },
      { id: 'tower', set: 'CUSTOM', number: null, name: 'Tower', alternates: [] }
    ]
  };
  const index = codeIndex(catalog);
  const byId = indexVersions(catalog.models);
  const entry = (code, planned, printed, painted) => ({ code, planned, printed, painted });

  it('counts painted blocks as printed too, and reads the codes as the site means them', () => {
    const result = importBuilderCollection({ advanced: true, entries: [entry('UD-001', 4, 5, 3), entry('UD-094', 0, 1, 0), entry('UD-933', 0, 0, 2), entry('ZZ-001', 0, 1, 1), entry('UD-102', 2, 0, 0)] }, index);
    expect(result).toEqual({
      changes: [{ id: 'wall', printed: 8, painted: 3 }, { id: 'stair', printed: 1, painted: 0 }, { id: 'grid', printed: 2, painted: 2 }],
      unmatched: ['ZZ-001: 2 printed, 1 painted'],
      planned: 6,
      problem: null
    });
  });

  it('counts only printed in a simple collection, as the site does', () => {
    expect(importBuilderCollection({ advanced: false, entries: [entry('UD-001', 9, 5, 3)] }, index)).toMatchObject({ changes: [{ id: 'wall', printed: 5, painted: 0 }], planned: 0 });
  });

  it('gives the same counts after a trip to the site and back, without custom blocks', () => {
    const counts = new Map([['wall', { printed: 8, painted: 3 }], ['grid', { printed: 2, painted: 2 }], ['stair', { printed: 1, painted: 0 }], ['tower', { printed: 1, painted: 0 }]]);
    const { data, left } = builderCollection(counts, byId, index);
    expect(data.entries).toEqual([entry('UD-001', 0, 5, 3), entry('UD-094', 0, 1, 0), entry('UD-933', 0, 0, 2)]);
    expect(left).toBe(1);
    const back = importCollectionFile(JSON.stringify(data), byId, index);
    expect(new Map(back.changes.map(({ id, ...rest }) => [id, rest]))).toEqual(new Map([...counts].filter(([id]) => id !== 'tower')));
  });

  it('counts every print as printed in a file for a simple collection, which hides painted blocks', () => {
    const { data } = builderCollection(new Map([['wall', { printed: 2, painted: 2 }], ['stair', { printed: 3, painted: 1 }]]), byId, index, { advanced: false });
    expect(data).toMatchObject({ advanced: false, entries: [entry('UD-001', 0, 2, 0), entry('UD-094', 0, 3, 0)] });
  });

  it('says what is wrong with other files, and still reads CSV', () => {
    expect(importCollectionFile('{"entries":[]}', byId, index).problem).toMatch(/empty/);
    expect(importCollectionFile('{"levels":[]}', byId, index).problem).toMatch(/map/);
    expect(importCollectionFile('{"blocks":{}}', byId, index).problem).toMatch(/not a collection/);
    expect(importCollectionFile('{oops', byId, index).problem).toMatch(/JSON/);
    expect(importCollectionFile('code,printed\nUD-001,2\n', byId, index).changes).toEqual([{ id: 'wall', printed: 2, painted: 0 }]);
  });
});
