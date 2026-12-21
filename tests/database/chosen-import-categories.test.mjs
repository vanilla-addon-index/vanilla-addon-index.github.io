import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createDb } from '../helpers/db.mjs';

test('a category an admin chose ahead of review counts; a stored hint does not', async () => {
	const db = await createDb();
	try {
		const admin = await db.addUser('admin', 'admin');
		await db.queueImports([
			{ name: 'Necrosis', url: 'https://octowow.st/git/praxis/Necrosis', description: 'Warlock interface and soul shard management.', category: 'Class', images: [] }
		]);
		const [{ id }] = await db.sql('select id from public.import_queue');
		const read = async () => (await db.as(admin, (q) => q('select category, category_chosen, review_bucket from public.pending_imports where id = $1', [id])))[0];

		// The pipeline's category is only a hint, so the import still waits for a choice.
		assert.deepEqual(await read(), { category: 'Class', category_chosen: false, review_bucket: 'incomplete' });

		await db.sql('update public.import_queue set category_chosen = true where id = $1', [id]);
		assert.deepEqual(await read(), { category: 'Class', category_chosen: true, review_bucket: 'fine' });

		// Chosen but empty is still incomplete.
		await db.sql("update public.import_queue set category = '' where id = $1", [id]);
		assert.equal((await read()).review_bucket, 'incomplete');
	} finally { await db.close(); }
});
