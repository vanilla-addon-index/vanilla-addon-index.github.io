<script lang="ts">
	import { COLLECTIONS } from '#lib/collections.ts';
	import type { EntryType } from '#lib/types.ts';

	// Without a type, such as for an addon that is gone, there is nothing to say.
	// `special` leaves ordinary addons out, for button labels: "Add link to Questie Addon"
	// would read as part of the name.
	let { type, special = false, class: extra = '' }: { type: EntryType | undefined; special?: boolean; class?: string } = $props();
</script>

<!-- Which collection an entry is in, wherever entries of every collection are listed together. -->
{#if type && !(special && type === 'addon')}
	<span class={['admin-badge shrink-0 border-border font-sans text-muted', extra]}>{COLLECTIONS[type].badge}</span>
{/if}
