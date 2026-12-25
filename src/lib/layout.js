// Layouts: blocks placed on the 35 mm grid, in levels stacked one on another.
//
// A layout uses the design format of dungeonblocksbuilder.com, so its designs
// open here and layouts made here open there:
//   { title, description, levels: [{ index, tiles: [{ element, x, y, orientation }] }] }
// `element` is a builder code such as "UD-001". `x` and `y` are grid cells,
// with y counting down the screen. `orientation` is 0-3 quarter turns.
// Level 0 is usually the grids, level 1 the floor, and so on up.
//
// Most builder codes are the codes printed on the blocks. The rest are in
// BUILDER_CODES, or are level grids that some sets leave unnumbered.

import { modelCode, versionsOf } from './catalog.js';

export const CELL_MM = 35;

// Builder codes that are not the code on the file.
// "confirmed": checked against a build list the builder printed.
// "inferred": from the order of the bonus blocks and their footprints in real designs.
export const BUILDER_CODES = {
  'BB-001': { name: 'Grid 3X3', set: 'BASE', note: 'confirmed' },
  'BB-003': { code: 'UD-108', note: 'confirmed: Key 2' },
  // The builder calls it "XL Basic Grid", the 3x3 grid for the XL blocks.
  'BB-004': { name: 'XL Lock Grid', set: 'BASE', note: 'confirmed: XL Basic Grid' },
  'UD-093': { code: 'UD-101', note: 'inferred: Wall Round Angle' },
  'UD-094': { code: 'UD-102', note: 'confirmed: Stair Without Bones' },
  'UD-095': { code: 'UD-103', note: 'inferred: Stair Angle Without Bones' },
  'UD-096': { code: 'UD-105', note: 'confirmed: Wall Corner' },
  'UD-097': { code: 'UD-106', note: 'inferred: Wall Diagonal' },
  // The next bonus block after UD-106 (UD-107 and UD-108 have their own codes
  // above). Read as the file UD-098, Border Straight Line, it overlapped the
  // walls beside it in every design; as a 1x1 door it fits them all.
  'UD-098': { code: 'UD-109', note: 'inferred: Prison Cell Door 2' },
  'UD-911': { code: 'UD-107', note: 'confirmed: Level Grid 1x1' },
  'UD-922': { code: 'UD-095', note: 'inferred: Level Grid 2X2' },
  'UD-923': { code: 'UD-096', note: 'inferred: Level Grid 2X3' },
  'UD-933': { code: 'UD-094', note: 'inferred: Level Grid 3X3' },
  'UD-936': { code: 'UD-097', note: 'inferred: Level Grid 3X6' }
};

const LEVEL_GRID = /level grid\D*(\d)\s*x\s*(\d)\s*$/i;

// Maps every code a layout may use to the version of a catalog block:
// the codes on the files, the codes of identical files the catalog dropped
// (aliases), the alternate sets' codes (such as "HG2-035"), level grids by
// size, and BUILDER_CODES.
// Codes two blocks share, with the block the builder means. UD-055 is the
// flat Prison Cell Wall; the "Prison Cell Angle" numbered 055 is an older
// release of UD-056, listed as its older version (FILE_OVERRIDES in tools/sets.js);
// a catalog built before that still has it as a block.
export const SHARED_CODES = { 'UD-055': 'ud-055-prison-cell-wall' };

export function codeIndex(catalog) {
  const index = new Map();
  const add = (code, version) => {
    if (code && !index.has(code)) index.set(code, version);
  };
  for (const model of catalog.models) {
    const code = model.number && `${model.set}-${model.number}`;
    if (code && SHARED_CODES[code] === model.id) add(code, versionsOf(model)[0]);
  }
  for (const model of catalog.models) {
    const [standard, ...alternates] = versionsOf(model);
    if (model.number) add(`${model.set}-${model.number}`, standard);
    for (const alias of model.aliases ?? []) add(alias, standard);
    for (const alternate of alternates) if (alternate.number) add(`${alternate.versionSet}-${alternate.number}`, alternate);
  }
  // A code of an alternate set whose block is the same as the standard one, such as HG2-001 = HG-001.
  for (const set of catalog.alternateSets ?? []) {
    for (const model of catalog.models) {
      if (model.set === set.of && model.number) add(`${set.code}-${model.number}`, versionsOf(model)[0]);
    }
  }
  // Level grids without a number: "LC-Level Grid 1X3" is LC-913.
  for (const model of catalog.models) {
    const grid = !model.number && model.name.match(LEVEL_GRID);
    if (grid) add(`${model.set}-9${grid[1]}${grid[2]}`, versionsOf(model)[0]);
  }
  // Other blocks without a number, such as custom blocks, by set and file name: "CUSTOM:tower".
  // Numbered blocks too, for a file code a builder code took over (see layoutCodeFor).
  for (const model of catalog.models) add(`${model.set}:${model.fileTitle ?? model.name}`, versionsOf(model)[0]);
  const resolved = new Map();
  for (const [builderCode, target] of Object.entries(BUILDER_CODES)) {
    const version = target.code
      ? index.get(target.code)
      : catalog.models.filter((model) => model.set === target.set && model.name === target.name).map((model) => versionsOf(model)[0])[0];
    if (version) resolved.set(builderCode, version);
  }
  // Builder codes win over file codes: builder UD-094 is not file UD-094.
  for (const [code, version] of resolved) index.set(code, version);
  return index;
}

