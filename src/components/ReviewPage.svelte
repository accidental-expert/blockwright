<script>
  // The review page: every block's picture next to a drawing of its STL, set by
  // set, with what the catalog check found (tools/catalog-check.js). The user
  // marks each block "Looks right" or "Something's wrong" with a note; the
  // marks go to review-notes.json in the library (tools/review-notes.js).
  import { onMount } from 'svelte';
  import { libraryUrl, modelCode } from '../lib/catalog.js';
  import { saveReview } from '../lib/localApi.js';

  let { catalog, hasServer = false, onclose } = $props();

  let report = $state(null);
  let notes = $state({});
  let loadError = $state('');
  let message = $state('');
  let setCode = $state('');
  let show = $state('all'); // 'all' | 'flagged' | 'open' | 'wrong' | 'check:<id>'
  let text = $state('');
  let editing = $state(null); // id of the block whose note box is open
  let draft = $state('');

  const purposeLabels = $derived(new Map(catalog.purposes.map((purpose) => [purpose.id, purpose.label])));
  const setNames = $derived(new Map(catalog.sets.map((set) => [set.code, set.name])));

  // Every block and alternate version (HG2), not the classic grid conversions.
  const blocks = $derived(
    catalog.models.flatMap((model) => [
      { ...model, shownSet: model.set },
      ...(model.alternates ?? []).filter((alternate) => alternate.set !== 'CLASSIC').map((alternate) => ({ ...model, ...alternate, shownSet: model.set, alternates: [] }))
    ])
  );
  const sets = $derived(catalog.sets.filter((set) => blocks.some((block) => block.shownSet === set.code)));

  // What the checks say about each block: id -> [{ check, text }].
  const findings = $derived.by(() => {
    const byId = new Map();
    for (const check of report?.checks ?? []) {
      for (const item of check.items) {
        for (const block of item.blocks) {
          const others = item.blocks.filter((other) => other.id !== block.id).map((other) => `${other.code} ${other.name}`);
          const said = check.id === 'same-model' ? `Same model as ${others.join(', ')}` : [check.title, item.detail].filter(Boolean).join(': ');
          if (!byId.has(block.id)) byId.set(block.id, []);
          byId.get(block.id).push({ check: check.id, text: said });
        }
      }
    }
    return byId;
  });

  const shown = $derived.by(() => {
    const words = text.toLowerCase().split(/\s+/).filter(Boolean);
    const checkId = show.startsWith('check:') ? show.slice(6) : null;
    return blocks.filter((block) => {
      if (!checkId && setCode && block.shownSet !== setCode) return false;
      if (checkId && !(findings.get(block.id) ?? []).some((finding) => finding.check === checkId)) return false;
      if (show === 'flagged' && !(findings.get(block.id) ?? []).some((finding) => finding.check !== 'known')) return false;
      if (show === 'open' && notes[block.id]) return false;
      if (show === 'wrong' && notes[block.id]?.status !== 'wrong') return false;
      if (!words.length) return true;
      const haystack = `${modelCode(block)} ${block.name} ${block.fileTitle ?? ''} ${block.purposes.join(' ')}`.toLowerCase();
      return words.every((word) => haystack.includes(word));
    });
  });

  const progressOf = (code) => {
    const inSet = blocks.filter((block) => block.shownSet === code);
    return { done: inSet.filter((block) => notes[block.id]).length, total: inSet.length };
  };
  const setProgress = $derived(setCode ? progressOf(setCode) : null);
  const allProgress = $derived({ done: blocks.filter((block) => notes[block.id]).length, total: blocks.length });
  const wrongCount = $derived(Object.values(notes).filter((note) => note.status === 'wrong').length);

  async function load() {
    try {
      const [reportResponse, notesResponse] = await Promise.all([fetch(libraryUrl('catalog-report.json'), { cache: 'no-store' }), fetch(libraryUrl('review-notes.json'), { cache: 'no-store' })]);
      if (!reportResponse.ok) throw new Error('there is no catalog-report.json yet: it is made at the end of each library build');
      report = await reportResponse.json();
      notes = notesResponse.ok ? await notesResponse.json() : {};
    } catch (error) {
      loadError = `The check report could not be loaded: ${error.message}.`;
    }
  }

  async function mark(changes) {
    if (!hasServer) {
      message = 'Marks are saved by the desktop app or npm start.';
      return;
    }
    const result = await saveReview(changes);
    if (result.ok) {
      notes = result.notes;
      message = '';
    } else message = result.message;
  }

  function toggleOk(block) {
    mark([{ id: block.id, status: notes[block.id]?.status === 'ok' ? null : 'ok' }]);
  }

  function openNote(block) {
    editing = block.id;
    draft = notes[block.id]?.status === 'wrong' ? notes[block.id].note : '';
  }

  async function saveNote(block) {
    await mark([{ id: block.id, status: 'wrong', note: draft }]);
    editing = null;
  }

  function markRestOk() {
    const rest = shown.filter((block) => !notes[block.id]);
    if (rest.length) mark(rest.map((block) => ({ id: block.id, status: 'ok' })));
  }

  function onkeydown(event) {
    if (event.key === 'Escape') {
      if (editing) editing = null;
      else onclose();
    }
  }

  onMount(() => {
    setCode = sets[0]?.code ?? '';
    load();
  });
</script>

<svelte:window {onkeydown} />

