// Finds pages that may be versions of one addon, for an admin to look through. It only
// suggests: an extension, a plugin or a data pack is named like the addon it belongs to,
// and only a person can tell for certain. Nothing here changes an entry.
import { repositoryKey } from './links.ts';
import type { Addon } from './types.ts';

/** likely: looks like another version. unsure: could be either. extension: seems to build on the other. */
export type Verdict = 'likely' | 'unsure' | 'extension';

export interface Reason {
	text: string;
	// Whether it speaks for one page or for two.
	points: 'same' | 'separate';
}

export interface Detected {
	/** The same whichever way round the two are. Matches group_suggestions.pair. */
	pair: string;
	/** The page that would be merged away, and the one that would keep its links. */
	source: Addon;
	target: Addon;
	verdict: Verdict;
	score: number;
	reasons: Reason[];
	/** For a pair kept separate: the owner decided it, so only the owner can change it. */
	keptByOwner?: boolean;
}

type Candidate = Pick<Addon, 'id' | 'name' | 'description' | 'author' | 'versions'> & Partial<Addon>;

export const pairKey = (a: number, b: number) => `${Math.min(a, b)}:${Math.max(a, b)}`;

// Words that name a port or a revision of an addon rather than a different one.
const VARIANT_WORDS = new Set([
	'tw', 'twow', 'turtle', 'turtlewow', 'octo', 'octowow', 'octoforever', 'forever', 'capycraft', 'vanilla', 'classic', 'wow', 'for', 'the', 'port',
	'backport', 'ported', '1', '12', '112', '1121', 'enhanced', 'improved', 'extended', 'updated', 'fixed', 'fix', 'fixes', 'revamped',
	'reborn', 'redux', 'remastered', 'reloaded', 'revived', 'continued', 'modified', 'custom', 'fork', 'edition', 'version',
	'new', 'plus', 'lite', 'light', 'mini', 'ng', 'ex', 'v2', 'v3', '2', '3', 'ii', 'opaque', 'addon',
	'super', 'modern', 'enh', 'api', 'superwow'
]);
const EXTENSION_WORDS = String.raw`(?:extension|plug-?in|module|add-?on|companion|dependency|expansion|skin|theme|data ?base pack|data pack|locale|translation)s?`;
// Below this a shared beginning is a coincidence: "Bag", "Chat", "Raid".
const SHORTEST_BASE = 5;
const SHORTEST_NAME = 3;
// A shared ending needs more: many addons end in "Bar" or "Frames".
const SHORTEST_ENDING = 7;

const compact = (text: string) => text.toLowerCase().replace(/[^a-z0-9]/g, '');

/** "FlightMapEnhanced-Vanilla" -> flight, map, enhanced, vanilla. */
export const nameWords = (name: string) =>
	name
		.replace(/WoW/g, 'Wow')
		.replace(/([a-z0-9])([A-Z])/g, '$1 $2')
		.replace(/([A-Z])([A-Z][a-z])/g, '$1 $2')
		.toLowerCase()
		.match(/[a-z0-9]+/g) ?? [];

/** The name without port and revision words around it; the whole name when nothing else is left. */
function coreName(words: string[]) {
	let from = 0;
	let to = words.length;
	while (to > from && VARIANT_WORDS.has(words[to - 1])) to--;
	while (from < to && VARIANT_WORDS.has(words[from])) from++;
	const core = words.slice(from, to).join('');
	return core.length >= SHORTEST_NAME ? core : words.join('');
}

const descriptionKey = (text: string) => {
	const words = text.toLowerCase().match(/[a-z0-9]+/g) ?? [];
	return words.length >= 5 ? words.join(' ') : '';
};

/** "AutoDB2" and "AutoDB": the same name with a number behind one of them. */
const numbered = (a: string, b: string) => a !== b && a.replace(/\d$/, '') === b.replace(/\d$/, '');

/** True when one letter was added, dropped, changed or swapped with its neighbour. */
function oneTypoApart(a: string, b: string) {
	if (a === b || Math.abs(a.length - b.length) > 1) return false;
	let start = 0;
	while (start < a.length && a[start] === b[start]) start++;
	const restA = a.slice(start);
	const restB = b.slice(start);
	return (
		restA.slice(1) === restB.slice(1) ||
		restA.slice(1) === restB ||
		restA === restB.slice(1) ||
		(restA[0] === restB[1] && restA[1] === restB[0] && restA.slice(2) === restB.slice(2))
	);
}

