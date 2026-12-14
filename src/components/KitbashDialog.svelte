<script>
  // Kitbash: STL parts from anywhere (a file on this computer or any block in the
  // catalog), set on a Dungeon Blocks base and joined into one printable block.
  // The base is a plain base with the standard plug, or a 1x1 block from the catalog.
  // Parts are moved by dragging them in the view, or with the fields and keys.
  // The geometry is in kitbashGeometry.js; the build runs in a worker (kitbash.js).
  import { onDestroy, onMount, untrack } from 'svelte';
  import { BASE_PROFILE, CELL_SIZE } from '../lib/blockDimensions.js';
  import { formatBytes, indexModels, libraryUrl, matchesText, modelCode } from '../lib/catalog.js';
  import { runKitbash } from '../lib/kitbash.js';
  import {
    MAX_TOP_MM,
    MIN_TOP_MM,
    alignedBlock,
    blockPlacement,
    baseHalfSize,
    footprintHull,
    hullOverhang,
    partShape,
    plainBaseSoup,
    restingHeight,
    sizeOf
  } from '../lib/kitbashGeometry.js';
  import { createKitbashScene } from '../lib/kitbashScene.js';
  import { kept, keep } from '../lib/kitbashSession.js';
  import { saveCustomBlock } from '../lib/localApi.js';
  import { isMergeable } from '../lib/mergePicker.js';
  import { parseStl } from '../lib/stl.js';
  import Placeholder from './Placeholder.svelte';

  let { catalog, hasServer = false, onclose, onswitch, onsaved = () => {} } = $props();

  const PICKER_LIMIT = 120;
  const NUDGE_MM = 1;
  const TURN_STEP = 15;

  // What the page holds; kept for the session when the page closes (see kitbashSession.js).
  const start = kept();
  let name = $state(start?.name ?? '');
  let base = $state(start?.base ?? { kind: 'plain', cols: 1, rows: 1, top: 18.5, plug: 'cells' });
  let baseBlock = $state.raw(start?.baseBlock ?? null); // { id, label, triangles } for a catalog base
  let parts = $state(start?.parts ?? []);
  let selected = $state(null);
  let nextKey = start?.nextKey ?? 1;

  let search = $state('');
  let setCode = $state('');
  let pickMode = $state('part'); // 'part' | 'base'
  let loading = $state('');
  let message = $state('');
  let fileInput = $state(null);

  let building = $state(false);
  let phase = $state('');
  let buildError = $state('');
  let result = $state.raw(null); // { signature, url, fileName, bytes, joined, loose }
  let saveState = $state({ status: 'idle', message: '' }); // idle | saving | saved | exists | error

  let stage = $state(null);
  let view = null;

  // Raw meshes and their shapes are not reactive: they can be millions of numbers.
  const shapes = new Map(); // `${key}/${scale}/${tipX}/${tipY}` -> { shape, hull, size }

  // A part as plain data, for the worker and for keeping between visits.
  const plainPart = (p) => ({ key: p.key, label: p.label, triangles: p.triangles, scale: p.scale, tipX: p.tipX, tipY: p.tipY, turn: p.turn, x: p.x, y: p.y, z: p.z, stick: p.stick, trimBelow: p.trimBelow ?? null, blockZ: p.blockZ ?? null, purposes: p.purposes ?? [] });

  function shapeOf(part) {
    const id = `${part.key}/${part.scale}/${part.tipX}/${part.tipY}`;
    let entry = shapes.get(id);
    if (!entry) {
      for (const old of shapes.keys()) if (old.startsWith(`${part.key}/`)) shapes.delete(old);
      const shape = partShape(part.triangles, part);
      entry = { shape, hull: footprintHull(shape), size: sizeOf(shape) };
      shapes.set(id, entry);
    }
    return entry;
  }

  // The base as drawn and as the surface parts stand on.
  const baseTriangles = $derived.by(() => {
    if (base.kind === 'block' && baseBlock) return alignedBlock(baseBlock.triangles, base.turns ?? 0);
    return plainBaseSoup(base.kind === 'plain' ? base : { cols: 1, rows: 1, top: 18.5, plug: 'cells' }, BASE_PROFILE);
  });
  const baseSpec = $derived(
    base.kind === 'block' && baseBlock ? { kind: 'block' } : { kind: 'plain', cols: base.cols ?? 1, rows: base.rows ?? 1, top: base.top ?? 16, plug: base.plug ?? 'cells' }
  );

  // A part sitting on the base when "Keep on the base" is on.
  function settle(part) {
    if (!part.stick) return;
    // A catalog block stands at its grid height, like it does next to the base on a grid.
    if (part.blockZ != null && part.scale === 1 && !part.tipX && !part.tipY) {
      part.z = part.blockZ;
      return;
    }
    part.z = Math.round(restingHeight(baseSpec, baseTriangles, shapeOf(part).shape, part).z * 10) / 10;
  }

  // What is wrong with each part's place: off the edge, or not touching the base.
  const warnings = $derived(
    parts.map((part) => {
      const { hull } = shapeOf(part);
      const out = [];
      const past = hullOverhang(baseSpec, hull, part);
      if (past > 0.5) out.push(`reaches ${past.toFixed(1)} mm past the edge of the base`);
      const rest = restingHeight(baseSpec, baseTriangles, shapeOf(part).shape, part);
      if (!rest.touches || part.z > rest.z + 1.5) out.push('does not touch the base, so it would print as a loose piece');
      return out;
    })
  );

  const chosen = $derived(selected !== null ? parts[selected] : null);
  const signature = $derived(
    JSON.stringify({ base, baseBlock: baseBlock?.id ?? null, parts: parts.map(({ key, scale, tipX, tipY, turn, x, y, z }) => [key, scale, tipX, tipY, turn, x, y, z]) })
  );
  const current = $derived(result && result.signature === signature ? result : null);

  // ---- Undo ----
  // Every change of the base or the parts is a step. Changes that come quickly one after
  // another, such as a drag or a held arrow key, are one step.
  const HISTORY_LIMIT = 200;
  const BURST_MS = 500;
  const snapshot = () => ({ base: $state.snapshot(base), baseBlock, parts: parts.map(plainPart), selected });
  const historyKey = $derived(JSON.stringify([signature, parts.map((part) => part.stick)]));
  let undoStack = $state.raw([]);
  let redoStack = $state.raw([]);
  // svelte-ignore state_referenced_locally
  let settled = { key: historyKey, snap: snapshot() }; // the state before the current burst of changes
  let burst = null; // timer while changes are coming in

  function endBurst() {
    clearTimeout(burst);
    burst = null;
    settled = { key: historyKey, snap: snapshot() };
  }

  $effect(() => {
    const key = historyKey;
    untrack(() => {
      if (key === settled.key && !burst) return;
      if (!burst) {
        undoStack = [...undoStack.slice(-HISTORY_LIMIT + 1), settled.snap];
        redoStack = [];
      }
      clearTimeout(burst);
      burst = setTimeout(endBurst, BURST_MS);
    });
  });

  function restore(snap) {
    base = { ...snap.base };
    baseBlock = snap.baseBlock;
    parts = snap.parts.map((part) => ({ ...part }));
    selected = snap.selected !== null && snap.selected < parts.length ? snap.selected : parts.length ? parts.length - 1 : null;
    // The restored state is the new starting point, so the change is not recorded as a step.
    settled = { key: historyKey, snap: snapshot() };
  }

  function undo() {
    if (burst) endBurst();
    if (!undoStack.length) return;
    redoStack = [...redoStack, snapshot()];
    const snap = undoStack.at(-1);
    undoStack = undoStack.slice(0, -1);
    restore(snap);
  }

  function redo() {
    if (burst) endBurst();
    if (!redoStack.length) return;
    undoStack = [...undoStack, snapshot()];
    const snap = redoStack.at(-1);
    redoStack = redoStack.slice(0, -1);
    restore(snap);
  }

  // The picker lists every block; any can be a part, 1x1 blocks can be the base.
  const setCodes = $derived([...new Set(catalog.models.map((model) => model.set))]);
  const indexed = $derived(indexModels(catalog.models, catalog.sets));
  const matches = $derived(
    indexed
      .filter(({ model, haystack }) => (!setCode || model.set === setCode) && (pickMode === 'part' || isMergeable(model)) && matchesText(haystack, search))
      .map(({ model }) => model)
  );

  onMount(() => {
    view = createKitbashScene(stage, {
      onpick: (index) => (selected = index),
      ondrag: (index, x, y) => {
        const part = parts[index];
        if (!part) return;
        part.x = x;
        part.y = y;
        settle(part);
      }
    });
    view.setBase(baseTriangles);
    view.update(drawn(), selected);
    view.fit();
  });

  onDestroy(() => {
    clearTimeout(burst);
    keep({ name, base: $state.snapshot(base), baseBlock, parts: parts.map(plainPart), nextKey });
    if (result) URL.revokeObjectURL(result.url);
    view?.destroy();
  });

  function drawn() {
    return parts.map((part, index) => ({ ...part, shape: shapeOf(part).shape, warn: warnings[index]?.length > 0 }));
  }

  $effect(() => {
    view?.setBase(baseTriangles);
  });
  $effect(() => {
    view?.update(drawn(), selected);
  });

  // Adds a part from a triangle soup, sized to fit the base when it is too big or tiny, and set on it.
  // `place` is a catalog block's grid placement (see blockPlacement): it then keeps its size.
  function addPart(label, triangles, place = null) {
    const part = { key: nextKey++, label, triangles, scale: 1, tipX: 0, tipY: 0, turn: 0, x: 0, y: 0, z: 0, stick: true, trimBelow: null, blockZ: null };
    if (place) {
      Object.assign(part, { x: place.x, y: place.y, z: place.z, blockZ: place.z, trimBelow: place.trimBelow });
      parts.push(part);
      selected = parts.length - 1;
      message = `Added ${label} at its height on the grid. Its own plug is cut off, since the base has one.`;
      return;
    }
    const { size } = shapeOf(part);
    const half = baseHalfSize(baseSpec);
    const room = Math.min(half.x, half.y) * 2;
    const widest = Math.max(size.x, size.y);
    let note = '';
    if (widest > room * 1.25 || widest < 2) {
      part.scale = Math.round((room / widest) * 1000) / 1000;
      note = ` It was ${widest.toFixed(1)} mm across, so it was sized to fit the base; change "Size" if that is wrong.`;
    }
    parts.push(part);
    settle(parts[parts.length - 1]);
    selected = parts.length - 1;
    message = `Added ${label}.${note}`;
  }

  async function addFiles(event) {
    const files = [...event.currentTarget.files];
    event.currentTarget.value = '';
    for (const file of files) {
      loading = `Reading ${file.name}`;
      try {
        const triangles = parseStl(await file.arrayBuffer());
        if (triangles.length === 0) throw new Error('it has no triangles');
        addPart(file.name.replace(/\.stl$/i, ''), triangles);
      } catch (error) {
        message = `${file.name} could not be read: ${error.message}. Only STL files can be added.`;
      }
    }
    loading = '';
  }

  async function pick(model) {
    loading = `Loading ${modelCode(model)} ${model.name}`;
    try {
      const response = await fetch(libraryUrl(model.file));
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const triangles = parseStl(await response.arrayBuffer());
      const label = `${modelCode(model)} ${model.name}`.trim();
      if (pickMode === 'base') {
        alignedBlock(triangles); // throws when it is not a 1x1 block
        baseBlock = { id: model.id, label, triangles, purposes: model.purposes ?? [] };
        base = { kind: 'block', turns: 0 };
        for (const part of parts) settle(part);
        message = `${label} is the base.`;
        view?.fit();
      } else {
        addPart(label, triangles, blockPlacement(triangles));
        parts[parts.length - 1].purposes = model.purposes ?? [];
      }
    } catch (error) {
      message = `${model.name} could not be used: ${error.message}.`;
    }
    loading = '';
  }

  function usePlainBase() {
    base = { kind: 'plain', cols: 1, rows: 1, top: 18.5, plug: 'cells' };
    for (const part of parts) settle(part);
  }

  function setPlain(key, value, min, max) {
    const number = Number(value);
    if (!Number.isFinite(number)) return;
    base[key] = Math.min(max, Math.max(min, key === 'top' ? Math.round(number * 10) / 10 : Math.round(number)));
    for (const part of parts) settle(part);
  }

  function turnBase() {
    base.turns = ((base.turns ?? 0) + 1) % 4;
    for (const part of parts) settle(part);
  }

  function setField(key, value) {
    if (!chosen) return;
    const number = Number(value);
    if (!Number.isFinite(number)) return;
    if (key === 'scale') chosen.scale = Math.max(0.01, Math.round((number / 100) * 1000) / 1000);
    else if (key === 'turn') chosen.turn = ((Math.round(number) % 360) + 360) % 360;
    else chosen[key] = Math.round(number * 10) / 10;
    if (key === 'z') chosen.stick = false;
    else settle(chosen);
  }

  function tip(axis) {
    if (!chosen) return;
    chosen[axis] = (chosen[axis] + 1) % 4;
    settle(chosen);
  }

  function fitToBase() {
    if (!chosen) return;
    const flat = sizeOf(partShape(chosen.triangles, { scale: 1, tipX: chosen.tipX, tipY: chosen.tipY }));
    const half = baseHalfSize(baseSpec);
    // As big as fits on the top of the base, the full width of its squares.
    chosen.scale = Math.round(Math.min((half.x * 2) / flat.x, (half.y * 2) / flat.y) * 1000) / 1000;
    settle(chosen);
  }

  // Moves the selected part to the middle of the base, and stands it on the base when it keeps to it.
  function center() {
    if (!chosen) return;
    // A catalog block is centred on its plug, other parts on their outline.
    const place = chosen.blockZ != null && !chosen.tipX && !chosen.tipY && chosen.scale === 1 ? blockPlacement(chosen.triangles) : null;
    const a = (chosen.turn * Math.PI) / 180;
    chosen.x = place ? Math.round((place.x * Math.cos(a) - place.y * Math.sin(a)) * 100) / 100 : 0;
    chosen.y = place ? Math.round((place.x * Math.sin(a) + place.y * Math.cos(a)) * 100) / 100 : 0;
    settle(chosen);
  }

  function setOnBase() {
    if (!chosen) return;
    chosen.stick = true;
    settle(chosen);
  }

  function duplicate() {
    if (!chosen) return;
    const copy = { ...chosen, key: nextKey++, triangles: chosen.triangles, x: chosen.x + 5, y: chosen.y + 5 };
    parts.push(copy);
    selected = parts.length - 1;
    settle(parts[selected]);
  }

  function remove() {
    if (selected === null) return;
    parts.splice(selected, 1);
    selected = parts.length ? Math.min(selected, parts.length - 1) : null;
  }

  function onkeydown(event) {
    if (event.target.closest?.('input, textarea, select')) {
      if (event.key === 'Escape') event.target.blur();
      return;
    }
    if (event.key === 'Escape') return onclose();
    const key = event.key.toLowerCase();
    if ((event.ctrlKey || event.metaKey) && (key === 'z' || key === 'y')) {
      event.preventDefault();
      if (key === 'y' || event.shiftKey) redo();
      else undo();
      return;
    }
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (!chosen) return;
    const step = event.shiftKey ? NUDGE_MM * 5 : NUDGE_MM;
    const moves = { ArrowLeft: ['x', -step], ArrowRight: ['x', step], ArrowUp: ['y', step], ArrowDown: ['y', -step], PageUp: ['z', step], PageDown: ['z', -step] };
    if (moves[event.key]) {
      const [key, delta] = moves[event.key];
      setField(key, chosen[key] + delta);
    } else if (event.key === 'q' || event.key === 'Q') setField('turn', chosen.turn + TURN_STEP);
    else if (event.key === 'e' || event.key === 'E') setField('turn', chosen.turn - TURN_STEP);
    else if (event.key === 'c' || event.key === 'C') center();
    else if (event.key === 'Delete' || event.key === 'Backspace') remove();
    else return;
    event.preventDefault();
  }

  // Without a typed name, the block is named after what it is made of, such as
  // "UD-001 Wall + Barrel" (catalog codes are dropped from parts after the first).
  const autoName = $derived.by(() => {
    const labels = [...(base.kind === 'block' && baseBlock ? [baseBlock.label] : []), ...parts.map((part) => part.label)];
    if (labels.length === 0) return 'Kitbash';
    const shown = labels.map((label, i) => (i === 0 ? label : label.replace(/^[A-Z0-9]+-[\w.]+ /, '')));
    let out = shown[0];
    for (let i = 1; i < shown.length; i++) {
      const next = `${out} + ${shown[i]}`;
      if (next.length > 70) return `${out} + ${shown.length - i} more`;
      out = next;
    }
    return out;
  });
  const fileBase = $derived((name.trim() || autoName).replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim() || 'Kitbash');

  async function build() {
    building = true;
    buildError = '';
    saveState = { status: 'idle', message: '' };
    const builtFor = signature;
    try {
      const plainBase = base.kind === 'block' && baseBlock ? { kind: 'block', turns: base.turns ?? 0, triangles: baseBlock.triangles } : baseSpec;
      const out = await runKitbash(plainBase, parts.map(plainPart), fileBase, (label) => (phase = label));
      if (result) URL.revokeObjectURL(result.url);
      result = {
        signature: builtFor,
        stl: out.stl,
        url: URL.createObjectURL(new Blob([out.stl], { type: 'model/stl' })),
        fileName: `${fileBase}.stl`,
        bytes: out.stl.byteLength,
        joined: out.joined,
        loose: out.loose
      };
    } catch (error) {
      buildError = `The block could not be built: ${error.message}`;
    } finally {
      building = false;
    }
  }

  // The block's categories: those of the catalog blocks it is made of (STL files from
  // this computer have none). Grids, bases and "other" say nothing about the result.
  const categories = $derived([
    ...new Set([...(base.kind === 'block' && baseBlock ? baseBlock.purposes ?? [] : []), ...parts.flatMap((part) => part.purposes ?? [])].filter((id) => !['other', 'grid', 'base'].includes(id)))
  ]);

  async function save(replace = false) {
    if (!current) return;
    saveState = { status: 'saving', message: '' };
    const answer = await saveCustomBlock(fileBase, current.stl, replace, categories);
    if (answer.ok) {
      saveState = { status: 'saved', message: `Saved as ${answer.path}. The library is updating; the block will be in the catalog under Custom Blocks.` };
      onsaved();
    } else if (answer.exists) {
      saveState = { status: 'exists', message: answer.message };
    } else {
      saveState = { status: 'error', message: answer.message };
    }
  }
