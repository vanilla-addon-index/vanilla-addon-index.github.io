<script lang="ts">
	import { onMount, tick } from 'svelte';
	import AddonPicker from '#lib/components/AddonPicker.svelte';
	import AdminNavigation from '#lib/components/AdminNavigation.svelte';
	import AdminSidebarContent from '#lib/components/AdminSidebarContent.svelte';
	import AdminToolbar from '#lib/components/AdminToolbar.svelte';
	import ReviewQueueRow from '#lib/components/ReviewQueueRow.svelte';
	import TypeBadge from '#lib/components/TypeBadge.svelte';
	import { mergeAddons, plainName, store } from '#lib/addons.svelte.ts';
	import { dismissPair, reopenPair } from '#lib/admin.ts';
	import { auth } from '#lib/auth.svelte.ts';
	import { SITE_NAME } from '#lib/config.ts';
	import { ask } from '#lib/confirm.svelte.ts';
	import { duplicates, keptSeparate, loadDuplicates } from '#lib/duplicate-matches.svelte.ts';
	import type { Detected, Verdict } from '#lib/duplicates.ts';
	import { entryHref } from '#lib/entry-href.ts';
	import type { Addon } from '#lib/types.ts';

	type View = Verdict | 'separate';
	const VIEWS: Record<View, { label: string; badge: string; empty: string }> = {
		likely: { label: 'Likely versions', badge: 'Likely version', empty: 'No likely versions are left to review.' },
		unsure: { label: 'Unsure', badge: 'Unsure', empty: 'No unsure matches are left to review.' },
		extension: { label: 'Probably extensions', badge: 'Extension?', empty: 'No probable extensions found.' },
		separate: { label: 'Kept separate', badge: 'Kept separate', empty: 'No pair has been kept separate yet.' }
	};

	let view = $state<View>('likely');
	let query = $state('');
	let openPair = $state<string>();
	// Pairs whose suggested direction the admin turned around.
	let swapped = $state<Record<string, boolean>>({});
	let busy = $state(false);
	let error = $state('');
	let done = $state('');
	let list = $state<HTMLDivElement>();

	async function load() {
		error = '';
		try {
			await loadDuplicates();
		} catch (e) {
			error = (e as Error).message;
		}
	}
	onMount(load);

	const found = $derived(duplicates());
	const separate = $derived(keptSeparate());
	const inView = (name: View) => (name === 'separate' ? separate : (found ?? []).filter(({ verdict }) => verdict === name));
	const term = $derived(plainName(query));
	const rows = $derived(inView(view).filter(({ source, target }) => plainName(source.name).includes(term) || plainName(target.name).includes(term)));
	const selected = $derived(rows.some((row) => row.pair === openPair) ? openPair : rows[0]?.pair);

	const directed = (row: Detected) => (swapped[row.pair] ? { source: row.target, target: row.source } : row);
	const canChange = (row: Detected) => auth.isOwner || !row.keptByOwner;
	const links = (addon: Addon) => (addon.versions.length === 1 ? '1 link' : `${addon.versions.length} links`);

	async function decide(row: Detected, apply: () => Promise<unknown>, message: string) {
		if (busy) return;
		busy = true;
		error = done = '';
		const index = rows.findIndex((other) => other.pair === row.pair);
		const next = rows[index + 1]?.pair ?? rows[index - 1]?.pair;
		try {
			await apply();
			openPair = next;
			done = message;
		} catch (e) {
			error = (e as Error).message;
		} finally {
			busy = false;
		}
		await tick();
		if (selected && document.activeElement === document.body) list?.querySelector<HTMLElement>(`#pair-${selected.replace(':', '-')} [data-act="review"]`)?.focus();
	}

	async function merge(row: Detected, source: Addon, target: Addon) {
		const confirmed = await ask({
			title: `Merge ${source.name} into ${target.name}?`,
			body: `${links(source)} will move to ${target.name}, and the old address will lead there.\nThe description and screenshots of ${target.name} stay as they are; those of ${source.name} are not carried over.`,
			action: 'Merge'
		});
		if (confirmed) await decide(row, () => mergeAddons(source.id, target.id), `Merged ${source.name} into ${target.name}.`);
	}

	const keepSeparate = (row: Detected) =>
		decide(row, async () => {
			await dismissPair(row.source.id, row.target.id);
			await loadDuplicates({ again: true });
		}, `${row.source.name} and ${row.target.name} stay separate.`);

	const putBack = (row: Detected) =>
		decide(row, async () => {
			await reopenPair(row.source.id, row.target.id);
			await loadDuplicates({ again: true });
		}, `${row.source.name} and ${row.target.name} are up for review again.`);
</script>

<svelte:head><title>Possible duplicates · {SITE_NAME}</title></svelte:head>

<AdminToolbar>
	<input class="input w-full" type="search" aria-label="Search possible duplicates" placeholder="Search possible duplicates…" bind:value={query} />
	<AdminNavigation />
</AdminToolbar>

