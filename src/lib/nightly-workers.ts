/** Keep a small queue moving as each worker finishes. Unexpected failures are
 * reported after all remaining items have had a chance to complete. */
export async function runWorkers<T>(items: readonly T[], limit: number, check: (item: T) => Promise<void>): Promise<void> {
	if (!Number.isSafeInteger(limit) || limit < 1) throw new Error('Worker limit must be a positive integer.');
	let next = 0;
	const errors: unknown[] = [];
	await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
		while (next < items.length) {
			const item = items[next++];
			try { await check(item); }
			catch (error) { errors.push(error); }
		}
	}));
	if (errors.length) throw new AggregateError(errors, `${errors.length} repository checks failed unexpectedly.`);
}

type Due = { url: string; queued?: boolean; checked_at?: string | null };

/** The order to ask a host that cannot answer everything in one run: pending imports
 * first, then the repositories unchecked the longest (never checked before any). A run
 * that stops early leaves the most recently checked for next time, so every repository
 * gets its turn. Ties keep their given order. */
export function dueFirst<T extends Due>(items: readonly T[]): T[] {
	const time = (item: T) => (item.checked_at ? Date.parse(item.checked_at) : -Infinity);
	return items
		.map((item, n) => ({ item, n }))
		.sort((a, b) => Number(!!b.item.queued) - Number(!!a.item.queued) || time(a.item) - time(b.item) || a.n - b.n)
		.map(({ item }) => item);
}
