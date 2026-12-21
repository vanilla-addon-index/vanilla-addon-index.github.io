import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createDb, addon, post } from '../helpers/db.mjs';

const submission = (name, url, extra = {}) => ({
	name, description: 'An addon description that is long enough.', category: 'Raid & Party', author: '',
	versions: [{ url, note: '' }], images: [], ...extra
});
const submit = (db, user, input) =>
	db.as(user, (q) => q('select public.submit_addon($1::jsonb) as id', [JSON.stringify(input)])).then(([row]) => row.id);
const row = async (db, id) => (await db.sql('select * from public.addons where id = $1', [id]))[0];

test('Forever names form their own name space; addons and DLL mods keep sharing theirs', async () => {
	const db = await createDb();
	try {
		const member = await db.addUser('member');
		const original = await post(db, member, addon('pfQuest'));

		// Members may post Forever addons; the same name makes a separate page with its own address.
		const ported = await submit(db, member, submission('pfQuest', 'https://octowow.st/git/praxis/pfQuest', { entry_type: 'forever' }));
		assert.notEqual(ported, original.id);
		const forever = await row(db, ported);
		assert.equal(forever.entry_type, 'forever');
		assert.equal(forever.slug, 'pfquest-forever');
		assert.equal((await row(db, original.id)).slug, 'pfquest');

		// A second Forever link with that name goes to the Forever page, an addon link to the addon.
		assert.equal(await submit(db, member, submission('pfQuest', 'https://octowow.st/git/someone/pfQuest', { entry_type: 'forever' })), ported);
		assert.equal(await submit(db, member, submission('pfQuest', 'https://github.com/someone-else/pfQuest')), original.id);

		// The name is still unique inside one collection, whichever way the row is written.
		await assert.rejects(() => post(db, member, addon('PFQuest', 'https://octowow.st/git/third/pfQuest', { entry_type: 'forever' })), /already exists/);
		await assert.rejects(() => db.sql("update public.addons set entry_type = 'addon' where id = $1", [ported]), /already exists/);

		// A DLL mod and its Forever namesake are separate too, while addons still share names with DLL mods.
		const admin = await db.addUser('admin', 'admin');
		const dll = await submit(db, admin, submission('LockPort', 'https://github.com/someone/LockPort', { entry_type: 'dll', category: 'DLL' }));
		assert.notEqual(await submit(db, member, submission('LockPort', 'https://octowow.st/git/praxis/LockPort', { entry_type: 'forever' })), dll);
		await assert.rejects(() => post(db, member, addon('LockPort', 'https://github.com/other/LockPort')), /already exists/);

		// Forever addons use the addon categories, never the DLL kinds.
		const kind = await post(db, member, addon('ForeverKind', 'https://octowow.st/git/someone/ForeverKind', { entry_type: 'forever', category: 'Util' }));
		assert.equal(kind.category, 'Miscellaneous');
	} finally { await db.close(); }
});

test('import review publishes Forever entries apart from same-name addons', async () => {
	const db = await createDb();
	try {
		const admin = await db.addUser('admin', 'admin');
		const member = await db.addUser('member');
		const original = await post(db, member, addon('Cursive'));
		await db.queueImports([
			{ name: 'Cursive', url: 'https://octowow.st/git/praxis/Cursive', description: 'Cursive for the Forever client.', category: 'Class', images: [] },
			{ name: 'Necrosis', url: 'https://octowow.st/git/praxis/Necrosis', description: 'Necrosis for the Forever client.', category: 'Class', images: [] }
		]);
		const queued = Object.fromEntries((await db.sql('select name, id from public.import_queue')).map((q) => [q.name, q.id]));

		// As queued, a same-name import is matched with the 1.12 addon; typed Forever, it is not.
		const bucket = async (id) => (await db.as(admin, (q) => q('select review_bucket from public.pending_imports where id = $1', [id])))[0].review_bucket;
		assert.equal(await bucket(queued.Cursive), 'fine');
		await db.sql("update public.import_queue set entry_type = 'forever' where id = $1", [queued.Cursive]);
		assert.notEqual(await bucket(queued.Cursive), 'fine');

		// Approved without changes, it becomes its own Forever page instead of a link on the addon.
		const [{ id }] = await db.as(admin, (q) => q('select public.publish_import($1) as id', [queued.Cursive]));
		assert.notEqual(id, original.id);
		assert.equal((await row(db, id)).entry_type, 'forever');
		assert.equal((await row(db, original.id)).versions.length, 1);

		// An admin can also pick Forever while reviewing an import queued as an addon.
		const [necrosis] = await db.as(admin, (q) => q('select public.publish_import($1, $2::jsonb) as id', [queued.Necrosis,
			JSON.stringify({ name: 'Necrosis', description: 'Necrosis for the Forever client.', category: 'Class', entry_type: 'forever', images: [] })]));
		assert.equal((await row(db, necrosis.id)).entry_type, 'forever');
		assert.equal((await db.sql('select entry_type from public.import_queue where id = $1', [queued.Necrosis]))[0].entry_type, 'forever');
	} finally { await db.close(); }
});
