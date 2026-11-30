import { asset } from '$app/paths';
import { auth } from './auth.svelte';
import { refreshAdminBadges } from './admin-badges.svelte';
import { LOCAL, PUBLIC_ADDON_COLUMNS } from './config';
import { tell } from './confirm.svelte';
import { liveRows, mergeFresh, newestStamp, stillGone } from './fresh';
import { supabase } from './supabase';
import type { Addon, AddonInput } from './types';

// v3: imports have no owner.
const CACHE_KEY = 'addons-v3';
let cachedAddons: Addon[] | undefined;

export const store = $state({
	addons: [] as Addon[],
	loaded: false,
	// True when someone logged in got the daily snapshot because the database was unreachable.
	stale: false
});

// A visitor's rows come without who posted or approved them.
type Row = Omit<Addon, 'owner_name' | 'owner' | 'approved_by'> &
	Partial<Pick<Addon, 'owner' | 'approved_by'>> & { profiles?: { username: string } | null };

// Everything for someone logged in; what a visitor may read otherwise. The database
// refuses a visitor who asks for more.
const columns = () => (auth.session ? '*, profiles:profiles!addons_owner_fkey(username)' : PUBLIC_ADDON_COLUMNS);

// Rows saved before versions existed carry only the single link.
const withVersions = <T extends Partial<Addon>>(row: T) => ({
	...row,
	entry_type: row.entry_type ?? 'addon',
	versions: row.versions ?? (row.repo_url ? [{ url: row.repo_url, note: '' }] : []),
	repo_url: row.repo_url ?? '',
	aliases: row.aliases ?? [],
	similar_addons: row.similar_addons ?? '',
	source: row.source ?? '',
	code_update: row.code_update ?? null,
	link_code_updates: row.link_code_updates ?? {},
	unavailable_links: row.unavailable_links ?? [],
	shared: row.shared ?? false,
	pinned_link: row.pinned_link ?? null,
	separate_name: row.separate_name ?? false,
	owner: row.owner ?? null,
	approved_by: row.approved_by ?? null,
	group_id: row.group_id ?? null,
	is_main: row.is_main ?? false
});

const toAddon = ({ profiles, ...row }: Row): Addon => ({
	...withVersions(row),
	owner_name: profiles?.username ?? ''
});

function readCachedAddons(): Addon[] | undefined {
	try {
		const cached = localStorage.getItem(CACHE_KEY);
		if (cached) {
			const rows: unknown = JSON.parse(cached);
			if (Array.isArray(rows) && rows.every(row =>
				typeof row?.id === 'number' && typeof row.name === 'string' && typeof row.slug === 'string'
			)) return rows;
		}
	} catch {
		// Storage unavailable or corrupt: fall through to the network.
	}
}

/** Shows the list saved by the last visit, so the first paint does not wait for the network. */
function readCache() {
	const rows = readCachedAddons();
	if (!rows) return;
	store.addons = store.addons.length ? [...liveRows(store.addons, rows).values()].sort(byName) : rows;
	cachedAddons = rows;
	store.loaded = true;
}

// Addresses, grouping and ownership can change without a new updated_at stamp.
function sameCacheValue(left: unknown, right: unknown): boolean {
	if (left === right) return true;
	if (!left || !right || typeof left !== 'object' || typeof right !== 'object') return false;
	if (Array.isArray(left) !== Array.isArray(right)) return false;
	const a = left as Record<string, unknown>;
	const b = right as Record<string, unknown>;
	const keys = Object.keys(a);
	return keys.length === Object.keys(b).length &&
		keys.every(key => Object.hasOwn(b, key) && sameCacheValue(a[key], b[key]));
}

function writeCache(addons: Addon[]) {
	if (sameCacheValue(addons, cachedAddons)) {
		cachedAddons = addons;
		return;
	}
	try {
		localStorage.setItem(CACHE_KEY, JSON.stringify(addons));
		cachedAddons = addons;
	} catch {
		// Ignore quota and private-mode errors.
	}
}

