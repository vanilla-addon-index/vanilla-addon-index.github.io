<script lang="ts">
	import { entryHref } from '#lib/entry-href.ts';
	import { tick, untrack } from 'svelte';
	import ResponsiveSidebar from '#lib/components/ResponsiveSidebar.svelte';
	import { similarAddon, publishedForkParent, isWikiPage, type ReviewNote } from '#lib/import-review.ts';
	import { COLLECTIONS, ENTRY_TYPES, FOREVER_INTERFACE, nameSpace } from '#lib/collections.ts';
	import { store } from '#lib/addons.svelte.ts';
	import { auth } from '#lib/auth.svelte.ts';
	import ImportEntry from '#lib/components/ImportEntry.svelte';
	import AdminNavigation from '#lib/components/AdminNavigation.svelte';
	import DiscordUpload from '#lib/components/DiscordUpload.svelte';
	import { CATEGORIES, SITE_NAME } from '#lib/config.ts';
	import { hasMoreImports, imports, loadMoreImports, loadQueue, selectQueue, restore, reviewEntryType, type QueueItem, type QueueView as View } from '#lib/imports.svelte.ts';
	import { linkAuthor, linkKey } from '#lib/links.ts';
	import type { Addon } from '#lib/types.ts';
	import { WIKI_NAME } from '#lib/wiki.ts';

	const FILTERS = {
		all: 'All',
		fine: 'Looks fine',
		duplicate: 'Possible versions',
		wiki: 'Wiki pages'
	} as const;
	type Verdict = Exclude<keyof typeof FILTERS, 'all'> | 'incomplete' | 'problem' | 'dead';
	// Review buckets are exclusive: missing details and repository issues need review
	// before an entry can be treated as fine or as a possible version.
	// Decided lists are separate: manual rejections and automatically filed dead links.

	// The interface number a 1.12 addon declares in its .toc file.
	const VANILLA_INTERFACE = 11200;

	let view = $state<View>('all');
	let query = $state('');
	let entryType = $state('');
	// Position of the entry the keyboard shortcuts act on.
	let current = $state(0);
	let entries = $state<HTMLElement>();
	let notice = $state('');
	let error = $state('');

	let previousQuery = '';
	let needsCounts = true;
	$effect(() => {
		const next = { view, query: query.trim(), entryType };
		if (!auth.isAdmin) return;
		const delay = next.query === previousQuery ? 0 : 250;
		previousQuery = next.query;
		untrack(() => selectQueue(next));
		const timer = setTimeout(async () => {
			try {
				if (await loadQueue(needsCounts)) needsCounts = false;
			} catch (e) { error = (e as Error).message; }
		}, delay);
		return () => clearTimeout(timer);
	});

	// Names compare without case, spaces or punctuation: "Big Wigs" is "bigwigs".
	const plain = (name: string) => name.toLowerCase().replace(/[^a-z0-9]/g, '');

	// Names only match within a name space: a Forever port may share its name with the 1.12 addon.
	const liveByName = $derived(new Map(store.addons.map((a) => [`${nameSpace(a.entry_type)}:${plain(a.name)}`, a])));
	const liveIn = (item: QueueItem) => store.addons.filter((a) => nameSpace(a.entry_type) === nameSpace(reviewEntryType(item)));
	const liveSameName = (item: QueueItem) => liveByName.get(`${nameSpace(reviewEntryType(item))}:${plain(item.name)}`);
	const liveByKey = $derived(
		new Map(store.addons.flatMap((a) => a.versions.map((v) => [linkKey(v.url), a] as const)))
	);

	interface Review {
		verdict: Verdict;
		// The one-line suggestion shown first.
		advice: string;
		notes: ReviewNote[];
		// A live addon this entry probably belongs to.
		match?: Addon;
		forkMatch?: Addon;
		// What approving it untouched would publish without: any of category, author,
		// description and link.
		missing: string[];
	}

	// The author is the one the link names, which is what approving publishes.
	function gaps(item: QueueItem) {
		const missing: string[] = [];
		if (!(item.returned_link || item.category_chosen) || (item.entry_type !== 'dll' && !(CATEGORIES as readonly string[]).includes(item.category))) {
			missing.push('category');
		}
		if (!(item.returned_link?.author || linkAuthor(item.url))) missing.push('author');
		if (!item.description.trim()) missing.push('description');
		if (!item.url.trim()) missing.push('link');
		return missing;
	}

	function review(item: QueueItem): Review {
		const forkMatch = publishedForkParent(item.review_stats?.fork_of, liveIn(item));
		const judged = judge(item);
		const existing = liveSameName(item) || forkMatch;
		const missing = existing ? [] : gaps(item);
		if (isWikiPage(item.url)) return { ...judged, forkMatch, missing, verdict: 'wiki' };
		if (judged.verdict === 'dead') return { ...judged, forkMatch, missing };
		return { ...judged, forkMatch, missing, verdict: missing.length || judged.verdict === 'problem' ? 'incomplete' : judged.verdict };
	}

	function judge(item: QueueItem): Omit<Review, 'missing'> {
		const notes: ReviewNote[] = [];
		const missing = gaps(item);
		const stats = item.review_stats;
		const name = plain(item.name);
		const sameName = liveByName.get(`${nameSpace(reviewEntryType(item))}:${name}`);
		const forkParent = publishedForkParent(stats?.fork_of, liveIn(item));
		const similar = sameName ? undefined : similarAddon(item.name, liveIn(item));
		const wikiMain = item.group_key ? liveByKey.get(item.group_key) : undefined;
		const confirmedMatch = wikiMain ?? sameName ?? forkParent;
		const match = confirmedMatch ?? similar;
		const movedTo = stats?.canonical && stats.canonical !== item.key ? stats.canonical : undefined;
		const renamedLive = movedTo ? liveByKey.get(movedTo) : undefined;
		const year = stats?.pushed_at ? new Date(stats.pushed_at).getFullYear() : undefined;

		// Facts always come first, in the same order. Warnings and relationships follow.
		notes.push({ label: 'Updated', value: year ? String(year) : 'Unknown' });
		if (stats && !stats.missing) notes.push({ label: 'Stars', value: String(stats.stars) });
		notes.push({ label: 'Client', value: stats?.interface === VANILLA_INTERFACE ? '1.12' : stats?.interface === FOREVER_INTERFACE ? 'Forever' : stats?.interface != null ? String(stats.interface) : 'Unknown' });
		if (missing.length && !sameName && !forkParent) notes.push({ label: 'Missing', value: missing.join(', '), tone: 'warning' });
		if (sameName) notes.push({ label: 'Page', value: sameName.name, type: sameName.entry_type });
		if (item.group_key && (!wikiMain || wikiMain !== sameName)) notes.push({ label: 'Wiki version', value: wikiMain?.name ?? `${item.group_key} (not live)`, type: wikiMain?.entry_type });
		if (forkParent || stats?.fork_of) notes.push({
			label: 'Fork of', value: forkParent?.name ?? stats!.fork_of!, type: forkParent?.entry_type,
			href: forkParent ? entryHref(forkParent) : `https://${stats!.fork_of!}`
		});
		if (similar) notes.push({ label: 'Name variant of', value: similar.name, type: similar.entry_type, tone: 'warning', href: entryHref(similar) });
		if ((item.same_name_count ?? 0) > 1) notes.push({ label: 'Queue', value: 'Same name twice', tone: 'warning' });
		if (movedTo) notes.push({ label: 'Moved to', value: movedTo });
		if (item.parent) notes.push({ label: 'Extends', value: item.parent });
		if (item.alts.length) notes.push({ label: 'Wiki versions', value: String(item.alts.length) });
		if (item.problem) notes.push({ label: 'Publish failed', value: item.problem, tone: 'danger' });

		if (stats?.missing) return { verdict: 'dead', advice: 'Dead link', notes, match };
		if (renamedLive) return { verdict: 'duplicate', advice: `Already live · ${renamedLive.name}`, notes };
		if (sameName) return { verdict: 'fine', advice: 'Add to existing page', notes, match: sameName };
		if (forkParent) return { verdict: 'fine', advice: 'Fork · existing page', notes, match: forkParent };
		if (confirmedMatch) return { verdict: 'duplicate', advice: 'Possible version', notes, match };
		if (similar) return { verdict: 'duplicate', advice: 'Similar name · check match', notes, match: similar };
		if (missing.length) return { verdict: 'incomplete', advice: 'Incomplete', notes };
		return { verdict: 'fine', advice: 'Ready', notes };
	}

	const page = $derived(view === 'dead' || view === 'rejected' ? [] : imports.items.map(item => ({ item, ...review(item) })));
	const onPage = $derived(imports.items.length);

	function show(next: View) {
		view = next;
		current = 0;
		entries?.scrollTo(0, 0);
	}

	// Entries leave the list the moment they are decided, so several can be handled in a row
	// without waiting.
	// A decision that worked says nothing: the entry leaving the list is the confirmation.
	// What an action does report stays until the next one.
	async function run(action: () => Promise<string>) {
		error = '';
		notice = '';
		try {
			notice = await action();
		} catch (e) {
			error = (e as Error).message;
		}
	}

	const canRestore = (item: QueueItem) => auth.isOwner || !item.rejected_by_owner;
	const restoreOne = (item: QueueItem) =>
		run(async () => {
			if (!canRestore(item)) throw new Error('Only the owner can restore this rejection.');
			await restore([item.id]);
			return '';
		});

	// The shortcuts act on the highlighted entry through its own buttons and fields, so
	// they publish what its fields say at that moment.
	const within = (what: string) => entries?.querySelector<HTMLElement>(`[data-entry="${current}"] [data-act="${what}"]`);

	async function move(by: number) {
		current = Math.max(0, Math.min(onPage - 1, current + by));
		await tick();
		const summary = within('review');
		summary?.focus({ preventScroll: true });
		(summary ?? entries?.querySelector(`[data-entry="${current}"]`))?.scrollIntoView({ block: 'nearest' });
	}

	function shortcut(event: KeyboardEvent) {
		if (event.ctrlKey || event.metaKey || event.altKey) return;
		if (event.target instanceof HTMLElement && event.target.closest('input, textarea, select, dialog')) return;
		const key = event.key.toLowerCase();
		if (key === 'j' || key === 'arrowdown') move(1);
		else if (key === 'k' || key === 'arrowup') move(-1);
		else if (view === 'dead') return;
		else if (view === 'rejected') {
			const item = imports.items[current];
			if (!item || key !== 'u') return;
			restoreOne(item);
		} else {
			const action = { a: 'approve', r: 'reject', e: 'name', v: 'version' }[key];
			if (!action) return;
			const control = within(action);
			if (action === 'name') control?.focus();
			else control?.click();
		}
		event.preventDefault();
	}

	// A decided entry leaves the list, so the highlight may point past the end.
	$effect(() => {
		if (current > Math.max(0, onPage - 1)) current = Math.max(0, onPage - 1);
	});