<AdminSidebarContent>
	<div class="panel">
		<header class="border-b border-border px-3 py-2">
			<h1 class="text-2xl leading-tight font-bold">Possible duplicates</h1>
			<p class="text-sm text-muted">Pages that may be versions of the same addon.</p>
		</header>
		<div class="py-1" role="group" aria-label="Show">
			{#each Object.entries(VIEWS) as [name, { label }] (name)}
				<button
					type="button"
					aria-pressed={view === name}
					class={['flex w-full cursor-pointer justify-between gap-2 border-l-2 px-3 py-1 text-left hover:text-accent', view === name ? 'border-accent text-accent' : 'border-transparent']}
					onclick={() => { view = name as View; done = ''; }}
				>
					<span>{label}</span>
					<span class="text-muted tabular-nums">{found ? inView(name as View).length : '…'}</span>
				</button>
			{/each}
		</div>
	</div>
	<details class="panel px-3 py-2 text-sm">
		<summary class="cursor-pointer font-semibold hover:text-accent">Version or extension?</summary>
		<p class="mt-2 text-muted">A version replaces the other addon: a fork, a port or an improved copy. Merge those.</p>
		<p class="mt-2 text-muted">An extension needs the other addon, or adds to it, such as pfQuest-icons for pfQuest. Keep those separate.</p>
	</details>
</AdminSidebarContent>

{#if error}
	<p class="mb-2 break-words text-danger" role="alert">{error}</p>
	{#if !found}<button class="btn mb-2" onclick={load}>Try again</button>{/if}
{/if}
<p class={done ? 'mb-2 text-accent' : 'sr-only'} role="status">{done}</p>

{#snippet page(addon: Addon, label: string)}
	<section class="min-w-0">
		<h3 class="text-sm text-muted">{label}</h3>
		<p class="font-semibold [overflow-wrap:anywhere]"><a class="hover:text-accent" href={entryHref(addon)} target="_blank">{addon.name}</a></p>
		<p class="text-sm text-muted">{[addon.author, addon.category].filter(Boolean).join(' · ')}</p>
		<p class="mt-1 line-clamp-6 text-sm whitespace-pre-line [overflow-wrap:anywhere]">{addon.description || 'No description.'}</p>
		<ul class="mt-1.5 text-sm">
			{#each addon.versions as version (version.url)}
				{const updated = $derived(addon.link_code_updates[version.url]?.date)}
				<li class="flex justify-between gap-3">
					<a class="min-w-0 truncate text-muted hover:text-accent" href={version.url} target="_blank" rel="noreferrer">{version.url.replace(/^https?:\/\//, '')}</a>
					{#if updated}<span class="shrink-0 text-muted tabular-nums">{updated.slice(0, 10)}</span>{/if}
				</li>
			{/each}
		</ul>
	</section>
{/snippet}

<div class="panel" bind:this={list}>
	{#each rows as row (row.pair)}
		{const { source, target } = $derived(directed(row))}
		<ReviewQueueRow rowId="pair-{row.pair.replace(':', '-')}" title={source.name} subtitle="Into {target.name}" selected={selected === row.pair} onselect={() => (openPair = row.pair)}>
			{#snippet badges()}
				<TypeBadge type={source.entry_type} />
				<span class={['admin-badge', view === 'likely' ? 'border-accent/35 text-accent' : 'border-border text-muted']}>{VIEWS[view].badge}</span>
			{/snippet}
			{#if selected === row.pair}
				<div class="grid gap-x-6 gap-y-3 sm:grid-cols-2">
					{@render page(source, 'Merge this page')}
					{@render page(target, 'Into this page')}
				</div>
				{#if row.reasons.length}
					<ul class="mt-3 border-t border-border pt-2 text-sm" aria-label="Why it was suggested">
						{#each row.reasons as reason (reason.text)}
							<li class="flex gap-2">
								<span class={['w-20 shrink-0', reason.points === 'same' ? 'text-accent' : 'text-muted']}>{reason.points === 'same' ? 'Version' : 'Separate'}</span>
								<span class="min-w-0 [overflow-wrap:anywhere]">{reason.text}</span>
							</li>
						{/each}
					</ul>
				{/if}
				{#if row.keptByOwner}<p class="mt-3 text-sm text-muted">Kept separate by owner · Only the owner can put this back or merge it.</p>{/if}
				<div class="mt-3 flex flex-wrap items-center gap-2">
					<button class={['btn py-1', row.verdict !== 'extension' && 'btn-primary']} disabled={busy || !canChange(row)} onclick={() => merge(row, source, target)}>Merge into {target.name}</button>
					{#if view !== 'separate'}
						<button class={['btn py-1', row.verdict === 'extension' && 'btn-primary']} disabled={busy} onclick={() => keepSeparate(row)}>Keep separate</button>
					{:else}
						<button class="btn py-1" disabled={busy || !canChange(row)} onclick={() => putBack(row)}>Put back for review</button>
					{/if}
					<button class="btn py-1" disabled={busy} onclick={() => (swapped[row.pair] = !swapped[row.pair])}>Swap direction</button>
				</div>
				<fieldset class="mt-2 min-w-0 sm:max-w-sm" disabled={busy}>
					<AddonPicker placeholder="Merge {source.name} into another page…" exclude={(addon) => addon.id === source.id} type={source.entry_type ?? 'addon'} inline onpick={(addon) => merge(row, source, addon)} />
				</fieldset>
			{/if}
		</ReviewQueueRow>
	{:else}
		<p class="p-4 text-muted" role="status">
			{#if !found}{error ? 'The duplicates could not be loaded.' : 'Looking for duplicates…'}
			{:else if term}No duplicates match your search here.
			{:else}{VIEWS[view].empty}{/if}
		</p>
	{/each}
</div>
