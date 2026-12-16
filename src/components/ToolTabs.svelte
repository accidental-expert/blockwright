<script>
  // The tabs that switch between the block-making tools: Kitbash, Merge blocks
  // and Make a grid. `current` is the open tool's id; `onswitch(id)` opens another.
  const TOOLS = [
    { id: 'kitbash', label: 'Kitbash' },
    { id: 'merge', label: 'Merge blocks' },
    { id: 'grid', label: 'Make a grid' }
  ];
  let { current, onswitch } = $props();
</script>

<div class="mode-tabs" role="tablist" aria-label="Tool">
  {#each TOOLS as tool (tool.id)}
    <button type="button" role="tab" aria-selected={tool.id === current} class:chosen={tool.id === current} onclick={() => tool.id !== current && onswitch(tool.id)}>{tool.label}</button>
  {/each}
</div>
