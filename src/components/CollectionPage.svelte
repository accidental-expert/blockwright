<script>
  // The collection page: how far along each set is (blocks printed and
  // painted), export and import (CSV and dungeonblocksbuilder.com's file), and stored entries that no longer match a
  // block. The counts themselves are changed in the block viewer, the map
  // builder and after making print plates (see lib/collection.js).
  import { builderCollection, collectionCsv, importCollectionFile, setProgress } from '../lib/collection.js';
  import { codeIndex } from '../lib/layout.js';

  // `collection` is the store (lib/collection.svelte.js); `owned` its resolved { byId, orphans }.
  // `onshow(filters)` closes the page and shows the catalog with those filters.
  let { catalog, collection, owned, versionsById, onclose, onshow } = $props();

  const setNames = $derived(new Map([...catalog.sets, ...(catalog.alternateSets ?? [])].map((set) => [set.code, set.name])));
  const rows = $derived(setProgress(catalog.models, catalog.sets, owned.byId));
  const totals = $derived(
    rows.reduce(
      (sum, row) => ({ kinds: sum.kinds + row.kinds, printedKinds: sum.printedKinds + row.printedKinds, paintedKinds: sum.paintedKinds + row.paintedKinds, printed: sum.printed + row.printed, painted: sum.painted + row.painted }),
      { kinds: 0, printedKinds: 0, paintedKinds: 0, printed: 0, painted: 0 }
    )
  );
  // Hides the sets with nothing printed.
  let onlyStarted = $state(false);
  const shownRows = $derived(onlyStarted ? rows.filter((row) => row.printedKinds > 0) : rows);

  const percent = (part, whole) => (whole ? Math.round((part / whole) * 100) : 0);

  let message = $state('');
  let messageIsError = $state(false);
  function say(text, isError = false) {
    message = text;
    messageIsError = isError;
  }

  function saveFile(text, type, extension) {
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([text], { type }));
    link.download = `Blockwright collection ${new Date().toISOString().slice(0, 10)}.${extension}`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 10000);
  }

  // With painted blocks, asks whether the collection on the site is advanced: only then does
  // the site show them. Without any, the file is the same either way and is saved at once.
  let choosingExport = $state(false);
  let siteAdvanced = $state(false);

  function startExportForBuilder() {
    pendingImport = null;
    message = '';
    if (totals.painted > 0) choosingExport = true;
    else exportForBuilder(false);
  }

  function exportForBuilder(advanced) {
    choosingExport = false;
    const { data, left } = builderCollection(owned.byId, versionsById, codeIndex(catalog), { advanced });
    saveFile(`${JSON.stringify(data, null, 2)}\n`, 'application/json', 'json');
    say(
      `Saved ${data.entries.length.toLocaleString()} blocks for dungeonblocksbuilder.com.${left ? ` ${left.toLocaleString()} without a code there, such as custom blocks, were left out.` : ''} Import it on the site's collection page.`
    );
  }

  function exportCsv() {
    saveFile(collectionCsv(owned.byId, versionsById, setNames), 'text/csv', 'csv');
    say(`Saved ${owned.byId.size.toLocaleString()} blocks to a CSV file.`);
  }

  // An import waits here for the owner to choose "add" or "replace": { fileName, changes, unmatched }.
  let pendingImport = $state(null);
  let fileInput = $state(null);
  let importing = $state(false);

  async function readFile(event) {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = '';
    if (!file) return;
    if (file.size > 3 * 1024 * 1024) return say('That file is too big for a collection (over 3 MB).', true);
    const result = importCollectionFile(await file.text(), versionsById, codeIndex(catalog));
    if (result.problem) return say(`${file.name}: ${result.problem}`, true);
    if (!result.changes.length) return say(`${file.name}: nothing in it matched a block in the catalog.`, true);
    message = '';
    choosingExport = false;
    pendingImport = { fileName: file.name, ...result };
  }

  async function applyImport(mode) {
    const { changes } = pendingImport;
    importing = true;
    const entries =
      mode === 'add'
        ? changes.map(({ id, printed, painted }) => {
            const now = owned.byId.get(id) ?? { printed: 0, painted: 0 };
            return { id, printed: now.printed + printed, painted: now.painted + painted };
          })
        : changes;
    const answer = await collection.setMany(entries, owned.byId, mode === 'replace');
    importing = false;
    if (answer.ok) {
      say(`${mode === 'replace' ? 'Replaced the collection with' : 'Added'} ${changes.length.toLocaleString()} blocks from ${pendingImport.fileName}.`);
      pendingImport = null;
    } else say(answer.message, true);
  }

  function onkeydown(event) {
    if (event.key !== 'Escape') return;
    if (pendingImport && !importing) pendingImport = null;
    else if (choosingExport) choosingExport = false;
    else if (!pendingImport) onclose();
  }
