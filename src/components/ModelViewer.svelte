<script>
  // A dialog with an interactive 3D view of one model and its details.
  // The STL is fetched here (so a progress bar can be shown) and then handed
  // to Online 3D Viewer as a File.
  import { onMount, tick } from 'svelte';
  import { fileNameOf, formatBytes, formatSize, isClassicGrid, libraryUrl, modelCode } from '../lib/catalog.js';
  import { createViewer } from '../lib/viewer.js';
  import { deleteCustomBlock, revealBlock, saveNotes, savePicture } from '../lib/localApi.js';

  // `versions` lists every version of this block (see versionsOf). `onversion`
  // receives the id of the version the reader picks.
  // `canEditPictures` is true under `npm start`, which can save custom pictures;
  // `onpicture` is called after one is saved or removed.
  let { model, set, versions, queued, position, total, onclose, ontoggle, onstep, onversion, canEditPictures = false, onpicture, ondeleted = () => {}, tagSuggestions = [], purposeChoices = [], owned = null, collectionError = '', oncounts = () => {} } = $props();

  // The collection's counts of this version: `owned` is { printed, painted }, or null without a collection.
  function changeCounts(printed, painted) {
    const next = { printed: Math.max(0, printed), painted: Math.max(0, painted) };
    // Painted never goes past printed: fewer printed lowers painted; more painted raises printed.
    if (next.painted > next.printed) {
      if (printed !== owned.printed) next.painted = next.printed;
      else next.printed = next.painted;
    }
    if (next.printed !== owned.printed || next.painted !== owned.painted) oncounts(next);
  }
  const typed = (event) => {
    const value = Math.round(Number(event.currentTarget.value));
    return Number.isFinite(value) ? Math.min(9999, Math.max(0, value)) : 0;
  };

  let viewerElement = $state(null);
  let status = $state('loading'); // 'loading' | 'ready' | 'error'
  let progress = $state(0);
  // True while the local server makes a classic grid block it has not made before.
  let caching = $state(false);
  // How long the server may take to answer before the page says it is making the file.
  const CACHING_DELAY_MS = 400;
  let errorText = $state('');
  let showPicture = $state(false);
  let view = null; // from createViewer
  let loadController = null;
  let viewerReady = $state(false);
  // The block shown last, so switching between its versions keeps the camera.
  let shownBaseId = null;

  const standardVersion = $derived(versions[0] ?? model);
  // A custom block can be deleted: its STL, notes and picture go to the system trash.
  const canDelete = $derived(canEditPictures && model.set === 'CUSTOM' && model.id === standardVersion.id);
  let deleteStep = $state('idle'); // idle | confirm | deleting
  let deleteError = $state('');
  $effect(() => {
    model.id;
    deleteStep = 'idle';
    deleteError = '';
  });

  async function deleteBlock() {
    deleteStep = 'deleting';
    deleteError = '';
    const answer = await deleteCustomBlock(model.id);
    if (answer.ok) ondeleted(model);
    else {
      deleteStep = 'confirm';
      deleteError = answer.message;
    }
  }

  // Any block can have a custom picture, which wins over one from its set PDF (see tools/custom-pictures.js).
  const canSetPicture = $derived(canEditPictures && model.id === standardVersion.id);
  let pictureInput = $state(null);
  let pictureSaving = $state(false);
  let pictureError = $state('');

  async function changePicture(file) {
    if (!canSetPicture || pictureSaving) return;
    if (file && !file.type.startsWith('image/')) {
      pictureError = 'That file is not an image.';
      return;
    }
    pictureSaving = true;
    pictureError = '';
    const result = await savePicture(model.id, file);
    pictureSaving = false;
    if (result.ok) await onpicture?.();
    else pictureError = result.message;
  }

  // Notes for any block, and a new name for a custom block, kept in a text file
  // next to the STL (see tools/block-notes.js).
  let notesText = $state('');
  let nameText = $state('');
  let tagList = $state([]);
  let tagInput = $state('');
  // A custom block's categories chosen by hand; empty means the automatic ones.
  let categoryList = $state([]);
  let notesFor = $state(null); // the block id the boxes were filled from
  let notesSaving = $state(false);
  let notesMessage = $state('');
  let notesIsError = $state(false);
  const canRename = $derived(canEditPictures && model.set === 'CUSTOM' && model.id === standardVersion.id);
  const notesChanged = $derived(
    notesText.trim() !== (model.notes ?? '') ||
      (canRename && nameText.trim() !== model.name) ||
      tagList.join(',') !== (model.userTags ?? []).join(',') ||
      tagInput.trim() !== '' ||
      (canRename && categoryList.join(',') !== chosenCategories(model).join(','))
  );
  const tagChoices = $derived(tagSuggestions.filter((tag) => !tagList.includes(tag)));
  // The categories chosen by hand: the block's categories when the build kept automatic ones aside.
  const chosenCategories = (block) => (block.autoPurposes ? block.purposes : []);
  const labelOf = (id) => purposeChoices.find((purpose) => purpose.id === id)?.label ?? (id === 'other' ? 'Other' : id);

  function toggleCategory(id) {
    categoryList = categoryList.includes(id) ? categoryList.filter((item) => item !== id) : purposeChoices.map((purpose) => purpose.id).filter((item) => item === id || categoryList.includes(item));
  }

  // Adds the typed tags (commas split them) to the list.
  function addTags(text = tagInput) {
    const added = text.split(',').map((tag) => tag.replace(/\s+/g, ' ').trim().toLowerCase()).filter((tag) => tag && !tagList.includes(tag));
    if (added.length) tagList = [...tagList, ...new Set(added)];
    tagInput = '';
  }

  function tagKey(event) {
    if (event.key === 'Enter' || event.key === ',') {
      event.preventDefault();
      addTags();
    } else if (event.key === 'Backspace' && !tagInput && tagList.length) {
      tagList = tagList.slice(0, -1);
    }
  }

  $effect(() => {
    if (notesFor === model.id) return;
    notesFor = model.id;
    notesText = model.notes ?? '';
    nameText = model.name;
    tagList = [...(model.userTags ?? [])];
    categoryList = [...chosenCategories(model)];
    tagInput = '';
    notesMessage = '';
  });

  async function storeNotes() {
    if (notesSaving) return;
    notesSaving = true;
    const fileTitle = model.fileTitle ?? model.name;
    if (tagInput.trim()) addTags();
    const result = await saveNotes(model.id, notesText, canRename ? (nameText.trim() === fileTitle ? '' : nameText.trim()) : null, tagList, canRename ? categoryList : []);
    notesSaving = false;
    if (!result.ok) {
      notesMessage = `Not saved: ${result.message}`;
      notesIsError = true;
      return;
    }
    // Fill the boxes again only once the catalog has the saved notes; filling them
    // from the block as it was before the save blanked them.
    await onpicture?.();
    notesFor = null;
    await tick();
    notesMessage = 'Saved next to the STL file.';
    notesIsError = false;
  }

  let revealError = $state('');
  async function reveal() {
    revealError = '';
    const result = await revealBlock(model.id);
    if (!result.ok) revealError = result.message;
  }

  // Uses the 3D view, as the owner has turned it, as the custom picture.
  async function captureView() {
    if (!view || status !== 'ready' || pictureSaving) return;
    let file;
    try {
      file = await view.capture();
    } catch (error) {
      pictureError = `The view could not be captured (${error.message}).`;
      return;
    }
    await changePicture(file);
  }

  // A picture pasted while the viewer is open becomes the custom picture.
  function pastePicture(event) {
    if (!canSetPicture) return;
    const file = [...(event.clipboardData?.files ?? [])].find((item) => item.type.startsWith('image/'));
    if (!file) return;
    event.preventDefault();
    changePicture(file);
  }

  onMount(() => {
    let closed = false;
    document.body.classList.add('no-scroll');

    createViewer(viewerElement, {
      onLoaded: () => (status = 'ready'),
      onFailed: () => {
        status = 'error';
        errorText = 'The viewer could not read this STL file.';
      }
    }).then((created) => {
      if (closed) return created.destroy();
      view = created;
      viewerReady = true;
    });

    return () => {
      closed = true;
      loadController?.abort();
      view?.destroy();
      document.body.classList.remove('no-scroll');
    };
  });

  // Loads the STL whenever the model changes.
  $effect(() => {
    if (viewerReady) load(model);
  });

  // True when the next model is a version of the block on screen, so the camera stays.
  function sameBlock(current) {
    const same = shownBaseId === current.baseId;
    shownBaseId = current.baseId;
    return same;
  }

  async function load(current) {
    loadController?.abort();
    const controller = new AbortController();
    loadController = controller;
    status = 'loading';
    progress = 0;
    errorText = '';
    caching = false;
    const cachingTimer = isClassicGrid(current) ? setTimeout(() => (caching = true), CACHING_DELAY_MS) : null;
    try {
      const response = await fetch(libraryUrl(current.file), { signal: controller.signal });
      clearTimeout(cachingTimer);
      caching = false;
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const reader = response.body.getReader();
      const chunks = [];
      let received = 0;
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        chunks.push(value);
        received += value.byteLength;
        progress = current.bytes ? received / current.bytes : 0;
      }
      if (controller.signal.aborted) return;
      view.show(chunks, fileNameOf(current), { keepCamera: sameBlock(current) });
    } catch (error) {
      clearTimeout(cachingTimer);
      caching = false;
      if (error.name === 'AbortError') return;
      status = 'error';
      errorText = `The STL file could not be downloaded (${error.message}).`;
    }
  }

  function onkeydown(event) {
    const typing = ['INPUT', 'TEXTAREA', 'SELECT'].includes(event.target.tagName);
    // Escape in a text box leaves the box, so unsaved notes are not lost with the viewer.
    if (event.key === 'Escape') typing ? event.target.blur() : onclose();
    else if (event.key === 'ArrowRight' && !typing) onstep(1);
    else if (event.key === 'ArrowLeft' && !typing) onstep(-1);
  }

  const code = $derived(modelCode(model));
