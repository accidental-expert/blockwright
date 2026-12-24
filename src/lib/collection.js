// The owner's collection on the page: how many of each block are printed and
// painted (stored by tools/collection.js). No DOM or Svelte code here, so it
// can be tested on its own.
//
// Counts are kept per version id. A block whose file was renamed has a new id;
// its old entry is matched again by its code (and name, when the code is
// shared), and saving that block moves the entry to the new id.

import { modelCode, versionsOf } from './catalog.js';
import { layoutCodeFor } from './layout.js';

export const NO_COUNTS = Object.freeze({ printed: 0, painted: 0 });

// The status of some counts, for filters and colors:
//   'none'       nothing printed
//   'unpainted'  printed, but some not painted
//   'painted'    every printed one painted
export function ownStatus({ printed, painted }) {
  if (!printed) return 'none';
  return painted >= printed ? 'painted' : 'unpainted';
}

// The catalog filter on the collection: 'any', or one of these.
export const HAVE_CHOICES = [
  { id: 'none', label: 'Not printed' },
  { id: 'printed', label: 'Printed' },
  { id: 'unpainted', label: 'Printed, not all painted' },
  { id: 'painted', label: 'All painted' }
];

// True when counts pass the collection filter.
export function matchesHave(counts, have) {
  if (!have || have === 'any') return true;
  const status = ownStatus(counts);
  return have === 'printed' ? status !== 'none' : status === have;
}

// The filter options counts belong to, for facet counts.
export function haveValues(counts) {
  const status = ownStatus(counts);
  return status === 'none' ? ['none'] : ['printed', status];
}

// Matches the stored entries to the catalog's versions.
// `blocks` is { id: { code, name, printed, painted } } from the server;
// `versionsById` is indexVersions(catalog.models).
// Returns { byId: Map(version id -> { printed, painted, storedId }), orphans: [{ id, code, name, printed, painted }] }.
// `storedId` differs from the version id when the entry was matched by code.
export function resolveCollection(blocks, versionsById) {
  const byId = new Map();
  const orphans = [];
  const later = [];
  for (const [id, entry] of Object.entries(blocks ?? {})) {
    if (versionsById.has(id)) byId.set(id, { printed: entry.printed, painted: entry.painted, storedId: id });
    else later.push([id, entry]);
  }
  if (later.length) {
    const byCode = new Map();
    for (const version of versionsById.values()) {
      const code = modelCode(version) || version.versionSet;
      if (!code) continue;
      (byCode.get(code) ?? byCode.set(code, []).get(code)).push(version);
    }
    for (const [id, entry] of later) {
      let found = byCode.get(entry.code) ?? [];
      if (found.length > 1) found = found.filter((version) => version.name === entry.name);
      const version = found.length === 1 ? found[0] : null;
      if (version && !byId.has(version.id)) byId.set(version.id, { printed: entry.printed, painted: entry.painted, storedId: id });
      else orphans.push({ id, code: entry.code, name: entry.name, printed: entry.printed, painted: entry.painted });
    }
  }
  return { byId, orphans };
}

// The changes that save new counts for one version, moving an entry matched by code to the version's own id.
export function countChanges(versionId, counts, byId) {
  const storedId = byId.get(versionId)?.storedId;
  const changes = [{ id: versionId, printed: counts.printed, painted: counts.painted }];
  if (storedId && storedId !== versionId) changes.unshift({ id: storedId, remove: true });
  return changes;
}

// The counts of one version.
export const countsOf = (byId, id) => byId.get(id) ?? NO_COUNTS;

// The counts of a block added up over all its versions (the standard block and its alternates).
export function blockTotals(model, byId) {
  let printed = 0;
  let painted = 0;
  for (const version of versionsOf(model)) {
    const counts = byId.get(version.id);
    if (counts) {
      printed += counts.printed;
      painted += counts.painted;
    }
  }
  return { printed, painted };
}

// For a map's build list ([{ version, count }]), what is owned and what is still needed:
// [{ version, count, printed, painted, toPrint, toPaint }]. toPaint counts only the
// printed blocks the map uses that are not painted.
export function listNeeds(list, byId) {
  return list.map(({ version, count }) => {
    const { printed, painted } = countsOf(byId, version.id);
    const used = Math.min(count, printed);
    return { version, count, printed, painted, toPrint: Math.max(0, count - printed), toPaint: Math.max(0, used - Math.min(painted, used)) };
  });
}