// The code a layout uses for a catalog version: its own code, or the builder code that points at it.
export function layoutCodeFor(version, index) {
  for (const [code, target] of index) {
    if (target.id === version.id && BUILDER_CODES[code]) return code;
  }
  const set = version.versionSet ?? version.set;
  if (version.number) {
    const code = `${set}-${version.number}`;
    // A file code that means another block in the builder, such as the file
    // UD-098 Border Straight Line (builder UD-098 = UD-109): use the file name.
    const meant = index.get(code);
    if (!meant || meant.id === version.id) return code;
    return `${set}:${version.fileTitle ?? version.name}`;
  }
  const grid = version.name.match(LEVEL_GRID);
  if (grid) return `${set}-9${grid[1]}${grid[2]}`;
  // The file name, which stays when a custom block is renamed.
  return `${set}:${version.fileTitle ?? version.name}`;
}

// The block ids that have a builder code, with that code (see BUILDER_CODES).
export function builderCodesById(index) {
  const byId = new Map();
  for (const [code, version] of index) if (BUILDER_CODES[code] && !byId.has(version.id)) byId.set(version.id, code);
  return byId;
}

// How the map builder labels a block: { code, file }.
// `code` is what a layout and dungeonblocksbuilder.com call it, `file` the
// different code on the STL, or null when they are the same. Most blocks are
// { code: 'UD-001', file: null }. Wall Round Angle is { code: 'UD-093',
// file: 'UD-101' }. A block whose file code the builder uses for another block
// gets no code ({ code: '', file: 'UD-098' } for Border Straight Line): show its name.
// See docs/builder-codes.md.
export function blockLabel(version, byId) {
  const file = modelCode(version);
  const builder = byId.get(version.id);
  if (builder && builder !== file) return { code: builder, file: file || null };
  if (file && BUILDER_CODES[file]) return { code: '', file };
  return { code: file, file: null };
}

// The number of grid cells a length covers. Blocks are slightly under or over
// 35 mm per cell, and borders stick out past their cells.
export const cellsFor = (mm) => Math.max(1, Math.round(mm / CELL_MM - 0.25));

// The STLs face the other way from the builder's orientation 0: a block drawn
// with the file's orientation alone faces backwards. Checked against the
// official MT2 "House Interior" design, where every block with a clear front
// was off by exactly a half turn. Only the drawing is turned: the files keep
// the builder's values, so designs go to and from the builder unchanged.
export const MODEL_TURN_OFFSET = 2;

// Blocks whose STL faces differently from the rest of the catalog, with the
// extra quarter turns they need, by set and number. An odd number also swaps
// the block's width and depth: the builder's model of it lies the other way.
//   MH-040 Big Rock 2: turned by hand to match the builder in "Canyon Camp".
//   UD-019 Bridge: seen a quarter turn off in "Redbrand Hideout".
//   RR-055, RR-076, RR-160: overlap their neighbours in the builder's
//   designs as modelled and fit exactly a quarter turn round. RR-055
//   (Blacksmith's Workshop) and RR-160 (Majestic Castle) checked by eye;
//   RR-076 (Duergar Outpost, Riverside Fortress) not yet.
//   UD angles: turned by hand to match the builder in "-MIX-CATACOMBS", every
//   one a quarter turn clockwise (UD-013, 014, 033, 071, 101, 106; 12 tiles),
//   while the walls, grounds and doors needed nothing. UD-012 Corridor was seen
//   a quarter turn off; UD-073 Small Angle is UD-071's twin.
export const FACING_FIXES = {
  'MH-040': 2,
  'UD-019': 1,
  'RR-055': 1,
  'RR-076': 1,
  'RR-160': 1,
  // RR-162 Tower Lowered Drawbridge: a 2x3 piece turned a quarter, which in
  // "Watchtower's Drawbridge" puts both housings on the outer towers and both
  // decks across the gate (a quarter turn back put the housings in the middle,
  // seen by eye). Its lowest part is the deck, not a base, so it is centred on
  // its box (BOX_CENTERED).
  'RR-162': 1,
  // These face a quarter turn on from the rest of RR (a half turn in all).
  // RR-093: all 8 in "Watchtower's Drawbridge" turned by hand, and the second
  // corrected "Duergar Outpost". RR-092: "Duergar Outpost". RR-094 is RR-093's
  // unlit twin.
  'RR-092': 2, // Rampart Flag
  'RR-093': 2, // Rampart Light Lit
  'RR-094': 2, // Rampart Light Unlit
  'CS-043': 1, // Broken Dock: all 9 a quarter turn on in "Crossing Of The Predators"
  // Water edges: a quarter turn on from the rest of RR in "Watchtower's
  // Drawbridge" (RR-045, 046, 048, 050, 8 tiles). RR-047 and RR-049 are
  // their twins; plain water (RR-042 to 044) looks alike every way round.
  'RR-045': 2,
  'RR-046': 2,
  'RR-047': 2,
  'RR-048': 2,
  'RR-049': 2,
  'RR-050': 2,
  'UD-012': 1,
  'UD-013': 1,
  'UD-014': 1,
  'UD-033': 1,
  'UD-071': 1,
  'UD-073': 1,
  'UD-101': 1,
  'UD-106': 1,
  'UD-055': 0, // Prison Cell Wall: as drawn, from "Redbrand Hideout" turned by hand (3 tiles)
  'UD-056': 1,
  'UD-058': 1, // Prison Corner: all 6 a quarter turn on in "Redbrand Hideout"
  // In "ATTACK SPACESHIP" turned by hand, these IS blocks were left as they
  // were while the rest of the set needed a half turn (see SET_FACING_FIXES).
  'IS-052': 0,
  'IS-054': 0,
  'IS-071': 0,
  'IS-075': 0,
  'IS-078': 0,
  'IS-102': 0,
  'IS-103': 0,
  'IS-115': 0,
  'IS-116': 0,
  // In "Garage Space Shuttle" turned by hand, these needed no half turn either.
  // Every cockpit window seen so far (6 of 9) did, so all nine are here.
  'IS-044': 0,
  'IS-070': 0,
  'IS-072': 0,
  'IS-073': 0,
  'IS-074': 0,
  'IS-076': 0,
  'IS-077': 0,
  'IS-106': 0,
  'IS-109': 0,
  'IS-112': 0,
  'IS-113': 0,
  'IS-114': 0,
  // And in "Space Garage".
  'IS-110': 0,
  'IS-111': 0,
  'IS-120': 0,
  // And in "Long Space Shuttle".
  'IS-005': 0,
  'IS-046': 0,
  // IS-045 Tunnel Corner: all 17 in "Endless Corridors" turned by hand.
  // IS-108 Platform Opened 1: a half turn from the set, checked by eye.
  'IS-045': 0,
  'IS-108': 0,
  'RR-165': 0, // Advanced Ramparts Angle: 3 in "Majestic Castle" turned by hand
  'RR-166': 0, // Advanced Ramparts Angle Stairs Down: likewise
  'RR-168': 2, // Unloaded Giant Crossbow (2x2): a quarter turn on from the set; RR-169 is its loaded twin
  'RR-169': 2,
  // MT1-108 Tall Bed Angle (1x2) takes the MT1 half turn like the rest of the set
  // (seen by eye in "First City, Market"). There its tall corner post stands under
  // the middle of MT1-733's edge, where the grid has no socket, so that grid and the
  // roof on it sit 10 mm high: the real pieces would do the same, so it is left so.
  // TS-047 Bridge (1x3): the TS set's quarter turn skips long blocks, and both
  // bridges in "Sewer Hideout" needed it, turned by hand by the user.
  'TS-047': 1,
  'CS-152': 1 // Roof Witch Tower: a quarter turn in "Dangerous Witch's Hut- Closed" (3x3, so it stays on its cells)
};