<div class="layout-editor review-page" role="dialog" aria-modal="true" aria-label="Review the catalog">
  <header class="le-bar">
    <h2 class="review-title">Review the catalog</h2>
    <span class="muted small le-path">
      {allProgress.done.toLocaleString()} of {allProgress.total.toLocaleString()} blocks marked{wrongCount ? ` · ${wrongCount} wrong` : ''}{report ? ` · checked ${new Date(report.generated).toLocaleString()}` : ''}
    </span>
    <div class="le-bar-actions">
      <button class="button ghost" type="button" onclick={onclose}>Close</button>
    </div>
  </header>

  {#if loadError}
    <p class="notice error">{loadError}</p>
  {:else if !report}
    <p class="notice">Loading the check report…</p>
  {:else}
    <div class="review-body">
      <aside class="review-side">
        <section>
          <h3>Checks</h3>
          <ul class="review-checks">
            {#each report.checks as check (check.id)}
              <li>
                <button type="button" class:current={show === `check:${check.id}`} disabled={!check.items.length} onclick={() => (show = show === `check:${check.id}` ? 'all' : `check:${check.id}`)} title={check.about}>
                  <span>{check.title}</span><span class="chip-count">{check.items.length}</span>
                </button>
              </li>
            {/each}
          </ul>
        </section>
        <section>
          <h3>Sets</h3>
          <ul class="review-sets">
            {#each sets as set (set.code)}
              {@const progress = progressOf(set.code)}
              <li>
                <button type="button" class:current={setCode === set.code && !show.startsWith('check:')} onclick={() => { setCode = set.code; if (show.startsWith('check:')) show = 'all'; }}>
                  <span class="review-set-name" data-set={set.code}>{set.code} {set.name}</span>
                  <span class="muted small" class:review-done={progress.done === progress.total}>{progress.done}/{progress.total}</span>
                </button>
              </li>
            {/each}
          </ul>
        </section>
      </aside>

      <main class="review-main">
        <div class="review-toolbar">
          <div class="segmented" role="tablist">
            <button type="button" class:active={show === 'all'} onclick={() => (show = 'all')}>All</button>
            <button type="button" class:active={show === 'open'} onclick={() => (show = 'open')}>Not marked</button>
            <button type="button" class:active={show === 'flagged'} onclick={() => (show = 'flagged')}>Flagged by checks</button>
            <button type="button" class:active={show === 'wrong'} onclick={() => (show = 'wrong')}>Marked wrong</button>
          </div>
          <input type="search" placeholder="Find, such as “UD-087” or “column”" bind:value={text} aria-label="Find a block" />
          <span class="muted small">{shown.length.toLocaleString()} blocks{setProgress && !show.startsWith('check:') ? ` · ${setProgress.done}/${setProgress.total} marked in ${setNames.get(setCode)}` : ''}</span>
          {#if hasServer && shown.some((block) => !notes[block.id])}
            <button class="button ghost small" type="button" onclick={markRestOk} title="Mark every block shown here that has no mark yet as looking right">Mark the rest shown as right</button>
          {/if}
        </div>
        {#if message}<p class="error small">{message}</p>{/if}
        <p class="muted small review-help">Left: the picture from the set PDF (or yours). Right: a drawing of the STL file, from the same side. They should be the same block.</p>

        <ul class="review-grid">
          {#each shown as block (block.id)}
            {@const note = notes[block.id]}
            {@const found = findings.get(block.id) ?? []}
            <li class="review-card" class:ok={note?.status === 'ok'} class:wrong={note?.status === 'wrong'} class:flagged={found.some((finding) => finding.check !== 'known')}>
              <div class="review-pictures">
                {#if block.picture}<img src={libraryUrl(block.picture)} alt="Picture of {block.name}" loading="lazy" decoding="async" />{:else}<span class="review-empty">No picture</span>{/if}
                {#if report.renders?.[block.id]}<img src={libraryUrl(report.renders[block.id])} alt="Drawing of the STL of {block.name}" loading="lazy" decoding="async" />{:else}<span class="review-empty">Not drawn</span>{/if}
              </div>
              <div class="review-info">
                <p class="review-name"><strong data-set={block.shownSet}>{modelCode(block) || block.set}</strong> {block.name}{#if block.variant} <span class="muted">({block.variant})</span>{/if}</p>
                <p class="muted small">{block.purposes.map((id) => purposeLabels.get(id) ?? id).join(', ')} · {block.footprint} · {block.size?.[2]} mm</p>
                {#each found as finding, index (index)}<p class="review-finding small" class:known={finding.check === 'known'}>{finding.text}</p>{/each}
                {#if note?.status === 'wrong' && note.note && editing !== block.id}<p class="review-note small">“{note.note}”</p>{/if}
                {#if editing === block.id}
                  <textarea rows="2" bind:value={draft} placeholder="What is wrong? Such as “wrong picture”, “should be a wall”, “file is the Column Square Key”"></textarea>
                  <div class="review-actions">
                    <button class="button small" type="button" onclick={() => saveNote(block)}>Save</button>
                    <button class="button ghost small" type="button" onclick={() => (editing = null)}>Cancel</button>
                    {#if note}<button class="button ghost small" type="button" onclick={() => { mark([{ id: block.id, status: null }]); editing = null; }}>Clear mark</button>{/if}
                  </div>
                {:else if hasServer}
                  <div class="review-actions">
                    <button class="button ghost small" class:active={note?.status === 'ok'} type="button" aria-pressed={note?.status === 'ok'} onclick={() => toggleOk(block)}>Looks right</button>
                    <button class="button ghost small" class:active={note?.status === 'wrong'} type="button" onclick={() => openNote(block)}>Something's wrong</button>
                  </div>
                {/if}
              </div>
            </li>
          {:else}
            <li class="muted">No blocks to show.</li>
          {/each}
        </ul>
      </main>
    </div>
  {/if}
</div>