// How far along each set is: [{ code, name, kinds, printedKinds, paintedKinds, printed, painted }].
// A block counts once however many versions it has; it is printed when any version is,
// and painted when every printed copy is painted.
export function setProgress(models, sets, byId) {
  const rows = new Map(sets.map((set) => [set.code, { code: set.code, name: set.name, kinds: 0, printedKinds: 0, paintedKinds: 0, printed: 0, painted: 0 }]));
  for (const model of models) {
    const row = rows.get(model.set) ?? rows.set(model.set, { code: model.set, name: model.set, kinds: 0, printedKinds: 0, paintedKinds: 0, printed: 0, painted: 0 }).get(model.set);
    const totals = blockTotals(model, byId);
    row.kinds++;
    row.printed += totals.printed;
    row.painted += totals.painted;
    if (totals.printed) row.printedKinds++;
    if (ownStatus(totals) === 'painted') row.paintedKinds++;
  }
  return [...rows.values()].filter((row) => row.kinds > 0);
}

// CSV: one row per version with counts, code first so it sorts and reads well in a spreadsheet.
export const CSV_HEADER = ['code', 'name', 'set', 'printed', 'painted', 'id'];

function csvCell(value) {
  const text = String(value ?? '');
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function collectionCsv(byId, versionsById, setNames = new Map()) {
  const rows = [];
  for (const [id, counts] of byId) {
    const version = versionsById.get(id);
    if (!version) continue;
    rows.push([modelCode(version), version.name, setNames.get(version.versionSet ?? version.set) ?? version.versionSet ?? version.set, counts.printed, counts.painted, id]);
  }
  rows.sort((a, b) => String(a[0]).localeCompare(String(b[0]), undefined, { numeric: true }) || String(a[1]).localeCompare(String(b[1])));
  return [CSV_HEADER, ...rows].map((row) => row.map(csvCell).join(',')).join('\r\n') + '\r\n';
}

// Parses CSV text into rows of cells. Handles quotes, doubled quotes and line breaks in quotes.
// The separator is a comma, or a tab or semicolon when the first line has one and no comma
// (spreadsheets in some countries save CSV with semicolons).
export function parseCsv(text) {
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  const source = String(text).replace(/^﻿/, '');
  const firstLine = source.split(/\r?\n/, 1)[0];
  const separator = firstLine.includes('\t') ? '\t' : firstLine.includes(';') && !firstLine.includes(',') ? ';' : ',';
  for (let i = 0; i < source.length; i++) {
    const char = source[i];
    if (quoted) {
      if (char === '"' && source[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (char === '"') quoted = false;
      else cell += char;
    } else if (char === '"') quoted = true;
    else if (char === separator) {
      row.push(cell);
      cell = '';
    } else if (char === '\n' || char === '\r') {
      if (char === '\r' && source[i + 1] === '\n') i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else cell += char;
  }
  if (cell !== '' || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows.filter((cells) => cells.some((value) => value.trim() !== ''));
}

// Turns CSV text into collection changes. The header row names the columns
// (any order; "code" or "id" is needed, and "printed" and/or "painted"; "owned",
// "count" and "qty" are read as printed). A row is matched by id, then by code,
// then by code and name when a code is shared, and last by `builderIndex`
// (codeIndex in layout.js: the official builder's codes, such as BB-001, and
// level grid codes) for a code that is no block's file code.
// Returns { changes: [{ id, printed, painted }], unmatched: [row text], problem }.
export function importCsv(text, versionsById, builderIndex = null) {
  const rows = parseCsv(text);
  if (rows.length < 2) return { changes: [], unmatched: [], problem: 'The file has no rows under its header.' };
  const header = rows[0].map((name) => name.trim().toLowerCase());
  const column = (...names) => header.findIndex((name) => names.includes(name));
  const at = { id: column('id'), code: column('code', 'block', 'element'), name: column('name'), printed: column('printed', 'owned', 'count', 'qty', 'quantity'), painted: column('painted') };
  if (at.id < 0 && at.code < 0) return { changes: [], unmatched: [], problem: 'The header needs a "code" or "id" column.' };
  if (at.printed < 0 && at.painted < 0) return { changes: [], unmatched: [], problem: 'The header needs a "printed" or "painted" column.' };

  const byCode = new Map();
  for (const version of versionsById.values()) {
    const code = (modelCode(version) || '').toUpperCase();
    if (code) (byCode.get(code) ?? byCode.set(code, []).get(code)).push(version);
  }
  const number = (cells, index) => {
    if (index < 0) return 0;
    const value = Number(String(cells[index] ?? '').trim() || 0);
    return Number.isFinite(value) ? Math.max(0, Math.round(value)) : NaN;
  };

  const merged = new Map();
  const unmatched = [];
  for (const cells of rows.slice(1)) {
    const get = (index) => (index >= 0 ? String(cells[index] ?? '').trim() : '');
    let version = versionsById.get(get(at.id)) ?? null;
    if (!version) {
      let found = byCode.get(get(at.code).toUpperCase()) ?? [];
      if (found.length > 1 && at.name >= 0) found = found.filter((entry) => entry.name.toLowerCase() === get(at.name).toLowerCase());
      version = found.length === 1 ? found[0] : null;
      if (!version && !found.length && builderIndex) version = builderIndex.get(get(at.code).toUpperCase()) ?? builderIndex.get(get(at.code)) ?? null;
    }
    const printed = number(cells, at.printed);
    const painted = number(cells, at.painted);
    if (!version || Number.isNaN(printed) || Number.isNaN(painted)) {
      unmatched.push(cells.join(', '));
      continue;
    }
    // A block listed twice adds up.
    const entry = merged.get(version.id) ?? { id: version.id, printed: 0, painted: 0 };
    entry.printed += Math.max(printed, at.printed < 0 ? painted : 0);
    entry.painted += painted;
    merged.set(version.id, entry);
  }
  const changes = [...merged.values()].map((entry) => ({ ...entry, printed: Math.max(entry.printed, entry.painted) }));
  return { changes, unmatched, problem: null };
}

// ---- The collection file of dungeonblocksbuilder.com ----
//
//   { title, advanced, entries: [{ code, planned, printed, painted }] }
//
// There, a block is in one place at a time: painting one moves it from printed
// to painted. Here painted blocks are counted in printed too, so printed here is
// printed + painted there. Without `advanced` the site shows and counts only
// `printed`, whatever painted says. Blockwright keeps no planned counts.
// `index` is codeIndex(catalog): the site's codes, which differ from the file
// codes for a few blocks (see BUILDER_CODES in layout.js).

const wholeCount = (value) => (Number.isFinite(Number(value)) ? Math.max(0, Math.round(Number(value))) : 0);

// Returns { changes, unmatched, problem, planned } like importCsv; planned is how many planned blocks were left out.
export function importBuilderCollection(data, index) {
  const failed = (problem) => ({ changes: [], unmatched: [], problem, planned: 0 });
  if (Array.isArray(data?.levels)) return failed('This is a map, not a collection. Open it in the map builder with Import from builder site.');
  if (!Array.isArray(data?.entries)) return failed('This is not a collection from dungeonblocksbuilder.com.');
  if (!data.entries.length) return failed('The collection in this file is empty.');
  const merged = new Map();
  const unmatched = [];
  let planned = 0;
  for (const entry of data.entries) {
    const code = String(entry?.code ?? '').trim();
    const painted = data.advanced === false ? 0 : wholeCount(entry?.painted);
    const printed = wholeCount(entry?.printed) + painted;
    planned += data.advanced === false ? 0 : wholeCount(entry?.planned);
    if (!printed) continue;
    const version = index.get(code) ?? index.get(code.toUpperCase());
    if (!version) {
      unmatched.push(`${code || '(no code)'}: ${printed} printed, ${painted} painted`);
      continue;
    }
    const sum = merged.get(version.id) ?? { id: version.id, printed: 0, painted: 0 };
    sum.printed += printed;
    sum.painted += painted;
    merged.set(version.id, sum);
  }
  const changes = [...merged.values()];
  return { changes, unmatched, problem: changes.length || unmatched.length ? null : 'Nothing in this collection is printed yet.', planned };
}

// The collection as the site's file: { data, left }, where left is how many kinds of block have no code there.
// The site's import keeps its own simple or advanced setting, whatever the file says, and a
// simple collection hides painted blocks. So a file for one counts every print as printed.
export function builderCollection(byId, versionsById, index, { advanced = true } = {}) {
  const entries = new Map();
  let left = 0;
  for (const [id, { printed, painted }] of byId) {
    const version = versionsById.get(id);
    if (!version || !printed) continue;
    const code = layoutCodeFor(version, index);
    if (code.includes(':')) {
      left++;
      continue;
    }
    const entry = entries.get(code) ?? { code, planned: 0, printed: 0, painted: 0 };
    const paintedThere = advanced ? Math.min(painted, printed) : 0;
    entry.printed += printed - paintedThere;
    entry.painted += paintedThere;
    entries.set(code, entry);
  }
  return { data: { title: 'My Collection', advanced, entries: [...entries.values()].sort((a, b) => a.code.localeCompare(b.code)) }, left };
}

// Reads a chosen file: the site's JSON, or a CSV.
export function importCollectionFile(text, versionsById, index) {
  if (!/^\uFEFF?\s*[{[]/.test(text)) return importCsv(text, versionsById, index);
  let data;
  try {
    data = JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch {
    return { changes: [], unmatched: [], problem: 'The file is not valid JSON.' };
  }
  return importBuilderCollection(data, index);
}
