<script>
  // Makes print plates from a layout's build list: pick a printer and the
  // blocks to print, and the server packs them onto plates and writes a
  // project 3MF and a plate list to Builds/<title>/ (see tools/plates.js).
  import { onMount } from 'svelte';
  import { libraryUrl, modelCode } from '../lib/catalog.js';
  import { makePlates, plateOptions, revealBuild, setSlicerProfiles } from '../lib/localApi.js';
  import FolderPicker from './FolderPicker.svelte';

  // `list` is the build list: [{ version, count }].
  let { title, list, onclose } = $props();

  // 3x3 grids are printed once and reused, so they start left out.
  const startsLeftOut = (version) => /grid\s*3\s*x\s*3/i.test(version.name ?? '');

  let options = $state(null); // { margin, printers } from the server
  let printer = $state(localStorage.getItem('blockwright.platePrinter') ?? 'a1');
  // svelte-ignore state_referenced_locally
  let chosen = $state(Object.fromEntries(list.map(({ version }) => [version.id, !startsLeftOut(version)])));
  let status = $state('idle'); // 'idle' | 'working' | 'done' | 'error'
  let errorText = $state('');
  let result = $state(null);
  let started = 0;
  let elapsed = $state(0);

  const picked = $derived(list.filter(({ version }) => chosen[version.id]));
  const pickedCount = $derived(picked.reduce((sum, entry) => sum + entry.count, 0));

  onMount(() => {
    document.body.classList.add('no-scroll');
    plateOptions().then((answer) => {
      options = answer;
      if (answer && !answer.printers.some((entry) => entry.id === printer)) printer = answer.printers[0]?.id;
    });
    const onkey = (event) => event.key === 'Escape' && status !== 'working' && onclose();
    window.addEventListener('keydown', onkey);
    return () => {
      window.removeEventListener('keydown', onkey);
      document.body.classList.remove('no-scroll');
    };
  });

  function setAll(value) {
    for (const { version } of list) chosen[version.id] = value;
  }

  async function make() {
    localStorage.setItem('blockwright.platePrinter', printer);
    status = 'working';
    errorText = '';
    started = Date.now();
    elapsed = 0;
    const timer = setInterval(() => (elapsed = Math.round((Date.now() - started) / 1000)), 1000);
    const blocks = picked.map(({ version, count }) => ({ id: version.id, qty: count }));
    const skipped = list.filter(({ version }) => !chosen[version.id]).map(({ version, count }) => ({ id: version.id, qty: count }));
    const answer = await makePlates(title, printer, blocks, skipped);
    clearInterval(timer);
    if (answer.ok) {
      result = answer;
      status = 'done';
    } else {
      errorText = answer.message;
      status = 'error';
    }
  }

  const current = $derived(options?.printers.find((entry) => entry.id === printer) ?? null);
  const slicerName = $derived(current?.slicer ?? 'the slicer');

  // Choosing the folder of the slicer's profiles when they were not found.
  let picking = $state(false);
  let folderError = $state('');
  async function useFolder(path) {
    picking = false;
    folderError = '';
    const answer = await setSlicerProfiles(current.slicerId, path);
    if (answer.ok) options = answer.body;
    else folderError = answer.message;
  }
  const pickStart = () => current?.lookIn ?? '';
</script>

