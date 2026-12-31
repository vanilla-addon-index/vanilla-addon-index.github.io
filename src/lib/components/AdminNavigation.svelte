<script lang="ts">
	import {resolve} from '$app/paths';
	import {page} from '$app/state';
	import {adminBadgeCounts} from '#lib/admin-badges.svelte.ts';
	import {duplicateCount, loadDuplicates} from '#lib/duplicate-matches.svelte.ts';
	const possibleDuplicates = $derived(duplicateCount());
	// The count is an extra here; the Duplicates page itself reports a failed load.
	$effect(() => { loadDuplicates().catch(() => {}); });
	const counts = $derived(adminBadgeCounts());
	const tabs = [
		{path:'/admin/import',label:'Import'},
		{path:'/admin/reports',label:'Reports'},
		{path:'/admin/edits',label:'Edit reviews'},
		{path:'/admin/duplicates',label:'Possible duplicates'},
		{path:'/admin/groups',label:'Grouped addons'},
		{path:'/admin/log',label:'Log'},
		{path:'/admin/trash',label:'Trash'},
		{path:'/admin/users',label:'Users'}
	] as const;
</script>

<nav class="section-navigation panel mt-2 grid grid-cols-2 px-1 sm:flex md:flex-wrap" aria-label="Admin">
	{#each tabs as tab (tab.path)}
		{const active=$derived(page.url.pathname.startsWith(resolve(tab.path)))}
		<a href={resolve(tab.path)} aria-current={active?'page':undefined}
			class={['flex min-w-0 items-center justify-center gap-x-admin-badge px-2 py-0.5 text-center text-sm font-bold transition-colors duration-100 hover:bg-raised hover:text-accent sm:flex-auto sm:whitespace-nowrap',active?'text-accent':'text-muted']}>
			<span>{tab.label}</span>
			{#if tab.path==='/admin/import' && counts.imports}<span class="admin-badge border-accent/30 text-accent tabular-nums">{counts.imports}</span>{/if}
			{#if tab.path==='/admin/edits' && counts.edits}<span class="admin-badge border-accent/30 text-accent tabular-nums">{counts.edits}</span>{/if}
			{#if tab.path==='/admin/duplicates' && possibleDuplicates}<span class="admin-badge border-accent/30 text-accent tabular-nums">{possibleDuplicates}</span>{/if}
			{#if tab.path==='/admin/reports' && counts.reports}<span class="admin-badge border-accent/30 text-accent tabular-nums">{counts.reports}</span>{/if}
		</a>
	{/each}
</nav>