// A direct entry page may have only one row in memory. Apply its change to the
// saved catalogue so the other rows remain available offline.
function changeCachedAddon(id: number, addon?: Addon) {
	cachedAddons = readCachedAddons();
	const remaining = (cachedAddons ?? []).filter(row => row.id !== id);
	if (addon) writeCache([...remaining, addon].sort(byName));
	else if (remaining.length !== (cachedAddons?.length ?? 0)) writeCache(remaining);
}

async function fetchSnapshot() {
	// The file is written by the deploy and is not in the repository, hence the cast.
	const res = await fetch(asset('addons.json' as Parameters<typeof asset>[0]));
	if (!res.ok) throw new Error('snapshot unavailable');
	return ((await res.json()) as Addon[]).map(withVersions);
}

let startupSnapshot: Promise<Addon[] | null> | undefined;

/** Starts the published catalogue before the login state is known. */
function startSnapshot() {
	if (LOCAL) return;
	startupSnapshot = fetchSnapshot().then((snapshot) => {
		if (!store.loaded) {
			store.addons = mergeFresh(snapshot, store.addons, [], readGone());
			store.loaded = true;
		}
		return snapshot;
	}, () => null);
}

const PAGE = 1000;

// When this browser last asked the database what is newer than the snapshot, and how long
// it waits before asking again. Browsing from page to page asks once, not every time.
// Recheck caches made before visitor refreshes read beyond the first API page.
const ASKED_KEY = 'fresh-at-v2';
const ASK_EVERY = 5 * 60 * 1000;

// Addons deleted in this browser that the snapshot still lists; see mergeFresh.
const GONE_KEY = 'gone-v1';

function readGone(): number[] {
	try {
		const ids: unknown = JSON.parse(localStorage.getItem(GONE_KEY) ?? '[]');
		return Array.isArray(ids) ? ids.filter((id) => typeof id === 'number') : [];
	} catch {
		return [];
	}
}

function writeGone(ids: number[]) {
	try {
		localStorage.setItem(GONE_KEY, JSON.stringify(ids));
	} catch {
		// Ignore quota and private-mode errors.
	}
}

export function readPublishedAddon() {
	if (LOCAL) return;
	const template = document.getElementById('published-addon');
	const content = template instanceof HTMLTemplateElement && template.content.textContent;
	if (!content) return;
	try {
		const addon = toAddon(JSON.parse(content) as Row);
		if (!readGone().includes(addon.id)) return addon;
	} catch {
		// Fall through to the single-entry lookup if the embedded data is unavailable.
	}
}

export function findCachedAddon(slug: string) {
	const rows = readCachedAddons();
	const addon = rows?.find(row => row.slug === slug) ??
		rows?.find(row => Array.isArray(row.aliases) && row.aliases.includes(slug));
	if (addon && !readGone().includes(addon.id)) return withVersions(addon);
}

/**
 * The list for a visitor, and for a member who is not an admin: the snapshot, a static
 * file, with whatever was posted or edited since laid over it. The database is asked for
 * those few rows only, so the answer stays small however long the list is and however
 * many people ask. An addon deleted or regrouped since the snapshot shows as it was until
 * the next one, which is at most a couple of hours away.
 *
 * A member is also sent the addons they posted, which is how the site knows they are
 * theirs to edit: the snapshot does not say who posted what. And what they delete here is
 * remembered, so that their own delete shows at once like their own posts and edits do.
 *
 * Says whether we asked the database and whether it answered.
 */
async function fetchFresh(snapshot: Addon[], me: string | undefined) {
	const since = newestStamp(snapshot) || '1970-01-01';
	const fresh: Addon[] = [];
	let reached = true;
	let asked = 0;
	try {
		asked = Number(localStorage.getItem(ASKED_KEY)) || 0;
	} catch {
		// Storage unavailable: ask every time.
	}
	// A member's answer holds their own addons, so it is asked for on every load.
	const queried = Boolean(supabase && (me || Date.now() - asked > ASK_EVERY));
	if (supabase && queried) {
		const selected = columns();
		for (let from = 0; ; from += PAGE) {
			const query = supabase.from('addons').select(selected);
			const { data, error } = await (me ? query.or(`updated_at.gt."${since}",owner.eq.${me}`) : query.gt('updated_at', since))
				.order('updated_at', { ascending: false })
				.order('id')
				.range(from, from + PAGE - 1);
			if (error || !data) {
				reached = false;
				break;
			}
			fresh.push(...(data as unknown as Row[]).map(toAddon));
			if (data.length < PAGE) break;
		}
	}
	return { fresh, reached, queried };
}

