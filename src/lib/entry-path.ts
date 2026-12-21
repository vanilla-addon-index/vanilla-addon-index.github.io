import type { Addon } from './types';

/** Canonical public address, shared by navigation, metadata and the sitemap. */
export const entryPath = (entry: Pick<Addon, 'slug' | 'entry_type'>): `/dll/${string}` | `/addon/${string}` | `/forever/${string}` =>
 entry.entry_type === 'dll' ? `/dll/${entry.slug}` : entry.entry_type === 'forever' ? `/forever/${entry.slug}` : `/addon/${entry.slug}`;