// Whole sets whose STLs face the other way from the rest, found the same way:
//   LC The Lost Cave: nearly every tile a half turn off in "Redbrand Hideout".
//   IS: in "ATTACK SPACESHIP" turned by hand, every one-sided block was turned
//   a half turn (21 kinds, 52 tiles) but for the ones listed in FACING_FIXES.
//   RR: in "Duergar Outpost" turned by hand, about 30 kinds of one-sided RR
//   block (over 100 tiles) needed a quarter turn clockwise. A set's quarter
//   turn is for blocks with square footprints only: a long block's cells
//   would swap, so long RR blocks need their own entries.
//   MT1 Medieval Town Part I: in "First City, Market" more one-sided MT1 blocks
//   faced a half turn wrong than right (the roof windows and roof angles first),
//   so the whole set starts with a half turn; blocks seen right as modelled get
//   their own 0 in FACING_FIXES.
//   TS Toxic Sewer: in "Sewer Hideout" (a user design) every TS block was a
//   quarter turn off. The user turned 10 by hand (walls, angles, pipe angles,
//   a door, water; builder orientations 1, 2 and 3 alike) and every one needed
//   exactly one more quarter turn clockwise. All TS blocks but TS-047 Bridge
//   are 1x1, so the set's quarter turn covers them.
// A block's own entry in FACING_FIXES replaces its set's.
export const SET_FACING_FIXES = { LC: 2, IS: 2, RR: 1, MT1: 2, TS: 1 };

// The builder's level grids lie long along y ("3X6" is 3 wide and 6 deep), and
// most STLs do too. A few are modelled long along x (UD-097, RR-836, PS-923 and
// six MT1 grids): those get a quarter turn. A grid looks the same either way
// round, so the direction does not matter.
function isCrosswiseGrid(version) {
  return /level grid/i.test(version.name ?? '') && cellsFor(version.size[0]) > cellsFor(version.size[1]);
}

export function facingFix(version) {
  if (!version) return 0;
  if (isCrosswiseGrid(version)) return 1;
  const own = version.number ? FACING_FIXES[`${version.set}-${version.number}`] : undefined;
  if (own !== undefined) return own;
  const set = SET_FACING_FIXES[version.set] ?? 0;
  if (set % 2) {
    const [width, height] = modelCells(version);
    if (width !== height) return 0;
  }
  return set;
}

// The quarter turns to draw a tile's model with; `version` is its catalog version.
export function drawnTurns(orientation, version = null) {
  return (orientation + MODEL_TURN_OFFSET + facingFix(version)) % 4;
}

