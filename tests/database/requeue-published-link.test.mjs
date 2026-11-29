import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import { addon, post } from '../helpers/db.mjs';
import { createRulesContext } from '../helpers/rules-context.mjs';

let db, owner, admin, alice, call;
beforeEach(async () => ({ db, owner, admin, alice, call } = await createRulesContext()));
afterEach(() => db.close());

const link = 'https://github.com/someone/return';
const alternative = 'https://github.com/someone/alternative';
const version = { url: link, note: 'Original release' };
const requeue = async (user, id, expectTrash) =>
	(await call(user, 'select public.requeue_published_link($1, $2, $3) as trashed', [id, link, expectTrash]))[0].trashed;

test('returning one grouped download keeps the other download and reapproval restores the note', async () => {
	const live = await post(db, admin, addon('Grouped', link, {
		versions: JSON.stringify([version, { url: alternative, note: '' }])
	}));
	await call(admin, 'select public.pin_addon_link($1, $2)', [live.id, link]);
	await db.sql(`insert into public.import_queue (url, name, description, images, category, source, status, addon_id, decided_at)
		values ($1, 'Original fork name', 'The fork description.', array['https://example.com/fork.png'], '', 'OctoWoW', 'approved', $2, now())`, [link, live.id]);
	const [{ id, name: originalName }] = await db.sql('select id, name from public.import_queue');

	assert.equal(await requeue(admin, live.id, false), false);
	const [remaining] = await db.sql('select versions, pinned_link from public.addons where id = $1', [live.id]);
	assert.deepEqual(remaining.versions, [{ url: alternative, note: '' }]);
	assert.equal(remaining.pinned_link, null);
	const [pending] = await call(admin, 'select id, name, url, description, images, category, source, returned_link from public.pending_imports');
	assert.equal(pending.id, id);
	assert.equal(pending.name, originalName);
	assert.equal(pending.url, link);
	assert.equal(pending.description, 'The fork description.');
	assert.deepEqual(pending.images, ['https://example.com/fork.png']);
	assert.equal(pending.source, 'OctoWoW');
	assert.equal(pending.category, live.category);
	assert.equal(pending.returned_link.author, 'someone');
	assert.equal(pending.returned_link.note, version.note);
	await assert.rejects(requeue(admin, live.id, false), /no longer on this page/);

	await call(admin, 'select public.approve_into($1, $2)', [id, live.id]);
	const [published] = await db.sql('select versions from public.addons where id = $1', [live.id]);
	assert.deepEqual(published.versions.find(v => v.url === link), version);
});

test('only moderators can return a standalone last link, with confirmation of the Trash outcome', async () => {
	const live = await post(db, alice, addon('Standalone', link, {
		author: 'Original author',
		category: 'Raid & Party',
		versions: JSON.stringify([version])
	}));
	await assert.rejects(requeue(alice, live.id, true), /Only admins/);
	await assert.rejects(requeue(admin, live.id, false), /download links changed/);
	assert.deepEqual(await db.sql('select id from public.import_queue'), []);

	assert.equal(await requeue(admin, live.id, true), true);
	assert.deepEqual(await db.sql('select id from public.addons'), []);
	const [trash] = await db.sql('select addon, deleted_by from public.addon_trash');
	assert.equal(trash.addon.id, live.id);
	assert.equal(trash.deleted_by, admin.id);
	const [pending] = await call(admin, 'select id, category, review_bucket, returned_link from public.pending_imports');
	assert.equal(pending.category, 'Raid & Party');
	assert.equal(pending.review_bucket, 'fine');
	assert.deepEqual(pending.returned_link, { author: live.author, note: version.note });
	const [event] = await db.sql("select addon_id, details from public.activity_log where action = 'import.requeue'");
	assert.equal(event.addon_id, live.id);
	assert.equal(event.details.import_id, pending.id);

	await call(admin, 'select public.publish_import($1)', [pending.id]);
	const [published] = await db.sql('select author, versions from public.addons');
	assert.equal(published.author, live.author);
	assert.deepEqual(published.versions, [version]);
});

test('returning the last shared link preserves the page and respects owner rejections', async () => {
	const live = await post(db, admin, addon('Shared', link));
	await db.sql('update public.addons set shared = true where id = $1', [live.id]);
	await db.sql('insert into public.import_queue (url, name) values ($1, $2)', [link, live.name]);
	await db.as(owner, q => q("select public.decide_imports(array(select id from public.import_queue), 'rejected')"));

	await assert.rejects(requeue(admin, live.id, false), /Only the owner/);
	assert.equal(await requeue(owner, live.id, false), false);
	const [page] = await db.sql('select versions from public.addons where id = $1', [live.id]);
	assert.deepEqual(page.versions, []);
	assert.deepEqual(await db.sql('select id from public.addon_trash'), []);
});
