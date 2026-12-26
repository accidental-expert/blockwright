<script>
  import { onMount } from 'svelte';
  import CartPanel from './components/CartPanel.svelte';
  import FilterPanel from './components/FilterPanel.svelte';
  import GeneratorDialog from './components/GeneratorDialog.svelte';
  import MergeDialog from './components/MergeDialog.svelte';
  import LayoutEditor from './components/LayoutEditor.svelte';
  import KitbashDialog from './components/KitbashDialog.svelte';
  import ReviewPage from './components/ReviewPage.svelte';
  import CollectionPage from './components/CollectionPage.svelte';
  import ModelCard from './components/ModelCard.svelte';
  import ModelViewer from './components/ModelViewer.svelte';
  import SetupPanel from './components/SetupPanel.svelte';
  import BuildProgress from './components/BuildProgress.svelte';
  import UpdateBar from './components/UpdateBar.svelte';
  import { createCart } from './lib/cart.svelte.js';
  import { createCollection } from './lib/collection.svelte.js';
  import { blockTotals, countsOf, haveValues, matchesHave } from './lib/collection.js';
  import { GENERATORS } from './lib/generators.js';
  import { fetchStatus, fetchUpdate, sendUpdate } from './lib/localApi.js';
  import {
    compareFootprints,
    displayedVersion,
    emptyFilters,
    facetCounts,
    pictureKind,
    filterModels,
    filtersFromHash,
    filtersToHash,
    indexModels,
    indexVersions,
    isClassicGrid,
    LIBRARY_URL,
    libraryUrl,
    versionsOf
  } from './lib/catalog.js';

  // How many cards to add each time the reader scrolls near the end of the grid.
  const PAGE_SIZE = 96;
  // How often to ask the local server about a library build that is running.
  const POLL_MS = 1500;

  let catalog = $state(null);
  let loadError = $state('');
  // The local server's status under `npm start`, or null for a static copy of the page (see localApi.js).
  let local = $state(null);
  // The desktop app's self-update, or null in a copy that does not update itself (see tools/updates.js).
  let update = $state(null);
  let updateMessage = $state('');
  let updateLater = $state(false);
  let settingsOpen = $state(false);
  let filters = $state(emptyFilters());
  let viewingId = $state(null);
  let cartOpen = $state(false);
  // The generator whose dialog is open (see generators.js), or null.
  let generatorOpen = $state(null);
  // True when the grid maker was opened as a tool tab, not on top of the merge dialog.
  let generatorTabbed = $state(false);
  // Values the generator dialog opens with, such as the size of a merged piece.
  let generatorValues = $state({});
  let mergeOpen = $state(false);
  let kitbashOpen = $state(false);
  // `?layout` in the address opens the layout editor, and `?layout=<path>` a layout file, so they can be bookmarked.
  let layoutOpen = $state(new URLSearchParams(location.search).has('layout'));
  // `?review` opens the review page (picture next to a drawing of each STL).
  let reviewOpen = $state(new URLSearchParams(location.search).has('review'));
  // `?collection` opens the collection page (progress per set, CSV import and export).
  let collectionOpen = $state(new URLSearchParams(location.search).has('collection'));
  let filtersOpen = $state(false);
  let visibleCount = $state(PAGE_SIZE);
  let sentinel = $state(null);

  const cart = createCart();
  // The owner's printed and painted counts, kept by the local server (see tools/collection.js).
  const collection = createCollection();

  const indexed = $derived(catalog ? indexModels(catalog.models, catalog.sets) : []);
  // Every version of every block, by id. The queue and the viewer can hold any version.
  const versionsById = $derived(indexVersions(catalog?.models ?? []));
  // The collection matched to this catalog: { byId, orphans } (see resolveCollection).
  const owned = $derived(collection.resolve(versionsById));
  const hasCollection = $derived(!!local && collection.loaded);
  // The collection filter looks at a block's counts over all its versions.
  const haveOf = $derived(hasCollection ? (model) => matchesHave(blockTotals(model, owned.byId), filters.have) : null);
  // Each result is the version of the block chosen in the "Version" filter section.
  const results = $derived(filterModels(indexed, filters, haveOf).map((model) => displayedVersion(model, filters.versions)));
  const modelsById = $derived(new Map((catalog?.models ?? []).map((model) => [model.id, model])));
  const setsByCode = $derived(new Map((catalog?.sets ?? []).map((set) => [set.code, set])));
  const viewing = $derived(viewingId ? versionsById.get(viewingId) ?? null : null);
  const viewingVersions = $derived(viewing ? versionsOf(modelsById.get(viewing.baseId)) : []);
  // An alternate version links to its own set's PDF, such as the HG2 PDF.
  const viewingSet = $derived.by(() => {
    if (!viewing) return null;
    const set = setsByCode.get(viewing.set);
    const alternateSet = (catalog?.alternateSets ?? []).find((alternate) => alternate.code === viewing.versionSet);
    return alternateSet ? { ...set, pdf: alternateSet.pdf ?? set?.pdf } : set;
  });
  const viewingPosition = $derived(viewing ? results.findIndex((model) => model.baseId === viewing.baseId) : -1);
  const cartModels = $derived(cart.ids.map((id) => versionsById.get(id)).filter(Boolean));

  // Every tag the owner has given a block, most used first (see tools/block-notes.js).
  const userTags = $derived.by(() => {
    const uses = new Map();
    for (const model of catalog?.models ?? []) for (const tag of model.userTags ?? []) uses.set(tag, (uses.get(tag) ?? 0) + 1);
    return [...uses].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([tag]) => tag);
  });

  const counts = $derived({
    sets: facetCounts(indexed, filters, 'sets', (model) => [model.set], haveOf),
    purposes: facetCounts(indexed, filters, 'purposes', (model) => model.purposes, haveOf),
    heights: facetCounts(indexed, filters, 'heights', (model) => [model.height], haveOf),
    footprints: facetCounts(indexed, filters, 'footprints', (model) => [model.footprint], haveOf),
    scale: facetCounts(indexed, filters, 'scale', (model) => [model.scale], haveOf),
    lock: facetCounts(indexed, filters, 'lock', (model) => [model.noLock ? 'nolock' : 'lock'], haveOf),
    picture: facetCounts(indexed, filters, 'picture', (model) => [pictureKind(model)], haveOf),
    userTags: facetCounts(indexed, filters, 'userTags', (model) => model.userTags ?? [], haveOf),
    have: hasCollection ? facetCounts(indexed, filters, 'have', (model) => haveValues(blockTotals(model, owned.byId)), haveOf) : new Map()
  });

  const footprints = $derived([...new Set((catalog?.models ?? []).map((model) => model.footprint).filter(Boolean))].sort(compareFootprints));

  const activeFilterCount = $derived(
    filters.sets.size + filters.purposes.size + filters.heights.size + filters.footprints.size + (filters.scale !== 'any' ? 1 : 0) + (filters.lock !== 'any' ? 1 : 0) + (filters.have !== 'any' ? 1 : 0)
  );

  // The setup form shows until the local server has settings and a library.
  const showSetup = $derived(!!local && (settingsOpen || !local.configured || !local.hasCatalog));
  const building = $derived(local?.build.status === 'running');

  onMount(() => {
    applyHash();
    window.addEventListener('hashchange', applyHash);
    fetchUpdate().then((state) => (update = state));
    (async () => {
      local = await fetchStatus();
      if (!local || local.hasCatalog) await loadCatalog();
    })();
    return () => window.removeEventListener('hashchange', applyHash);
  });

  async function loadCatalog() {
    try {
      const response = await fetch(`${LIBRARY_URL}catalog.json`, { cache: 'no-cache' });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      catalog = await response.json();
      loadError = '';
      cart.keepOnly([...indexVersions(catalog.models).keys()]);
      // The collection lives in the STL folder, so it loads once there are settings.
      if (local?.configured && !collection.loaded) await collection.load();
    } catch (error) {
      loadError = `The catalog could not be loaded (${error.message}).`;
    }
  }

  // While a library build runs, asks for its progress. The build writes the
  // catalog several times, so each new catalog is loaded as it appears.
  // When the build finishes, the settings close.
  $effect(() => {
    if (!building) return;
    let timer;
    let stopped = false;
    let loadedTime = local?.catalogTime ?? null;
    const poll = async () => {
      const next = await fetchStatus();
      if (stopped) return;
      if (next) {
        local = next;
        if (next.hasCatalog && next.catalogTime !== loadedTime) {
          loadedTime = next.catalogTime;
          await loadCatalog();
        }
        if (next.build.status === 'done' && next.hasCatalog) {
          settingsOpen = false;
          return;
        }
      }
      if (next?.build.status === 'running' || !next) timer = setTimeout(poll, POLL_MS);
    };
    timer = setTimeout(poll, POLL_MS);
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  });

  // Follows the check at startup and a download until they finish.
  const updateBusy = $derived(update?.status === 'checking' || update?.status === 'downloading');
  $effect(() => {
    if (!updateBusy) return;
    const timer = setInterval(async () => {
      const next = await fetchUpdate();
      if (next) update = next;
    }, 1000);
    return () => clearInterval(timer);
  });

  async function changeUpdate(request) {
    updateMessage = '';
    if (request.action === 'check') update = { ...update, status: 'checking' };
    const result = await sendUpdate(request);
    if (result.ok) update = result.body;
    else updateMessage = result.message;
    if (request.action === 'check') updateLater = false;
  }

  // The local server makes a classic grid block the first time someone asks for
  // it. A HEAD request for each queued one starts that early, so the zip does
  // not wait for each conversion in turn.
  const prepared = new Set();
  $effect(() => {
    if (!local) return;
    for (const model of cartModels) {
      if (!isClassicGrid(model) || prepared.has(model.file)) continue;
      prepared.add(model.file);
      fetch(libraryUrl(model.file), { method: 'HEAD' }).catch(() => prepared.delete(model.file));
    }
  });

  // Keeps the URL in step with the search, so it can be bookmarked or shared.
  let lastHash = '';
  function applyHash() {
    if (location.hash === lastHash) return;
    lastHash = location.hash;
    const state = filtersFromHash(location.hash);
    filters = state.filters;
    viewingId = state.viewing;
  }

  $effect(() => {
    const hash = filtersToHash(filters, viewingId);
    if (hash !== lastHash) {
      lastHash = hash;
      history.replaceState(null, '', hash || location.pathname + location.search);
    }
  });

  // Start again at the top of the list whenever the filters change.
  $effect(() => {
    filters;
    visibleCount = PAGE_SIZE;
  });

  // Shows more cards when the end of the grid scrolls into view.
  $effect(() => {
    if (!sentinel) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) visibleCount += PAGE_SIZE;
      },
      { rootMargin: '800px' }
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  });

  function updateFilters(next) {
    filters = next;
  }

  // Clearing the filters keeps the search text and the chosen versions.
  function clearFilters() {
    filters = { ...emptyFilters(), text: filters.text, versions: filters.versions };
  }

  // Switches between the block-making tools, which share tabs (see ToolTabs.svelte).
  function openTool(id) {
    kitbashOpen = id === 'kitbash';
    mergeOpen = id === 'merge';
    generatorTabbed = id === 'grid';
    if (id === 'grid') openGenerator(GENERATORS[0]);
    else generatorOpen = null;
  }

  function openGenerator(generator, values = {}) {
    generatorValues = values;
    generatorOpen = generator;
  }

  function stepViewing(offset) {
    const index = viewingPosition;
    if (index === -1) return;
    const next = results[(index + offset + results.length) % results.length];
    viewingId = next.id;
  }
