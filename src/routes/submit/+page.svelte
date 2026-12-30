<script lang="ts">
	import TypeBadge from '#lib/components/TypeBadge.svelte';
	import { entryHref } from '#lib/entry-href.ts';
	import { CLIENT_KINDS, clientKind } from '#lib/client-kinds.ts';
	import { COLLECTIONS, ENTRY_TYPES, nameSpace } from '#lib/collections.ts';
	import HistoryComparison from '#lib/components/HistoryComparison.svelte';
	import { makeCommunityListing, recoveryComparison, type RecoveryComparison } from '#lib/admin.ts';
	import ResponsiveSidebar from '#lib/components/ResponsiveSidebar.svelte';
	import { wikiThanks } from '#lib/wiki-submission.svelte.ts';
	import { commitCategoryOnFocus } from '#lib/category-select.ts';
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import { createAddon, fetchAddon, slugify, store, plainName, updateAddon } from '#lib/addons.svelte.ts';
	import { auth, canEdit } from '#lib/auth.svelte.ts';
	import AddonCard from '#lib/components/AddonCard.svelte';
	import { CATEGORIES, MAX_IMAGES, MAX_VERSIONS, SITE_NAME } from '#lib/config.ts';
	import { hostAllowed, hostNames } from '#lib/hosts.ts';
	import { linkError } from '#lib/link-validation.ts';
	import { repositoryName } from '#lib/repository-name.ts';
	import { linkKey, repositoryLink } from '#lib/links.ts';
	import { loginHref } from '#lib/return.ts';
	import { screenshotUrl } from '#lib/github.ts';
	import { readmeRepository, repositoryImages } from '#lib/repository-images.ts';
	import { contributionAccess, contentOf, ownPendingEdit, proposeEdit, withdrawEdit, displayEditValue, FIELD_LABELS, type EditRequest, type EditField } from '#lib/edit-reviews.svelte.ts';
	import type { Addon, AddonInput } from '#lib/types.ts';

	// Must match the checks on addons.description in the schema migration and the import migration.
	const DESCRIPTION_MIN = 15;
	const DESCRIPTION_MAX = 5000;
	let fields = $state<HTMLDivElement>();
	function jump(id: string) {
		const target = fields?.querySelector<HTMLElement>(`#${id}`);
		if (!fields || !target) return;
		if (getComputedStyle(fields).overflowY === 'auto') {
			fields.scrollTo({ top: target.getBoundingClientRect().top - fields.getBoundingClientRect().top + fields.scrollTop });
		} else target.scrollIntoView({ block: 'start' });
	}

	const editSlug = page.url.searchParams.get('edit');
	const reviewId = Number(page.url.searchParams.get('review')) || undefined;
	let comparison = $state<RecoveryComparison>();
	let reviewError = $state('');
	$effect(() => {
		if (!reviewId || !auth.isAdmin) return;
		recoveryComparison(reviewId).then(value => comparison = value).catch(e => reviewError = e.message);
	});
	const editing = $derived(editSlug ? store.addons.find((a) => a.slug === editSlug) : undefined);

	let form = $state<AddonInput>({
		name: page.url.searchParams.get('name') ?? '',
		description: '',
		// Members may pick Forever themselves; a DLL link only works for staff.
		entry_type: page.url.searchParams.get('type') === 'forever' ? 'forever' : 'addon',
		category: '',
		author: '',
		versions: [{ url: '', note: '' }],
		images: []
	});
	// A DLL deep link never grants members access to the staff-only type choice.
	$effect(() => {
		if (auth.ready && !auth.isAdmin && !editing && form.entry_type === 'dll') form.entry_type = 'addon';
	});
	let nameEdited = !!page.url.searchParams.get('name')?.trim();
	function suggestName(value: string) {
		if (!editSlug && !nameEdited) form.name = repositoryName(value);
	}
	let error = $state('');
	let saving = $state(false);
	let communityListing = $state(false);
	let filled = false;
	let canPropose = $state(false), reviewReady = $state(false), pending = $state<EditRequest | null>(null);
	let proposalBase = $state<AddonInput>();
	let accessAsked = '';
	const proposing = $derived(!!editing?.shared && !auth.isAdmin);
	$effect(() => {
		if (!editing?.shared || !auth.session) return;
		const key = editing.id + ':' + auth.session.user.id;
		if (accessAsked === key) return;
		accessAsked = key; canPropose = false; reviewReady = false; pending = null; filled = false;
		const user = auth.session.user.id;
		Promise.all([contributionAccess(editing.id), ownPendingEdit(editing.id)]).then(([access, request]) => {
			if (auth.session?.user.id !== user || accessAsked !== key) return;
			canPropose = access.can_propose; pending = request; reviewReady = true;
		}).catch(e => { error = e.message; reviewReady = true; });
	});
	async function withdraw() {
		if (!pending) return;
		try { await withdrawEdit(pending.id); pending = null; } catch(e) { error = (e as Error).message; }
	}
	// The addon's "updated" stamp when the form was filled; saving checks it has not moved.
	let since = '';

	// The list this browser holds can be a visit old, or a day old when it is the snapshot.
	// The form is filled from the addon as it is now: asked for once it is known who is
	// logged in, since a visitor is not told who posted it.
	let asked = false;
	let fresh = $state(!editSlug);
	$effect(() => {
		if (!editSlug || asked || !auth.ready) return;
		asked = true;
		fetchAddon(editSlug).finally(() => (fresh = true));
	});

	$effect(() => {
		if (!editing || filled || !fresh || (proposing && !reviewReady)) return;
		filled = true;
		since = editing.updated_at;
		proposalBase = contentOf(editing);
		const cleanPending = pending && Object.keys(pending.base).every(field => JSON.stringify(pending!.base[field as EditField]) === JSON.stringify(proposalBase![field as EditField]));
		const { name, description, category, author, versions, images, entry_type = 'addon' } = { ...editing, ...(cleanPending ? pending?.changes : {}) };
		form = {
			name,
			description,
			category,
			entry_type,
			author,
			versions: versions.length ? versions.map((v) => ({ ...v })) : [{url:'',note:''}],
			images: [...images]
		};
	});

	const mainLink = $derived(form.versions[0]?.url ?? '');
	const matched = $derived(!editing && plainName(form.name) ? store.addons.find((a) => nameSpace(a.entry_type) === nameSpace(form.entry_type) && plainName(a.name) === plainName(form.name)) : undefined);

	function removeVersion(index: number) {
		form.versions = form.versions.filter((_, i) => i !== index);
	}

	// A link that is already listed under another addon, checked as you type.
	const clash = $derived.by(() => {
		// Once posted, the new addon is in the list and would count as a clash with itself.
		if (saving) return undefined;
		const keys = form.versions.filter((v) => v.url.trim()).map((v) => linkKey(v.url));
		return store.addons.find(
			(a) => a.id !== editing?.id && a.versions.some((v) => keys.includes(linkKey(v.url)))
		);
	});

	let imageLink = $state('');
	let imageNote = $state('');
	let fetching = $state(false);
	let checking = $state(false);
	let readmeNote = $state('');
	let readmeFailed = $state(false);
	let readmeRequest: { repository: string; controller: AbortController; done: Promise<void> } | undefined;
	let importedImages: string[] = [];
	// Images the poster removed stay removed when the README is read again.
	const removed = new Set<string>();
	// Screenshots already on the addon whose link no longer shows a picture.
	let dead = $state<Record<string, boolean>>({});

	// A member's link and screenshots must be on a site known for hosting code or pictures;
	// an admin is not held to that, and what an addon already has stays. The database
	// decides; see the allowed hosts migration.
	const mayUse = (url: string, kind: 'link' | 'image') =>
		auth.isAdmin ||
		hostAllowed(url, kind) ||
		(kind === 'link' ? editing?.versions.some((v) => v.url === url) : editing?.images.includes(url)) === true;

	function addImages(urls: string[]) {
		const fresh = [...new Set(urls.map(screenshotUrl))].filter((u) => u.length <= 500 && !form.images.includes(u) && !removed.has(u) && mayUse(u, 'image')).slice(0, Math.max(0, MAX_IMAGES - form.images.length));
		form.images = [...form.images, ...fresh];
		return fresh;
	}

	function removeImage(url: string) {
		removed.add(url);
		form.images = form.images.filter((u) => u !== url);
	}

	const loadsAsImage = (url: string) =>
		new Promise<boolean>((done) => {
			const probe = new Image();
			probe.referrerPolicy = 'no-referrer';
			probe.onload = () => done(true);
			probe.onerror = () => done(false);
			probe.src = url;
		});

	async function addImageLink() {
		let url = screenshotUrl(imageLink);
		if (checking || !url) return;
		if (!/^https:\/\/\S+$/.test(url)) return (imageNote = 'Image links must start with https://');
		// Imgur's page for a single image has a direct address built from the same id.
		const imgur = /^https:\/\/(?:www\.)?imgur\.com\/(\w+)$/.exec(url);
		if (imgur) url = `https://i.imgur.com/${imgur[1]}.jpg`;
		if (url.length > 500) return (imageNote = 'A screenshot link can be at most 500 characters.');
		if (!mayUse(url, 'image')) return (imageNote = `That link is on a site screenshots cannot be kept on. These can: ${hostNames('image')}.`);

		checking = true;
		const ok = await loadsAsImage(url);
		checking = false;
		if (!ok) {
			return (imageNote =
				'That link opens a web page or album, not an image. Right-click the image, choose "Copy image address" and paste that.');
		}
		removed.delete(url);
		importedImages = importedImages.filter((image) => image !== url);
		addImages([url]);
		imageLink = '';
		imageNote = '';
	}

	function fetchReadmeImages(retry = false) {
		const url = mainLink;
		const repository = readmeRepository(url);
		if (readmeRequest && readmeRequest.repository !== repository) {
			readmeRequest.controller.abort();
			readmeRequest = undefined;
			form.images = form.images.filter((image) => !importedImages.includes(image));
			importedImages = [];
			readmeNote = '';
			readmeFailed = false;
			fetching = false;
		}
		if (!repository || form.images.length >= MAX_IMAGES) return;
		if (readmeRequest && (!retry || fetching)) return readmeRequest.done;

		const controller = new AbortController();
		fetching = true;
		readmeNote = '';
		readmeFailed = false;
		const done = repositoryImages(url, AbortSignal.any([controller.signal, AbortSignal.timeout(5000)])).then((found) => {
			if (controller.signal.aborted) return;
			const added = addImages(found);
			if (!editSlug) importedImages.push(...added);
			readmeNote = !found.length
				? 'No images found in the README.'
				: added.length
					? `Added ${added.length} from the README. Remove any you do not want.`
					: '';
		}).catch(() => {
			if (controller.signal.aborted) return;
			readmeFailed = true;
			readmeNote = 'Could not read the repository README.';
		}).finally(() => {
			if (!controller.signal.aborted) fetching = false;
		});
		readmeRequest = { repository, controller, done };
		return done;
	}

	const descriptionLength = $derived(form.description.trim().length);

	const blocked = $derived.by(() => {
		if (!auth.ready || (editSlug && (!store.loaded || !fresh))) return 'Loading…';
		if (!auth.session) return 'You need to log in to post or edit addons.';
		if (editSlug && !editing) return 'That addon does not exist.';
		if (proposing && !reviewReady) return 'Loading contributor access…';
		if (reviewId && (!auth.isAdmin || reviewError)) return reviewError || 'Only admins can review log edits.';
		if (reviewId && !comparison) return 'Loading the recovery comparison…';
		if (reviewId && comparison?.entry.addon_id !== editing?.id) return 'This log entry belongs to another addon.';
		if (editing && !canEdit(editing.owner) && !(proposing && canPropose)) return editing.shared ? 'Only the original owner and contributors can propose edits to this shared page.' : 'Only the person who posted this addon can edit it.';
		return '';
	});

	let linkErrors = $state<Record<number, string>>({});
	function validateLink(index: number, value = form.versions[index]?.url ?? '') {
		linkErrors[index] = !value.trim() && (index > 0 || editing?.shared) ? '' :
			linkError(value) || (!mayUse(value.trim(), 'link') ? `Use a repository link from ${hostNames('link')}.` : '');
		return !linkErrors[index];
	}

	async function save(event: SubmitEvent) {
		event.preventDefault();
		if (saving || (editSlug && fetching) || checking) return;
		error = '';
		for (let index = 0; index < form.versions.length; index++) {
			if (matched && index > 0) continue;
			if (!validateLink(index)) { document.getElementById(index ? `repo-${index}` : 'repo')?.focus(); return; }
		}
		// A pasted screenshot link that was never added with the button is added now.
		// It stays in the field when it is rejected, and the note under it says why.
		if (imageLink.trim() && form.images.length < MAX_IMAGES) {
			await addImageLink();
			if (imageLink.trim()) return;
		}
		const inputType = auth.isAdmin ? form.entry_type : (editing?.entry_type ?? (form.entry_type === 'forever' ? 'forever' : 'addon'));
		const input = {
			...form,
			entry_type: inputType,
			category: inputType === 'dll' ? clientKind(form.category) : form.category,
			// Empty rows in the "other versions" list are dropped.
			versions: form.versions
				.map((v) => ({ ...v, url: repositoryLink(v.url), note: v.note.trim() }))
				.filter((v, index) => v.url || (index === 0 && !editing?.shared))
		};
		if (!matched && descriptionLength < DESCRIPTION_MIN && !auth.isAdmin && (!editing?.shared || form.description !== editing.description)) {
			return (error = `The description needs at least ${DESCRIPTION_MIN} characters.`);
		}
		if (input.versions.some((v) => v.url && !mayUse(v.url, 'link'))) {
			return (error = `The link must be on one of these sites: ${hostNames('link')}. For an addon kept anywhere else, ask an admin to list it.`);
		}
		// The browser already insists on one; this covers a browser that does not.
		if (!matched && !input.category) return (error = 'Pick a category.');
		if (!editing && !slugify(input.name)) return (error = 'The name needs at least one letter or digit.');
		saving = true;
		const showWikiHelper = !editing && !matched;
		try {
			if (!editSlug) {
				await fetchReadmeImages();
				input.images = [...form.images];
			}
			if (proposing && editing && proposalBase) {
				await proposeEdit(editing.id, input, proposalBase);
				await goto(entryHref(editing) + '?proposed=1');
				return;
			}
			const addon = editing ? await updateAddon(editing.id, input, since, reviewId) : await createAddon(matched ? { ...input, versions: [input.versions[0]] } : input, auth.isAdmin && !matched && communityListing);
			if (editing && auth.isAdmin && addon.owner === auth.session?.user.id && communityListing) {
				// Keep retries valid if the ownership change fails after the edit was saved.
				since = addon.updated_at;
				await makeCommunityListing(addon.id);
				await fetchAddon(addon.slug);
			}
			// "saving" stays on until the addon's page has replaced this one, so the form does
			// not flick back to its idle state on the way out.
			if (showWikiHelper) void import('#lib/components/WikiSubmissionDialog.svelte').catch(() => {});
			await goto(entryHref(addon));
			if (showWikiHelper) wikiThanks.addon = $state.snapshot(input);
		} catch (e) {
			error = (e as Error).message;
			saving = false;
		}
	}
