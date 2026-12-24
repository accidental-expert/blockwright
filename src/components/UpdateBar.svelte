<script>
  // Says that a new version of the desktop app is out, and downloads and installs
  // it (see tools/updates.js). Nothing is downloaded before the owner clicks Update.
  // update: what GET /api/update returned. onaction(action): 'download' or 'install'.
  let { update, message = '', onaction, onlater } = $props();
</script>

<div class="update-bar" role="status">
  {#if update.status === 'ready'}
    <p><strong>Blockwright {update.latest} is ready.</strong> It is installed when you restart or close the app.</p>
    <button class="button small" type="button" onclick={() => onaction('install')}>Restart now</button>
  {:else if update.status === 'downloading'}
    <p>Downloading Blockwright {update.latest}… {update.percent}%</p>
    <progress max="100" value={update.percent} aria-label="Download progress"></progress>
  {:else}
    <p>
      {#if update.status === 'failed'}
        <span class="error">The update to {update.latest} failed: {update.error}</span>
      {:else}
        <strong>Blockwright {update.latest} is available.</strong> You have {update.version}.
      {/if}
      <a href={update.releaseUrl} target="_blank" rel="noreferrer">{update.canInstall ? "What's new" : "What's new and download"}</a>
    </p>
    {#if update.canInstall}
      <button class="button small" type="button" onclick={() => onaction('download')}>{update.status === 'failed' ? 'Try again' : 'Update'}</button>
    {/if}
  {/if}
  {#if message}<p class="error" role="alert">{message}</p>{/if}
  {#if update.status !== 'downloading'}
    <button class="button ghost small" type="button" onclick={onlater}>Later</button>
  {/if}
</div>
