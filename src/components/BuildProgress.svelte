<script>
  // Shows a running library build: a spinner, the current step, a progress bar
  // when the step has a count, the file being worked on, and the time so far.
  // The clock ticks every second, so a slow file (a large STL on a cloud drive)
  // never looks frozen. `build` is status.build from GET /api/status.
  import { onDestroy } from 'svelte';

  // compact: one line for the banner above the catalog.
  let { build, compact = false } = $props();

  let now = $state(Date.now());
  const timer = setInterval(() => (now = Date.now()), 1000);
  onDestroy(() => clearInterval(timer));

  const progress = $derived(build.progress);
  const counted = $derived(progress && progress.total !== null && progress.total > 0);
  const percent = $derived(counted ? Math.min(100, Math.floor((progress.done / progress.total) * 100)) : null);
  const elapsed = $derived(build.startedAt ? duration(now - Date.parse(build.startedAt)) : null);
  // Seconds since the build last said anything new.
  const quiet = $derived(progress?.at ? Math.floor((now - Date.parse(progress.at)) / 1000) : 0);

  function duration(ms) {
    const seconds = Math.max(0, Math.floor(ms / 1000));
    const minutes = Math.floor(seconds / 60);
    if (minutes === 0) return `${seconds} s`;
    const hours = Math.floor(minutes / 60);
    if (hours === 0) return `${minutes} min ${seconds % 60} s`;
    return `${hours} h ${minutes % 60} min`;
  }
</script>

<div class="build-progress" class:compact role="status" aria-live="polite">
  <div class="build-progress-head">
    <span class="spinner" aria-hidden="true"></span>
    <strong class="build-progress-step">{progress?.step ?? 'Starting the library build'}</strong>
    {#if counted}
      <span class="build-progress-count">{progress.done.toLocaleString()} of {progress.total.toLocaleString()} ({percent}%)</span>
    {/if}
    {#if elapsed}<span class="muted build-progress-time">{elapsed}</span>{/if}
  </div>

  {#if counted}
    <div class="progress-bar" role="progressbar" aria-valuemin="0" aria-valuemax={progress.total} aria-valuenow={progress.done} aria-label={progress.step}>
      <span style:width="{percent}%"></span>
    </div>
  {:else}
    <div class="progress-bar indeterminate" aria-hidden="true"><span></span></div>
  {/if}

  {#if !compact && progress?.item}
    <p class="muted small build-progress-item" title={progress.item}>{progress.item}</p>
  {/if}
  {#if !compact && quiet >= 20}
    <p class="muted small">Still working on this one ({duration(quiet * 1000)}). Large files and files in cloud folders such as pCloud or OneDrive can take a while to read.</p>
  {/if}
</div>
