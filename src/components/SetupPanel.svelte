<script>
  import { untrack } from 'svelte';
  import { folderSize, formatBytes, saveSettings } from '../lib/localApi.js';
  import FolderPicker from './FolderPicker.svelte';
  import BuildProgress from './BuildProgress.svelte';

  // status: what GET /api/status returned (see localApi.js).
  // onsaved(status): called with the new status after the server saved the settings.
  // onclose: shown as a "Back to the catalog" button when given.
  // update: the desktop app's self-update state, or null (see tools/updates.js); onupdate(request) changes it.
  let { status, onsaved, onclose = null, update = null, onupdate = null } = $props();

  // The form starts with the saved settings and is not reset when the status updates.
  let stlFolder = $state(untrack(() => status.settings.stlFolder));
  let organize = $state(untrack(() => status.settings.organize === true));
  // Without organize, the server uses the library folder in the project, so the field starts empty.
  let libraryFolder = $state(untrack(() => (status.settings.organize ? status.settings.libraryFolder : '')));
  // Print plates go to 3mf-Plates/ in the STL folder unless the owner chooses another folder.
  let otherPlates = $state(untrack(() => !!status.settings.platesFolder));
  let platesFolder = $state(untrack(() => status.settings.platesFolder ?? ''));
  let errors = $state({});
  let message = $state('');
  let saving = $state(false);
  // Which field the folder picker fills: 'stlFolder', 'libraryFolder', 'platesFolder' or null when closed.
  let picking = $state(null);

  const build = $derived(status.build);
  const skippedCount = $derived(build.skippedCount ?? 0);

  // The log box shows everything it has after a failure, and the last lines while building.
  let logBox = $state(null);
  $effect(() => {
    if (logBox && build.status === 'failed') logBox.scrollTop = logBox.scrollHeight;
  });

  let copied = $state('');
  async function copyLog() {
    const text = [
      build.about,
      `Library build: ${build.status}`,
      ...(build.error ? [build.error] : []),
      ...(skippedCount > 0 ? ['', `Skipped: ${skippedCount}`, ...build.skipped.map(({ path, reason }) => `  ${path}: ${reason}`)] : []),
      '',
      ...build.log
    ].join('\n');
    try {
      await navigator.clipboard.writeText(text);
      copied = 'Copied. It contains file and folder names from this computer.';
    } catch {
      copied = 'The log could not be copied. Select the text in the box instead.';
    }
  }

  // With organize on: how much will be copied, and whether it fits. Asked again
  // half a second after the folders stop changing.
  let estimate = $state(null); // { stlFiles, pdfFiles, bytes, freeBytes } or null
  $effect(() => {
    const from = stlFolder;
    const to = libraryFolder;
    if (!organize || !from.trim()) {
      estimate = null;
      return;
    }
    let cancelled = false;
    const timer = setTimeout(async () => {
      const result = await folderSize(from, to);
      if (!cancelled) estimate = result.ok ? result.body : null;
    }, 500);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  });
  const running = $derived(build.status === 'running');

  async function submit(event) {
    event.preventDefault();
    saving = true;
    message = '';
    const result = await saveSettings({ stlFolder, organize, libraryFolder, platesFolder: otherPlates ? platesFolder : '' });
    saving = false;
    errors = result.errors ?? {};
    if (result.ok) onsaved(result.status);
    else message = result.message;
  }
</script>

