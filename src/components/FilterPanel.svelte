<script>
  // The filter sidebar. It never changes `filters` in place; it calls
  // `onchange` with a new filters object.
  import { HAVE_CHOICES } from '../lib/collection.js';

  // `hasCollection`: the local server keeps the owner's collection, so its filter shows.
  let { catalog, filters, counts, footprints, userTags = [], hasCollection = false, onchange, onclear } = $props();

  function toggle(group, value) {
    const next = new Set(filters[group]);
    if (next.has(value)) next.delete(value);
    else next.add(value);
    onchange({ ...filters, [group]: next });
  }

  // Shows an alternate set's versions in place of the standard blocks, or stops doing so.
  function chooseVersion(code, useAlternate) {
    const next = new Set(filters.versions);
    if (useAlternate) next.add(code);
    else next.delete(code);
    onchange({ ...filters, versions: next });
  }

  const setNames = $derived(new Map(catalog.sets.map((set) => [set.code, set.name])));

  // Known sets with no files in the STL folder: listed greyed out under a toggle, never tickable.
  const missingSets = $derived(catalog.missingSets ?? []);
  let showMissing = $state(false);

  // Ticks every option of a group, or clears the group when all are ticked already.
  function selectAll(group, values) {
    const all = values.length > 0 && values.every((value) => filters[group].has(value));
    onchange({ ...filters, [group]: all ? new Set() : new Set(values) });
  }

  const groupValues = $derived({
    sets: catalog.sets.map((set) => set.code),
    purposes: catalog.purposes.map((purpose) => purpose.id),
    heights: catalog.heights.map((height) => height.id),
    footprints: footprints
  });

  const allSelected = (group) => groupValues[group].length > 0 && groupValues[group].every((value) => filters[group].has(value));

  function choose(group, value) {
    onchange({ ...filters, [group]: filters[group] === value ? 'any' : value });
  }

  const hasFilters = $derived(
    filters.sets.size + filters.purposes.size + filters.heights.size + filters.footprints.size + filters.userTags.size > 0 || filters.scale !== 'any' || filters.lock !== 'any' || filters.picture !== 'any' || (filters.have ?? 'any') !== 'any'
  );
</script>

