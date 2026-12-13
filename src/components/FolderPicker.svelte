<script>
  // Picks a folder on the computer that runs the Blockwright server.
  // The browser cannot read real folder paths, so the server lists them
  // (POST /api/folders, see tools/folders.js).
  import { onMount } from 'svelte';
  import { listFolders } from '../lib/localApi.js';

  // start: the folder to open first ('' = home). onpick(path) gets the chosen folder.
  // showHidden lists hidden folders too, such as a program's settings folder.
  // canCreate shows a New folder button.
  let { title = 'Choose a folder', start = '', canCreate = false, showHidden = false, onpick, onclose } = $props();
  let naming = $state(false); // the new-folder name box is open
  let newName = $state('');

  async function create(event) {
    event.preventDefault();
    loading = true;
    const result = await listFolders(listing.path, newName, showHidden);
    loading = false;
    if (!result.ok) {
      message = result.message;
      return;
    }
    listing = result.listing;
    typed = listing.path;
    message = '';
    naming = false;
    newName = '';
  }

  let listing = $state(null);
  let message = $state('');
  let loading = $state(false);
  let typed = $state('');

  async function open(path) {
    loading = true;
    const result = await listFolders(path, undefined, showHidden);
    loading = false;
    if (!result.ok) {
      message = result.message;
      return;
    }
    listing = result.listing;
    typed = listing.path;
    message = listing.problem ?? '';
  }

  const join = (name) => {
    const path = listing.path;
    const sep = path.includes('\\') && !path.includes('/') ? '\\' : '/';
    return path.endsWith(sep) ? path + name : path + sep + name;
  };

  function keydown(event) {
    if (event.key !== 'Escape') return;
    if (naming) {
      naming = false;
      newName = '';
    } else onclose();
  }

  onMount(() => open(start));
</script>

<svelte:window onkeydown={keydown} />

<div class="overlay folder-overlay" role="presentation" onclick={(event) => event.target === event.currentTarget && onclose()}>
  <div class="folder-dialog" role="dialog" aria-modal="true" aria-labelledby="folder-title">
    <header class="plates-head">
      <h2 id="folder-title">{title}</h2>
      <button class="close" type="button" onclick={onclose} aria-label="Close">×</button>
    </header>

    <form class="folder-path" onsubmit={(event) => { event.preventDefault(); open(typed); }}>
      <button class="button ghost" type="button" disabled={!listing?.parent || loading} onclick={() => open(listing.parent)} aria-label="Up one folder" title="Up one folder">↑</button>
      <input type="text" bind:value={typed} spellcheck="false" autocomplete="off" aria-label="Folder path" />
      <button class="button ghost" type="submit" disabled={loading}>Go</button>
    </form>

    {#if listing}
      <nav class="folder-places" aria-label="Places">
        {#each listing.places as place (place.path)}
          <button class="folder-place" type="button" class:current={place.path === listing.path} onclick={() => open(place.path)}>{place.label}</button>
        {/each}
      </nav>

      <ul class="folder-list" aria-busy={loading}>
        {#each listing.folders as name (name)}
          <li><button type="button" onclick={() => open(join(name))}>📁 {name}</button></li>
        {:else}
          <li class="muted">No folders here.</li>
        {/each}
      </ul>

      <p class="muted small">
        {#if listing.stlFiles || listing.pdfFiles}
          This folder holds {listing.stlFiles} STL file{listing.stlFiles === 1 ? '' : 's'} and {listing.pdfFiles} PDF{listing.pdfFiles === 1 ? '' : 's'} directly. Subfolders count too.
        {:else}
          STL files in subfolders count too, so choose the folder that holds all your sets.
        {/if}
      </p>
    {/if}

    {#if naming}
      <form class="folder-path" onsubmit={create}>
        <!-- svelte-ignore a11y_autofocus -->
        <input type="text" bind:value={newName} placeholder="New folder name" aria-label="New folder name" spellcheck="false" autocomplete="off" autofocus />
        <button class="button" type="submit" disabled={loading || !newName.trim()}>Make it</button>
        <button class="button ghost" type="button" onclick={() => { naming = false; newName = ''; }}>Cancel</button>
      </form>
    {/if}

    {#if message}<p class="setup-message error" role="alert">{message}</p>{/if}

    <div class="setup-actions">
      <button class="button" type="button" disabled={!listing || loading} onclick={() => onpick(listing.path)}>Use this folder</button>
      {#if canCreate && !naming}
        <button class="button ghost" type="button" disabled={!listing || loading} onclick={() => { naming = true; message = ''; }}>New folder…</button>
      {/if}
      <button class="button ghost" type="button" onclick={onclose}>Cancel</button>
    </div>
  </div>
</div>
