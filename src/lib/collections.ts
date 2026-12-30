import type { EntryType } from './types';

/**
 * The collections the index keeps apart. Addons and Forever addons share the addon
 * categories; DLL mods use their own kinds (see client-kinds.ts).
 */
export const ENTRY_TYPES = ['addon', 'dll', 'forever'] as const satisfies readonly EntryType[];

interface Collection {
	/** On the collection switch and in filters. */
	label: string;
	/** One entry, e.g. on a type badge. */
	singular: string;
	/** Short form for the badge beside a name. */
	badge: string;
	/** In running text: "All Forever addons". */
	plural: string;
	/** Whether entries use the addon categories. */
	categories: boolean;
}

export const COLLECTIONS: Record<EntryType, Collection> = {
	addon: { label: 'Addons', singular: 'Addon', badge: 'Addon', plural: 'addons', categories: true },
	dll: { label: 'DLL', singular: 'DLL mod', badge: 'DLL', plural: 'DLL mods', categories: false },
	forever: { label: 'Forever', singular: 'Forever addon', badge: 'Forever', plural: 'Forever addons', categories: true }
};

/** Reads a stored or linked type; anything unknown, and older snapshots, are addons. */
export const entryType = (value: unknown): EntryType =>
	(ENTRY_TYPES as readonly unknown[]).includes(value) ? (value as EntryType) : 'addon';

/**
 * Names are unique per name space, matching the database: Forever entries have their own,
 * so a port can share its name with the 1.12 addon; addons and DLL mods share the other.
 */
export const nameSpace = (type: EntryType | undefined) => (type === 'forever' ? 'forever' : 'index');

/** The interface number the Forever client (WowB.exe 1.60.1) declares in .toc files. */
export const FOREVER_INTERFACE = 16001;

// Where players learn about the Forever client and the project that lets it reach OctoWoW.
export const FOREVER_GATEWAY_URL = 'https://octowow.st/git/praxis/WoW-Hybrid-gateway';
export const FOREVER_FORUM_URL = 'https://octowow.st/forum/viewtopic.php?t=4056';