interface Prepared {
	addon: Candidate;
	words: string[];
	plain: string;
	core: string;
	about: string;
	repositories: string[];
	authors: Set<string>;
}

function prepare(addon: Candidate): Prepared {
	const words = nameWords(addon.name);
	return {
		addon,
		words,
		plain: compact(addon.name),
		core: coreName(words),
		about: descriptionKey(addon.description),
		repositories: [...new Set(addon.versions.map((version) => repositoryKey(version.url)))],
		authors: new Set(addon.author.split(/[,&/]| and /i).map(compact).filter(Boolean))
	};
}

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** What a description says about another addon by name: that it is a version of it, or needs it. */
export function describedAs(description: string, otherName: string): 'version' | 'extension' | undefined {
	const name = `(?<![a-z0-9])${escape(otherName)}(?![a-z0-9])`;
	const says = (pattern: string) => new RegExp(pattern, 'i').test(description);
	if (
		says(`${EXTENSION_WORDS}\\s+(?:for|to|of)\\s+(?:the\\s+)?${name}`) ||
		says(`${name}[- ]${EXTENSION_WORDS}\\b`) ||
		says(`\\bfor\\s+(?:the\\s+)?${name}`) ||
		says(`\\b(?:requires?|needs?|depends on|works with|used with|integrates? with|adds? .{0,60} to|loads?)\\s+(?:the\\s+)?${name}`)
	) return 'extension';
	if (
		says(`(?:fork|version|edition|port|backport|rewrite|continuation|update|remake|copy|lovechild|based)\\s+(?:of|from|on)\\s+(?:the\\s+)?(?:original\\s+)?${name}`) ||
		says(`${name},?\\s+(?:addon\\s+)?(?:updated|ported|modified|improved|enhanced|fixed|rewritten)\\b`) ||
		says(`^\\W*${name},?\\s+(?:with|but)\\b`) ||
		says(`(?:updated|modified|improved|enhanced|fixed|ported)\\s+${name}`)
	) return 'version';
}

/**
 * Pairs worth a look, best first. Each page is offered against its single best match;
 * once that pair is decided, the next best takes its place.
 * forks maps a repository to the one it was forked from; decided holds pairs already
 * turned down.
 */