// The API returns at most 1000 rows per request.
async function fetchPaged<T>(columns: string) {
	if (!supabase) throw new Error('not configured');
	const rows: T[] = [];
	for (let from = 0; ; from += PAGE) {
		const { data, error } = await supabase
			.from('addons')
			.select(columns)
			// Names repeat; the id keeps the order fixed from one page to the next.
			.order('name')
			.order('id')
			.range(from, from + PAGE - 1);
		if (error) throw error;
		rows.push(...(data as T[]));
		if (data.length < PAGE) return rows;
	}
}

const fetchAll = async () => (await fetchPaged<Row>(columns())).map(toAddon);

// What tells a snapshot row apart from the row as it is now, without sending its text.
// Grouping leaves "updated_at" alone, and the snapshot does not know who posted what.
type Outline = Pick<Addon, 'id' | 'updated_at' | 'group_id' | 'is_main' | 'owner' | 'approved_by'> & {
	profiles: { username: string } | null;
};

// Ids per request when fetching changed rows, and how many changed rows are still worth
// fetching one by one rather than reading the whole table.
const CHUNK = 200;
const MAX_CHANGED = 400;

/**
 * The list as it is now, for the price of an outline: the text of every addon comes from
 * the daily snapshot and from earlier loads, and the database sends in full only the ones
 * posted or edited since.
 */
async function fetchLive(published: Promise<Addon[] | null> | undefined) {
	if (!supabase) throw new Error('not configured');
	if (LOCAL) return fetchAll();
	const [snapshot, outline] = await Promise.all([
		published,
		fetchPaged<Outline>('id, updated_at, group_id, is_main, owner, approved_by, profiles:profiles!addons_owner_fkey(username)')
	]);
	// What this browser already holds counts too: rows loaded earlier in the visit or saved
	// by the last one. An admin approving imports by the hundred fetches each row once.
	const rows = liveRows(snapshot ?? [], store.addons);
	const changed = outline.filter((o) => rows.get(o.id)?.updated_at !== o.updated_at).map((o) => o.id);
	if (changed.length > MAX_CHANGED) return fetchAll();

	for (let from = 0; from < changed.length; from += CHUNK) {
		const { data, error } = await supabase
			.from('addons')
			.select('*, profiles:profiles!addons_owner_fkey(username)')
			.in('id', changed.slice(from, from + CHUNK));
		if (error) throw error;
		for (const row of data as Row[]) rows.set(row.id, toAddon(row));
	}
	// The outline decides what exists and in which order; a deleted addon is not in it.
	return outline.flatMap(({ id, group_id, is_main, owner, approved_by, profiles }) => {
		const row = rows.get(id);
		return row ? [{ ...row, group_id, is_main, owner, approved_by, owner_name: profiles?.username ?? '' }] : [];
	});
}

const byName = (a: Addon, b: Addon) => a.name.localeCompare(b.name);

// An older refresh may finish after the session or role changes.
let latestLoad = 0;
let catalogueStarted = false;
let catalogueLoad: { key: string; done: Promise<void> } | undefined;
const catalogueKey = () => JSON.stringify([auth.session?.user.id, auth.isAdmin]);

export function currentCatalogueLoad() {
	if (catalogueLoad?.key === catalogueKey()) return catalogueLoad.done;
}

function prepareCatalogue() {
	if (catalogueStarted) return;
	catalogueStarted = true;
	startSnapshot();
	readCache();
}

export function ensureCatalogue() {
	prepareCatalogue();
	if (auth.known) return currentCatalogueLoad() ?? loadAddons();
}

/**
 * Visitors read the snapshot, a static file that costs the database nothing, and ask the
 * database only for what was posted or edited since. Someone logged in posts, edits and
 * reviews, so they get the list exactly as it is now: the snapshot, brought up to date by
 * the database, deletions included. Each source stands in for the other when it fails.
 */
