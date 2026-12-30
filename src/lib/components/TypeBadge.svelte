<script lang="ts">
	import { COLLECTIONS, entryType } from '#lib/collections.ts';
	import type { EntryType } from '#lib/types.ts';

	// Ordinary addons are left unmarked unless every entry should say what it is.
	let { type, always = false, class: extra = '' }: { type: EntryType | undefined; always?: boolean; class?: string } = $props();
	const known = $derived(entryType(type));
</script>

<!-- Which collection an entry is in, wherever entries of every collection are listed together. -->
{#if always || known !== 'addon'}
	<span class={['admin-badge shrink-0 border-border font-sans text-muted', extra]}>{COLLECTIONS[known].badge}</span>
{/if}
