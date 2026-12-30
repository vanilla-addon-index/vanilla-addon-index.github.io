<script lang="ts">
	import { entryHref } from '#lib/entry-href.ts';
	import TypeBadge from '#lib/components/TypeBadge.svelte';
	import { auth } from '#lib/auth.svelte.ts';
	import { store } from '#lib/addons.svelte.ts';
	import { supabase } from '#lib/supabase.ts';
	import { byCodeUpdate } from '#lib/addon-sort.ts';
	import { formatUpdateDate } from '#lib/addon-update.ts';
	let { query = '' }: { query?: string } = $props();
	let ids = $state<number[]>([]), loading = $state(true), error = $state('');
	let retry = $state(0);
	const favorites = $derived(store.addons.filter((a) => ids.includes(a.id)).sort(byCodeUpdate));
	const matching = $derived(favorites.filter(addon => [addon.name, addon.description, addon.category, ...addon.versions.map(version => version.url)].join(' ').toLowerCase().includes(query.trim().toLowerCase())));
	$effect(() => {
		const user = auth.session?.user.id;
		void retry;
		let active = true;
		ids = []; loading = true; error = '';
		if (user && supabase) {
			supabase.from('addon_favorites').select('addon_id').eq('user_id', user).then(({ data, error: refused }) => {
				if (!active) return;
				ids = data?.map((row) => row.addon_id) ?? []; error = refused?.message ?? ''; loading = false;
			});
		}
		return () => { active = false; };
	});
</script>

<section class="mb-5" aria-labelledby="favorites-title">
	<h2 id="favorites-title" class="label">Your favorites</h2>
	<div class="panel">
		{#if error}
			<p class="px-3 py-3 text-danger" role="alert">Could not load favorites: {error}</p>
			<button class="btn m-3 mt-0" onclick={() => retry++}>Try again</button>
		{:else if loading || !store.loaded}
			<p class="px-3 py-2 text-center text-muted">Loading favorites…</p>
		{:else}
			<ul>
				{#each matching as addon (addon.id)}
					{const date = $derived(formatUpdateDate(addon.code_update?.date))}
					<li class="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-b border-border px-3 py-2 last:border-b-0">
						<span class="flex min-w-0 items-center gap-2">
							<a class="min-w-0 font-bold [overflow-wrap:anywhere] hover:text-accent" href={entryHref(addon)}>{addon.name}</a>
							<TypeBadge type={addon.entry_type} />
						</span>
						<span class="text-sm text-muted">Last update:
							{#if date}
								<time class="text-fg" datetime={addon.code_update?.date}>{date}</time>
							{:else}Unknown{/if}
						</span>
					</li>
				{:else}
					<li class="px-3 py-2 text-center text-muted">{favorites.length ? 'No favorites match your search.' : 'No favorites yet. Open an addon and choose “Add to favorites.”'}</li>
				{/each}
			</ul>
		{/if}
	</div>
</section>