// Blocks that reach past the cells they stand on, with the cells of their base
// (x by y, as modelled). The builder counts only the base: an entrance arch
// stands on one cell and hangs over the door beside it. Measured from the
// STLs (the lowest 3 mm); in the builder's designs the base cells overlap
// less than the box (RR-051 3 cells to 0, RR-074 4 to 1, RR-075 2 to 0,
// RR-162 3 to 0, the rest 0 either way). The model is centred on its base
// (see footprintCenter), so the overhang reaches over the next cell.
export const BASE_CELLS = {
  'RR-051': [1, 1], // Roofed Shelter
  'RR-052': [1, 1],
  'RR-072': [1, 1], // Entrance Arches
  'RR-073': [1, 1],
  'RR-074': [1, 1],
  'RR-075': [1, 1],
  'DE1-124': [2, 3], // Dragon Skull
  'PS-139': [1, 1], // Gangplank
  'PS-146': [1, 2], // Captain Wheel Balcony
  'PS-174': [2, 2], // Figureheads and sails
  'PS-175': [2, 2],
  'PS-176': [2, 2],
  'PS-177': [2, 2],
  'PS-178': [2, 2],
  'PS-179': [2, 2],
  'PS-180': [2, 2],
  'PS-181': [2, 2],
  'PS-182': [2, 2],
  'PS-184': [2, 2],
  'PS-185': [2, 2],
  'PS-186': [2, 2]
};

// The block's width and depth in cells as modelled, counting only its base.
function modelCells(version) {
  const base = version.number ? BASE_CELLS[`${version.set}-${version.number}`] : undefined;
  return base ?? [cellsFor(version.size[0]), cellsFor(version.size[1])];
}

// The block's width and depth in cells as the builder sees it, before turning.
function builderCells(version) {
  const [width, height] = modelCells(version);
  return facingFix(version) % 2 ? [height, width] : [width, height];
}

// The cells a tile covers: [width, height] in cells after its quarter turns.
export function tileSize(version, orientation = 0) {
  const [width, height] = builderCells(version);
  return orientation % 2 ? [height, width] : [width, height];
}

// A tile's x and y name the cell of its own top-left corner, and turning swings
// the block clockwise around that cell, as in dungeonblocksbuilder.com. (Found
// from the builder's designs: of 724 long blocks, this rule leaves 32 cells
// overlapping, mostly where a design really does overlap; keeping the top-left
// of the turned footprint fixed left 490.)
// Returns how far the top-left of the covered cells is from the tile's x and y.
export function anchorOffset(version, orientation = 0) {
  if (!version) return [0, 0];
  const [width, height] = builderCells(version);
  return [
    [0, 0],
    [1 - height, 0],
    [1 - width, 1 - height],
    [0, 1 - width]
  ][orientation % 4];
}

// The tile x and y that put the top-left of a block's covered cells at (x, y).
export function tileOrigin(version, orientation, x, y) {
  const [dx, dy] = anchorOffset(version, orientation);
  return { x: x - dx, y: y - dy };
}