<section class="setup" aria-labelledby="setup-title">
  <h2 id="setup-title">Set up Blockwright</h2>
  <p class="muted">
    Choose the folder with your downloaded Dungeon Blocks STL files and PDFs. Blockwright only reads this folder.
    It cuts a picture of each block from the PDFs, and converts the XL blocks for the classic grid.
  </p>

  {#if status.problem}
    <p class="setup-message error" role="alert">{status.problem}</p>
  {/if}

  <form class="generator-fields" onsubmit={submit}>
    <label class="generator-field">
      <span>STL folder <span class="hint">choose it with Browse, or paste the full path, such as {status.pathExample}</span></span>
      <span class="folder-input">
        <input type="text" name="stlFolder" bind:value={stlFolder} disabled={running} aria-invalid={!!errors.stlFolder} spellcheck="false" autocomplete="off" />
        <button class="button ghost" type="button" disabled={running} onclick={() => (picking = 'stlFolder')}>Browse…</button>
      </span>
      {#if errors.stlFolder}<span class="error">{errors.stlFolder}</span>{/if}
    </label>

    <label class="generator-check">
      <input type="checkbox" name="organize" bind:checked={organize} disabled={running} />
      <span>Keep a local copy of the STL files (faster when they are on a cloud or network drive)</span>
    </label>
    <p class="setup-note muted">
      {#if organize}
        {#if estimate}
          This copies about <strong>{formatBytes(estimate.bytes)}</strong> ({estimate.stlFiles.toLocaleString()} STL files and {estimate.pdfFiles} PDFs).
          If your STL folder is on a cloud or network drive, each file may be downloaded as it is copied, which can take <strong>several hours</strong>.
          You can stop the build at any time; the next build continues where it stopped.
          The copy is only a cache: your notes, pictures and custom blocks stay next to the STL files, so the copy can be deleted and made again at any time.
        {:else}
          The copies need about as much disk space as the STL folder.
        {/if}
      {:else}
        When unticked, Blockwright reads the STL files where they are, and keeps its pictures and catalog in {status.defaultLibraryFolder ?? 'its own library folder'}.
      {/if}
    </p>

    {#if organize}
      <label class="generator-field">
        <span>Folder for the local copy <span class="hint">a new or empty folder</span></span>
        <span class="folder-input">
          <input type="text" name="libraryFolder" bind:value={libraryFolder} disabled={running} aria-invalid={!!errors.libraryFolder} spellcheck="false" autocomplete="off" />
          <button class="button ghost" type="button" disabled={running} onclick={() => (picking = 'libraryFolder')}>Browse…</button>
        </span>
        {#if errors.libraryFolder}<span class="error">{errors.libraryFolder}</span>{/if}
      </label>
    {:else if errors.libraryFolder}
      <p class="setup-message error" role="alert">{errors.libraryFolder}</p>
    {/if}

    {#if organize && estimate && estimate.freeBytes !== null && estimate.freeBytes < estimate.bytes}
      <p class="setup-message error" role="alert">The drive for the local copy has only {formatBytes(estimate.freeBytes)} free, and the copies need about {formatBytes(estimate.bytes)}.</p>
    {/if}

    <label class="generator-check">
      <input type="checkbox" name="otherPlates" bind:checked={otherPlates} disabled={running} />
      <span>Save print plates in another folder</span>
    </label>
    <p class="setup-note muted">
      {#if otherPlates}
        <strong>Not recommended.</strong> Print plates normally go to 3mf-Plates/ in your STL folder, next to your layouts and block notes, so they are kept with your STL files.
        When this option is ticked, don't choose a folder inside the local copy folder. That only holds files Blockwright can regenerate from your STL folder.
      {:else}
        When unticked, print plates (a 3MF and a plate list) go into 3mf-Plates/ in the STL folder you chose above.
      {/if}
    </p>
    {#if otherPlates}
      <label class="generator-field">
        <span>Folder for print plates</span>
        <span class="folder-input">
          <input type="text" name="platesFolder" bind:value={platesFolder} disabled={running} aria-invalid={!!errors.platesFolder} spellcheck="false" autocomplete="off" />
          <button class="button ghost" type="button" disabled={running} onclick={() => (picking = 'platesFolder')}>Browse…</button>
        </span>
        {#if errors.platesFolder}<span class="error">{errors.platesFolder}</span>{/if}
      </label>
    {/if}

    {#if message}<p class="setup-message error" role="alert">{message}</p>{/if}

    <div class="setup-actions">
      <button class="button" type="submit" disabled={running || saving}>{saving ? 'Checking…' : 'Save and build the library'}</button>
      {#if onclose}<button class="button ghost" type="button" onclick={onclose}>Back to the catalog</button>{/if}
    </div>
  </form>

  {#if running || build.status === 'failed' || build.status === 'stopped' || skippedCount > 0}
    <div class="setup-build" aria-live="polite">
      {#if running}
        <h3>Building the library</h3>
        <BuildProgress {build} onstopped={onsaved} />
        <p class="muted">The catalog shows once the build has listed your STL files. Files that the catalog has no stored measurements for are read first, which takes longer.</p>
      {:else if build.status === 'stopped'}
        <h3>The library build is stopped</h3>
        <p class="muted">Click "Save and build the library", or restart Blockwright, to continue where it stopped.</p>
      {:else if build.status === 'failed'}
        <h3 class="error">The library build failed</h3>
        <p class="error setup-error">{build.error}</p>
      {/if}
      {#if skippedCount > 0}
        <h3>{skippedCount.toLocaleString()} {skippedCount === 1 ? 'file or folder' : 'files or folders'} could not be read</h3>
        <p class="muted">Blockwright skipped these and tries them again the next time it starts. Check that you can open them, and that files on a cloud drive are downloaded to this computer.</p>
        <ul class="setup-skipped">
          {#each build.skipped as file, index (index)}
            <li><strong>{file.path}</strong>: {file.reason}</li>
          {/each}
          {#if skippedCount > build.skipped.length}<li>and {(skippedCount - build.skipped.length).toLocaleString()} more</li>{/if}
        </ul>
      {/if}
      {#if build.log.length > 0}
        {#if build.status !== 'done'}
          <pre class="setup-log" bind:this={logBox}>{(build.status === 'failed' ? build.log : build.log.slice(-12)).join('\n')}</pre>
        {/if}
        {#if !running}
          <div class="setup-actions">
            <button class="button ghost small" type="button" onclick={copyLog}>Copy log</button>
            <span class="muted small" role="status">{copied}</span>
          </div>
          {#if build.logFile}<p class="setup-note muted">The full log is saved in {build.logFile}</p>{/if}
        {/if}
      {/if}
    </div>
  {/if}

  {#if update}
    <div class="setup-updates">
      <h3>Updates</h3>
      <p aria-live="polite">
        You have Blockwright {update.version}.
        {#if update.status === 'checking'}Checking…
        {:else if update.status === 'current'}This is the newest version.
        {:else if update.latest}Version {update.latest} is out.
        {:else if update.status === 'failed'}<span class="error">The check failed: {update.error}</span>
        {/if}
      </p>
      <label class="generator-check">
        <input type="checkbox" name="checkForUpdates" checked={update.auto} onchange={(event) => onupdate({ auto: event.currentTarget.checked })} />
        <span>Look for a new version on GitHub when Blockwright starts</span>
      </label>
      <button class="button ghost small" type="button" disabled={['checking', 'downloading', 'ready'].includes(update.status)} onclick={() => onupdate({ action: 'check' })}>Check now</button>
    </div>
  {/if}
</section>

{#if picking}
  <FolderPicker
    title={{ stlFolder: 'Choose your Dungeon Blocks folder', libraryFolder: 'Choose a folder for the local copy', platesFolder: 'Choose a folder for print plates' }[picking]}
    start={{ stlFolder, libraryFolder, platesFolder }[picking]}
    canCreate={picking !== 'stlFolder'}
    onpick={(path) => {
      if (picking === 'stlFolder') stlFolder = path;
      else if (picking === 'libraryFolder') libraryFolder = path;
      else platesFolder = path;
      picking = null;
    }}
    onclose={() => (picking = null)}
  />
{/if}