<div class="overlay plates-overlay" role="presentation" onclick={(event) => event.target === event.currentTarget && status !== 'working' && onclose()}>
  <div class="plates-dialog" role="dialog" aria-modal="true" aria-labelledby="plates-title">
    <header class="plates-head">
      <h2 id="plates-title">Print plates</h2>
      <button class="close" type="button" onclick={onclose} disabled={status === 'working'} aria-label="Close">×</button>
    </header>

    {#if !options}
      <p class="muted">Print plates need the catalog server (<code>npm start</code>).</p>
    {:else if status === 'done'}
      <p>Made <strong>{result.plates.length} plate{result.plates.length === 1 ? '' : 's'}</strong> with {result.plates.reduce((sum, plate) => sum + plate.count, 0)} blocks, every one {options.margin} mm or more from the plate edge.</p>
      <p class="muted small">{result.folder}/{result.file}<br />{result.folder}/{result.list}</p>
      <ol class="plates-result">
        {#each result.plates as plate, i (i)}
          <li><strong>Plate {i + 1}</strong> <span class="muted">({plate.count})</span> {plate.blocks.map((block) => `${block.code} ×${block.qty}`).join(', ')}</li>
        {/each}
      </ol>
      <div class="plates-actions">
        <button class="button" type="button" onclick={() => revealBuild(`${result.folder.replace(/^Builds\//, '')}/${result.file}`)}>Show in folder</button>
        <button class="button ghost" type="button" onclick={onclose}>Done</button>
      </div>
    {:else}
      <div class="plates-printer" role="radiogroup" aria-label="Printer">
        {#each options.printers as entry (entry.id)}
          <label class:active={printer === entry.id}>
            <input type="radio" name="plate-printer" value={entry.id} bind:group={printer} disabled={status === 'working'} />
            <span><strong>{entry.label}</strong> <span class="muted small">{entry.slicer}</span></span>
          </label>
        {/each}
      </div>

      {#if current && !current.profiles}
        <div class="plates-slicer warning small">
          <p>{current.problem}</p>
          <p class="muted">The folder is called "{current.vendor}". It is in system/ in {current.slicer}'s settings folder, or in profiles/ where {current.slicer} is installed.</p>
          <p>
            <button class="small-button" type="button" onclick={() => (picking = true)}>Choose folder…</button>
            {#if current.chosen}<button class="link" type="button" onclick={() => useFolder(null)}>Look in the usual places again</button>{/if}
          </p>
          {#if folderError}<p class="error">{folderError}</p>{/if}
        </div>
      {:else if current?.chosen}
        <p class="muted small">{current.slicer} profiles: {current.profiles} <button class="link" type="button" onclick={() => useFolder(null)}>Look in the usual places</button></p>
      {/if}

      <div class="section-head">
        <h3>Blocks <span class="hint">{pickedCount} to print</span></h3>
        <span>
          <button class="link" type="button" onclick={() => setAll(true)} disabled={status === 'working'}>All</button>
          ·
          <button class="link" type="button" onclick={() => setAll(false)} disabled={status === 'working'}>None</button>
        </span>
      </div>
      <ul class="plates-blocks">
        {#each list as { version, count } (version.id)}
          <li>
            <label class:left-out={!chosen[version.id]}>
              <input type="checkbox" bind:checked={chosen[version.id]} disabled={status === 'working'} />
              {#if version.picture}<img src={libraryUrl(version.picture)} alt="" loading="lazy" />{:else}<span class="le-thumb-empty"></span>{/if}
              <span class="plates-name"><strong>{modelCode(version) || version.set}</strong> {version.name}</span>
              <span class="count">×{count}</span>
            </label>
          </li>
        {/each}
      </ul>

      {#if status === 'error'}<p class="error small">{errorText}</p>{/if}
      <p class="muted small">Blocks keep {options.margin} mm from the plate edge. The 3MF and a plate list go to Builds/ in the STL folder; open the 3MF in {slicerName}.</p>
      <div class="plates-actions">
        <button class="button" type="button" onclick={make} disabled={status === 'working' || pickedCount === 0 || !current?.profiles}>
          {status === 'working' ? `Making plates… ${elapsed} s` : 'Make plates'}
        </button>
        {#if status === 'working'}<span class="muted small">Reading the STLs takes a minute or two for a big map.</span>{/if}
      </div>
    {/if}
  </div>
</div>

{#if picking}
  <FolderPicker title={`Choose the "${current.vendor}" folder of ${current.slicer}'s profiles`} start={pickStart()} showHidden onpick={useFolder} onclose={() => (picking = false)} />
{/if}