</script>

<div class="app">
  <header class="topbar">
    <div class="brand">
      <span class="brand-mark" aria-hidden="true"></span>
      <div>
        <h1>Blockwright</h1>
        <p class="brand-sub">Dungeon Blocks catalog and map builder</p>
      </div>
    </div>

    <label class="search">
      <span class="visually-hidden">Search models</span>
      <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="m20 20-4-4" /></svg>
      <input
        type="search"
        placeholder="Search by name, set, code or tag, such as “tall door” or “MT1-012”"
        value={filters.text}
        oninput={(event) => (filters = { ...filters, text: event.currentTarget.value })}
      />
    </label>

    <div class="topbar-actions">
      <button class="button ghost grid-button" type="button" onclick={() => (layoutOpen = true)} disabled={!catalog} title="Map builder" aria-label="Map builder">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 7l9-4 9 4-9 4zM3 12l9 4 9-4M3 17l9 4 9-4" /></svg>
        <span>Map builder</span>
      </button>
      {#if hasCollection}
        <button class="button ghost grid-button" type="button" onclick={() => (collectionOpen = true)} disabled={!catalog} title="My collection" aria-label="My collection">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20V10M10 20V4M16 20v-7M22 20H2" /></svg>
          <span>Collection</span>
        </button>
      {/if}
      <button class="button ghost grid-button" type="button" onclick={() => (reviewOpen = true)} disabled={!catalog} title="Review the catalog" aria-label="Review the catalog">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 11l3 3 8-8M20 12v7a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h9" /></svg>
        <span>Review</span>
      </button>
      <button class="button ghost grid-button" type="button" onclick={() => openTool('kitbash')} disabled={!catalog} title="Kitbash, merge blocks or make a grid" aria-label="Kitbash">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 14h16v6H4zM6 14V8h5v6M13 14V5h5v9" /></svg>
        <span>Kitbash</span>
      </button>
      {#if local && !showSetup}
        <button class="button ghost" type="button" onclick={() => (settingsOpen = true)}>Settings</button>
      {/if}
      <button class="button ghost filters-toggle" type="button" onclick={() => (filtersOpen = !filtersOpen)}>
        Filters{activeFilterCount ? ` (${activeFilterCount})` : ''}
      </button>
      <button class="button cart-button" type="button" onclick={() => (cartOpen = true)} aria-label="Open download queue">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v12m0 0-4.5-4.5M12 15l4.5-4.5M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2" /></svg>
        <span>Queue</span>
        <span class="badge" class:empty={cart.count === 0}>{cart.count}</span>
      </button>
    </div>
  </header>

  <!-- A check that failed shows only in the settings: being offline is not news. -->
  {#if update?.latest && update.status !== 'checking' && !updateLater}
    <UpdateBar {update} message={updateMessage} onaction={(action) => changeUpdate({ action })} onlater={() => (updateLater = true)} />
  {/if}

  {#if showSetup}
    <main class="setup-page">
      <SetupPanel status={local} {update} onupdate={changeUpdate} onsaved={(status) => (local = status)} onclose={catalog && !building ? () => (settingsOpen = false) : null} />
    </main>
  {:else if loadError}
    <p class="notice error">{loadError}</p>
  {:else if !catalog}
    <p class="notice">Loading catalog…</p>
  {:else}
    <div class="layout">
      <aside class="sidebar" class:open={filtersOpen}>
        <FilterPanel {catalog} {filters} {counts} {footprints} {userTags} {hasCollection} onchange={updateFilters} onclear={clearFilters} />
      </aside>

      <main class="results">
        {#if building}
          <div class="library-update"><BuildProgress build={local.build} compact onstopped={(status) => (local = status)} /></div>
        {:else if local?.build.status === 'stopped'}
          <p class="library-update">
            The library update is stopped. Restart Blockwright, or <button class="link" type="button" onclick={() => (settingsOpen = true)}>open the settings</button> and save, to continue.
          </p>
        {:else if local?.build.status === 'failed'}
          <p class="library-update error" role="alert">
            The library update failed. <button class="link" type="button" onclick={() => (settingsOpen = true)}>Show the details</button>
          </p>
        {/if}
        {#if local?.build.status === 'done' && local.build.skippedCount > 0}
          <p class="library-update" role="status">
            {local.build.skippedCount.toLocaleString()} {local.build.skippedCount === 1 ? 'file or folder' : 'files or folders'} could not be read, so some blocks or pictures may be missing.
            <button class="link" type="button" onclick={() => (settingsOpen = true)}>Show the list</button>
          </p>
        {/if}
        {#if local && collection.error}
          <p class="library-update error" role="alert">{collection.error}</p>
        {/if}
        <div class="results-bar">
          <p>
            <strong>{results.length.toLocaleString()}</strong>
            {results.length === 1 ? 'model' : 'models'}
            {#if results.length !== catalog.models.length}<span class="muted">of {catalog.models.length.toLocaleString()}</span>{/if}
          </p>
          {#if results.length > 0}
            <button class="button ghost small" type="button" onclick={() => cart.addMany(results.map((model) => model.id))}>
              Queue all {results.length.toLocaleString()}
            </button>
          {/if}
        </div>

        {#if results.length === 0}
          <div class="empty-state">
            <p>No models match this search.</p>
            <button class="button ghost" type="button" onclick={() => (filters = { ...emptyFilters(), versions: filters.versions })}>Clear search and filters</button>
          </div>
        {:else}
          <ul class="grid">
            {#each results.slice(0, visibleCount) as model (model.id)}
              <li>
                <ModelCard
                  {model}
                  set={setsByCode.get(model.set)}
                  queued={cart.has(model.id)}
                  owned={hasCollection ? countsOf(owned.byId, model.id) : null}
                  onview={() => (viewingId = model.id)}
                  ontoggle={() => cart.toggle(model.id)}
                />
              </li>
            {/each}
          </ul>
          {#if visibleCount < results.length}
            <div class="sentinel" bind:this={sentinel}>Loading more…</div>
          {/if}
        {/if}
      </main>
    </div>
  {/if}
</div>

{#if viewing}
  <ModelViewer
    model={viewing}
    set={viewingSet}
    versions={viewingVersions}
    queued={cart.has(viewing.id)}
    position={viewingPosition}
    total={results.length}
    onversion={(id) => (viewingId = id)}
    onclose={() => (viewingId = null)}
    ontoggle={() => cart.toggle(viewing.id)}
    onstep={stepViewing}
    canEditPictures={!!local}
    owned={hasCollection ? countsOf(owned.byId, viewing.id) : null}
    collectionError={collection.error}
    oncounts={(counts) => collection.setCounts(viewing.id, counts, owned.byId)}
    tagSuggestions={userTags}
    purposeChoices={catalog?.purposeChoices ?? catalog?.purposes ?? []}
    onpicture={loadCatalog}
    ondeleted={async () => {
      viewingId = null;
      local = (await fetchStatus()) ?? local;
    }}
  />
{/if}

{#if layoutOpen && catalog}
  <LayoutEditor {catalog} hasServer={!!local} owned={hasCollection ? owned.byId : null} oncollect={(entries) => collection.setMany(entries, owned.byId)} initialPath={new URLSearchParams(location.search).get('layout') || null} onclose={() => (layoutOpen = false)} onqueue={(ids) => ({ added: cart.addMany(ids), total: cart.count })} />
{/if}

{#if collectionOpen && catalog && hasCollection}
  <CollectionPage
    {catalog}
    {collection}
    {owned}
    {versionsById}
    onclose={() => (collectionOpen = false)}
    onshow={(next) => {
      filters = { ...emptyFilters(), ...next };
      collectionOpen = false;
    }}
  />
{/if}

{#if reviewOpen && catalog}
  <ReviewPage {catalog} hasServer={!!local} onclose={() => (reviewOpen = false)} />
{/if}

{#if mergeOpen && catalog}
  <!-- The grid maker can open on top of the merge dialog; the merge dialog then ignores keys. -->
  <MergeDialog
    {catalog}
    queueIds={cart.ids}
    covered={!!generatorOpen}
    onclose={() => (mergeOpen = false)}
    onmakegrid={(values) => {
      generatorTabbed = false;
      openGenerator(GENERATORS[0], values);
    }}
    onswitch={openTool}
  />
{/if}

{#if kitbashOpen && catalog}
  <KitbashDialog
    {catalog}
    hasServer={!!local}
    onclose={() => (kitbashOpen = false)}
    onswitch={openTool}
    onsaved={async () => (local = (await fetchStatus()) ?? local)}
  />
{/if}

{#if generatorOpen}
  <GeneratorDialog generator={generatorOpen} initialValues={generatorValues} onclose={() => (generatorOpen = null)} onswitch={generatorTabbed ? openTool : null} />
{/if}

{#if cartOpen}
  <CartPanel
    models={cartModels}
    {setsByCode}
    onclose={() => (cartOpen = false)}
    onremove={(id) => cart.remove(id)}
    onclear={() => cart.clear()}
    onview={(id) => {
      cartOpen = false;
      viewingId = id;
    }}
  />
{/if}