</script>

<svelte:window {onkeydown} onpaste={pastePicture} />

<div class="overlay" role="presentation" onclick={(event) => event.target === event.currentTarget && onclose()}>
  <div class="viewer-dialog" role="dialog" aria-modal="true" aria-labelledby="viewer-title">
    <div class="viewer-stage">
      <div class="viewer-canvas" bind:this={viewerElement}></div>
      {#if status === 'loading'}
        <div class="viewer-status">
          {#if caching}
            <p>Please wait, caching rendered classic base...</p>
          {:else}
            <p>Loading {formatBytes(model.bytes)}…</p>
          {/if}
          <div class="progress"><span style:width="{Math.round(progress * 100)}%"></span></div>
        </div>
      {:else if status === 'error'}
        <div class="viewer-status error"><p>{errorText}</p></div>
      {/if}
      {#if showPicture && model.picture}
        <img class="viewer-picture" src={libraryUrl(model.picture)} alt={`Painted ${model.name} from the set PDF`} />
      {/if}
      <p class="viewer-help">Drag to rotate · Scroll to zoom · Right-drag to pan</p>
      {#if total > 1 && position >= 0}
        <button class="nav prev" type="button" onclick={() => onstep(-1)} aria-label="Previous model">‹</button>
        <button class="nav next" type="button" onclick={() => onstep(1)} aria-label="Next model">›</button>
      {/if}
    </div>

    <aside class="viewer-info">
      <button class="close" type="button" onclick={onclose} aria-label="Close viewer">×</button>
      <div class="card-meta">
        <span class="set-tag" data-set={model.set}>{code || set?.name}</span>
        {#if model.scale === 'xl'}<span class="pill">XL</span>{/if}
        {#if position >= 0}<span class="muted small">{position + 1} of {total}</span>{/if}
      </div>
      <h2 id="viewer-title">{model.name}</h2>
      {#if model.variant}<p class="variant">{model.variant}</p>{/if}
      <p class="muted">{set?.name}{model.section ? ` · ${model.section}` : ''}</p>

      {#if versions.length > 1}
        <div class="segmented versions" role="group" aria-label="Version">
          {#each versions as version (version.id)}
            <button type="button" class:active={version.id === model.id} aria-pressed={version.id === model.id} onclick={() => onversion(version.id)}>
              {version.id === version.baseId ? 'Standard' : version.variant}
            </button>
          {/each}
        </div>
      {/if}

      {#if owned}
        <section class="owned-counts" aria-label="My collection">
          <h3>My collection{#if versions.length > 1} <span class="hint">this version</span>{/if}</h3>
          <div class="owned-row">
            <span class="owned-label owned-unpainted"><span class="owned-dot" aria-hidden="true"></span>Printed</span>
            <div class="stepper">
              <button type="button" onclick={() => changeCounts(owned.printed - 1, owned.painted)} disabled={owned.printed === 0} aria-label="One fewer printed">−</button>
              <input type="number" min="0" max="9999" value={owned.printed} onchange={(event) => changeCounts(typed(event), owned.painted)} aria-label="How many are printed" />
              <button type="button" onclick={() => changeCounts(owned.printed + 1, owned.painted)} aria-label="One more printed">+</button>
            </div>
          </div>
          <div class="owned-row">
            <span class="owned-label owned-painted"><span class="owned-dot" aria-hidden="true"></span>Painted</span>
            <div class="stepper">
              <button type="button" onclick={() => changeCounts(owned.printed, owned.painted - 1)} disabled={owned.painted === 0} aria-label="One fewer painted">−</button>
              <input type="number" min="0" max="9999" value={owned.painted} onchange={(event) => changeCounts(owned.printed, typed(event))} aria-label="How many are painted" />
              <button type="button" onclick={() => changeCounts(owned.printed, owned.painted + 1)} aria-label="One more painted">+</button>
            </div>
          </div>
          {#if owned.printed > owned.painted}
            <button class="link small" type="button" onclick={() => changeCounts(owned.printed, owned.printed)}>Mark all {owned.printed} painted</button>
          {/if}
          {#if collectionError}<p class="error small">{collectionError}</p>{/if}
        </section>
      {/if}

      {#if model.picture}
        <button class="info-picture" type="button" onclick={() => (showPicture = !showPicture)} title="Show the picture over the 3D view">
          <img src={libraryUrl(model.picture)} alt="" />
          <span>{showPicture ? 'Hide picture' : 'Show picture'}</span>
        </button>
      {/if}

      {#if canSetPicture}
        <section class="custom-picture">
          <input bind:this={pictureInput} type="file" accept="image/jpeg,image/png,image/webp" hidden onchange={(event) => { changePicture(event.currentTarget.files?.[0] ?? null); event.currentTarget.value = ''; }} />
          <div class="custom-picture-buttons">
            <button class="button ghost" type="button" disabled={pictureSaving} onclick={() => pictureInput.click()}>
              {pictureSaving ? 'Saving…' : model.picture ? 'Replace picture' : 'Add picture'}
            </button>
            <button class="button ghost" type="button" disabled={pictureSaving || status !== 'ready'} onclick={captureView} title="Turn and zoom the block in the 3D view, then use the view as its picture">
              Use this view
            </button>
          </div>
          {#if model.picture}
            {#if model.customPicture}
              <button class="link custom-picture-remove" type="button" disabled={pictureSaving} onclick={() => changePicture(null)}>{model.pdfPicture ? 'Go back to the PDF picture' : 'Remove picture'}</button>
            {/if}
          {/if}
          <p class="muted small">Turn the block to the angle you want, then "Use this view". Or paste an image. It is saved next to the STL file.</p>
          {#if pictureError}<p class="error small">{pictureError}</p>{/if}
        </section>
      {/if}

      {#if canEditPictures && model.id === standardVersion.id}
        <section class="block-notes">
          {#if canRename}
            <label class="block-notes-name">
              <span>Name</span>
              <input type="text" bind:value={nameText} maxlength="100" placeholder={model.fileTitle ?? model.name} />
            </label>
            {#if model.fileTitle}<p class="muted small">File: {model.fileTitle}</p>{/if}
          {/if}
          {#if canRename && purposeChoices.length}
            <fieldset class="block-categories">
              <legend>Categories</legend>
              <div class="block-category-list">
                {#each purposeChoices as purpose (purpose.id)}
                  <label class={['block-category', { chosen: categoryList.includes(purpose.id) }]}>
                    <input type="checkbox" checked={categoryList.includes(purpose.id)} onchange={() => toggleCategory(purpose.id)} />
                    {purpose.label}
                  </label>
                {/each}
              </div>
              <p class="muted small">
                {#if categoryList.length}
                  Chosen by hand. Untick them all to go back to the automatic ones{(model.autoPurposes ?? model.purposes).length ? ` (${(model.autoPurposes ?? model.purposes).map(labelOf).join(', ')})` : ''}.
                {:else}
                  Automatic, from the name: {model.purposes.map(labelOf).join(', ')}. Tick categories to choose them yourself.
                {/if}
              </p>
            </fieldset>
          {/if}
          <div class="block-tags">
            <span class="block-tags-label">My tags</span>
            <div class="block-tags-box">
              {#each tagList as tag (tag)}
                <span class="block-tag">{tag}<button type="button" aria-label={`Remove the tag ${tag}`} onclick={() => (tagList = tagList.filter((item) => item !== tag))}>×</button></span>
              {/each}
              <input type="text" bind:value={tagInput} list="block-tag-choices" placeholder={tagList.length ? '' : 'printed, painted, boss room…'} onkeydown={tagKey} onblur={() => tagInput.trim() && addTags()} aria-label="Add a tag" />
              <datalist id="block-tag-choices">
                {#each tagChoices as tag (tag)}<option value={tag}></option>{/each}
              </datalist>
            </div>
          </div>
          <label>
            <span>Notes</span>
            <textarea rows="3" bind:value={notesText} placeholder="Print settings, painting notes, where it is stored…"></textarea>
          </label>
          <div class="block-notes-actions">
            <button class="button ghost small" type="button" disabled={!notesChanged || notesSaving} onclick={storeNotes}>{notesSaving ? 'Saving…' : 'Save'}</button>
            {#if notesMessage}<span class="small" class:error={notesIsError} class:muted={!notesIsError}>{notesMessage}</span>{/if}
          </div>
        </section>
      {:else if model.notes}
        <section class="block-notes"><h3>Notes</h3><p class="block-notes-text">{model.notes}</p></section>
      {/if}

      <dl class="facts">
        <dt>Size</dt><dd>{formatSize(model.size)}</dd>
        <dt>Footprint</dt><dd>{model.footprint ?? '--'} squares</dd>
        <dt>Height</dt><dd class="capitalize">{model.height ?? '--'}</dd>
        <dt>Logo</dt><dd>{model.noLock ? 'No logo (NL)' : 'Not marked NL'}</dd>
        <dt>Triangles</dt><dd>{model.triangles.toLocaleString()}</dd>
        <dt>File</dt><dd class="file-name">{fileNameOf(model)} · {formatBytes(model.bytes)}</dd>
      </dl>
      {#if canEditPictures && !isClassicGrid(model)}
        <p class="reveal-file"><button class="link" type="button" onclick={reveal} title="Open the folder with this STL in the file manager">Show in folder</button></p>
        {#if revealError}<p class="error small">{revealError}</p>{/if}
      {/if}

      {#if canDelete}
        <section class="delete-block">
          {#if deleteStep === 'idle'}
            <button class="link danger small" type="button" onclick={() => (deleteStep = 'confirm')}>Delete this custom block…</button>
          {:else}
            <p class="small">Delete <strong>{model.name}</strong>? Its STL file, notes and picture go to the trash, so you can get them back from there.</p>
            <div class="delete-block-actions">
              <button class="button danger small" type="button" disabled={deleteStep === 'deleting'} onclick={deleteBlock}>{deleteStep === 'deleting' ? 'Deleting…' : 'Delete'}</button>
              <button class="button ghost small" type="button" disabled={deleteStep === 'deleting'} onclick={() => (deleteStep = 'idle')}>Cancel</button>
            </div>
          {/if}
          {#if deleteError}<p class="error small">{deleteError}</p>{/if}
        </section>
      {/if}

      {#if !canEditPictures && model.userTags?.length}
        <ul class="tag-list">
          {#each model.userTags as tag (tag)}<li>{tag}</li>{/each}
        </ul>
      {/if}

      <div class="viewer-actions">
        <a class="button" href={libraryUrl(model.file)} download={fileNameOf(model)}>Download STL</a>
        <button class="button ghost" class:queued type="button" onclick={ontoggle} aria-pressed={queued}>
          {queued ? 'Remove from queue' : 'Add to queue'}
        </button>
      </div>
      {#if set?.pdf}
        <a class="link small" href={libraryUrl(set.pdf)} target="_blank" rel="noopener">Open the set PDF</a>
      {/if}
    </aside>
  </div>
</div>