// A new map id, a UUID as the builder gives its maps. crypto.randomUUID is missing
// on a page opened over plain http from another device.
export function newLayoutId() {
  if (crypto.randomUUID) return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  return [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('').replace(/^(.{8})(.{4})(.{4})(.{4})/, '$1-$2-$3-$4-');
}

// The layout as a map of its own, with a new id and creation date: for a copy of
// someone else's map, which must not pass for the original.
export function asNewLayout(layout) {
  return { ...layout, id: newLayoutId(), creationDate: new Date().toISOString() };
}

// Checks a parsed design file and returns a clean layout, or throws an Error that says what is wrong.
export function readLayout(data) {
  if (!data || typeof data !== 'object' || !Array.isArray(data.levels)) throw new Error('This is not a layout: it has no levels.');
  const levels = data.levels.map((level, position) => {
    if (!level || !Array.isArray(level.tiles)) throw new Error(`Level ${position} has no tiles list.`);
    return {
      index: Number.isInteger(level.index) ? level.index : position,
      tiles: level.tiles
        .filter((tile) => tile && typeof tile.element === 'string' && Number.isFinite(tile.x) && Number.isFinite(tile.y))
        .map((tile) => ({ element: tile.element, x: Math.round(tile.x), y: Math.round(tile.y), orientation: (((Math.round(tile.orientation ?? 0)) % 4) + 4) % 4 }))
    };
  });
  levels.sort((a, b) => a.index - b.index);
  return {
    id: typeof data.id === 'string' && data.id.trim() ? data.id : newLayoutId(),
    title: typeof data.title === 'string' && data.title.trim() ? data.title.trim() : 'Untitled layout',
    description: typeof data.description === 'string' ? data.description : '',
    creationDate: typeof data.creationDate === 'string' && data.creationDate ? data.creationDate : new Date().toISOString(),
    levels
  };
}

// A layout in the builder's file format, ready for JSON.stringify.
export function writeLayout(layout) {
  const now = new Date().toISOString();
  return {
    id: layout.id ?? newLayoutId(),
    title: layout.title,
    description: layout.description ?? '',
    creationDate: layout.creationDate ?? now,
    modificationDate: now,
    levels: layout.levels.map((level) => ({ index: level.index, tiles: level.tiles.map(({ element, x, y, orientation }) => ({ element, x, y, orientation })) }))
  };
}

export function emptyLayout(title = 'Untitled layout') {
  return { id: newLayoutId(), title, description: '', creationDate: new Date().toISOString(), levels: [{ index: 0, tiles: [] }] };
}

// Every tile of a layout with its catalog version and the cells it covers:
//   { level, position, tile, version (or null), x, y, width, height }
// `position` is the tile's place in its level's list.
export function placeTiles(layout, index) {
  const placed = [];
  for (const level of layout.levels) {
    level.tiles.forEach((tile, position) => {
      const version = index.get(tile.element) ?? null;
      const [width, height] = version ? tileSize(version, tile.orientation) : [1, 1];
      const [dx, dy] = anchorOffset(version, tile.orientation);
      placed.push({ level: level.index, position, tile, version, x: tile.x + dx, y: tile.y + dy, width, height });
    });
  }
  return placed;
}

// The codes a layout uses that are not in the catalog, with how often: Map code -> count.
export function missingCodes(placed) {
  const missing = new Map();
  for (const item of placed) if (!item.version) missing.set(item.tile.element, (missing.get(item.tile.element) ?? 0) + 1);
  return missing;
}

// How many of each block to print: [{ version, count }], most first, then by code.
export function buildList(placed) {
  const counts = new Map();
  for (const item of placed) {
    if (!item.version) continue;
    const entry = counts.get(item.version.id) ?? { version: item.version, count: 0 };
    entry.count++;
    counts.set(item.version.id, entry);
  }
  return [...counts.values()].sort((a, b) => b.count - a.count || a.version.id.localeCompare(b.version.id));
}

// The height each placed tile starts at, in mm, in the order of `placed`.
// Levels are stacked in order: a tile sits on the highest tile below it, sunk
// into that tile's socket. Tiles in the same level do not stack on each other.
// A block's top and bottom surfaces, sampled every SURFACE_STEP_MM on a grid
// centred on its footprintCenter (the 3D view centres each model the same way), with z
// from the bottom of its box:
//   { half, size, top: Float32Array, bottom: Float32Array }
// Sample (i, j), for i and j from -half to half - 1, is at (i + 0.5, j + 0.5)
// * SURFACE_STEP_MM and is stored at (j + half) * size + (i + half); NaN where
// the block has nothing above or below that point. The half-step offset keeps
// samples off the round-number edges of pegs and sockets, where a sample on a
// wall's edge would seem to touch.
// `triangles` is a flat array of x, y, z; `box` its { min, max }.
export const SURFACE_STEP_MM = 1;
const EDGE_GAP_MM = 0.75;

// The point of a block that sits over the middle of its cells: the middle of
// what it stands on (its pegs, or its flat bottom), the lowest BASE_MM of it.
// Usually the middle of its box too, but not when something sticks out past
// its cells on one side, such as IS-115 Machine Gun's barrel (3.5 mm off).
const BASE_MM = 3;
// Blocks whose lowest part is not what they stand on (a drawbridge's deck lies
// lower than its housing), centred on their box instead.
export const BOX_CENTERED = new Set(['RR-162']);

// Blocks with a flat underside and sockets in it for the pegs below, centred
// on their sockets: their lips and overhangs make the underside a poor guide.
// CS-152 Roof Witch Tower: centred on its underside it sat a millimetre off
// its sockets, so in "Dangerous Witch's Hut" it stood on the corner walls'
// pegs instead of over them.
export const SOCKET_CENTERED = new Set(['CS-152']);
const SOCKET_MM = [5, 20]; // how far up from the underside a socket's roof is
const SOCKET_EDGE_MM = 5; // ignore this much round the box: lips, not sockets

// footprintCenter, or the middle of the box for a block in BOX_CENTERED, or
// the middle of its sockets for one in SOCKET_CENTERED.
export function modelCenter(version, triangles, box) {
  const code = version?.number && `${version.set}-${version.number}`;
  const middle = [(box.min[0] + box.max[0]) / 2, (box.min[1] + box.max[1]) / 2];
  if (code && BOX_CENTERED.has(code)) return middle;
  if (code && SOCKET_CENTERED.has(code)) return socketCenter(triangles, box) ?? footprintCenter(triangles, box);
  return footprintCenter(triangles, box);
}

// Risers 3 cells or more each way (MH-901 to 911, CD-111 to 113, CD catwalks)
// are open rings: a tile on a cell along the rim stands on the rim, a strip
// RIM_MM wide at the cell's outer edge, with its pegs hanging inside. A tile
// on a middle cell has nothing under it, yet the builder puts it at the
// riser's top. So, for stacking only, each middle cell gets the same strip
// round its own edges at the rim's height, and a middle tile stands as the
// tiles beside it do. Without it a middle tile fell through to the grid and was
// hidden inside the riser ("Majestic Castle": RR-012 and RR-115 over MH-903
// High Light Level). A solid lid instead lifted the walls on the rim, whose
// bottoms reach further down than their pegs. A riser with a hole on purpose
// (CD-141 Medium Level Hole) keeps it.
export function isOpenRiser(version) {
  const name = version?.name ?? '';
  return /\blevel\b/i.test(name) && !/grid|hole/i.test(name) && cellsFor(version.size[0]) >= 3 && cellsFor(version.size[1]) >= 3;
}

// The share of a middle cell that must be empty for a riser to count as open.
const OPEN_SHARE = 0.9;
const RIM_MM = 1.5; // MH-903's rim reaches about this far into its cells

// Adds surface.rim: like surface.top, but only the empty samples that lie in
// a middle cell (one not on the rim) within RIM_MM of its border, at the rim's
// height: the highest point inside the block's cells (a scenic level's faces
// stand taller, outside them). Rim cells get nothing: pegs near their inner
// edges hang free in the print. Only for a riser whose middle cells are open:
// CD level rooms and grounds have a floor there that tiles stand on.
// stackHeights uses it only for a tile that would fall into the riser.
export function rimStrips(surface, box, center) {
  const { half, size, top } = surface;
  const cellsX = cellsFor(box.max[0] - box.min[0]), cellsY = cellsFor(box.max[1] - box.min[1]);
  // Where an offset from the middle falls: its cell, counted from 0, and how far it is from that cell's nearest border.
  const place = (offset, cells) => {
    const fromEdge = offset + (cells * CELL_MM) / 2;
    const cell = Math.floor(fromEdge / CELL_MM);
    const into = fromEdge - cell * CELL_MM;
    return { cell, border: Math.min(into, CELL_MM - into) };
  };
  let rimHeight = -Infinity, middle = 0, open = 0;
  for (let j = -half; j < half; j++) {
    for (let i = -half; i < half; i++) {
      const z = top[(j + half) * size + (i + half)];
      const px = place((i + 0.5) * SURFACE_STEP_MM, cellsX), py = place((j + 0.5) * SURFACE_STEP_MM, cellsY);
      if (px.cell < 0 || px.cell >= cellsX || py.cell < 0 || py.cell >= cellsY) continue;
      if (z > rimHeight) rimHeight = z;
      if (px.cell < 1 || px.cell > cellsX - 2 || py.cell < 1 || py.cell > cellsY - 2) continue;
      middle++;
      if (z !== z) open++;
    }
  }
  if (!middle || open < middle * OPEN_SHARE) return surface;
  const rim = new Float32Array(top.length).fill(NaN);
  for (let j = -half; j < half; j++) {
    for (let i = -half; i < half; i++) {
      const at = (j + half) * size + (i + half);
      if (top[at] === top[at]) continue;
      const px = place((i + 0.5) * SURFACE_STEP_MM, cellsX), py = place((j + 0.5) * SURFACE_STEP_MM, cellsY);
      if (px.cell < 1 || px.cell > cellsX - 2 || py.cell < 1 || py.cell > cellsY - 2) continue;
      if (px.border <= RIM_MM || py.border <= RIM_MM) rim[at] = rimHeight;
    }
  }
  surface.rim = rim;
  return surface;
}

// A block's surfaceMaps, centred as modelCenter says, with play round its
// sockets if it is in SOCKET_CENTERED, and rim strips if it is an open riser.
export function blockSurface(version, triangles, box, center = modelCenter(version, triangles, box)) {
  const surface = surfaceMaps(triangles, box, center);
  surface.play = Boolean(version?.number && SOCKET_CENTERED.has(`${version.set}-${version.number}`));
  if (isOpenRiser(version)) rimStrips(surface, box, center);
  return surface;
}

// The middle of the sockets in a block's underside: of the points where the
// underside is SOCKET_MM up from its lowest, or null if there are none.
export function socketCenter(triangles, box) {
  const middle = [(box.min[0] + box.max[0]) / 2, (box.min[1] + box.max[1]) / 2];
  const maps = surfaceMaps(triangles, box, middle);
  const limitX = (box.max[0] - box.min[0]) / 2 - SOCKET_EDGE_MM;
  const limitY = (box.max[1] - box.min[1]) / 2 - SOCKET_EDGE_MM;
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (let j = -maps.half; j < maps.half; j++) {
    for (let i = -maps.half; i < maps.half; i++) {
      const z = maps.bottom[(j + maps.half) * maps.size + i + maps.half];
      if (!(z >= SOCKET_MM[0] && z <= SOCKET_MM[1])) continue;
      const x = (i + 0.5) * SURFACE_STEP_MM, y = (j + 0.5) * SURFACE_STEP_MM;
      if (Math.abs(x) > limitX || Math.abs(y) > limitY) continue;
      minX = Math.min(minX, x); maxX = Math.max(maxX, x);
      minY = Math.min(minY, y); maxY = Math.max(maxY, y);
    }
  }
  if (!Number.isFinite(minX)) return null;
  return [middle[0] + (minX + maxX) / 2, middle[1] + (minY + maxY) / 2];
}

export function footprintCenter(triangles, box) {
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (let i = 0; i < triangles.length; i += 3) {
    if (triangles[i + 2] > box.min[2] + BASE_MM) continue;
    minX = Math.min(minX, triangles[i]);
    maxX = Math.max(maxX, triangles[i]);
    minY = Math.min(minY, triangles[i + 1]);
    maxY = Math.max(maxY, triangles[i + 1]);
  }
  if (!Number.isFinite(minX)) return [(box.min[0] + box.max[0]) / 2, (box.min[1] + box.max[1]) / 2];
  return [(minX + maxX) / 2, (minY + maxY) / 2];
}

// `center` is the block's footprintCenter: the maps are centred on it, as the 3D view centres the model.
export function surfaceMaps(triangles, box, center = footprintCenter(triangles, box)) {
  const { min, max } = box;
  const [centerX, centerY] = center;
  const reach = Math.max(centerX - min[0], max[0] - centerX, centerY - min[1], max[1] - centerY);
  const half = Math.ceil(reach / SURFACE_STEP_MM);
  const size = half * 2;
  const top = new Float32Array(size * size).fill(NaN);
  const bottom = new Float32Array(size * size).fill(NaN);
  for (let t = 0; t < triangles.length; t += 9) {
    const x0 = (triangles[t] - centerX) / SURFACE_STEP_MM, y0 = (triangles[t + 1] - centerY) / SURFACE_STEP_MM, z0 = triangles[t + 2] - min[2];
    const x1 = (triangles[t + 3] - centerX) / SURFACE_STEP_MM, y1 = (triangles[t + 4] - centerY) / SURFACE_STEP_MM, z1 = triangles[t + 5] - min[2];
    const x2 = (triangles[t + 6] - centerX) / SURFACE_STEP_MM, y2 = (triangles[t + 7] - centerY) / SURFACE_STEP_MM, z2 = triangles[t + 8] - min[2];
    const den = (y1 - y2) * (x0 - x2) + (x2 - x1) * (y0 - y2);
    if (Math.abs(den) < 1e-12) continue; // seen edge-on from above
    const fromI = Math.max(-half, Math.ceil(Math.min(x0, x1, x2) - 0.5 - 1e-6));
    const toI = Math.min(half - 1, Math.floor(Math.max(x0, x1, x2) - 0.5 + 1e-6));
    const fromJ = Math.max(-half, Math.ceil(Math.min(y0, y1, y2) - 0.5 - 1e-6));
    const toJ = Math.min(half - 1, Math.floor(Math.max(y0, y1, y2) - 0.5 + 1e-6));
    for (let j = fromJ; j <= toJ; j++) {
      for (let i = fromI; i <= toI; i++) {
        const px = i + 0.5, py = j + 0.5;
        const a = ((y1 - y2) * (px - x2) + (x2 - x1) * (py - y2)) / den;
        const b = ((y2 - y0) * (px - x2) + (x0 - x2) * (py - y2)) / den;
        const c = 1 - a - b;
        if (a < -1e-6 || b < -1e-6 || c < -1e-6) continue;
        const z = a * z0 + b * z1 + c * z2;
        const at = (j + half) * size + (i + half);
        if (!(top[at] >= z)) top[at] = z;
        if (!(bottom[at] <= z)) bottom[at] = z;
      }
    }
  }
  return { half, size, top, bottom };
}


// A plain box of the block's size, for a block whose STL is still loading.
function boxSurface(item) {
  const half = Math.floor((Math.min(item.width, item.height) * CELL_MM) / 2 / SURFACE_STEP_MM) - 1;
  const size = half * 2;
  return { half, size, top: new Float32Array(size * size).fill(item.version?.size[2] ?? 0), bottom: new Float32Array(size * size).fill(0), plain: true };
}

// The height each tile stands at: it comes down until its bottom surface first
// touches the top surface of the tiles of lower levels under it (a peg on the
// ledge of a grid cell, a block on a raised block, a roof on its arches).
// Tiles of one level do not hold each other up. `surfaceFor(item)` gives a
// tile's surfaceMaps, or null while its STL loads.
// A block's underside with SOCKET_PLAY_MM of play round its sockets: each
// sample is the highest of itself and its neighbours that far round. The
// lattice puts a peg's edge half a step either way, so a peg that fits a
// socket by a millimetre could seem to stand on its rim. Only for blocks in
// SOCKET_CENTERED (surface.play, see blockSurface): given to every block it
// sank ordinary floors a millimetre into the grid.
const SOCKET_PLAY_MM = 1;
const playMaps = new WeakMap();
function playOf(surface) {
  let loose = playMaps.get(surface);
  if (loose) return loose;
  const { size, bottom } = surface;
  const reach = Math.round(SOCKET_PLAY_MM / SURFACE_STEP_MM);
  loose = new Float32Array(bottom.length);
  for (let j = 0; j < size; j++) {
    for (let i = 0; i < size; i++) {
      let z = bottom[j * size + i];
      if (z === z) {
        for (let dj = -reach; dj <= reach; dj++) {
          for (let di = -reach; di <= reach; di++) {
            const jj = j + dj, ii = i + di;
            if (jj < 0 || ii < 0 || jj >= size || ii >= size) continue;
            const n = bottom[jj * size + ii];
            if (n > z) z = n;
          }
        }
      }
      loose[j * size + i] = z;
    }
  }
  playMaps.set(surface, loose);
  return loose;
}

// How far a tile must drop below an open riser's rim strips before it is held
// by them: more than a peg's length, so pegs that hang into the ring do not count.
const RISER_FALL_MM = 10;

export function stackHeights(placed, surfaceFor = () => null) {
  const ground = new Map(); // world sample "i,j" -> highest top so far
  const rimGround = new Map(); // the same for open risers' rim strips (see rimStrips)
  const heights = new Array(placed.length).fill(0);
  const order = placed.map((item, i) => i).sort((a, b) => placed[a].level - placed[b].level);

  // Calls visit(worldKey, at) for each sample of the tile's maps, turned and moved into place.
  function eachSample(item, surface, visit) {
    const { half, size } = surface;
    // The 3D view turns the model clockwise, seen from above, by drawnTurns; y is up in the model.
    const turns = drawnTurns(item.tile.orientation, item.version);
    const centerX = (item.x + item.width / 2) * CELL_MM;
    const centerY = -(item.y + item.height / 2) * CELL_MM;
    // Only the tile's own cells, a little inside their edges, so a tile is
    // not held up by the edge of the tile beside it.
    const reachX = (item.width * CELL_MM) / 2 - EDGE_GAP_MM;
    const reachY = (item.height * CELL_MM) / 2 - EDGE_GAP_MM;
    for (let j = -half; j < half; j++) {
      for (let i = -half; i < half; i++) {
        let u = i + 0.5, v = j + 0.5;
        for (let turn = 0; turn < turns; turn++) [u, v] = [v, -u];
        if (Math.abs(u * SURFACE_STEP_MM) > reachX || Math.abs(v * SURFACE_STEP_MM) > reachY) continue;
        // Every tile's samples land on one lattice of whole steps, whatever its centre.
        visit(`${Math.round((centerX + u * SURFACE_STEP_MM) / SURFACE_STEP_MM)},${Math.round((centerY + v * SURFACE_STEP_MM) / SURFACE_STEP_MM)}`, (j + half) * size + (i + half));
      }
    }
  }

  let start = 0;
  while (start < order.length) {
    const level = placed[order[start]].level;
    let end = start;
    while (end < order.length && placed[order[end]].level === level) end++;
    const updates = [];
    for (const index of order.slice(start, end)) {
      const item = placed[index];
      if (!item.version) continue;
      const surface = surfaceFor(item) ?? boxSurface(item);
      const bottoms = surface.play ? playOf(surface) : surface.bottom;
      let rest = 0;
      let onRim = 0;
      eachSample(item, surface, (key, at) => {
        const bottom = bottoms[at];
        if (bottom !== bottom) return;
        const below = ground.get(key);
        if (below !== undefined && below - bottom > rest) rest = below - bottom;
        const strip = rimGround.get(key);
        if (strip !== undefined && strip - bottom > onRim) onRim = strip - bottom;
      });
      // A tile that would drop into an open riser stands on its rim strips instead.
      if (onRim - rest > RISER_FALL_MM) rest = onRim;
      heights[index] = rest;
      updates.push([item, surface, rest]);
    }
    for (const [item, surface, rest] of updates) {
      eachSample(item, surface, (key, at) => {
        const top = surface.top[at];
        if (top !== top) return;
        const height = rest + top;
        if (!(ground.get(key) >= height)) ground.set(key, height);
      });
      if (surface.rim) {
        eachSample(item, surface, (key, at) => {
          const strip = surface.rim[at];
          if (strip === strip && !(rimGround.get(key) >= rest + strip)) rimGround.set(key, rest + strip);
        });
      }
    }
    start = end;
  }
  return heights;
}

export function cellsOf(item) {
  const cells = [];
  for (let dx = 0; dx < item.width; dx++) for (let dy = 0; dy < item.height; dy++) cells.push(`${item.x + dx},${item.y + dy}`);
  return cells;
}

// The smallest box of cells around the placed tiles: { minX, minY, maxX, maxY } (max exclusive), or null.
export function layoutBounds(placed) {
  if (placed.length === 0) return null;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const item of placed) {
    minX = Math.min(minX, item.x);
    minY = Math.min(minY, item.y);
    maxX = Math.max(maxX, item.x + item.width);
    maxY = Math.max(maxY, item.y + item.height);
  }
  return { minX, minY, maxX, maxY };
}