</script>

<svelte:head>
	<title>{editSlug ? 'Edit addon' : 'Submit addon'} · {SITE_NAME}</title>
</svelte:head>

{#if auth.banned}
	<!-- The notice at the top of every page already says why. -->
{:else if blocked}
	<div class="panel mx-auto mt-8 max-w-sm p-5 text-center">
		<p class="text-muted">{blocked}</p>
		{#if auth.ready && !auth.session}
			<a href={loginHref(page.url)} class="btn btn-primary mt-4">Log in</a>
		{/if}
	</div>
{:else}
	<div class={reviewId ? "grid items-start gap-4 xl:h-[calc(100dvh-10rem)] xl:grid-cols-2" : ""}>
 {#if reviewId && comparison}
 <section class="panel min-w-0 p-4 xl:order-2 xl:max-h-full xl:overflow-y-auto" aria-label="Recovery review">
  <h2 class="text-xl font-bold">Review this edit alongside the current addon</h2>
  <p class="text-muted">The form starts with current content. Keep the useful changes and correct what is needed. Saving logs a manual resolution of this entry.</p>
  <HistoryComparison entry={comparison.entry} {comparison} />
 </section>
 {/if}
 <div class={reviewId ? "min-w-0 xl:h-full xl:min-h-0" : "page-workspace"}>
		{#if !reviewId}<aside class="page-sidebar">
			<ResponsiveSidebar label="Submission guidance">
			<div class="panel">
			<div class="border-b border-border px-3 py-3">
				<h1 class="text-2xl leading-tight font-bold">{editing ? 'Edit addon' : 'Submit addon'}</h1>
				<p class="text-muted">{editing ? editing.name : 'Add one to the index'}</p>
			</div>
			<ul class="space-y-2 px-3 py-3 text-sm text-muted">
				<li>Addon link, addon name, category and description are <span class="text-accent">required</span>.</li>
				<li>Everything else is optional and helps players find the addon.</li>
				<li>You can edit your own addon's details directly. If it becomes part of a grouped entry, you can propose changes for admin review and remove your own links.</li>
				{#if !auth.isAdmin}
					<li>The link must be on one of: {hostNames('link')}.</li>
				{/if}
				<li>
					By posting you agree to the
					<a href={resolve('/about#rules')} class="underline hover:text-accent">rules for posting</a>.
				</li>
			</ul>
			</div>
		</ResponsiveSidebar>
		</aside>{/if}

		<form onsubmit={save} class="min-w-0 md:flex md:h-full md:min-h-0 md:flex-col">
			<div class="shrink-0 pb-2">
				<p class="flex min-h-[calc(1lh+0.75rem+2px)] items-center border border-transparent py-1.5 text-muted">{editing ? 'Update the details and check the preview before saving.' : 'Add the details and check the preview before posting.'}</p>
				<nav class="section-navigation panel mt-2 flex px-1" aria-label="Form sections">
					{#each [{ id: 'required-details', label: 'Required details' }, { id: 'optional-details', label: 'Optional details' }, { id: 'addon-preview', label: 'Preview' }] as section}
						<button type="button" class="min-w-0 flex-1 cursor-pointer px-2 py-0.5 text-center text-sm font-bold text-muted hover:bg-raised hover:text-accent" onclick={() => jump(section.id)}>{section.label}</button>
					{/each}
				</nav>
			</div>
			<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
			<div class="min-w-0 md:min-h-0 md:flex-1 md:overflow-y-auto md:overscroll-contain" bind:this={fields} role="region" aria-label="Addon details" tabindex="0">
            {#if proposing}<p class="panel mb-4 p-3 text-accent">Your edits go to an admin for review. The live page stays unchanged until accepted.</p>{/if}
            {#if proposing && pending}
                <div class="panel mb-4 p-3">
                    <p>You have an edit waiting for review. Saving replaces that proposal.</p>
                    {#if editing && Object.keys(pending.base).some(field => JSON.stringify(pending!.base[field as EditField]) !== JSON.stringify(editing![field as EditField]))}<p class="mt-2 text-accent">The page changed since your proposal. The form shows current values; review your pending changes below before submitting a revision.</p>{/if}
                    <details><summary class="cursor-pointer text-accent">See your pending changes</summary>
                        {#each Object.keys(pending.changes) as field}<p class="mt-2 break-words whitespace-pre-wrap"><strong>{FIELD_LABELS[field as EditField]}</strong>: {displayEditValue(pending.changes[field as EditField])}</p>{/each}
                    </details>
                    <button type="button" class="btn mt-2" onclick={withdraw}>Withdraw proposal</button>
                </div>
            {/if}
			{#if matched}<p class="panel mb-4 p-3 text-accent">{matched.name} already exists. {auth.isAdmin ? 'Your link and screenshots will be added where there is room.' : 'Your link and screenshots will be submitted for admin review.'}</p>{/if}
			<h2 id="required-details" class="section-title text-accent">Required</h2>
			<p class="mb-2 text-muted">{matched ? 'Add a repository link to the existing page.' : 'The four things every entry needs.'}</p>
			<div class="panel space-y-4 border-accent/30 p-4">
				<div class="grid gap-4 sm:grid-cols-2">
					<div>
						<label class="field-label" for="repo">Link to the addon</label>
						<input
							id="repo"
							class={['input', linkErrors[0] && 'border-danger']}
							type="url"
							required={!editing?.shared}
							pattern="https://.*"
							placeholder="https://github.com/author/addon"
							bind:value={form.versions[0].url}
							onchange={() => {
								form.versions[0].url = repositoryLink(mainLink);
								if (!editSlug) void fetchReadmeImages();
							}}
							disabled={saving}
							aria-invalid={!!linkErrors[0]} aria-describedby={linkErrors[0] ? 'repo-error' : undefined}
							oninvalid={(event) => { event.preventDefault(); validateLink(0); event.currentTarget.focus(); }}
							onblur={() => { if (form.versions[0].url.trim()) validateLink(0); }}
							oninput={(event) => { suggestName(event.currentTarget.value); if (linkErrors[0]) validateLink(0, event.currentTarget.value); }}
						/>
						{#if linkErrors[0]}<p id="repo-error" class="mt-1 text-sm text-danger" role="alert">{linkErrors[0]}</p>{/if}
					</div>
					<div>
						<label class="field-label" for="name">Addon name</label>
						<input
							id="name"
							class="input"
							required
							minlength="2"
							maxlength="60"
							placeholder="Name of the addon"
							aria-describedby="addon-name-hint"
							bind:value={form.name}
							oninput={(event) => { nameEdited = !!event.currentTarget.value.trim(); }}
						/>
						<p id="addon-name-hint" class="hint">{editing ? 'The addon’s name.' : 'Suggested from the addon link. You can change it.'}</p>
					</div>
					<div>
						<label class="field-label" for="category">{form.entry_type === 'dll' ? 'Kind' : 'Category'}</label>
						<select {@attach commitCategoryOnFocus} id="category" class="input disabled:opacity-40" disabled={!!matched} required={form.entry_type !== 'dll'} bind:value={form.category}>
							<!-- Placeholder: shown until a category is picked, not offered in the list. -->
							<option value="" hidden>{form.entry_type === 'dll' ? 'DLL (default)' : 'Pick the one that fits best'}</option>
							{#each form.entry_type === 'dll' ? CLIENT_KINDS : CATEGORIES as c (c)}
								<option value={c}>{c}</option>
							{/each}
						</select>
					</div>
					{#if !auth.isAdmin && !editing}
						<!-- Staff choose from every type under Admin options. -->
						<div>
							<label class="field-label" for="client">Client</label>
							<select id="client" class="input" bind:value={form.entry_type} aria-describedby="client-help">
								<option value="addon">WoW 1.12.1</option><option value="forever">OctoWoW Forever (beta)</option>
							</select>
							<p id="client-help" class="hint">Forever addons are for the Forever client (Interface 16001) and do not load in 1.12.1.</p>
						</div>
					{/if}
				</div>
				{#if clash}
					<p class="text-danger">
						This link is already listed as
						<a href={entryHref(clash)} class="underline">{clash.name}</a>{#if clash.entry_type && clash.entry_type !== 'addon'}{' '}<TypeBadge type={clash.entry_type} />{/if}.
					</p>
				{/if}
				<div>
					<div class="flex items-baseline justify-between">
						<label class="field-label" for="description">Description</label>
						<!-- What is still missing while it is too short, then how much room is left. -->
						<span class="text-sm text-muted">
							{#if descriptionLength < DESCRIPTION_MIN && !auth.isAdmin}
								At least {DESCRIPTION_MIN} characters · {DESCRIPTION_MIN - descriptionLength} to go
							{:else}
								{descriptionLength} / {DESCRIPTION_MAX}{auth.isAdmin && !descriptionLength ? ' · optional for admins' : ''}
							{/if}
						</span>
					</div>
					<textarea
						id="description"
						disabled={!!matched}
						class="input min-h-40 disabled:opacity-40"
						required={!auth.isAdmin && (!proposing || form.description !== editing?.description)}
						maxlength={DESCRIPTION_MAX}
						placeholder="What it does, main features, slash commands, installation notes…"
						bind:value={form.description}
					></textarea>
				</div>
			</div>

			<h2 id="optional-details" class="section-title mt-8">Optional</h2>
			<p class="mb-2 text-muted">Leave any of these empty.</p>
			<fieldset class="panel space-y-4 p-4">
				<div class="grid gap-4 sm:grid-cols-2">
					<div>
						<label class="field-label" for="author">Addon author (optional)</label>
						<input
							id="author"
							disabled={!!matched}
							class="input"
							maxlength="60"
							placeholder="Creator’s name"
							aria-describedby="addon-author-hint"
							bind:value={form.author}
						/>
						<p id="addon-author-hint" class="hint">Who created the addon. Leave blank if unknown.</p>
					</div>
				</div>
				{#if !matched && form.versions.length > 1}
				<div>
					<div class="flex items-baseline justify-between">
						<span class="field-label">Extra links</span>
						<span class="text-sm text-muted">{form.versions.length - 1} / {MAX_VERSIONS - 1}</span>
					</div>
					{#if !matched && form.versions.length > 1}
						<input
							class="input mb-2"
							maxlength="80"
							placeholder="Note for the main link, for example: actively maintained"
							aria-label="Note for the main link"
							bind:value={form.versions[0].note}
						/>
					{/if}
					{#each form.versions as _, index (index)}
						{#if index > 0}
							<div class="mb-2 flex flex-wrap gap-2">
								<input
									class={['input min-w-48 flex-[2]', linkErrors[index] && 'border-danger']}
									id={`repo-${index}`}
									aria-invalid={!!linkErrors[index]} aria-describedby={linkErrors[index] ? `repo-error-${index}` : undefined}
									oninvalid={(event) => { event.preventDefault(); validateLink(index); event.currentTarget.focus(); }}
									onblur={() => { if (form.versions[index].url.trim()) validateLink(index); }}
									oninput={(event) => { if (linkErrors[index]) validateLink(index, event.currentTarget.value); }}
									type="url"
									pattern="https://.*"
									placeholder="https://gitlab.com/author/addon"
									aria-label="Mirror link {index}"
									bind:value={form.versions[index].url}
								/>
								{#if linkErrors[index]}<p id={`repo-error-${index}`} class="w-full text-sm text-danger" role="alert">{linkErrors[index]}</p>{/if}
								<input
									class="input min-w-32 flex-1"
									maxlength="80"
									placeholder="Note, for example: GitLab mirror"
									aria-label="Note for mirror {index}"
									bind:value={form.versions[index].note}
								/>
								<button type="button" class="btn btn-danger" onclick={() => removeVersion(index)}>
									Remove
								</button>
							</div>
						{/if}
					{/each}
					<p class="hint">
						Links are ordered by their latest code update. Use Pin or Separate addon on the addon page to manage them.
					</p>
				</div>
				{/if}
				<div>
					<div class="flex items-baseline justify-between">
						<label class="field-label" for="image">Screenshots</label>
						<span class="text-sm text-muted">{form.images.length} / {MAX_IMAGES}</span>
					</div>
					{#if form.images.length}
						<ul class="mb-2 grid grid-cols-2 gap-2 sm:grid-cols-3">
							{#each form.images as image (image)}
								<li class="relative border border-border">
									{#if dead[image]}
										<!-- Said in words, where the browser would draw its broken-picture mark. -->
										<p class="grid aspect-video place-items-center px-3 pt-6 text-center text-sm text-danger">
											This link no longer shows a picture. Visitors do not see it; remove it or replace it.
										</p>
									{:else}
										<img
											src={image}
											alt=""
											referrerpolicy="no-referrer"
											class="aspect-video w-full object-contain"
											onerror={() => (dead[image] = true)}
										/>
									{/if}
									<button
										type="button"
										class="btn absolute top-1 right-1 bg-bg px-2 py-0.5 text-sm hover:border-danger/50 hover:text-danger"
										onclick={() => removeImage(image)}
									>
										Remove
									</button>
								</li>
							{/each}
						</ul>
					{/if}
					<div class="flex gap-2">
						<input
							id="image"
							class="input"
							type="url"
							placeholder="https://…/screenshot.png"
							disabled={form.images.length >= MAX_IMAGES}
							bind:value={imageLink}
							onkeydown={(e) => {
								if (e.key !== 'Enter') return;
								e.preventDefault();
								addImageLink();
							}}
						/>
						<button
							type="button"
							class="btn shrink-0"
							disabled={checking || !imageLink.trim() || form.images.length >= MAX_IMAGES}
							onclick={addImageLink}
						>
							{checking ? 'Checking…' : 'Add'}
						</button>
					</div>
					{#if readmeRepository(mainLink) && (editSlug || readmeFailed)}
						<button type="button" class="btn" disabled={fetching || saving || form.images.length >= MAX_IMAGES} onclick={() => fetchReadmeImages(true)}>{editSlug ? 'Fetch README images' : 'Retry README images'}</button>
					{/if}
					<p class={['hint', imageNote.startsWith('That link') && 'text-danger']}>
						{imageNote || (auth.isAdmin
							? 'You can paste a direct image link.'
							: `You can paste a direct image link from ${hostNames('image')}.`)}
					</p>
					<p class="hint" aria-live="polite">{fetching ? 'Reading the README…' : readmeNote}</p>
				</div>
			</fieldset>

			<h2 id="addon-preview" class="section-title mt-8">How your addon will appear</h2>
			<p class="mb-2 text-muted">How it will look in the list.</p>
			<div class="panel addon-list">
				<AddonCard
					preview
					addon={{
						slug: '',
						name: form.name,
						description: matched?.description ?? form.description,
						category: matched?.category ?? form.category,
						entry_type: matched?.entry_type ?? form.entry_type
					}}
				/>
			</div>

			</div>
			<div class="shrink-0 pt-2">
				{#if auth.isAdmin}
					<section class="panel mb-3 p-3" aria-labelledby="admin-options-heading">
						<h2 id="admin-options-heading" class="label mb-3">Admin options</h2>
						<div class="grid gap-4 sm:grid-cols-2">
							<div>
								<label class="field-label" for="entry-type">Type</label>
								<select id="entry-type" class="input" bind:value={form.entry_type} aria-describedby="entry-type-help">
									{#each ENTRY_TYPES as type (type)}<option value={type}>{COLLECTIONS[type].singular}</option>{/each}
								</select>
								<p id="entry-type-help" class="hint">Choose which list this entry appears in.</p>
							</div>
							{#if (!editSlug && !matched) || (editing && editing.owner === auth.session?.user.id)}
								<div>
									<label class="field-label" for="listing-ownership">Ownership</label>
									<select id="listing-ownership" class="input" bind:value={communityListing} aria-describedby="addon-account-help">
										<option value={false}>Your addons</option>
										<option value={true}>Community listing</option>
									</select>
									<p id="addon-account-help" class="hint">This entry {communityListing ? 'won’t' : 'will'} appear under Your addons.</p>
								</div>
							{/if}
						</div>
					</section>
				{/if}
				<div aria-live="polite">{#if error}<p class="mb-2 text-danger">{error}</p>{/if}</div>
			<div class="flex gap-2">
				<button class="btn btn-primary" disabled={saving || (editSlug && fetching) || checking}>
					{saving ? 'Saving…' : proposing ? 'Submit for review' : editing ? 'Save changes' : matched ? (auth.isAdmin ? 'Add link' : 'Submit for review') : 'Post addon'}
				</button>
				<a href={editing ? entryHref(editing) : resolve('/')} class="btn">
					Cancel
				</a>
			</div>
			</div>
		</form>
	</div>
 </div>
{/if}