</script>

<svelte:window {onkeydown} />

<div class="overlay" role="presentation" onclick={(event) => event.target === event.currentTarget && onclose()}>
  <div class="merge-dialog kitbash-dialog" role="dialog" aria-modal="true" aria-labelledby="kitbash-title">
    <section class="merge-picker" aria-label="Parts and bases">
      <h3>Add parts</h3>
      <button class="button wide kitbash-add" type="button" onclick={() => fileInput.click()}>Add STL files…</button>
      <p class="muted small">From this computer, from any creator. Or add blocks from the catalog below.</p>
      <input class="visually-hidden" type="file" accept=".stl,model/stl" multiple bind:this={fileInput} onchange={addFiles} />
      <div class="merge-source" role="radiogroup" aria-label="What a click on a block does">
        <label class={{ chosen: pickMode === 'part' }}>
          <input type="radio" name="kitbash-pick" value="part" bind:group={pickMode} />
          Add as a part
        </label>
        <label class={{ chosen: pickMode === 'base' }}>
          <input type="radio" name="kitbash-pick" value="base" bind:group={pickMode} />
          Use as the base
        </label>
      </div>
      <input class="merge-search" type="search" placeholder="Search name or code" bind:value={search} aria-label="Search blocks" />
      <select class="merge-select" bind:value={setCode} aria-label="Set">
        <option value="">All sets</option>
        {#each setCodes as code (code)}
          <option value={code}>{catalog.sets.find((set) => set.code === code)?.name ?? code}</option>
        {/each}
      </select>
      <p class="muted small">
        {pickMode === 'base' ? '1x1 blocks only. ' : ''}{matches.length > PICKER_LIMIT ? `First ${PICKER_LIMIT} of ${matches.length}. Search to narrow the list.` : `${matches.length} blocks`}
      </p>
      <ul class="merge-picks">
        {#each matches.slice(0, PICKER_LIMIT) as model (model.id)}
          <li>
            <button type="button" class="merge-pick" onclick={() => pick(model)} disabled={!!loading}>
              {#if model.picture}
                <img src={libraryUrl(model.picture)} alt="" loading="lazy" decoding="async" />
              {:else}
                <Placeholder {model} />
              {/if}
              <span class="set-tag" data-set={model.set}>{modelCode(model)}</span>
              <span class="merge-pick-name">{model.name}</span>
            </button>
          </li>
        {/each}
      </ul>
    </section>

    <section class="merge-editor">
      <div class="mode-tabs" role="tablist" aria-label="Tool">
        <button type="button" role="tab" aria-selected="true" class="chosen">Kitbash</button>
        <button type="button" role="tab" aria-selected="false" onclick={() => onswitch('merge')}>Merge blocks</button>
      </div>
      <h2 id="kitbash-title" class="visually-hidden">Kitbash</h2>
      <p class="muted">Set STL parts on a base and join them into one block to print.</p>


      <fieldset class="merge-base">
        <legend>Base</legend>
        <label class="generator-check">
          <input type="radio" name="kitbash-base" checked={base.kind === 'plain'} onchange={usePlainBase} />
          <span>A plain base with the standard plug</span>
        </label>
        {#if base.kind === 'plain'}
          <div class="kitbash-row">
            <label class="generator-field">
              <span>Squares across</span>
              <input type="number" min="1" max="3" value={base.cols} onchange={(e) => setPlain('cols', e.currentTarget.value, 1, 3)} />
            </label>
            <label class="generator-field">
              <span>Squares deep</span>
              <input type="number" min="1" max="3" value={base.rows} onchange={(e) => setPlain('rows', e.currentTarget.value, 1, 3)} />
            </label>
            <label class="generator-field">
              <span>Top height <span class="hint">mm</span></span>
              <input type="number" min={MIN_TOP_MM} max={MAX_TOP_MM} step="0.5" value={base.top} onchange={(e) => setPlain('top', e.currentTarget.value, MIN_TOP_MM, MAX_TOP_MM)} />
            </label>
          </div>
          {#if base.cols * base.rows > 1}
            <div class="kitbash-plug" role="radiogroup" aria-label="Plug">
              <label class="generator-check">
                <input type="radio" name="kitbash-plug" value="cells" bind:group={base.plug} />
                <span>A 1x1 plug under each square, to fit the 1x1 holes of the classic grid</span>
              </label>
              <label class="generator-check">
                <input type="radio" name="kitbash-plug" value="xl" bind:group={base.plug} />
                <span>One plug under the whole base, for the XL grid</span>
              </label>
            </div>
          {:else}
            <p class="muted small">A 1x1 base has the same plug as a 1x1 block, so it fits the 1x1 holes of the classic grid and the XL grid.</p>
          {/if}
        {/if}
        <label class="generator-check">
          <input type="radio" name="kitbash-base" checked={base.kind === 'block'} disabled={!baseBlock} onchange={() => (base = { kind: 'block', turns: 0 })} />
          <span>
            {#if baseBlock}A block from the catalog: <strong>{baseBlock.label}</strong>{:else}A 1x1 block from the catalog: choose "Use as the base", then click a block{/if}
          </span>
        </label>
        {#if base.kind === 'block' && baseBlock}
          <button class="button ghost small" type="button" onclick={turnBase}>Turn the base 90°</button>
        {/if}
      </fieldset>

      <h3>Parts</h3>
      {#if parts.length === 0}
        <p class="muted small">Add STL files from this computer, or click a block in the list to add it as a part.</p>
      {:else}
        <ul class="kitbash-parts">
          {#each parts as part, index (part.key)}
            <li>
              <button type="button" class={{ chosen: index === selected, warn: warnings[index]?.length }} onclick={() => (selected = index)}>
                {part.label}
              </button>
            </li>
          {/each}
        </ul>
      {/if}

      {#if chosen}
        {@const size = shapeOf(chosen).size}
        <div class="kitbash-part">
          <p class="small"><strong>{chosen.label}</strong> <span class="muted">{size.x.toFixed(1)} × {size.y.toFixed(1)} × {size.z.toFixed(1)} mm</span></p>
          <div class="kitbash-row">
            <label class="generator-field">
              <span>Size <span class="hint">%</span></span>
              <input type="number" min="1" step="5" value={Math.round(chosen.scale * 1000) / 10} onchange={(e) => setField('scale', e.currentTarget.value)} />
            </label>
            <label class="generator-field">
              <span>Turn <span class="hint">° (Q / E)</span></span>
              <input type="number" step="15" value={chosen.turn} onchange={(e) => setField('turn', e.currentTarget.value)} />
            </label>
          </div>
          <div class="kitbash-row">
            <label class="generator-field">
              <span>Left / right <span class="hint">mm</span></span>
              <input type="number" step="1" value={chosen.x} onchange={(e) => setField('x', e.currentTarget.value)} />
            </label>
            <label class="generator-field">
              <span>Back / front <span class="hint">mm</span></span>
              <input type="number" step="1" value={chosen.y} onchange={(e) => setField('y', e.currentTarget.value)} />
            </label>
            <label class="generator-field">
              <span>Height <span class="hint">mm</span></span>
              <input type="number" step="0.5" value={chosen.z} onchange={(e) => setField('z', e.currentTarget.value)} />
            </label>
          </div>
          <label class="generator-check">
            <input type="checkbox" checked={chosen.stick} onchange={(e) => (e.currentTarget.checked ? setOnBase() : (chosen.stick = false))} />
            <span>Keep it standing on the base as it moves</span>
          </label>
          <div class="merge-actions">
            <button class="button ghost small" type="button" onclick={center} title="Move it to the middle of the base (C)">Center</button>
            <button class="button ghost small" type="button" onclick={fitToBase}>Fit to the base</button>
            <button class="button ghost small" type="button" onclick={() => tip('tipX')} title="For models saved lying down">Tip forward</button>
            <button class="button ghost small" type="button" onclick={() => tip('tipY')} title="For models saved lying down">Tip sideways</button>
            <button class="button ghost small" type="button" onclick={duplicate}>Duplicate</button>
            <button class="button ghost small" type="button" onclick={remove}>Remove</button>
          </div>
          {#each warnings[selected] ?? [] as warning (warning)}
            <p class="merge-error error small">This part {warning}.</p>
          {/each}
        </div>
      {/if}
      <p class="muted small">
        Drag a part in the view to move it. Arrow keys move the selected part 1 mm (Shift: 5 mm), Page Up and Page Down raise and lower it, Q and E turn it,
        C centers it, Delete removes it. Ctrl+Z undoes, Ctrl+Shift+Z or Ctrl+Y redoes. Drag empty space to turn the view.
      </p>
      {#if loading}<p class="muted small">{loading}…</p>{/if}
      {#if message}<p class="small">{message}</p>{/if}
      {#if buildError}<p class="merge-error error" role="alert">{buildError}</p>{/if}
    </section>

    <section class="merge-result">
      <button class="close" type="button" onclick={onclose} aria-label="Close">×</button>
      <div class="viewer-stage merge-stage">
        <div class="viewer-canvas kitbash-canvas" bind:this={stage}></div>
        {#if building}
          <div class="viewer-status"><p>{phase}…</p></div>
        {/if}
      </div>
      <div class="merge-result-info">
        <div class="merge-actions">
          <button class="button ghost small" type="button" onclick={undo} disabled={!undoStack.length} title="Undo (Ctrl+Z)">Undo</button>
          <button class="button ghost small" type="button" onclick={redo} disabled={!redoStack.length} title="Redo (Ctrl+Shift+Z or Ctrl+Y)">Redo</button>
          <button class="button ghost small" type="button" onclick={() => view?.fit()}>Fit the view</button>
        </div>
        <label class="generator-field">
          <span>Name <span class="hint">for the file and the catalog</span></span>
          <input type="text" bind:value={name} placeholder={autoName} maxlength="100" oninput={() => saveState.status !== 'saving' && (saveState = { status: 'idle', message: '' })} />
        </label>
        <button class={['button wide', { ghost: current }]} type="button" onclick={build} disabled={building || parts.length === 0}>
          {building ? 'Building…' : 'Build the block'}
        </button>
        {#if current}
          <dl class="facts">
            <dt>File</dt>
            <dd class="file-name">{fileBase}.stl · {formatBytes(current.bytes)}</dd>
          </dl>
          {#if current.loose.length > 0}
            <p class="muted small">
              {current.loose.join(', ')}
              {current.loose.length === 1 ? 'is' : 'are'} not a closed solid (the file has holes or loose faces), so
              {current.loose.length === 1 ? 'it was' : 'they were'} added as {current.loose.length === 1 ? 'it is' : 'they are'} instead of joined. Slicers
              usually print that fine; check the block in your slicer.
            </p>
          {/if}
          <a class="button wide" href={current.url} download={`${fileBase}.stl`}>Download the block</a>
          {#if hasServer}
            <button class="button ghost wide" type="button" onclick={() => save(false)} disabled={saveState.status === 'saving' || saveState.status === 'saved'}>
              {saveState.status === 'saving' ? 'Saving…' : 'Save to Custom Blocks'}
            </button>
            {#if saveState.status === 'exists'}
              <p class="small">{saveState.message}</p>
              <button class="button ghost small" type="button" onclick={() => save(true)}>Replace it</button>
            {:else if saveState.message}
              <p class={['small', { error: saveState.status === 'error' }]}>{saveState.message}</p>
            {/if}
          {/if}
        {:else if parts.length > 0 && result}
          <p class="muted small">Something changed since the last build. Build again to download it.</p>
        {/if}
        <p class="muted small">The block is made in your browser. Big or detailed parts take longer.</p>
      </div>
    </section>
  </div>
</div>