// True when a tile of `width` x `height` cells at (x, y) would cover a cell that
// a tile of the same level covers. `skip` is a placed item to leave out, such
// as the tile being moved.
export function overlaps(placed, levelIndex, x, y, width, height, skip = null) {
  return placed.some(
    (item) =>
      item !== skip &&
      !(skip && item.level === skip.level && item.position === skip.position) &&
      item.level === levelIndex &&
      x < item.x + item.width &&
      item.x < x + width &&
      y < item.y + item.height &&
      item.y < y + height
  );
}

// The tile of level `levelIndex` that covers cell (x, y), the one placed last, or null.
export function tileAt(placed, levelIndex, x, y) {
  for (let i = placed.length - 1; i >= 0; i--) {
    const item = placed[i];
    if (item.level === levelIndex && x >= item.x && x < item.x + item.width && y >= item.y && y < item.y + item.height) return item;
  }
  return null;
}

// Copies of the layout with one change each. The layout itself is never changed.
export function withLevel(layout, levelIndex, change) {
  const levels = layout.levels.some((level) => level.index === levelIndex) ? layout.levels : [...layout.levels, { index: levelIndex, tiles: [] }].sort((a, b) => a.index - b.index);
  return { ...layout, levels: levels.map((level) => (level.index === levelIndex ? { ...level, tiles: change(level.tiles) } : level)) };
}