export function detectVersions(list: Candidate[], forks: ReadonlyMap<string, string>, decided: ReadonlySet<string>): Detected[] {
	// Older saved lists can leave a field out.
	const prepared = list.map((addon) => prepare({ ...addon, author: addon.author ?? '', description: addon.description ?? '', versions: addon.versions ?? [] }));
	const original = new Map(list.map((addon) => [addon.id, addon as Addon]));
	const pairs = new Map<string, { a: Prepared; b: Prepared }>();
	// The collections are kept apart: a Forever port has a page of its own.
	const consider = (a: Prepared, b: Prepared) => {
		if (a === b || (a.addon.entry_type ?? 'addon') !== (b.addon.entry_type ?? 'addon')) return;
		const key = pairKey(a.addon.id, b.addon.id);
		if (!decided.has(key)) pairs.set(key, { a, b });
	};

	// Looking pages up by what they could share keeps this from comparing every page with every other.
	const index = (keysOf: (page: Prepared) => string[]) => {
		const found = new Map<string, Prepared[]>();
		for (const page of prepared) for (const key of keysOf(page)) {
			if (key) found.set(key, [...(found.get(key) ?? []), page]);
		}
		return found;
	};
	const together = (groups: Map<string, Prepared[]>, most = Infinity) => {
		for (const group of groups.values()) {
			if (group.length > most) continue;
			group.forEach((a, i) => group.slice(i + 1).forEach((b) => consider(a, b)));
		}
	};

	const rootOf = (repository: string) => {
		let root = repository;
		for (let step = 0; step < 5 && forks.has(root); step++) root = repositoryKey(forks.get(root)!);
		return root;
	};
	const roots = new Map(prepared.map((page) => [page, new Set(page.repositories.map(rootOf))]));
	const byName = index((page) => [...new Set([page.plain, page.core])]);

	// A page is always held against the parent of its own fork, however many forks that has.
	const byRepository = index((page) => page.repositories);
	for (const page of prepared) for (const repository of page.repositories) {
		const parents = forks.has(repository) ? byRepository.get(repositoryKey(forks.get(repository)!)) ?? [] : [];
		if (parents.length <= 6) for (const parent of parents) consider(page, parent);
	}
	// A repository holding many addons says nothing about any two of them.
	together(index((page) => [...roots.get(page)!]), 6);
	together(byName);
	// The same sentence on many pages is a stock phrase.
	together(index((page) => [page.about]), 4);
	// One mistyped letter: both spellings share a form with that letter left out.
	together(index((page) => page.core.length < 7 ? [] : [...new Set([page.core, ...Array.from(page.core, (_, i) => page.core.slice(0, i) + page.core.slice(i + 1))])]), 8);
	for (const page of prepared) {
		for (let count = 1; count < page.words.length; count++) {
			const start = page.words.slice(0, count).join('');
			if (start.length >= SHORTEST_BASE) for (const base of byName.get(start) ?? []) consider(page, base);
		}
	}

	together(index((page) => [page.plain.replace(/\d$/, '')]));
	for (const page of prepared) {
		// By letter, since "gromissingcrafts" does not show where its words start.
		for (let from = 1; from <= page.core.length - SHORTEST_ENDING; from++) {
			for (const other of byName.get(page.core.slice(from)) ?? []) if (other.words.length > 1) consider(page, other);
		}
		// Names mentioned in the description, which may be spaced or punctuated differently.
		const about = page.addon.description.toLowerCase().match(/[a-z0-9]+/g) ?? [];
		for (let from = 0; from < about.length; from++) for (let count = 1; count <= 4; count++) {
			const mentioned = about.slice(from, from + count).join('');
			if (mentioned.length >= SHORTEST_ENDING) for (const other of byName.get(mentioned) ?? []) {
				if (other.words.length > 1 && describedAs(page.addon.description, other.addon.name) === 'version') consider(page, other);
			}
		}
	}

	const results: Detected[] = [];
	for (const { a, b } of pairs.values()) {
		const found = judge(a, b, roots, forks, byName);
		if (found) results.push({ ...found, source: original.get(found.source.id)!, target: original.get(found.target.id)! });
	}
	results.sort((x, y) => y.score - x.score || x.source.name.localeCompare(y.source.name) || x.source.id - y.source.id);
	const offered = new Set<number>();
	return results.filter(({ source }) => !offered.has(source.id) && offered.add(source.id));
}