<div class="filters">
  <div class="filters-head">
    <h2>Filters</h2>
    {#if hasFilters}
      <button class="link" type="button" onclick={onclear}>Clear all</button>
    {/if}
  </div>

  {#if hasCollection}
    <section>
      <h3>My collection</h3>
      <div class="chips">
        {#each HAVE_CHOICES as choice (choice.id)}
          {@const count = counts.have?.get(choice.id) ?? 0}
          <button type="button" class="chip" class:active={filters.have === choice.id} class:dim={count === 0 && filters.have !== choice.id} aria-pressed={filters.have === choice.id} onclick={() => choose('have', choice.id)}>
            {choice.label}<span class="chip-count">{count}</span>
          </button>
        {/each}
      </div>
    </section>
  {/if}

  <section>
    <div class="section-head">
      <h3>Set</h3>
      <button class="link" type="button" onclick={() => selectAll('sets', groupValues.sets)}>{allSelected('sets') ? 'Clear' : 'Select all'}</button>
    </div>
    <ul class="option-list">
      {#each catalog.sets as set (set.code)}
        {@const count = counts.sets.get(set.code) ?? 0}
        <li>
          <label class="option" class:dim={count === 0 && !filters.sets.has(set.code)}>
            <input type="checkbox" checked={filters.sets.has(set.code)} onchange={() => toggle('sets', set.code)} />
            <span class="set-dot" data-set={set.code}></span>
            <span class="option-label">{set.name}</span>
            <span class="count">{count}</span>
          </label>
        </li>
      {/each}
    </ul>
    {#if missingSets.length}
      <button class="link missing-toggle" type="button" aria-expanded={showMissing} onclick={() => (showMissing = !showMissing)}>
        {showMissing ? 'Hide' : missingSets.length} {missingSets.length === 1 ? 'set' : 'sets'} not in your folder
      </button>
      {#if showMissing}
        <ul class="option-list missing-list">
          {#each missingSets as set (set.code)}
            <li>
              <label class="option missing" title="No STL files for this set were found in your folder">
                <input type="checkbox" disabled />
                <span class="set-dot" data-set={set.code}></span>
                <span class="option-label">{set.name}</span>
              </label>
            </li>
          {/each}
        </ul>
      {/if}
    {/if}
  </section>

  {#each catalog.alternateSets ?? [] as alternate (alternate.code)}
    <section>
      <h3>{setNames.get(alternate.of) ?? alternate.of} version <span class="hint">{alternate.count} blocks differ</span></h3>
      <div class="segmented">
        <button type="button" class:active={!filters.versions.has(alternate.code)} onclick={() => chooseVersion(alternate.code, false)}>Standard</button>
        <button type="button" class:active={filters.versions.has(alternate.code)} onclick={() => chooseVersion(alternate.code, true)}>{alternate.label}</button>
      </div>
    </section>
  {/each}

  <section>
    <div class="section-head">
      <h3>Purpose</h3>
      <button class="link" type="button" onclick={() => selectAll('purposes', groupValues.purposes)}>{allSelected('purposes') ? 'Clear' : 'Select all'}</button>
    </div>
    <div class="chips">
      {#each catalog.purposes as purpose (purpose.id)}
        {@const count = counts.purposes.get(purpose.id) ?? 0}
        <button
          type="button"
          class="chip"
          class:active={filters.purposes.has(purpose.id)}
          class:dim={count === 0 && !filters.purposes.has(purpose.id)}
          aria-pressed={filters.purposes.has(purpose.id)}
          onclick={() => toggle('purposes', purpose.id)}
        >
          {purpose.label}<span class="chip-count">{count}</span>
        </button>
      {/each}
    </div>
  </section>

  <section>
    <div class="section-head">
      <h3>Height</h3>
      <button class="link" type="button" onclick={() => selectAll('heights', groupValues.heights)}>{allSelected('heights') ? 'Clear' : 'Select all'}</button>
    </div>
    <div class="chips">
      {#each catalog.heights as height (height.id)}
        {@const count = counts.heights.get(height.id) ?? 0}
        <button
          type="button"
          class="chip"
          class:active={filters.heights.has(height.id)}
          class:dim={count === 0 && !filters.heights.has(height.id)}
          aria-pressed={filters.heights.has(height.id)}
          title={height.maxMm ? `Up to ${height.maxMm} mm tall` : 'Over 110 mm tall'}
          onclick={() => toggle('heights', height.id)}
        >
          {height.label}<span class="chip-count">{count}</span>
        </button>
      {/each}
    </div>
  </section>

  <section>
    <div class="section-head">
      <h3>Footprint <span class="hint">in 35 mm squares</span></h3>
      <button class="link" type="button" onclick={() => selectAll('footprints', groupValues.footprints)}>{allSelected('footprints') ? 'Clear' : 'Select all'}</button>
    </div>
    <div class="chips">
      {#each footprints as footprint (footprint)}
        {@const count = counts.footprints.get(footprint) ?? 0}
        <button
          type="button"
          class="chip"
          class:active={filters.footprints.has(footprint)}
          class:dim={count === 0 && !filters.footprints.has(footprint)}
          aria-pressed={filters.footprints.has(footprint)}
          onclick={() => toggle('footprints', footprint)}
        >
          {footprint}<span class="chip-count">{count}</span>
        </button>
      {/each}
    </div>
  </section>

  <section>
    <h3>Scale</h3>
    <div class="segmented">
      <button type="button" class:active={filters.scale === 'standard'} onclick={() => choose('scale', 'standard')}>
        Standard <span class="chip-count">{counts.scale.get('standard') ?? 0}</span>
      </button>
      <button type="button" class:active={filters.scale === 'xl'} onclick={() => choose('scale', 'xl')}>
        XL <span class="chip-count">{counts.scale.get('xl') ?? 0}</span>
      </button>
    </div>
  </section>

  <section>
    <h3>Logo</h3>
    <div class="segmented">
      <button type="button" class:active={filters.lock === 'nolock'} onclick={() => choose('lock', 'nolock')} title="“NL” (No Logo) files have no logo on the bottom">
        No logo <span class="chip-count">{counts.lock.get('nolock') ?? 0}</span>
      </button>
      <button type="button" class:active={filters.lock === 'lock'} onclick={() => choose('lock', 'lock')} title="Files not marked NL, which can have the logo on the bottom">
        Not marked <span class="chip-count">{counts.lock.get('lock') ?? 0}</span>
      </button>
    </div>
  </section>

  {#if userTags.length}
    <section>
      <h3>My tags</h3>
      <div class="chips">
        {#each userTags as tag (tag)}
          {@const count = counts.userTags.get(tag) ?? 0}
          <button type="button" class="chip" class:active={filters.userTags.has(tag)} class:dim={count === 0 && !filters.userTags.has(tag)} aria-pressed={filters.userTags.has(tag)} onclick={() => toggle('userTags', tag)}>
            {tag}<span class="chip-count">{count}</span>
          </button>
        {/each}
      </div>
    </section>
  {/if}

  <section>
    <h3>Picture</h3>
    <div class="segmented">
      <button type="button" class:active={filters.picture === 'pdf'} onclick={() => choose('picture', 'pdf')} title="Pictures cut from the set PDFs">
        PDF <span class="chip-count">{counts.picture.get('pdf') ?? 0}</span>
      </button>
      <button type="button" class:active={filters.picture === 'custom'} onclick={() => choose('picture', 'custom')} title="Pictures you added or captured">
        Custom <span class="chip-count">{counts.picture.get('custom') ?? 0}</span>
      </button>
      <button type="button" class:active={filters.picture === 'none'} onclick={() => choose('picture', 'none')} title="Blocks without a picture">
        None <span class="chip-count">{counts.picture.get('none') ?? 0}</span>
      </button>
    </div>
  </section>
</div>
