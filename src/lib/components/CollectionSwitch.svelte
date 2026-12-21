<script lang="ts">
 import type { EntryType } from '#lib/types.ts';
 import { COLLECTIONS } from '#lib/collections.ts';
 let { value, onchange }: { value: EntryType; onchange: (value: EntryType) => void } = $props();
 // Forever is for another client, so it sits in its own box, as far from the 1.12 lists
 // as the sort box is from the search field.
 const boxes: EntryType[][] = [['addon', 'dll'], ['forever']];
</script>
<div class="flex gap-2" role="group" aria-label="Collection">
 {#each boxes as box (box[0])}
  <div class={['flex h-[calc(2.25rem+2px)] border border-border bg-bg p-1', box.length > 1 ? 'flex-[2]' : 'flex-1']}>
   {#each box as type (type)}
    <button type="button" aria-pressed={value === type}
     class={['min-h-0 flex-1 px-2 text-sm font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-accent', value === type ? 'bg-raised text-accent shadow-sm' : 'text-muted hover:text-fg']}
     onclick={() => onchange(type)}>{COLLECTIONS[type].label}</button>
   {/each}
  </div>
 {/each}
</div>