function judge(a: Prepared, b: Prepared, roots: Map<Prepared, Set<string>>, forks: ReadonlyMap<string, string>, byName: ReadonlyMap<string, Prepared[]>): Detected | undefined {
	// The page kept is the one the other came from: its parent repository, then the one its
	// description names, then the plainer name, then the one with more links, then the older entry.
	const cameFrom = (child: Prepared, parent: Prepared) =>
		child.repositories.some((repository) => forks.has(repository) && parent.repositories.includes(repositoryKey(forks.get(repository)!)));
	const versionOf = (page: Prepared, other: Prepared) => describedAs(page.addon.description, other.addon.name) === 'version';
	const order =
		Number(cameFrom(b, a)) - Number(cameFrom(a, b)) ||
		Number(versionOf(b, a)) - Number(versionOf(a, b)) ||
		b.plain.length - a.plain.length ||
		a.addon.versions.length - b.addon.versions.length ||
		b.addon.id - a.addon.id;
	const [source, target] = order > 0 ? [b, a] : [a, b];

	const reasons: Reason[] = [];
	let score = 0;
	const add = (points: number, text: string) => {
		score += points;
		reasons.push({ text, points: points > 0 ? 'same' : 'separate' });
	};

	const sameCore = source.core === target.core;
	const number = !sameCore && numbered(source.plain, target.plain);
	const typo = !sameCore && !number && source.core.length >= 7 && oneTypoApart(source.core, target.core);
	const base = !sameCore && !number && !typo && target.plain.length >= SHORTEST_BASE && source.plain.startsWith(target.plain);
	const ending = !sameCore && !number && !typo && !base && target.words.filter((word) => !VARIANT_WORDS.has(word)).length > 1 && target.core.length >= SHORTEST_ENDING && source.core.endsWith(target.core);
	// "pfUI-TotemBar" is pfUI's own totem bar, not another version of TotemBar.
	const beginning = ending ? source.core.slice(0, -target.core.length) : '';
	const partOf = beginning.length >= 4 ? byName.get(beginning)?.find((page) => page.plain === beginning) : undefined;
	const variants = (page: Prepared) => page.words.filter((word) => VARIANT_WORDS.has(word)).sort().join(' ');
	// With such a word dropped from both, less of either name is left to agree on.
	const bothTrimmed = sameCore && source.plain !== source.core && target.plain !== target.core && !source.plain.includes(target.plain) && variants(source) !== variants(target);
	const sharedRoots = [...roots.get(source)!].filter((root) => roots.get(target)!.has(root));
	const sameRepository = source.repositories.some((repository) => target.repositories.includes(repository));

	if (cameFrom(source, target)) add(60, `Its repository is a fork of one on ${target.addon.name}`);
	else if (cameFrom(target, source)) add(60, `A repository on ${target.addon.name} is a fork of this one`);
	else if (sharedRoots.length && !sameRepository) add(50, `Both are forks of ${sharedRoots[0].replace(/^github\.com\//, '')}`);

	// Two authors may well both call an addon "Threat" or "Nameplates".
	const oneWord = target.words.filter((word) => !VARIANT_WORDS.has(word)).length < 2;
	if (sameCore) add(oneWord || bothTrimmed ? 30 : 50, oneWord ? 'The names differ only by port or version words, but the rest is a single word' : 'The names differ only by port or version words');
	else if (number) add(40, 'The names differ only by a number');
	else if (typo) add(35, 'The names are one letter apart');
	else if (base) add(10, `Its name starts with “${target.addon.name}”`);

	else if (ending) add(25, `Its name ends with “${target.addon.name}”`);
	if (partOf) add(-25, `Its name starts with “${partOf.addon.name}”, so it may be part of that`);

	if (source.about && source.about === target.about) add(30, 'The descriptions are the same');

	const says = describedAs(source.addon.description, target.addon.name);
	if (says === 'version') add(30, `Its description calls it a version of ${target.addon.name}`);
	if (says === 'extension') add(-60, `Its description says it works with ${target.addon.name}`);

	if (!says && /\bfork\b/i.test(source.addon.description)) add(25, 'Its description calls it a fork');
	if (!says && /^\W*(?:an?|the)?\s*(?:\w+\s+)?(?:extension|plug-?in|module)\b/i.test(source.addon.description)) add(-20, 'Its description calls it an extension');

	const author = [...source.authors].some((name) => target.authors.has(name));
	if (author && !sharedRoots.length) add(-35, 'Both are by the same author, who keeps them apart');
	if (sameRepository) add(-25, 'Both come from one repository, in separate folders or branches');
	if (base && says !== 'version') add(-10, `“${source.addon.name.slice(target.addon.name.length).replace(/^[\s_-]+/, '')}” may be a part of its own`);

	// A shared beginning alone is worth showing only when the page itself speaks of the other.
	// A one-word name must be spelled as a name: "combat" is not the addon "Combat".
	const mentions = target.words.length > 1
		? compact(source.addon.description).includes(target.plain)
		: new RegExp(`(?<![A-Za-z0-9])${escape(target.addon.name)}(?![A-Za-z0-9])`).test(source.addon.description);
	const verdict: Verdict | undefined =
		says === 'extension' && (base || sameCore || number || typo || ending || sharedRoots.length) ? 'extension'
		: score >= 50 ? 'likely'
		: score >= 20 || sameCore ? 'unsure'
		: base && mentions ? 'extension'
		: undefined;
	if (!verdict) return;
	return { pair: pairKey(source.addon.id, target.addon.id), source: source.addon as Addon, target: target.addon as Addon, verdict, score, reasons };
}
