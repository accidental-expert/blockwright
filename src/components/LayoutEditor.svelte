<script module>
  // Blocks copied in the map builder, kept while the page is open, so they paste into another map too.
  let copied = [];
</script>

<script>
  // The layout editor: blocks placed on the 35 mm grid, level by level, with a
  // 3D view of the whole layout built from the blocks' STLs.
  //
  // Layouts use the dungeonblocksbuilder.com design format (see layout.js).
  // Under `npm start`, the builder designs in the STL folder's
  // Maps/ (Official, Community, Your-Maps) open from the file list, and saving writes to Maps/Your-Maps/
  // (see tools/layout-files.js). Without the server, layouts open and save as
  // downloaded files. The layout being edited is kept in the browser too, so a
  // closed tab loses nothing.
  import { SvelteSet } from 'svelte/reactivity';
  import { onMount, untrack } from 'svelte';
  import { libraryUrl, modelCode, searchText, versionsOf } from '../lib/catalog.js';
  import { listNeeds } from '../lib/collection.js';
  import {
    addTile,
    asNewLayout,
    buildList,
    levelName,
    nextLevel,
    blockLabel,
    builderCodesById,
    codeIndex,
    emptyLayout,
    layoutBounds,
    layoutCodeFor,
    tileOrigin,
    overlaps,
    missingCodes,
    placeTiles,
    readLayout,
    removeLevel,
    removeTile,
    stackHeights,
    tileAt,
    tileSize,
    writeLayout
  } from '../lib/layout.js';
  import { addGroup, blockedItems, copyGroup, groupAt, itemsInBox, moveGroup, removeGroup, replaceGroup, swapGroup, turnGroup, turnGroupAround } from '../lib/layoutGroup.js';
  import { createLayoutBlocks } from '../lib/layoutBlocks.svelte.js';
  import PlatesDialog from './PlatesDialog.svelte';
  import { cellAt, drawLayout } from '../lib/layoutCanvas.js';
  import { listLayoutFiles, readLayoutFile, saveLayoutFile, revealLayout, revealMaps } from '../lib/localApi.js';

  // `initialPath` opens a layout file from the STL folder instead of the draft.
  // `owned`: the collection's counts by version id (see lib/collection.js), or null without one.
  // `oncollect(entries)` sets counts: entries = [{ id, printed, painted }].
  let { catalog, hasServer = false, initialPath = null, onclose, onqueue, owned = null, oncollect = () => {} } = $props();

  const DRAFT_KEY = 'blockwright-layout-draft-v1';
  // Read here, before anything else runs: the effect that keeps the draft up to date
  // writes the new, empty layout over it as soon as the editor is on the page.
  const lastDraft = readDraft();
  function readDraft() {
    try {
      const draft = JSON.parse(localStorage.getItem(DRAFT_KEY) ?? 'null');
      return draft?.layout ? { ...draft, layout: readLayout(draft.layout) } : null;
    } catch {
      return null; // blocked storage or a broken draft starts a new layout
    }
  }
  const SPLIT_KEY = 'blockwright-layout-split-v1';

  // ---- The divider between the 2D grid and the 3D view ----
  // `split` is the 2D grid's share of the width, kept between MIN_SPLIT and 1 - MIN_SPLIT
  // and remembered in this browser. Drag the divider, use the arrow keys on it, or
  // double-click it to go back to half and half.
  const MIN_SPLIT = 0.15;
  const clampSplit = (value) => Math.min(1 - MIN_SPLIT, Math.max(MIN_SPLIT, value));
  let split = $state(clampSplit(Number(localStorage.getItem(SPLIT_KEY)) || 0.5));
  let viewsBox = $state(null);
  let splitDragging = $state(false);
  function setSplit(value) {
    split = clampSplit(value);
    try {
      localStorage.setItem(SPLIT_KEY, String(Math.round(split * 1000) / 1000));
    } catch {
      // Storage can be blocked; the split still works for this visit.
    }
  }
  function splitDown(event) {
    if (event.button !== 0) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    splitDragging = true;
  }
  function splitMove(event) {
    if (!splitDragging) return;
    const box = viewsBox.getBoundingClientRect();
    setSplit((event.clientX - box.left) / box.width);
  }
  function splitKey(event) {
    const step = event.shiftKey ? 0.1 : 0.02;
    if (event.key === 'ArrowLeft') setSplit(split - step);
    else if (event.key === 'ArrowRight') setSplit(split + step);
    else if (event.key === 'Home') setSplit(MIN_SPLIT);
    else if (event.key === 'End') setSplit(1 - MIN_SPLIT);
    else return;
    event.preventDefault();
    event.stopPropagation();
  }
  const HISTORY_LIMIT = 200;

  const index = $derived(codeIndex(catalog));
  // Builder codes where they differ from the file code (see blockLabel, docs/builder-codes.md).
  const builderIds = $derived(builderCodesById(index));
  const labelOf = (version) => blockLabel(version, builderIds);
  const setNames = $derived(new Map(catalog.sets.map((set) => [set.code, set.name])));

  // The layout being edited, and where it came from.
  let layout = $state.raw(emptyLayout());
  let filePath = $state(null); // relative path in the STL folder, or null
  let dirty = $state(false);
  let undoStack = $state.raw([]);
  let redoStack = $state.raw([]);
  let message = $state('');
  let messageIsError = $state(false);

  let level = $state(0);
  let tool = $state('select'); // 'select' | 'place' | 'erase' | 'paste'
  let pasting = $state.raw([]); // the copied blocks that follow the pointer (see copyGroup)
  let brush = $state.raw(null); // the catalog version to place
  let brushTurn = $state(0);
  let selection = $state.raw([]); // the selected tiles, all of one level: [{ level, position }]
  let box = $state.raw(null); // the selection box being drawn: { a, b } cells
  let hover = $state.raw(null); // { x, y } cell under the pointer
  let highlightChoice = $state(null); // a version id from the build list, shown in both views
  let show3d = $state(true);
  let hideAbove = $state(false);
  let showBelow = $state(true); // ghost the levels below the edited one in the 2D grid
  const hiddenLevels = new SvelteSet(); // level indexes hidden in both views
  function toggleLevel(index) {
    if (hiddenLevels.has(index)) hiddenLevels.delete(index);
    else hiddenLevels.add(index);
  }

  const placed = $derived(placeTiles(layout, index));
  const heights = $derived(stackHeights(placed, (item) => (item.version ? blocks.blocks.get(item.version.id)?.surface : null)));
  const list = $derived(buildList(placed));
  // Narrows the build list by name, file code, set or the builder code the design uses.
  let listFilter = $state('');
  const listCodes = $derived.by(() => {
    const codes = new Map();
    for (const item of placed) if (item.version) (codes.get(item.version.id) ?? codes.set(item.version.id, new Set()).get(item.version.id)).add(item.tile.element.toLowerCase());
    return codes;
  });
  // What the collection has of each block in the list, and what the map still needs (see listNeeds).
  const needs = $derived(owned ? new Map(listNeeds(list, owned).map((need) => [need.version.id, need])) : null);
  const needTotals = $derived.by(() => {
    if (!needs) return null;
    let toPrint = 0, toPaint = 0, kinds = 0;
    for (const need of needs.values()) {
      toPrint += need.toPrint;
      toPaint += need.toPaint;
      if (need.toPrint) kinds++;
    }
    return { toPrint, toPaint, kinds };
  });
  let onlyNeeded = $state(false);
  // Have/need status of a list entry: 'short' (more to print), 'unpainted' or 'painted'.
  const needStatus = (need) => (need.toPrint ? 'short' : need.toPaint ? 'unpainted' : 'painted');
  function setOwned(version, printed, painted) {
    const next = { printed: Math.max(0, printed), painted: Math.max(0, painted) };
    if (next.painted > next.printed) next.printed = next.painted;
    oncollect([{ id: version.id, ...next }]);
  }
  const shownList = $derived.by(() => {
    const words = listFilter.toLowerCase().split(/\s+/).filter(Boolean);
    const base = onlyNeeded && needs ? list.filter(({ version }) => needs.get(version.id)?.toPrint) : list;
    if (!words.length) return base;
    return base.filter(({ version }) => {
      const text = `${searchText(version, setNames.get(version.set))} ${[...(listCodes.get(version.id) ?? [])].join(' ')}`;
      return words.every((word) => text.includes(word));
    });
  });
  const missing = $derived(missingCodes(placed));
  // Levels are named by their place in this layout: the lowest is the Grid.
  const levelIndexes = $derived(layout.levels.map((entry) => entry.index));
  const nameOf = (index) => levelName(index, levelIndexes);
  // Each level with its tile count and the height its tiles stand at, in mm: the
  // middle one, as tiles of one level stand at a few heights (on grids, on blocks).
  const levels = $derived.by(() => {
    const starts = new Map();
    placed.forEach((item, i) => {
      if (!item.version) return;
      (starts.get(item.level) ?? starts.set(item.level, []).get(item.level)).push(heights[i]);
    });
    return layout.levels.map((entry) => {
      const at = (starts.get(entry.index) ?? []).sort((a, b) => a - b);
      return { index: entry.index, count: entry.tiles.length, mm: at.length ? Math.round(at[Math.floor(at.length / 2)]) : null };
    });
  });
  const selectedItems = $derived.by(() => {
    if (!selection.length) return [];
    const positions = new Set(selection.map((tile) => tile.position));
    return placed.filter((item) => item.level === selection[0].level && positions.has(item.position));
  });
  const selectedItem = $derived(selectedItems.length === 1 ? selectedItems[0] : null);
  const totalBlocks = $derived(list.reduce((sum, entry) => sum + entry.count, 0));
  // Gone when the last of that block is removed.
  const highlight = $derived(highlightChoice && list.some((entry) => entry.version.id === highlightChoice) ? highlightChoice : null);
  // The levels the highlighted block is on, with how many on each: [[level, count]].
  const highlightLevels = $derived.by(() => {
    if (!highlight) return [];
    const counts = new Map();
    for (const item of placed) if (item.version?.id === highlight) counts.set(item.level, (counts.get(item.level) ?? 0) + 1);
    return [...counts].sort((a, b) => a[0] - b[0]);
  });

  const blocks = createLayoutBlocks();
  $effect(() => {
    for (const item of placed) if (item.version) blocks.load(item.version);
    if (brush) blocks.load(brush);
  });

  // ---- Changes, undo and the draft ----

  function change(next) {
    undoStack = [...undoStack.slice(-HISTORY_LIMIT + 1), layout];
    redoStack = [];
    layout = next;
    dirty = true;
  }

  function undo() {
    if (!undoStack.length) return;
    redoStack = [...redoStack, layout];
    layout = undoStack.at(-1);
    undoStack = undoStack.slice(0, -1);
    selection = [];
    dirty = true;
  }

  function redo() {
    if (!redoStack.length) return;
    undoStack = [...undoStack, layout];
    layout = redoStack.at(-1);
    redoStack = redoStack.slice(0, -1);
    selection = [];
    dirty = true;
  }

  $effect(() => {
    const draft = { layout: writeLayout(layout), filePath, dirty };
    try {
      localStorage.setItem(DRAFT_KEY, JSON.stringify(draft));
    } catch {
      // A full or blocked storage only loses the draft.
    }
  });

  const isOwnMap = (path) => /^(Maps\/Your-Maps|Layouts)\//.test(path); // see tools/layout-files.js

  function open(data, path) {
    let next;
    try {
      next = readLayout(data);
      // Saving an official or community map makes a copy, which is a map of its own.
      if (path && !isOwnMap(path)) next = asNewLayout(next);
    } catch (error) {
      say(`That file did not open: ${error.message}`, true);
      return false;
    }
    layout = next;
    filePath = path;
    dirty = false;
    undoStack = [];
    redoStack = [];
    selection = [];
    level = next.levels.find((entry) => entry.tiles.length)?.index ?? 0;
    fitView();
    fitPending = true;
    scene?.fitNext();
    const unknown = missingCodes(placeTiles(next, index));
    say(unknown.size ? `Opened “${next.title}”. ${[...unknown.values()].reduce((a, b) => a + b, 0)} tiles use blocks the catalog does not have.` : `Opened “${next.title}”.`);
    return true;
  }

  function confirmDiscard() {
    return !dirty || totalBlocks === 0 || confirm(`“${layout.title}” has changes that are not saved. They will be lost if you go on to another map. Continue?`);
  }

  // Messages clear themselves after a minute; a new message starts the minute again.
  const MESSAGE_MS = 60_000;
  let messageTimer = null;
  let messageLeft = $state(0); // seconds until the message closes, shown beside it
  // A layout file the message can show in the file manager, or null.
  let messageFile = $state(null);
  // ---- The notice above Download these STLs ----
  let queued = $state('');
  let queuedTimer = null;
  function queueList() {
    const kinds = list.length;
    const result = onqueue(list.map((entry) => entry.version.id));
    const added = result?.added ?? kinds;
    const already = kinds - added;
    queued =
      added === 0
        ? `All ${kinds} blocks were already in the download queue.`
        : `Added ${added} ${added === 1 ? 'block' : 'blocks'} to the download queue${already ? ` (${already} already there)` : result?.total > added ? ` (${result.total} in it now)` : ''}. Open Queue at the top of the catalog to download them.`;
    clearTimeout(queuedTimer);
    queuedTimer = setTimeout(() => (queued = ''), 6000);
  }

  function say(text, isError = false, file = null) {
    message = text;
    messageFile = file;
    messageIsError = isError;
    clearInterval(messageTimer);
    if (!text) return;
    const end = Date.now() + MESSAGE_MS;
    messageLeft = MESSAGE_MS / 1000;
    messageTimer = setInterval(() => {
      messageLeft = Math.max(0, Math.ceil((end - Date.now()) / 1000));
      if (!messageLeft) say('');
    }, 1000);
  }

  // ---- Files ----

  let files = $state.raw(null); // from the server, or null
  let fileFilter = $state('');
  let filesOpen = $state(false);
  // How the file list tags each kind of map (see tools/layout-files.js).
  const MAP_KIND = {
    official: { label: 'Official', tip: "An official map from a set's download, in Maps/Official. Saving makes a copy in Maps/Your-Maps." },
    community: { label: 'Community', tip: 'A map shared by the community, in Maps/Community. Saving makes a copy in Maps/Your-Maps.' },
    yours: { label: 'Your Maps', tip: 'Your map, in Maps/Your-Maps. Saving updates it.' }
  };
  let platesOpen = $state(false);
  const shownFiles = $derived(
    (files ?? []).filter((file) => !fileFilter.trim() || file.name.toLowerCase().includes(fileFilter.trim().toLowerCase()))
  );

  async function refreshFiles() {
    if (hasServer) files = await listLayoutFiles();
  }

  async function openFile(file) {
    if (!confirmDiscard()) return;
    try {
      const data = await readLayoutFile(file.path);
      if (open(data, file.path)) filesOpen = false;
    } catch (error) {
      say(`“${file.name}” did not open: ${error.message}`, true);
    }
  }

  let importInput = $state(null);
  async function importFile(file) {
    if (!file || !confirmDiscard()) return;
    try {
      open(JSON.parse(await file.text()), null);
    } catch (error) {
      say(`${file.name} is not a layout file (${error.message}).`, true);
    }
  }

  function newLayout() {
    if (!confirmDiscard()) return;
    layout = emptyLayout();
    filePath = null;
    dirty = false;
    undoStack = [];
    redoStack = [];
    selection = [];
    level = 0;
    say('');
  }

  let saving = $state(false);
  async function save() {
    if (!hasServer) return download();
    saving = true;
    const result = await saveLayoutFile(filePath, writeLayout(layout));
    saving = false;
    if (!result.ok) return say(`The layout was not saved: ${result.message}`, true);
    const copied = filePath && !isOwnMap(filePath);
    filePath = result.path;
    dirty = false;
    say(copied ? `Saved a copy to ${result.path}. The original is unchanged.` : `Saved to ${result.path}.`, false, result.path);
    refreshFiles();
  }

  // Saves the map as a file in the builder's format. Codes such as "CUSTOM:tower" exist only here.
  function exportMap() {
    download();
    const own = placed.filter((item) => item.tile.element.includes(':')).length;
    if (own) say(`Exported. ${own} ${own === 1 ? 'block has' : 'blocks have'} no code on dungeonblocksbuilder.com (such as custom blocks), so ${own === 1 ? 'it' : 'they'} will not show there.`);
  }

  function download() {
    const blob = new Blob([`${JSON.stringify(writeLayout(layout), null, 2)}\n`], { type: 'application/json' });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = `${layout.title.replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'layout'}.json`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  }

  function copyList() {
    const rows = needs
      ? [['Code', 'Name', 'Count', 'Printed', 'Painted', 'To print', 'File'], ...list.map(({ version, count }) => { const need = needs.get(version.id); return [modelCode(version) || version.set, version.name, count, need.printed, need.painted, need.toPrint, version.file.split('/').pop()]; })]
      : [['Code', 'Name', 'Count', 'File'], ...list.map(({ version, count }) => [modelCode(version) || version.set, version.name, count, version.file.split('/').pop()])];
    const text = rows.map((row) => row.map((value) => (/[",\n]/.test(String(value)) ? `"${String(value).replace(/"/g, '""')}"` : value)).join(',')).join('\n');
    navigator.clipboard?.writeText(text).then(
      () => say('Copied the build list as CSV.'),
      () => say('The build list could not be copied.', true)
    );
  }

  // ---- The palette ----

  let paletteText = $state('');
  const paletteVersions = $derived(catalog.models.flatMap((model) => versionsOf(model).filter((version) => version.id === model.id || !['CLASSIC', model.set].includes(version.versionSet))));
  const paletteIndex = $derived(paletteVersions.map((version) => ({ version, text: `${searchText(version, setNames.get(version.set))} ${labelOf(version).code.toLowerCase()}` })));
  // Browsing: a set, a purpose and the search words narrow the catalog, shown as pictures.
  const PALETTE_PAGE = 90;
  let paletteTab = $state('browse'); // 'browse' | 'used'
  let paletteSet = $state('');
  let palettePurpose = $state('');
  let paletteLimit = $state(PALETTE_PAGE);
  const paletteMatches = $derived.by(() => {
    const words = paletteText.toLowerCase().split(/\s+/).filter(Boolean);
    return paletteIndex
      .filter(({ version, text }) => (!paletteSet || version.set === paletteSet) && (!palettePurpose || version.purposes.includes(palettePurpose)) && words.every((word) => text.includes(word)))
      .map((entry) => entry.version);
  });
  const paletteResults = $derived(paletteMatches.slice(0, paletteLimit));
  // The purposes the chosen set has, so the chips only offer what narrows something.
  const palettePurposes = $derived.by(() => {
    const present = new Set(paletteVersions.filter((version) => !paletteSet || version.set === paletteSet).flatMap((version) => version.purposes));
    return catalog.purposes.filter((purpose) => present.has(purpose.id));
  });
  $effect(() => {
    paletteText;
    paletteSet;
    palettePurpose;
    paletteLimit = PALETTE_PAGE;
  });
  // Blocks already in the layout, most used first, for quick picking.
  const usedVersions = $derived(list.map((entry) => entry.version));

  // Takes the selected block, or else the one under the pointer, as the block to place, turned the same way.
  function placeMore() {
    const item = selectedItem ?? (hover ? tileAt(placed, level, hover.x, hover.y) : null);
    if (!item?.version) return;
    pick(item.version);
    brushTurn = item.tile.orientation;
  }

  // ---- Several blocks: select, copy and paste ----

  const place = ({ level, position }) => ({ level, position });

  // Adds a tile to the selection, or takes it out. A tile of another level starts a new selection.
  function toggleSelected(tile) {
    const same = selection.filter((entry) => entry.level === tile.level);
    const without = same.filter((entry) => entry.position !== tile.position);
    selection = without.length < same.length ? without : [...same, place(tile)];
  }

  function selectAll() {
    tool = 'select';
    selection = placed.filter((item) => item.level === level).map(place);
  }

  function copySelected() {
    if (!selectedItems.length) return false;
    copied = copyGroup(selectedItems);
    say(`Copied ${blockCount(copied.length)}. Press Ctrl+V to paste, on any level or in another map.`);
    return true;
  }

  function startPaste() {
    if (!copied.length) return say('Nothing is copied yet. Select blocks and press Ctrl+C first.');
    pasting = copied;
    selection = [];
    tool = 'paste';
    say('');
  }

  const blockCount = (count) => `${count.toLocaleString()} ${count === 1 ? 'block' : 'blocks'}`;

  // ---- Swapping blocks for another ----

  // While this is on, the next block picked in a panel replaces the selected ones.
  let replacing = $state(false);
  $effect(() => {
    if (!selection.length || tool !== 'select') replacing = false;
  });

  function replaceSelected(version) {
    replacing = false;
    const old = selectedItems.filter((item) => item.version?.id !== version.id);
    const name = `${labelOf(version).code || modelCode(version)} ${version.name}`.trim();
    if (!old.length) return say(`${selectedItem ? 'This is' : 'These are'} already ${name}.`);
    const { items, skipped } = swapGroup(placed, selection[0].level, old, version, layoutCodeFor(version, index));
    if (items.length) change(replaceGroup(layout, selection[0].level, items));
    const left = skipped.length ? `${blockCount(skipped.length)} ${skipped.length === 1 ? 'was' : 'were'} left alone, because the new one is larger and would cover a neighbour.` : '';
    say(items.length ? `Replaced ${blockCount(items.length)} with ${name}. ${left}`.trim() : left, !items.length);
  }

  // Every tile of the selected tile's level with the same block.
  const alike = (item) => placed.filter((other) => other.level === item.level && (item.version ? other.version?.id === item.version.id : other.tile.element === item.tile.element));
  const alikeCount = $derived(selectedItem ? alike(selectedItem).length : 0);

  function pick(version) {
    if (replacing) return replaceSelected(version);
    brush = version;
    tool = 'place';
    selection = [];
  }

  // ---- The 2D grid ----

  let canvasBox = $state(null);
  let canvas = $state(null);
  let size = $state({ width: 0, height: 0 });
  let view = $state({ cell: 32, x: 40, y: 40 });
  let fitPending = $state(true);
  const colorCache = new Map();

  function colorFor(version) {
    if (!colorCache.has(version.set)) {
      colorCache.set(version.set, getComputedStyle(document.documentElement).getPropertyValue(`--set-${version.set}`).trim() || null);
    }
    return colorCache.get(version.set);
  }

  function theme() {
    const style = getComputedStyle(document.documentElement);
    const get = (name) => style.getPropertyValue(name).trim();
    return { grid: `color-mix(in srgb, ${get('--line')} 55%, transparent)`, gridStrong: get('--line'), accent: get('--accent'), danger: get('--danger'), facing: get('--accent'), highlight: '#3fb6d4', highlightFill: 'rgba(63, 182, 212, 0.22)' };
  }

  // Fits both views: the grid and the 3D camera.
  function fitBoth() {
    fitView();
    scene?.fit();
  }

  function fitView() {
    const bounds = layoutBounds(placed);
    if (!bounds || !size.width) {
      view = { cell: 32, x: size.width / 2 || 40, y: size.height / 2 || 40 };
      return;
    }
    const cols = bounds.maxX - bounds.minX + 2;
    const rows = bounds.maxY - bounds.minY + 2;
    const cell = Math.max(4, Math.min(64, Math.floor(Math.min(size.width / cols, size.height / rows))));
    view = { cell, x: (size.width - (bounds.maxX - bounds.minX) * cell) / 2 - bounds.minX * cell, y: (size.height - (bounds.maxY - bounds.minY) * cell) / 2 - bounds.minY * cell };
  }

  // Shift lets a tile overlap the tiles of its level, as some builder designs do
  // (pieces on a Majestic Highlands level). Without it, a covered cell is refused.
  let shiftHeld = $state(false);

  const ghosts = $derived.by(() => {
    if (tool === 'paste' && hover) {
      const items = groupAt(pasting, hover);
      const blocked = new Set(shiftHeld ? [] : blockedItems(placed, level, items));
      return items.map((item) => ({ ...item, blocked: blocked.has(item) }));
    }
    if (tool !== 'place' || !brush || !hover) return [];
    const [width, height] = tileSize(brush, brushTurn);
    const blocked = !shiftHeld && overlaps(placed, level, hover.x, hover.y, width, height);
    return [{ x: hover.x, y: hover.y, width, height, version: brush, blocked, tile: { element: layoutCodeFor(brush, index), orientation: brushTurn } }];
  });

  onMount(() => {
    const observer = new ResizeObserver(() => {
      size = { width: canvasBox.clientWidth, height: canvasBox.clientHeight };
    });
    observer.observe(canvasBox);
    refreshFiles();
    if (initialPath && hasServer) {
      readLayoutFile(initialPath).then(
        (data) => open(data, initialPath),
        (error) => say(`${initialPath} did not open: ${error.message}`, true)
      );
      return () => {
        observer.disconnect();
        blocks.destroy();
        clearInterval(messageTimer);
      };
    }
    // Opens the draft from last time.
    if (lastDraft) {
      layout = lastDraft.layout;
      filePath = lastDraft.filePath ?? null;
      dirty = Boolean(lastDraft.dirty);
      level = layout.levels.find((entry) => entry.tiles.length)?.index ?? 0;
      if (dirty && layout.levels.some((entry) => entry.tiles.length)) say(`“${layout.title}” is back as you left it. It has changes that are not saved yet.`);
    }
    return () => {
      observer.disconnect();
      blocks.destroy();
      clearInterval(messageTimer);
    };
  });

  // Fits the view once the canvas has a size.
  $effect(() => {
    if (fitPending && size.width && size.height) {
      untrack(fitView);
      fitPending = false;
    }
  });

  $effect(() => {
    if (!canvas || !size.width) return;
    const ratio = window.devicePixelRatio || 1;
    canvas.width = Math.round(size.width * ratio);
    canvas.height = Math.round(size.height * ratio);
    const ctx = canvas.getContext('2d');
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    // Reading blocks.blocks.size redraws as pictures arrive.
    blocks.blocks.size;
    hiddenLevels.size;
    drawLayout(ctx, size, view, placed, blocks.blocks, { level, ghosts, selected: selectedItems, box, highlight, colorFor, showBelow, hidden: hiddenLevels, theme: theme() });
  });

  // ---- Pointer and keys ----

  let drag = null; // { kind: 'pan' | 'move' | 'box' | 'paint' | 'erase', ... }

  function pointerCell(event) {
    const rect = canvas.getBoundingClientRect();
    return cellAt(view, event.clientX - rect.left, event.clientY - rect.top);
  }

  function onpointerdown(event) {
    canvas.setPointerCapture(event.pointerId);
    const cell = pointerCell(event);
    const panning = event.button === 1 || event.button === 2 || event.altKey;
    if (panning) {
      drag = { kind: 'pan', startX: event.clientX, startY: event.clientY, view: { ...view } };
      return;
    }
    if (event.button !== 0) return;
    if (tool === 'place' && brush) {
      const [width, height] = tileSize(brush, brushTurn);
      drag = { kind: 'paint', last: `${cell.x},${cell.y}`, width, height };
      if (!event.shiftKey && overlaps(placed, level, cell.x, cell.y, width, height)) {
        say('That spot is taken on this level. Hold Shift to place a block over another.', true);
        return;
      }
      change(addTile(layout, level, { element: layoutCodeFor(brush, index), ...tileOrigin(brush, brushTurn, cell.x, cell.y), orientation: brushTurn }));
      return;
    }
    if (tool === 'paste') {
      const items = groupAt(pasting, cell);
      if (!event.shiftKey && blockedItems(placed, level, items).length) {
        say('Some of these spots are taken on this level. Hold Shift to paste over other blocks.', true);
        return;
      }
      const first = layout.levels.find((entry) => entry.index === level)?.tiles.length ?? 0;
      change(addGroup(layout, level, items));
      // The pasted blocks are selected, ready to be moved or turned.
      tool = 'select';
      selection = items.map((_, i) => ({ level, position: first + i }));
      return;
    }
    const item = tileAt(placed, level, cell.x, cell.y);
    if (tool === 'erase') {
      drag = { kind: 'erase', before: layout, recorded: false };
      if (item) eraseItem(item);
      return;
    }
    // Ctrl is the documented key; Shift works too, for people used to it from other programs.
    // Ctrl draws a selection box from anywhere, Shift from empty space. Either one adds
    // the clicked block to the selection, or takes it out; Shift+drag moves blocks over others.
    const boxing = event.ctrlKey || event.metaKey;
    if (boxing || (event.shiftKey && !item)) {
      drag = { kind: 'box', start: cell, item, kept: selection.filter((entry) => entry.level === level), moved: false };
    } else if (item) {
      const inGroup = selection.some((entry) => entry.level === item.level && entry.position === item.position);
      const items = inGroup ? selectedItems : [item];
      if (!inGroup && !event.shiftKey) selection = [place(item)];
      // Which block a click without a drag means is settled on release.
      drag = { kind: 'move', item, items, adding: event.shiftKey, start: cell, cell, over: event.shiftKey, moved: false, before: layout };
    } else {
      selection = [];
      drag = { kind: 'pan', startX: event.clientX, startY: event.clientY, view: { ...view } };
    }
  }

  function onpointermove(event) {
    const cell = pointerCell(event);
    if (!hover || hover.x !== cell.x || hover.y !== cell.y) hover = cell;
    if (shiftHeld !== event.shiftKey) shiftHeld = event.shiftKey;
    if (!drag) return;
    if (drag.kind === 'pan') {
      view = { ...drag.view, x: drag.view.x + event.clientX - drag.startX, y: drag.view.y + event.clientY - drag.startY };
    } else if (drag.kind === 'move') {
      if (cell.x === drag.cell.x && cell.y === drag.cell.y && event.shiftKey === drag.over) return;
      drag.cell = cell;
      drag.over = event.shiftKey;
      moveHeld();
    } else if (drag.kind === 'box') {
      if (cell.x !== drag.start.x || cell.y !== drag.start.y) drag.moved = true;
      if (!drag.moved || (box && box.b.x === cell.x && box.b.y === cell.y)) return;
      box = { a: drag.start, b: cell };
      const kept = new Set(drag.kept.map((entry) => entry.position));
      selection = [...drag.kept, ...itemsInBox(placed, level, drag.start, cell).filter((item) => !kept.has(item.position)).map(place)];
    } else if (drag.kind === 'paint' && brush) {
      // Dragging with a brush paints more tiles, one footprint apart, on free cells.
      const key = `${cell.x},${cell.y}`;
      const lastCell = drag.last.split(',').map(Number);
      if (key !== drag.last && (Math.abs(cell.x - lastCell[0]) >= drag.width || Math.abs(cell.y - lastCell[1]) >= drag.height) && (event.shiftKey || !overlaps(placed, level, cell.x, cell.y, drag.width, drag.height))) {
        layout = addTile(layout, level, { element: layoutCodeFor(brush, index), ...tileOrigin(brush, brushTurn, cell.x, cell.y), orientation: brushTurn });
        drag.last = key;
      }
    } else if (drag.kind === 'erase') {
      const item = tileAt(placed, level, cell.x, cell.y);
      if (item) eraseItem(item);
    }
  }

  // The blocks being dragged, where the pointer has them now.
  const heldItems = () => moveGroup(drag.items, drag.cell.x - drag.start.x, drag.cell.y - drag.start.y);

  // Puts the dragged blocks where the pointer has them. They are not moved onto others: they
  // wait at their last free spot, and this returns false. The whole drag is one step to undo.
  function moveHeld() {
    const items = heldItems();
    if (!drag.over && blockedItems(placed, drag.item.level, items, drag.items).length) return false;
    const next = replaceGroup(drag.before, drag.item.level, items);
    if (!drag.moved) {
      undoStack = [...undoStack.slice(-HISTORY_LIMIT + 1), drag.before];
      redoStack = [];
      drag.moved = true;
      selection = drag.items.map(place);
    }
    layout = next;
    dirty = true;
    return true;
  }

  // Turns the dragged blocks around the pointer; the drag goes on with them turned.
  function turnHeld() {
    drag.items = turnGroupAround(heldItems(), drag.cell);
    drag.start = drag.cell;
    if (!moveHeld()) say('There is no room for it turned here. Keep dragging to a free spot, or hold Shift to place it over other blocks.', true);
  }

  // Erasing while dragging is one step to undo.
  function eraseItem(item) {
    if (!drag.recorded) {
      undoStack = [...undoStack.slice(-HISTORY_LIMIT + 1), drag.before];
      redoStack = [];
      drag.recorded = true;
    }
    layout = removeTile(layout, item.level, item.position);
    selection = []; // the tiles after it move up a place
    dirty = true;
  }

  function onpointerup() {
    if (drag && !drag.moved && drag.item) {
      if (drag.kind === 'box' || drag.adding) toggleSelected(drag.item);
      else if (drag.kind === 'move') selection = [place(drag.item)];
    }
    box = null;
    drag = null;
  }

  function onwheel(event) {
    event.preventDefault();
    const rect = canvas.getBoundingClientRect();
    const px = event.clientX - rect.left;
    const py = event.clientY - rect.top;
    const factor = Math.exp(-event.deltaY * 0.0015);
    const cell = Math.max(4, Math.min(160, view.cell * factor));
    const scale = cell / view.cell;
    view = { cell, x: px - (px - view.x) * scale, y: py - (py - view.y) * scale };
  }

  function turn(force = false) {
    if (tool === 'place' && brush) brushTurn = (brushTurn + 1) % 4;
    else if (tool === 'paste') pasting = turnGroup(pasting);
    else if (selectedItems.length) {
      // The blocks turn as one piece, in place: the top-left of their cells stays put.
      const turned = turnGroup(selectedItems);
      if (!force && blockedItems(placed, selection[0].level, turned, selectedItems).length) {
        say(`Turned, ${selectedItem ? 'this block' : 'these blocks'} would cover another on this level. Hold Shift and press R to turn ${selectedItem ? 'it' : 'them'} anyway.`, true);
        return;
      }
      change(replaceGroup(layout, selection[0].level, turned));
    }
  }

  function deleteSelected() {
    if (!selectedItems.length) return;
    change(removeGroup(layout, selection[0].level, selectedItems));
    selection = [];
  }

  function goLevel(next) {
    level = next;
    selection = [];
  }

  function addLevelAbove() {
    const next = nextLevel(Math.max(...layout.levels.map((entry) => entry.index)));
    change({ ...layout, levels: [...layout.levels, { index: next, tiles: [] }] });
    goLevel(next);
  }

  function deleteLevel(levelIndex) {
    const count = layout.levels.find((entry) => entry.index === levelIndex)?.tiles.length ?? 0;
    if (count && !confirm(`Delete ${nameOf(levelIndex)} (level ${levelIndex}) and its ${count} tiles?`)) return;
    const next = removeLevel(layout, levelIndex);
    change(next);
    goLevel(next.levels.at(-1).index);
  }

  function onkeydown(event) {
    if (event.key === 'Shift') shiftHeld = true;
    // Keys pressed in the print plates dialog are not for the map under it.
    if (platesOpen) return;
    if (event.target.closest?.('input, textarea, select')) return;
    const key = event.key.toLowerCase();
    if (drag?.kind === 'move') {
      // While blocks are dragged only R works: undo, delete or paste would be put back by the next movement.
      event.preventDefault();
      if (key === 'r' && !event.ctrlKey && !event.metaKey) {
        drag.over = event.shiftKey;
        turnHeld();
      }
      return;
    }
    if ((event.ctrlKey || event.metaKey) && key === 'z') {
      event.preventDefault();
      event.shiftKey ? redo() : undo();
    } else if ((event.ctrlKey || event.metaKey) && key === 'y') {
      event.preventDefault();
      redo();
    } else if ((event.ctrlKey || event.metaKey) && key === 's') {
      event.preventDefault();
      save();
    } else if ((event.ctrlKey || event.metaKey) && key === 'a') {
      event.preventDefault();
      selectAll();
    } else if ((event.ctrlKey || event.metaKey) && (key === 'c' || key === 'x')) {
      // Text marked on the page is copied as usual.
      if (String(window.getSelection())) return;
      if (copySelected()) {
        event.preventDefault();
        if (key === 'x') deleteSelected();
      }
    } else if ((event.ctrlKey || event.metaKey) && key === 'v') {
      event.preventDefault();
      startPaste();
    } else if (key === 'r') turn(event.shiftKey);
    else if (key === 'delete' || key === 'backspace') deleteSelected();
    else if (key === 'escape') {
      // Escape never closes the map builder: that is easy to do by accident.
      if (replacing) replacing = false;
      else if (tool !== 'select') tool = 'select';
      else if (selection.length) selection = [];
      else highlightChoice = null;
    } else if (key === 'v') tool = 'select';
    else if (key === 'b' && brush) tool = 'place';
    else if (key === 'c' && !event.ctrlKey && !event.metaKey && !event.altKey) placeMore();
    else if (key === 'e') tool = 'erase';
    else if (key === 'pageup') goLevel(levels.find((entry) => entry.index > level)?.index ?? level);
    else if (key === 'pagedown') goLevel([...levels].reverse().find((entry) => entry.index < level)?.index ?? level);
    else if (key === 'f') fitBoth();
    else if (selectedItems.length && key.startsWith('arrow')) {
      event.preventDefault();
      const [dx, dy] = { arrowleft: [-1, 0], arrowright: [1, 0], arrowup: [0, -1], arrowdown: [0, 1] }[key];
      const items = moveGroup(selectedItems, dx, dy);
      if (!event.shiftKey && blockedItems(placed, selection[0].level, items, selectedItems).length) return;
      change(replaceGroup(layout, selection[0].level, items));
    }
  }

  // ---- The 3D view ----

  let sceneBox = $state(null);
  let scene = null;
  let sceneReady = $state(false);

  $effect(() => {
    if (!show3d || !sceneBox) return;
    let cancelled = false;
    import('../lib/layoutScene.js').then(({ createLayoutScene }) => {
      if (cancelled) return;
      scene = createLayoutScene(sceneBox, { onpick: pickFrom3d });
      sceneReady = true;
    });
    return () => {
      cancelled = true;
      scene?.destroy();
      scene = null;
      sceneReady = false;
    };
  });

  $effect(() => {
    if (!sceneReady || !scene) return;
    blocks.blocks.size;
    hiddenLevels.size;
    scene.update(placed, heights, blocks.blocks, { colorFor: () => null, hideAbove: hideAbove ? level : null, hidden: hiddenLevels, selected: selection, highlight, loading: blocks.pending > 0 });
  });

  // A tile clicked in the 3D view is selected, on its level, as if clicked in the grid.
  function pickFrom3d(tile, adding = false) {
    if (!tile) {
      if (!adding) selection = [];
      return;
    }
    tool = 'select';
    level = tile.level;
    if (adding) toggleSelected(tile);
    else selection = [tile];
  }

  function close() {
    if (dirty && totalBlocks > 0 && hasServer && !confirm(`“${layout.title}” has changes that are not saved to a file. Blockwright keeps them, and they will be here when you open the map builder again. Close it now?`)) return;
    onclose();
  }
</script>

<svelte:window {onkeydown} onkeyup={(event) => event.key === 'Shift' && (shiftHeld = false)} />

<div class="layout-editor" role="dialog" aria-modal="true" aria-label="Map builder">
  <header class="le-bar">
    <input class="le-title" value={layout.title} aria-label="Layout title" onchange={(event) => change({ ...layout, title: event.currentTarget.value.trim() || 'Untitled layout' })} />
    <span class="muted small le-path" title={filePath ?? ''}>{filePath ?? 'Not saved'}{dirty ? ' · changed' : ''}</span>
    {#if hasServer && filePath}<button class="link small" type="button" onclick={async () => { const result = await revealLayout(filePath); if (!result.ok) say(result.message, true); }} title="Open the folder with this map's JSON file in the file manager">Show in folder</button>{/if}
    <div class="le-bar-actions">
      {#if hasServer}
        <button class="button ghost" type="button" onclick={() => { filesOpen = !filesOpen; if (filesOpen) refreshFiles(); }} aria-expanded={filesOpen}>Open…</button>
      {/if}
      <button class="button ghost" type="button" onclick={() => importInput.click()} title="Open a map file from anywhere, such as a design saved from dungeonblocksbuilder.com">Import from builder site…</button>
      <input bind:this={importInput} type="file" accept=".json,application/json" hidden onchange={(event) => { importFile(event.currentTarget.files?.[0]); event.currentTarget.value = ''; }} />
      <button class="button ghost" type="button" onclick={newLayout}>New</button>
      <button class="button ghost" type="button" onclick={exportMap} title="Save the map as a file that dungeonblocksbuilder.com can open">Export for builder site</button>
      {#if hasServer}
        <button class="button" type="button" onclick={save} disabled={saving} title="Save to Maps/Your-Maps/ in the STL folder (Ctrl+S)">{saving ? 'Saving…' : 'Save'}</button>
      {/if}
      <button class="button ghost" type="button" onclick={close} aria-label="Close the map builder">Close</button>
    </div>
  </header>


  {#if filesOpen}
    <div class="le-files">
      <div class="le-files-top">
        <input type="search" placeholder="Find a map" bind:value={fileFilter} aria-label="Find a map" />
        <button class="link small" type="button" onclick={async () => { const result = await revealMaps(); if (!result.ok) say(result.message, true); }} title="Open the Maps folder in the file manager: put official maps in Official and shared ones in Community">Show Maps folder</button>
      </div>
      {#if files === null}
        <p class="muted small">The layout files could not be listed.</p>
      {:else if files.length === 0}
        <p class="muted small">No maps yet. Put official maps in Maps/Official and maps other people shared in Maps/Community (Show Maps folder opens it); your saves go to Maps/Your-Maps. Import from builder site opens a map file from anywhere.</p>
      {:else if shownFiles.length === 0}
        <p class="muted small">No maps match.</p>
      {:else}
        <ul>
          {#each shownFiles as file (file.path)}
            <li>
              <button type="button" class:current={file.path === filePath} onclick={() => openFile(file)}>
                <span class={['le-file-folder', `le-file-${file.kind}`]} title={file.source ? `An official map found in ${file.source}. Saving makes a copy in Maps/Your-Maps.` : MAP_KIND[file.kind]?.tip}>{MAP_KIND[file.kind]?.label ?? file.folder}</span>
                {file.name}
              </button>
            </li>
          {/each}
        </ul>
      {/if}
    </div>
  {/if}

  <div class="le-body">
    <aside class="le-side">
      <section>
        <div class="section-head"><h3>Levels</h3><button class="link" type="button" onclick={addLevelAbove}>Add level</button></div>
        <ul class="le-levels">
          {#each [...levels].reverse() as entry (entry.index)}
            <li class:current={entry.index === level} class:le-level-hidden={hiddenLevels.has(entry.index)}>
              <button class="le-eye" type="button" onclick={() => toggleLevel(entry.index)} aria-pressed={!hiddenLevels.has(entry.index)} aria-label={`${hiddenLevels.has(entry.index) ? 'Show' : 'Hide'} ${nameOf(entry.index)}`} title={hiddenLevels.has(entry.index) ? 'Show this level' : 'Hide this level (the level you are editing stays in the grid)'}>
                {#if hiddenLevels.has(entry.index)}
                  <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 3l18 18M10.6 6.1A9.8 9.8 0 0 1 12 6c5 0 9 6 9 6a16 16 0 0 1-3.2 3.7M6.6 6.6C4.3 8.1 3 12 3 12s4 6 9 6c1.6 0 3-.4 4.3-1.1M9.9 9.9a3 3 0 0 0 4.2 4.2" /></svg>
                {:else}
                  <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 12s4-6 9-6 9 6 9 6-4 6-9 6-9-6-9-6z" /><circle cx="12" cy="12" r="3" /></svg>
                {/if}
              </button>
              <button class="le-level-go" type="button" onclick={() => goLevel(entry.index)} title={`Level ${entry.index} in the builder${entry.mm !== null ? `; its tiles stand about ${entry.mm} mm up` : ''}`}>
                <span>{nameOf(entry.index)}</span>
                <span class="le-level-meta">{#if entry.mm !== null}<span class="muted">{entry.mm} mm</span>{/if} <span class="count">{entry.count}</span></span>
              </button>
              {#if levels.length > 1}<button class="link" type="button" onclick={() => deleteLevel(entry.index)} aria-label={`Delete ${nameOf(entry.index)}`}>×</button>{/if}
            </li>
          {/each}
        </ul>
      </section>

      <section class="le-list">
        <div class="section-head">
          <h3>Build list <span class="hint">{totalBlocks} blocks</span></h3>
          {#if list.length}<button class="link" type="button" onclick={copyList}>Copy CSV</button>{/if}
        </div>
        {#if list.length}
          <input type="search" placeholder="Filter, such as “wall” or “UD-025”" bind:value={listFilter} aria-label="Filter the build list" />
        {/if}
        {#if needTotals && list.length}
          <div class="le-needs">
            {#if needTotals.toPrint}
              <!-- One line each, always shown, so the list does not move while counts change. -->
              <span class="small"><strong class="le-short">{needTotals.toPrint} to print</strong> ({needTotals.kinds} {needTotals.kinds === 1 ? 'kind' : 'kinds'})</span>
              <span class="small" class:owned-unpainted={needTotals.toPaint} class:muted={!needTotals.toPaint}>{needTotals.toPaint} to paint</span>
              <label class="le-check small"><input type="checkbox" bind:checked={onlyNeeded} /> Only blocks I still need</label>
            {:else if needTotals.toPaint}
              <span class="small owned-unpainted">Every block printed · {needTotals.toPaint} to paint</span>
            {:else}
              <span class="small owned-painted">You have every block, all painted</span>
            {/if}
          </div>
        {/if}
        {#if missing.size}
          <p class="error small">Not in the catalog: {[...missing].map(([code, count]) => `${code} ×${count}`).join(', ')}</p>
        {/if}
        <ul>
          {#each shownList as { version, count } (version.id)}
            <li class:current={highlight === version.id}>
              <div class="le-list-row">
                <button type="button" class:current={highlight === version.id} aria-pressed={highlight === version.id} onclick={() => (highlightChoice = highlight === version.id ? null : version.id)} title={highlight === version.id ? 'Stop showing these (Esc)' : `Show every ${version.name} in the map`}>
                  {#if version.picture}<img src={libraryUrl(version.picture)} alt="" loading="lazy" />{:else}<span class="le-thumb-empty"></span>{/if}
                  <span class="le-list-name"><strong>{modelCode(version) || setNames.get(version.set)}</strong> {version.name}{#if labelOf(version).file && labelOf(version).code} <span class="muted small">(builder {labelOf(version).code})</span>{/if}</span>
                  {#if needs?.get(version.id)}
                    {@const need = needs.get(version.id)}
                    <span class={['count', 'le-have', `le-have-${needStatus(need)}`]} title={`The map uses ${count}; you have ${need.printed} printed, ${need.painted} painted${need.toPrint ? `; ${need.toPrint} more to print` : ''}`}>{Math.min(need.printed, count)}/{count}</span>
                  {:else}
                    <span class="count">×{count}</span>
                  {/if}
                </button>
                <button class="le-list-place" type="button" onclick={() => pick(version)} title={`Place more ${version.name}`} aria-label={`Place more ${version.name}`}>+</button>
              </div>
              {#if highlight === version.id && needs?.get(version.id)}
                {@const need = needs.get(version.id)}
                <div class="le-list-owned small">
                  <span class="owned-unpainted">Printed</span>
                  <button type="button" onclick={() => setOwned(version, need.printed - 1, Math.min(need.painted, need.printed - 1))} disabled={!need.printed} aria-label="One fewer printed">−</button>
                  <strong>{need.printed}</strong>
                  <button type="button" onclick={() => setOwned(version, need.printed + 1, need.painted)} aria-label="One more printed">+</button>
                  <span class="owned-painted">Painted</span>
                  <button type="button" onclick={() => setOwned(version, need.printed, need.painted - 1)} disabled={!need.painted} aria-label="One fewer painted">−</button>
                  <strong>{need.painted}</strong>
                  <button type="button" onclick={() => setOwned(version, need.printed, need.painted + 1)} aria-label="One more painted">+</button>
                </div>
              {/if}
              {#if highlight === version.id}
                <div class="le-list-levels">
                  <span class="muted small">On</span>
                  {#each highlightLevels as [index, n] (index)}
                    <button type="button" class:active={index === level} onclick={() => goLevel(index)} title={`Go to ${nameOf(index)} (level ${index})`}>{nameOf(index)} <span class="muted">×{n}</span></button>
                  {/each}
                </div>
              {/if}
            </li>
          {/each}
        </ul>
        {#if list.length && !shownList.length}<p class="muted small">{listFilter.trim() ? `No blocks in this map match “${listFilter.trim()}”.` : 'You have every block this map needs.'}</p>{/if}
      </section>

      <!-- Pinned to the bottom of the column: the build list scrolls under it. -->
      {#if list.length && (hasServer || onqueue)}
        <div class="le-list-actions">
          {#if queued}
            <div class="le-toast" role="status">
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>
              <span>{queued}</span>
              <button class="link" type="button" onclick={() => (queued = '')} aria-label="Close">×</button>
            </div>
          {/if}
          {#if hasServer}
            <button class="button small" type="button" onclick={() => (platesOpen = true)} title="Pack the build list onto print plates as a 3MF for Bambu Studio or ElegooSlicer">Make print plates…</button>
          {/if}
          {#if onqueue}
            <button class="button ghost small" type="button" onclick={queueList} title="Add every block in the build list to the download queue">Download these STLs</button>
          {/if}
        </div>
      {/if}
    </aside>

    <main class="le-main" class:split={show3d}>
      <div class="le-toolbar">
        <div class="segmented" role="group" aria-label="Tool">
          <button type="button" class:active={tool === 'select'} onclick={() => (tool = 'select')} title="Select and move blocks (V). Ctrl+click adds one, Ctrl+drag draws a box, Ctrl+A takes the whole level">Select <kbd>V</kbd></button>
          <button type="button" class:active={tool === 'place'} disabled={!brush} onclick={() => (tool = 'place')} title="Place the chosen block (B)">Place <kbd>B</kbd></button>
          <button type="button" class:active={tool === 'erase'} onclick={() => (tool = 'erase')} title="Erase tiles (E)">Erase <kbd>E</kbd></button>
        </div>
        <button class="button ghost small" type="button" onclick={(event) => turn(event.shiftKey)} title="Turn the block (R)">Turn <kbd>R</kbd></button>
        <button class="button ghost small" type="button" onclick={undo} disabled={!undoStack.length} title="Undo (Ctrl+Z)">Undo <kbd>Ctrl Z</kbd></button>
        <button class="button ghost small" type="button" onclick={redo} disabled={!redoStack.length} title="Redo (Ctrl+Shift+Z or Ctrl+Y)">Redo <kbd>Ctrl Y</kbd></button>
        <button class="button ghost small" type="button" onclick={fitBoth} title="Fit the layout in both views (F)">Fit <kbd>F</kbd></button>
        <label class="le-check"><input type="checkbox" bind:checked={show3d} /> 3D view</label>
        <label class="le-check" title="Draw the levels under the one you are editing, faded, in the grid"><input type="checkbox" bind:checked={showBelow} /> Show levels below</label>
        {#if show3d}<label class="le-check"><input type="checkbox" bind:checked={hideAbove} /> Hide levels above</label>{/if}
        {#if blocks.pending}<span class="muted small">Loading {blocks.pending} blocks…</span>{/if}
      </div>

      <!-- Always there, so the views do not move when a block is selected. -->
      <div class="le-selected" role="group" aria-label="Selected blocks">
        {#if tool === 'paste'}
          <p class="le-selected-name"><strong>Pasting {blockCount(pasting.length)}</strong></p>
          <p class="le-selected-place muted small">Click the grid to place on {nameOf(level)} · <kbd>R</kbd> turns · Page Up and Page Down change level</p>
          <button class="button ghost small" type="button" onclick={() => (tool = 'select')} title="Stop pasting (Esc)">Cancel <kbd>Esc</kbd></button>
        {:else if replacing}
          <p class="le-selected-name"><strong>Replacing {blockCount(selectedItems.length)}</strong></p>
          <p class="le-selected-place muted small">Pick the new block in the panel on the right. It keeps the place and the turn of the old one.</p>
          <button class="button ghost small" type="button" onclick={() => (replacing = false)} title="Keep the blocks (Esc)">Cancel <kbd>Esc</kbd></button>
        {:else if selectedItems.length > 1}
          <p class="le-selected-name"><strong>{blockCount(selectedItems.length)} selected</strong></p>
          <p class="le-selected-place muted small">{nameOf(selection[0].level)} · drag or use the arrow keys to move them, <kbd>R</kbd> to turn them together</p>
          <button class="button ghost small" type="button" onclick={() => (replacing = true)} title="Swap the blocks for another, in the same place">Replace…</button>
          <button class="button ghost small" type="button" onclick={copySelected} title="Copy the blocks, to paste on any level or in another map (Ctrl+C)">Copy <kbd>Ctrl C</kbd></button>
          <button class="button ghost small" type="button" onclick={deleteSelected} title="Delete the blocks (Delete)">Delete <kbd>Del</kbd></button>
        {:else if selectedItem}
          {#if selectedItem.version?.picture}<img src={libraryUrl(selectedItem.version.picture)} alt="" />{/if}
          {#if selectedItem.version}
            <p class="le-selected-name"><strong>{modelCode(selectedItem.version) || setNames.get(selectedItem.version.set)}</strong> {selectedItem.version.name}{#if selectedItem.tile.element !== modelCode(selectedItem.version)}{' '}<span class="muted small">(builder {selectedItem.tile.element})</span>{/if}</p>
          {:else}
            <p class="le-selected-name error">{selectedItem.tile.element} is not in the catalog.</p>
          {/if}
          <p class="le-selected-place muted small">Cell {selectedItem.x}, {selectedItem.y} · turned {selectedItem.tile.orientation * 90}° · {nameOf(selectedItem.level)}</p>
          {#if alikeCount > 1}<button class="button ghost small" type="button" onclick={() => (selection = alike(selectedItem).map(place))} title="Select every one of this block on this level">Select all {alikeCount.toLocaleString()}</button>{/if}
          <button class="button ghost small" type="button" onclick={() => (replacing = true)} title="Swap the block for another, in the same place">Replace…</button>
          {#if selectedItem.version}<button class="button ghost small" type="button" onclick={placeMore} title="Place more of this block, turned the same way (C)">Place more <kbd>C</kbd></button>{/if}
          <button class="button ghost small" type="button" onclick={deleteSelected} title="Delete the block (Delete)">Delete <kbd>Del</kbd></button>
        {:else}
          <p class="muted small">Click a block in the grid or 3D view to select it, then press <kbd>C</kbd> to place more of it. <kbd>Ctrl</kbd>+drag selects several.</p>
        {/if}
      </div>

      <div class="le-views" class:dragging={splitDragging} bind:this={viewsBox} style:grid-template-columns={show3d ? `minmax(0, ${split}fr) auto minmax(0, ${1 - split}fr)` : null}>
        <div class="le-canvas" bind:this={canvasBox}>
          <canvas
            bind:this={canvas}
            style:cursor={tool === 'place' || tool === 'paste' ? 'copy' : tool === 'erase' ? 'not-allowed' : 'default'}
            {onpointerdown}
            {onpointermove}
            {onpointerup}
            onpointercancel={onpointerup}
            onpointerleave={() => (hover = null)}
            {onwheel}
            oncontextmenu={(event) => event.preventDefault()}
          ></canvas>
          <p class="le-hint">{nameOf(level)} (level {level}) · Scroll to zoom · Drag empty space or right-drag to pan · Ctrl+drag selects several · R turns · Shift places over another block · PageUp/PageDown change level</p>
        </div>
        {#if show3d}
          <!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
          <div
            class="le-split"
            role="separator"
            aria-orientation="vertical"
            aria-label="Resize the 2D grid and the 3D view"
            aria-valuemin={MIN_SPLIT * 100}
            aria-valuemax={(1 - MIN_SPLIT) * 100}
            aria-valuenow={Math.round(split * 100)}
            tabindex="0"
            title="Drag to resize the views · Double-click for half and half"
            onpointerdown={splitDown}
            onpointermove={splitMove}
            onpointerup={() => (splitDragging = false)}
            onpointercancel={() => (splitDragging = false)}
            ondblclick={() => setSplit(0.5)}
            onkeydown={splitKey}
          ></div>
          <div class="le-3d" bind:this={sceneBox}><p class="le-hint">Drag to orbit · Right-drag to pan · Scroll to zoom</p></div>
        {/if}
      </div>
    </main>

    <aside class="le-palette">
      <section>
        <h3>Blocks</h3>
        {#if replacing}
          <p class="le-brush le-replacing"><strong>Pick the new block</strong> for the {blockCount(selectedItems.length)} you selected.</p>
        {:else if brush}
          <p class="le-brush">Placing <strong>{labelOf(brush).code || modelCode(brush) || brush.name}</strong> {brush.name} · {brushTurn * 90}°</p>
        {/if}
        <div class="segmented le-palette-tabs" role="tablist">
          <button type="button" role="tab" class:active={paletteTab === 'browse'} aria-selected={paletteTab === 'browse'} onclick={() => (paletteTab = 'browse')}>Browse</button>
          <button type="button" role="tab" class:active={paletteTab === 'used'} aria-selected={paletteTab === 'used'} onclick={() => (paletteTab = 'used')}>In this map <span class="chip-count">{usedVersions.length}</span></button>
        </div>

        {#if paletteTab === 'browse'}
          <input type="search" placeholder="Find a block, such as “wall” or “MT1-012”" bind:value={paletteText} aria-label="Find a block" />
          <select bind:value={paletteSet} aria-label="Set">
            <option value="">All sets</option>
            {#each catalog.sets as set (set.code)}<option value={set.code}>{set.name}</option>{/each}
          </select>
          <div class="chips le-palette-purposes">
            {#each palettePurposes as purpose (purpose.id)}
              <button type="button" class="chip" class:active={palettePurpose === purpose.id} aria-pressed={palettePurpose === purpose.id} onclick={() => (palettePurpose = palettePurpose === purpose.id ? '' : purpose.id)}>{purpose.label}</button>
            {/each}
          </div>
          <p class="muted small le-palette-count">{paletteMatches.length.toLocaleString()} blocks</p>
          <ul class="le-palette-grid">
            {#each paletteResults as version (version.id)}
              <li>
                <button type="button" class:current={brush?.id === version.id} onclick={() => pick(version)} title={`${labelOf(version).code || setNames.get(version.set)} ${version.name}${version.variant ? ` (${version.variant})` : ''}${labelOf(version).file ? ` · file ${labelOf(version).file}` : ''} · ${version.footprint} · ${version.height}`}>
                  {#if version.picture}<img src={libraryUrl(version.picture)} alt="" loading="lazy" decoding="async" />{:else}<span class="le-thumb-empty"></span>{/if}
                  <span class="le-palette-code" data-set={version.set}>{labelOf(version).code || version.name}{#if labelOf(version).file}<small class="le-palette-file">file {labelOf(version).file}</small>{/if}</span>
                </button>
              </li>
            {:else}
              <li class="muted small le-palette-none">No blocks match.</li>
            {/each}
          </ul>
          {#if paletteResults.length < paletteMatches.length}
            <button class="button ghost small le-palette-more" type="button" onclick={() => (paletteLimit += PALETTE_PAGE)}>Show more ({(paletteMatches.length - paletteResults.length).toLocaleString()} left)</button>
          {/if}
        {:else}
          <ul class="le-palette-list">
            {#each usedVersions as version (version.id)}
              <li>
                <button type="button" class:current={brush?.id === version.id} onclick={() => pick(version)}>
                  {#if version.picture}<img src={libraryUrl(version.picture)} alt="" loading="lazy" />{:else}<span class="le-thumb-empty"></span>{/if}
                  <span><strong>{modelCode(version) || setNames.get(version.set)}</strong> {version.name}{#if version.variant} <span class="muted">({version.variant})</span>{/if}<br /><span class="muted small">{version.footprint} · {version.height}</span></span>
                </button>
              </li>
            {:else}
              <li class="muted small">No blocks placed yet.</li>
            {/each}
          </ul>
        {/if}
      </section>
    </aside>
  </div>

  {#if message}
    <p class="le-message" class:error={messageIsError} role="status"><span class="le-message-text">{message}</span>
      {#if messageFile}<button class="button ghost small le-message-action" type="button" onclick={async () => { const result = await revealLayout(messageFile); if (!result.ok) say(result.message, true); }}>Show in folder</button>{/if}
      <span class="le-message-left" aria-hidden="true" title="This message closes by itself">Closes in {messageLeft} s</span>
      <button class="le-message-close" type="button" onclick={() => say('')} aria-label="Dismiss" title="Dismiss">×</button></p>
  {/if}
</div>

{#if platesOpen}
  <PlatesDialog title={layout.title} {list} {owned} {oncollect} onclose={() => (platesOpen = false)} />
{/if}
