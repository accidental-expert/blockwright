<script>
  // Shows a running library build: a spinner, the current step, a progress bar
  // when the step has a count, the file being worked on, and the time so far.
  // The clock ticks every second, so a slow file (a large STL on a cloud drive)
  // never looks frozen. `build` is status.build from GET /api/status.
  import { onDestroy } from 'svelte';
  import { formatBytes, stopBuild } from '../lib/localApi.js';

  // compact: one line for the banner above the catalog.
  // onstopped(status): called with the new server status after Stop.
  let { build, compact = false, onstopped = () => {} } = $props();

  let stopping = $state(false);
  let stopError = $state('');

  async function stop() {
    stopping = true;
    stopError = '';
    const result = await stopBuild();
    stopping = false;
    if (result.ok) onstopped(result.body);
    else stopError = result.message;
  }

  let now = $state(Date.now());
  const timer = setInterval(() => (now = Date.now()), 1000);
  onDestroy(() => clearInterval(timer));

  const progress = $derived(build.progress);
  const counted = $derived(progress && progress.total !== null && progress.total > 0);
  const percent = $derived(counted ? Math.min(100, Math.floor((progress.done / progress.total) * 100)) : null);
  const elapsed = $derived(build.startedAt ? duration(now - Date.parse(build.startedAt)) : null);
  // Seconds since the build last said anything new.
  const quiet = $derived(progress?.at ? Math.floor((now - Date.parse(progress.at)) / 1000) : 0);

  // While copying: "12.4 of 61.2 GB · 3.5 MB/s · about 3 h 20 min left".
  const sizes = $derived.by(() => {
    if (!progress || !progress.bytesTotal) return null;
    const parts = [`${formatBytes(progress.bytesDone)} of ${formatBytes(progress.bytesTotal)}`];
    // The speed settles after a few seconds and a few MB.
    if (progress.rate > 0 && progress.bytesDone > 20e6) {
      parts.push(`${formatBytes(progress.rate)}/s`);
      const left = (progress.bytesTotal - progress.bytesDone) / progress.rate;
      parts.push(`about ${roughDuration(left)} left`);
    }
    return parts.join(' · ');
  });

  // A time left, rounded so it does not jump about.
  function roughDuration(seconds) {
    if (seconds < 90) return 'a minute';
    const minutes = Math.round(seconds / 60);
    if (minutes < 60) return `${minutes} min`;
    const hours = Math.floor(minutes / 60);
    const rest = Math.round((minutes % 60) / 10) * 10;
    return rest === 0 || rest === 60 ? `${hours + (rest === 60 ? 1 : 0)} h` : `${hours} h ${rest} min`;
  }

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
    <button class="button ghost small-button" type="button" onclick={stop} disabled={stopping} title="Stop the build. The next build continues where this one stopped.">{stopping ? 'Stopping…' : 'Stop'}</button>
  </div>

  {#if counted}
    <div class="progress-bar" role="progressbar" aria-valuemin="0" aria-valuemax={progress.total} aria-valuenow={progress.done} aria-label={progress.step}>
      <span style:width="{percent}%"></span>
    </div>
  {:else}
    <div class="progress-bar indeterminate" aria-hidden="true"><span></span></div>
  {/if}

  {#if sizes}<p class="small build-progress-sizes">{sizes}</p>{/if}
  {#if stopError}<p class="small error" role="alert">{stopError}</p>{/if}

  {#if !compact && progress?.item}
    <p class="muted small build-progress-item" title={progress.item}>{progress.item}</p>
  {/if}
  {#if !compact && quiet >= 20}
    <p class="muted small">Still working on this one ({duration(quiet * 1000)}). Large files and files in cloud folders such as pCloud or OneDrive can take a while to read.</p>
  {/if}
</div>