export function loadAddons() {
	prepareCatalogue();
	const done = refreshCatalogue();
	catalogueLoad = { key: catalogueKey(), done };
	return done;
}

async function refreshCatalogue() {
	const load = ++latestLoad;
	const me = auth.session?.user.id;
	// Admins review, group and delete, so they get the list exactly as it is now.
	const exact = LOCAL || (Boolean(me) && auth.isAdmin);
	const published = LOCAL ? undefined : startupSnapshot ?? fetchSnapshot().catch(() => null);
	let list: Addon[] | undefined;
	try {
		if (exact) {
			list = await fetchLive(published);
			if (load !== latestLoad) return;
			store.stale = false;
		} else {
			const snapshot = await published;
			if (load !== latestLoad) return;
			if (!snapshot) throw new Error('snapshot unavailable');
			const { fresh, reached, queried } = await fetchFresh(snapshot, me);
			if (load !== latestLoad) return;
			const previousGone = readGone();
			const gone = stillGone(previousGone, snapshot);
			if (gone.length !== previousGone.length) writeGone(gone);
			// What an earlier visit fetched is in the list this browser kept.
			list = mergeFresh(snapshot, store.addons, fresh, gone);
			if (queried && reached) {
				try {
					localStorage.setItem(ASKED_KEY, String(Date.now()));
				} catch {
					// Ignore quota and private-mode errors.
				}
			}
			// Someone logged in is told when posting will not work; a visitor has no need to know.
			store.stale = Boolean(me) && !reached;
		}
	} catch {
		if (load !== latestLoad) return;
		try {
			const fallback = await (exact ? published ?? fetchSnapshot() : fetchAll());
			if (load !== latestLoad) return;
			if (fallback) {
				list = exact && published ? mergeFresh(fallback, store.addons, [], readGone()) : fallback;
				store.stale = exact;
			}
		} catch {
			// Keep whatever the cache gave us.
		}
	}
	if (load !== latestLoad) return;
	startupSnapshot = undefined;
	if (list) {
		store.addons = list;
		writeCache(list);
	}
	store.loaded = true;
}

/**
 * Asks the database for one addon by its address. The snapshot is up to a day old, so a
 * link to an addon posted since then would otherwise lead visitors to "not found".
 */
export async function fetchAddon(slug: string, signal?: AbortSignal, publicPage?: { snapshot?: Addon }): Promise<Addon | null | undefined> {
	if (!/^[a-z0-9-]+$/.test(slug)) return null;
	if (!supabase) return;
	const snapshot = publicPage?.snapshot;
	const fields = snapshot
		? 'id,slug,aliases,updated_at,versions,repo_url,author,shared,pinned_link,code_update,link_code_updates,unavailable_links'
		: columns();
	const query = supabase
		.from('addons')
		.select(fields + (publicPage ? ',published_mirrors:published_addon_mirrors(url,source)' : ''))
		.or(`slug.eq.${slug},aliases.cs.{${slug}}`)
		.limit(1);
	const { data, error } = await (signal ? query.abortSignal(signal) : query);
	if (signal?.aborted || error || !data) return;
	const row = (data as unknown as Row[])[0];
	if (!row) return null;
	if (snapshot) {
		if (row.id === snapshot.id) return toAddon({ ...snapshot, ...row, published_mirrors: row.published_mirrors ?? [] });
		// The address now belongs to a different addon. Fetch its full metadata.
		return fetchAddon(slug, signal, {});
	}
	const addon = toAddon(row);
	store.addons = [...store.addons.filter((a) => a.id !== addon.id), addon].sort(byName);
	return addon;
}

export const slugify = (name: string) =>
	name
		.toLowerCase()
		.normalize('NFKD')
		.replace(/[^a-z0-9]+/g, '-')
		.replace(/^-+|-+$/g, '');

function explain(error: { code?: string; message: string }) {
	// An hourly or daily limit; see the limits migration. Said in a pop-up, since it is not
	// something wrong with what was typed.
	if (error.code === 'LIMIT') tell('Limit reached', error.message);
	if (error.code === '42501') return 'You are not allowed to do that.';
	return error.message;
}