export const addTile = (layout, levelIndex, tile) => withLevel(layout, levelIndex, (tiles) => [...tiles, tile]);
export const removeTile = (layout, levelIndex, position) => withLevel(layout, levelIndex, (tiles) => tiles.filter((_, i) => i !== position));
export const updateTile = (layout, levelIndex, position, change) =>
  withLevel(layout, levelIndex, (tiles) => tiles.map((tile, i) => (i === position ? { ...tile, ...change } : tile)));

// The builder numbers levels by height in thirds of a block: 0 is the base,
// 1 the grid layer on it, then a layer of blocks every 3 (4, 7, 10...).
// A level's name, from its place among the layout's levels (`indexes`, any
// order): the lowest is the Grid, the ones above it Layer 1, 2, 3... Without
// `indexes`, or for an index not among them, it goes by the builder's index:
// 0 Base, 1 Grid, then 4, 7, 10... Layer 1, 2, 3.
export function levelName(index, indexes = null) {
  if (indexes?.includes(index)) {
    const rank = [...new Set(indexes)].sort((a, b) => a - b).indexOf(index);
    return rank === 0 ? 'Grid' : `Layer ${rank}`;
  }
  if (index === 0) return 'Base';
  if (index === 1) return 'Grid';
  if (index > 1 && (index - 1) % 3 === 0) return `Layer ${(index - 1) / 3}`;
  return `Level ${index}`;
}

// The next layer above `top`, the highest level there is: 0, 1, 4, 7...
export function nextLevel(top) {
  if (top < 1) return top + 1;
  return top + 3 - ((top - 1) % 3);
}

export function removeLevel(layout, levelIndex) {
  const levels = layout.levels.filter((level) => level.index !== levelIndex);
  return { ...layout, levels: levels.length ? levels : [{ index: 0, tiles: [] }] };
}