</script>

<svelte:window {onkeydown} />

<div class="layout-editor collection-page" role="dialog" aria-modal="true" aria-label="My collection">
  <header class="le-bar">
    <h2 class="review-title">My collection</h2>
    <span class="muted small le-path">
      {totals.printedKinds.toLocaleString()} of {totals.kinds.toLocaleString()} blocks printed · {totals.printed.toLocaleString()} prints, {totals.painted.toLocaleString()} painted
    </span>
    <div class="le-bar-actions">
      <button class="button ghost" type="button" onclick={exportCsv} disabled={owned.byId.size === 0} title="Save the counts as a CSV file, for a spreadsheet or a backup">Export CSV</button>
      <button class="button ghost" type="button" onclick={startExportForBuilder} disabled={owned.byId.size === 0} title="Save the counts as a collection file that dungeonblocksbuilder.com can import">Export for builder site…</button>
      <button class="button ghost" type="button" onclick={() => fileInput.click()} title="Read counts from a collection saved from dungeonblocksbuilder.com (JSON), or from a CSV file with a code (or id) column and printed and/or painted columns">Import…</button>
      <input class="visually-hidden" type="file" accept=".json,.csv,.tsv,.txt,application/json,text/csv" bind:this={fileInput} onchange={readFile} />
      <button class="button ghost" type="button" onclick={onclose}>Close</button>
    </div>
  </header>

  <main class="collection-body">
    {#if message}<p class="small" class:error={messageIsError} role="status">{message}</p>{/if}

    {#if choosingExport}
      <section class="collection-import" aria-label="Export for the builder site">
        <h3>Export for dungeonblocksbuilder.com</h3>
        <label class="le-check"><input type="checkbox" bind:checked={siteAdvanced} /> My collection on the site is set to Advanced (keeps painted blocks separate)</label>
        <p class="muted small">
          {#if siteAdvanced}
            The site counts a painted block only as painted, so its Printed number will be lower than here.
          {:else}
            Every print is saved as printed, painted or not, so the totals on the site match the ones here.
          {/if}
        </p>
        <div class="collection-import-actions">
          <button class="button" type="button" onclick={() => exportForBuilder(siteAdvanced)}>Save</button>
          <button class="link" type="button" onclick={() => (choosingExport = false)}>Cancel</button>
        </div>
        <p class="muted small">Importing the file replaces the whole collection on the site, planned counts included.</p>
      </section>
    {/if}

    {#if pendingImport}
      <section class="collection-import" aria-label="Import">
        <h3>Import {pendingImport.fileName}</h3>
        <p>
          {pendingImport.changes.length.toLocaleString()} blocks matched the catalog
          ({pendingImport.changes.reduce((sum, change) => sum + change.printed, 0).toLocaleString()} printed,
          {pendingImport.changes.reduce((sum, change) => sum + change.painted, 0).toLocaleString()} painted).
        </p>
        {#if pendingImport.planned}<p class="muted small">{pendingImport.planned.toLocaleString()} planned blocks are left out: Blockwright counts only what is printed.</p>{/if}
        {#if pendingImport.unmatched.length}
          <details>
            <summary class="error small">{pendingImport.unmatched.length.toLocaleString()} rows matched no block and will be left out</summary>
            <ul class="collection-unmatched small">
              {#each pendingImport.unmatched.slice(0, 200) as row, index (index)}<li>{row}</li>{/each}
              {#if pendingImport.unmatched.length > 200}<li class="muted">…and {pendingImport.unmatched.length - 200} more</li>{/if}
            </ul>
          </details>
        {/if}
        <div class="collection-import-actions">
          <button class="button" type="button" disabled={importing} onclick={() => applyImport('add')} title="Add these counts to the ones you have">Add to my counts</button>
          <button class="button ghost" type="button" disabled={importing} onclick={() => applyImport('set')} title="Use the file's counts for these blocks; other blocks keep theirs">Set these blocks</button>
          <button class="button ghost danger" type="button" disabled={importing} onclick={() => applyImport('replace')} title="Forget every count and keep only the file's">Replace my whole collection</button>
          <button class="link" type="button" disabled={importing} onclick={() => (pendingImport = null)}>Cancel</button>
        </div>
        {#if owned.byId.size}<p class="muted small">Tip: Export CSV first for a backup of what you have now.</p>{/if}
      </section>
    {/if}

    <div class="collection-head">
      <h3>Sets</h3>
      <label class="le-check"><input type="checkbox" bind:checked={onlyStarted} /> Only sets I have started</label>
    </div>
    <table class="collection-table">
      <thead>
        <tr>
          <th scope="col">Set</th>
          <th scope="col">Blocks printed</th>
          <th scope="col">Blocks all painted</th>
          <th scope="col" class="num">Prints</th>
          <th scope="col" class="num">Painted</th>
          <th scope="col"><span class="visually-hidden">Show in the catalog</span></th>
        </tr>
      </thead>
      <tbody>
        {#each shownRows as row (row.code)}
          <tr>
            <th scope="row"><span class="review-set-name" data-set={row.code}>{row.code}</span> {row.name}</th>
            <td>
              <div class="collection-bar owned-unpainted" title={`${row.printedKinds} of ${row.kinds} blocks have at least one print`}>
                <span style:width={`${percent(row.printedKinds, row.kinds)}%`}></span>
              </div>
              <span class="small">{row.printedKinds} / {row.kinds}</span>
            </td>
            <td>
              <div class="collection-bar owned-painted" title={`${row.paintedKinds} of ${row.kinds} blocks have every print painted`}>
                <span style:width={`${percent(row.paintedKinds, row.kinds)}%`}></span>
              </div>
              <span class="small">{row.paintedKinds} / {row.kinds}</span>
            </td>
            <td class="num">{row.printed.toLocaleString()}</td>
            <td class="num">{row.painted.toLocaleString()}</td>
            <td class="collection-links">
              <button class="link small" type="button" onclick={() => onshow({ sets: new Set([row.code]), have: 'none' })}>Not printed</button>
              <button class="link small" type="button" disabled={row.printedKinds === row.paintedKinds} onclick={() => onshow({ sets: new Set([row.code]), have: 'unpainted' })}>To paint</button>
              <button class="link small" type="button" disabled={!row.printedKinds} onclick={() => onshow({ sets: new Set([row.code]), have: 'printed' })}>Printed</button>
            </td>
          </tr>
        {/each}
        {#if !shownRows.length}
          <tr><td colspan="6" class="muted">Nothing printed yet. Count prints in the block viewer, from a map's build list, or after making print plates.</td></tr>
        {/if}
      </tbody>
    </table>

    {#if owned.orphans.length}
      <section class="collection-orphans">
        <h3>Not in the catalog <span class="hint">{owned.orphans.length}</span></h3>
        <p class="muted small">These counts are for blocks the catalog no longer has, or whose files were renamed to a code that matches more than one block. Put the file back to see them again, or remove them.</p>
        <ul>
          {#each owned.orphans as orphan (orphan.id)}
            <li>
              <span><strong>{orphan.code || '?'}</strong> {orphan.name || orphan.id} <span class="muted small">{orphan.printed} printed, {orphan.painted} painted</span></span>
              <button class="link small" type="button" onclick={() => collection.remove([orphan.id])}>Remove</button>
            </li>
          {/each}
        </ul>
      </section>
    {/if}

    <p class="muted small">Saved in “Blockwright collection.json” in your STL folder.</p>
  </main>
</div>