export async function createAddon(input: AddonInput, withoutOwner = false) {
	if (!supabase) throw new Error('Database is not configured.');
	// The database makes the address from the name; see the slugs migration.
	const { data: id, error } = await supabase.rpc('submit_addon', { input: withoutOwner ? { ...input, without_owner: true } : input });
	if (error) throw new Error(explain(error));
	const { data, error: readError } = await supabase.from('addons').select('*, profiles:profiles!addons_owner_fkey(username)').eq('id', id).single();
	if (readError) throw new Error(explain(readError));
	const addon = toAddon(data as Row);
	store.addons = [...store.addons.filter((a) => a.id !== addon.id), addon].sort(byName);
	changeCachedAddon(addon.id, addon);
	return addon;
}

/**
 * Saves an edit of the addon as it was when the form was filled: "since" is its
 * "updated_at" then. If someone else has edited it in the meantime, nothing is saved, so
 * their edit is not quietly overwritten by a form that never showed it.
 */
export async function updateAddon(id: number, input: AddonInput | Pick<Addon, 'similar_addons'>, since: string, reviewId?: number) {
	if (!supabase) throw new Error('Database is not configured.');
	if (reviewId) {
		const { error } = await supabase.rpc('resolve_log_edit', { log_id: reviewId, input, expected_updated: since });
		if (error) throw new Error(explain(error));
		const existing = store.addons.find(a => a.id === id);
		if (existing) await fetchAddon(existing.slug);
		const saved = store.addons.find(a => a.id === id);
		if (!saved) throw new Error('Saved, but the addon could not be refreshed. Reload the page.');
		return saved;
	}

	const previous = store.addons;
	// Optimistic: show the edit immediately, roll back if the database rejects it.
	store.addons = previous.map((a) => (a.id === id ? { ...a, ...input } : a));
	const { data, error } = await supabase
		.from('addons')
		.update(input)
		.eq('id', id)
		.eq('updated_at', since)
		.select('*, profiles:profiles!addons_owner_fkey(username)')
		.maybeSingle();
	if (error || !data) {
		store.addons = previous;
		if (error) throw new Error(explain(error));
		// No row matched: it changed, it is gone, or it is not this account's to edit.
		await fetchAddon((previous.find((a) => a.id === id) ?? { slug: '' }).slug);
		throw new Error(
			'This addon was changed by someone else while you were editing it, so your changes were not saved. Open it again to see how it is now, then make your changes there.'
		);
	}
	const addon = toAddon(data as Row);
	store.addons = store.addons.map((a) => (a.id === id ? addon : a));
	changeCachedAddon(id, addon);
	return addon;
}

export async function deleteAddon(id: number) {
	if (!supabase) throw new Error('Database is not configured.');
	const previous = store.addons;
	store.addons = previous.filter((a) => a.id !== id);
	// .select() makes a delete blocked by row-level security visible as zero rows.
	const { data, error } = await supabase.from('addons').delete().eq('id', id).select('id');
	if (error || !data?.length) {
		store.addons = previous;
		throw new Error(error ? explain(error) : 'You are not allowed to do that.');
	}
	// The snapshot lists it until the next one is taken; this browser knows better.
	writeGone([...readGone(), id]);
	changeCachedAddon(id);
	refreshAdminBadges({ afterAction: true });
}

async function groupCall(name: string, args: Record<string, unknown>) {
	if (!supabase) throw new Error('Database is not configured.');
	const { error } = await supabase.rpc(name, args);
	if (error) throw new Error(explain(error));
	if (name === 'merge_addons') refreshAdminBadges({ afterAction: true });
	await loadAddons();
}

// Admins only; the database enforces it. See the groups migration.