</script>

<svelte:head>
	<title>Import · {SITE_NAME}</title>
</svelte:head>

<svelte:window onkeydown={auth.isAdmin ? shortcut : undefined} />

{#snippet entry(item: QueueItem, index: number, body: import('svelte').Snippet)}
	<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
	<div
		data-entry={index}
		class={[
			'border-b border-l-2 border-border px-3 py-2 last:border-b-0',
			index === current ? 'border-l-accent bg-raised' : 'border-l-transparent'
		]}
		onclick={() => (current = index)}
	>
		<div class="flex flex-wrap items-baseline gap-x-admin-badge gap-y-1">
			<span class="font-bold [overflow-wrap:anywhere]">{item.name}</span>
			<span class="ml-auto flex items-baseline gap-x-admin-badge">
				{#if item.category}<span class="text-sm text-muted">{item.category}</span>{/if}
				<span class="admin-badge border-border text-muted">{view === 'dead' ? 'Dead link' : 'Rejected'}</span>
			</span>
		</div>
		<p class="mt-1 break-words text-sm text-muted">{item.description || 'No description from the source.'}</p>
		<a
			href={item.url}
			target="_blank"
			rel="noopener nofollow"
			class="break-all text-accent/80 hover:text-accent hover:underline"
		>
			{item.url}
		</a>
		{@render body()}
	</div>
{/snippet}

{#if !auth.ready}
	<p class="py-12 text-center text-muted">Loading…</p>
{:else if !auth.isAdmin}
	<div class="panel mx-auto mt-8 max-w-sm p-5 text-center">
		<p class="text-muted">Only admins can review imports.</p>
	</div>
{:else}
	<div class="admin-workspace">
		<aside class="admin-sidebar">
			<ResponsiveSidebar label="Import filters and counts">
				{#snippet children()}
					{#snippet choice(value: View, label: string, count: number)}
						<button
							class={[
								'flex min-h-10 w-full cursor-pointer items-center justify-between gap-2 border-l-2 px-3 py-0.5 text-left text-sm hover:bg-raised md:min-h-8',
								view === value ? 'border-accent bg-accent/10 font-semibold text-accent' : 'border-transparent'
							]}
							aria-pressed={view === value}
							onclick={() => show(value)}
						>
							<span>{label}</span>
							<span class="text-muted tabular-nums">{count}</span>
						</button>
					{/snippet}

					<div class="panel">
						<header class="border-b border-border px-3 py-2">
							<h1 class="text-2xl leading-tight font-bold">Import</h1>
							<p class="text-sm text-muted">{WIKI_NAME} and OctoWoW</p>
						</header>

						<h2 class="label mb-0 px-3 pt-2 pb-1">Waiting</h2>
						{@render choice('all', FILTERS.all, imports.counts.waiting)}
						{@render choice('fine', FILTERS.fine, imports.counts.fine)}
						{@render choice('duplicate', FILTERS.duplicate, imports.counts.duplicate)}
						{@render choice('wiki', FILTERS.wiki, imports.counts.wiki)}
						{@render choice('mirrors', 'Confirmed mirrors', imports.counts.mirrors)}
						{@render choice('incomplete', 'Needs review', imports.counts.incomplete)}

						<h2 class="label mt-1 mb-0 border-t border-border px-3 pt-2 pb-1">Decided</h2>
						{@render choice('rejected', 'Rejected', imports.counts.rejected)}
						{@render choice('dead', 'Dead links', imports.counts.dead)}

						<dl class="mt-1 space-y-1 border-t border-border px-3 py-2 text-sm">
							<div class="flex justify-between gap-2">
								<dt class="text-muted">Published</dt><dd class="tabular-nums">{imports.counts.approved}</dd>
							</div>
							<div class="flex justify-between gap-2">
								<dt class="text-muted">Submitted by users</dt><dd class="tabular-nums">{imports.counts.submitted}</dd>
							</div>
						</dl>
					</div>

					<DiscordUpload />

					<details class="panel px-3 py-2 text-sm">
						<summary class="cursor-pointer font-semibold hover:text-accent">Keyboard shortcuts</summary>
						<div class="mt-2 space-y-1 text-muted">
							<p>J / K or ↓ / ↑ to move</p>
							{#if view === 'dead'}
								<p>Dead repositories are filed automatically.</p>
							{:else if view === 'rejected'}
								<p>U to put back in the queue</p>
							{:else}
								<p>A approve · E edit the name</p>
								<p>V approve as a version · R reject</p>
								<p>Ctrl+Enter approves from a field</p>
							{/if}
						</div>
					</details>
				{/snippet}
			</ResponsiveSidebar>
		</aside>

		<section class="min-w-0 md:flex md:h-full md:min-h-0 md:flex-col">
			<div class="flex gap-2">
			<input
				class="input min-w-0 flex-1"
				type="search"
				placeholder={view === 'dead' ? 'Search dead links' : view === 'rejected' ? 'Search the rejected entries' : 'Search the queue'}
				aria-label="Search"
				bind:value={query}
				oninput={() => {
					current = 0;
					entries?.scrollTo(0, 0);
				}}
			/>
				<select class="input w-auto shrink-0" aria-label="Type" bind:value={entryType} onchange={() => { current = 0; entries?.scrollTo(0, 0); }}>
					<option value="">All types</option>{#each ENTRY_TYPES as type (type)}<option value={type}>{COLLECTIONS[type].label}</option>{/each}
				</select>
			</div>
			<AdminNavigation />

			<div aria-live="polite">
				{#if error || notice}
					<p class={['mt-2 break-words', error ? 'text-danger' : 'text-accent']}>{error || notice}</p>
				{/if}
			</div>

			<!-- Keep keyboard scrolling; the selected entry's highlight marks the position without outlining the whole panel. -->
			<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
			<div class="panel mt-2 focus-visible:outline-none md:min-h-0 md:flex-1 md:overflow-y-auto md:overscroll-contain" bind:this={entries} role="region" aria-label="Import entries" tabindex="0">
				{#if view === 'rejected' || view === 'dead'}
					{#if !imports.loaded}
						<p class="px-3 py-8 text-center text-muted">{view === 'dead' ? 'Loading dead links…' : 'Loading the rejected entries…'}</p>
					{:else if !onPage}
						<p class="px-3 py-8 text-center text-muted">
							{view === 'dead' ? (imports.counts.dead ? 'No dead link matches.' : 'No dead links.') : (imports.counts.rejected ? 'No rejected entry matches.' : 'Nothing has been rejected.')}
						</p>
					{:else}
						{#each imports.items as item, index (item.id)}
							{#snippet body()}
								<div class="mt-1.5">
									{#if view === 'dead'}
										<p class="text-sm text-muted">Repository no longer available · filed automatically</p>
									{:else}
										<button class="btn py-1" disabled={!canRestore(item)} onclick={() => restoreOne(item)}>Put back in the queue</button>
									{#if item.rejected_by_owner}<p class="mt-1 text-sm text-muted">Rejected by owner · Only the owner can put this back in the queue.</p>{/if}
									{/if}
								</div>
							{/snippet}
							{@render entry(item, index, body)}
						{/each}
					{/if}
				{:else if !imports.loaded}
					<p class="px-3 py-8 text-center text-muted">Loading the queue…</p>
				{:else if !page.length}
					<div class="px-4 py-5 text-center">
						{#if imports.counts.waiting}
							<h2 class="font-semibold">Nothing in the queue matches.</h2>
							<p class="mt-1 text-sm text-muted">Try a different search or filter.</p>
						{:else}
							<h2 class="font-semibold">The queue is empty.</h2>
							<p class="mt-1 text-sm text-muted">New candidates from the wiki and OctoWoW are added nightly.</p>
						{/if}
					</div>
				{:else}
					{#each page as { item, verdict, advice, notes, match, forkMatch }, index (item.id)}
						<ImportEntry
							{item}
							{index}
							{verdict}
							{advice}
							{notes}
							{match}
							{forkMatch}
							{run}
							selected={index === current}
							onselect={() => (current = index)}
						/>
					{/each}
				{/if}
			</div>

			{#if hasMoreImports()}
				<button class="btn mt-2 w-full" disabled={imports.loading} onclick={() => loadMoreImports()?.catch((e) => (error = e.message))}>
					Show more imports
				</button>
			{/if}
		</section>
	</div>
{/if}
