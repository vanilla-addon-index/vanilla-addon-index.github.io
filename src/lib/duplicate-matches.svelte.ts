// The possible duplicates, shared by the Duplicates page and the count on its tab.
import { untrack } from 'svelte';
import { store } from './addons.svelte';
import { loadForks, loadSuggestions, type Suggestion } from './admin';
import { auth } from './auth.svelte';
import { detectVersions, pairKey, type Detected } from './duplicates';
import type { Addon } from './types';

interface Facts {
	user: string;
	forks: Map<string, string>;
	// Pairs an admin kept separate.
	rejected: Suggestion[];
}

const adminUser = () => (auth.isAdmin && !auth.banned ? auth.session?.user.id : undefined);
let facts = $state.raw<Facts>();
let loading: { user: string; done: Promise<void> } | undefined;

const current = () => (facts && facts.user === adminUser() ? facts : undefined);

/** Reads what the comparison needs, once per login unless asked again. */
export function loadDuplicates({ again = false } = {}): Promise<void> {
	const user = adminUser();
	if (!user || (!again && untrack(current))) return Promise.resolve();
	if (!again && loading?.user === user) return loading.done;
	const done = (async () => {
		const [forks, suggestions] = await Promise.all([loadForks(), loadSuggestions()]);
		if (adminUser() === user) facts = { user, forks, rejected: suggestions.filter(({ status }) => status === 'rejected') };
	})().finally(() => {
		if (loading?.done === done) loading = undefined;
	});
	loading = { user, done };
	return done;
}

// Comparing the whole list takes a moment, so the answer is kept until its input changes.
let last: { addons: Addon[]; facts: Facts; found: Detected[] } | undefined;

/** Every match not yet decided, best first. Undefined until everything has loaded. */
export function duplicates(): Detected[] | undefined {
	const known = current();
	const addons = store.addons;
	if (!known || !store.loaded) return;
	if (last?.addons !== addons || last.facts !== known) {
		const decided = new Set(known.rejected.map(({ addon_id, target_id }) => pairKey(addon_id, target_id)));
		last = { addons, facts: known, found: untrack(() => detectVersions(addons, known.forks, decided)) };
	}
	return last.found;
}

/** The pairs an admin kept separate whose pages both still exist. */
export function keptSeparate(): Detected[] {
	const byId = new Map(store.addons.map((addon) => [addon.id, addon]));
	return (current()?.rejected ?? []).flatMap(({ addon_id, target_id, rejected_by_owner }): Detected[] => {
		const source = byId.get(addon_id);
		const target = byId.get(target_id);
		return source && target ? [{ pair: pairKey(addon_id, target_id), source, target, verdict: 'unsure', score: 0, reasons: [], keptByOwner: rejected_by_owner }] : [];
	});
}

/** How many need a decision. Probable extensions are expected to stay as they are. */
export function duplicateCount() {
	try {
		return (duplicates() ?? []).filter(({ verdict }) => verdict !== 'extension').length;
	} catch (error) {
		// The count sits on every admin page and must not take one down with it.
		console.error('Counting duplicates failed', error);
		return 0;
	}
}