/** Puts addons in one group. The first decides which group, and which version stays main. */
export const groupAddons = (ids: number[]) => groupCall('group_addons', { ids });
export const ungroupAddon = (id: number) => groupCall('ungroup_addon', { target: id });
export const setMain = (id: number) => groupCall('set_main', { target: id });
export const pinLink = (id: number, link: string | null) => groupCall('pin_addon_link', { target: id, link });
export const deleteDownloadLink = (id: number, link: string) => groupCall('delete_addon_link', { target: id, link });
export async function requeuePublishedLink(id: number, link: string, expectTrash: boolean) {
	if (!supabase) throw new Error('Database is not configured.');
	const { data: trashed, error } = await supabase.rpc('requeue_published_link', { target: id, link, expect_trash: expectTrash });
	if (error) throw new Error(explain(error));
	if (trashed) {
		store.addons = store.addons.filter(addon => addon.id !== id);
		writeGone([...readGone(), id]);
		changeCachedAddon(id);
	}
	refreshAdminBadges({ afterAction: true });
	await loadAddons();
	return trashed === true;
}
export const mergeAddons = (source: number, target: number) => groupCall('merge_addons', { source_id: source, target_id: target });

/** The poster's request that an addon be grouped as a version of another, for an admin to decide. */
export async function suggestGroup(addonId: number, targetId: number) {
	if (!supabase) throw new Error('Database is not configured.');
	const { error } = await supabase.rpc('suggest_group', { addon: addonId, target: targetId });
	if (error) throw new Error(explain(error));
}

export interface OwnSuggestion {
	// The addon this one was suggested as a version of.
	target_id: number;
	status: 'pending' | 'accepted' | 'rejected';
}

/**
 * The poster's suggestions for an addon and what became of them. The database only shows
 * them to whoever made them and to admins; anyone else gets an empty list.
 */
export async function suggestionsFor(addonId: number) {
	if (!supabase) return [];
	const { data } = await supabase
		.from('group_suggestions')
		.select('target_id, status')
		.eq('addon_id', addonId)
		.eq('kind', 'user');
	return (data ?? []) as OwnSuggestion[];
}

/** An addon's whole group, main version first; just the addon itself when it has none. */
export const groupOf = (addon: Addon) =>
	addon.group_id === null
		? [addon]
		: store.addons
				.filter((a) => a.group_id === addon.group_id)
				.sort((a, b) => Number(b.is_main) - Number(a.is_main) || a.name.localeCompare(b.name));

// Names compare without case, spaces or punctuation: "Big Wigs" is "bigwigs".
export const plainName = (name: string) => name.toLowerCase().replace(/[^a-z0-9]/g, '');

/** The best few matches for what has been typed into an "addon" search box. */
export function searchAddons(query: string, exclude: (addon: Addon) => boolean, limit = 6) {
	const wanted = plainName(query);
	if (!wanted) return [];
	return store.addons
		.filter((a) => !exclude(a) && plainName(a.name).includes(wanted))
		.sort((a, b) => plainName(a.name).indexOf(wanted) - plainName(b.name).indexOf(wanted) || a.name.localeCompare(b.name))
		.slice(0, limit);
}

/** Finds an addon by its address, including the addresses of addons merged into it. */
export const findAddon = (slug: string | undefined) =>
	store.addons.find((a) => a.slug === slug) ?? store.addons.find((a) => slug && a.aliases.includes(slug));

export interface Owned {
	// Addons the account submitted itself.
	posted: Addon[];
	// Imports it approved as an admin: they belong to nobody, and it did not write them.
	imported: Addon[];
}

/** What an account has in the list, with its own posts apart from imports it approved. */
export function ownedBy(id: string | undefined): Owned {
	if (!id) return { posted: [], imported: [] };
	return {
		posted: store.addons.filter((a) => a.owner === id),
		imported: store.addons.filter((a) => a.approved_by === id)
	};
}

/** ["3 addons posted", "120 imports approved"], leaving out the imports when there are none. */
export function ownedText({ posted, imported }: Owned) {
	const count = (n: number, word: string, verb: string) => `${n} ${word}${n === 1 ? '' : 's'} ${verb}`;
	return [
		posted.length || !imported.length ? count(posted.length, 'addon', 'posted') : '',
		imported.length ? count(imported.length, 'import', 'approved') : ''
	].filter(Boolean);
}

/** Separates using link-specific content; the database asks for a new name on collisions. */
export async function separateAddon(id: number, link: string, name?: string) {
 if (!supabase) throw new Error('Database is not configured.');
 const { error } = await supabase.rpc('split_addon_link', { target: id, link, new_name: name ?? null });
 if (error) throw Object.assign(new Error(explain(error)), { code: error.code });
 await loadAddons();
}
