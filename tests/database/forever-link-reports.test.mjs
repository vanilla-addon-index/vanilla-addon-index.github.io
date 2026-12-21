import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import { NIGHTLY_TOKEN, addon, post } from '../helpers/db.mjs';
import { createRulesContext } from '../helpers/rules-context.mjs';

let db, admin, alice, refused, call, logged;
beforeEach(async () => ({ db, admin, alice, refused, call, logged } = await createRulesContext()));
afterEach(() => db.close());

const BUFF = 'https://github.com/opcow/BuffReminder';
const store = async (items, token = NIGHTLY_TOKEN) =>
	(await db.asVisitor((q) => q('select public.store_link_interfaces($1, $2::jsonb) as filed', [token, JSON.stringify(items)])))[0].filed;
const open = async () =>
	db.sql(`select a.name, r.reason, r.note, r.reported_by, r.reported_by_name from public.reports r
		join public.addons a on a.id = r.addon_id where r.status = 'open' order by r.id`);
const relink = (id, url) => db.sql('update public.addons set versions = $2::jsonb where id = $1', [id, JSON.stringify([{ url, note: '' }])]);

test('a 1.12 page whose link now declares the Forever interface gets one report, counted for admins', async () => {
	const page = await post(db, alice, addon('BuffReminder', BUFF));
	assert.equal(await store([{ url: BUFF, interface: 11200 }]), 0);
	assert.deepEqual(await open(), []);

	// The author ported the default branch in place.
	assert.equal(await store([{ url: BUFF, interface: 16001 }]), 1);
	const [report] = await open();
	assert.equal(report.name, 'BuffReminder');
	assert.equal(report.reason, 'wrong-client');
	assert.equal(report.reported_by, null);
	assert.equal(report.reported_by_name, null);
	assert.match(report.note, /^https:\/\/github\.com\/opcow\/BuffReminder now declares Interface 16001/);
	assert.match(report.note, /\/tree\/<branch>/);
	assert.equal((await logged()).at(-1), 'report.create');
	const [entry] = await db.sql(`select actor, addon_id, details from public.activity_log where action = 'report.create'`);
	assert.equal(entry.actor, null);
	assert.equal(entry.addon_id, page.id);
	assert.equal(entry.details.url, BUFF);

	// It waits like any other report: in the admin badge and the nightly notice.
	assert.equal((await call(admin, 'select public.admin_badge_counts() as c'))[0].c.reports, 1);
	const [{ w }] = await db.asVisitor((q) => q('select public.nightly_waiting($1) as w', [NIGHTLY_TOKEN]));
	assert.equal(w.reports, 1);

	// The following nights change nothing, and a dismissal stays a dismissal.
	assert.equal(await store([{ url: BUFF, interface: 16001 }]), 0);
	const [{ id }] = await db.sql('select id from public.reports');
	await call(admin, 'select public.decide_report($1, $2)', [id, 'dismissed']);
	assert.equal(await store([{ url: BUFF, interface: 16001 }]), 0);
	assert.deepEqual(await open(), []);
});

test('pointing the link at the 1.12 branch clears the signal, while the default branch stays Forever', async () => {
	const page = await post(db, alice, addon('BuffReminder', BUFF));
	assert.equal(await store([{ url: BUFF, interface: 16001 }]), 1);
	const [{ id }] = await db.sql('select id from public.reports');
	await call(admin, 'select public.decide_report($1, $2)', [id, 'handled']);

	// Both links share one repository key, but each keeps its own interface.
	const master = `${BUFF}/tree/master`;
	await relink(page.id, master);
	assert.equal(await store([{ url: BUFF, interface: 16001 }, { url: master, interface: 11200 }]), 0);
	assert.deepEqual(await db.sql('select url, interface from public.link_interfaces'), [{ url: master, interface: 11200 }]);

	// A link forgotten when it left the page is looked at afresh if it comes back.
	await relink(page.id, BUFF);
	assert.equal(await store([{ url: BUFF, interface: 16001 }]), 1);
});

test('only 1.12 addon pages are reported, and only by the nightly job', async () => {
	await post(db, alice, addon('XiaoMount', 'https://github.com/Kmschr/XiaoMount'));
	await post(db, alice, addon('XiaoMount Forever', 'https://github.com/Kmschr/XiaoMount-forever', { entry_type: 'forever' }));
	await post(db, admin, addon('SomeDll', 'https://github.com/someone/SomeDll', { entry_type: 'dll', category: 'DLL' }));
	await refused(() => store([{ url: 'https://github.com/Kmschr/XiaoMount', interface: 16001 }], 'wrong'), /Only the nightly job/);
	assert.deepEqual(await call(admin, 'select * from public.link_interfaces'), []);

	assert.equal(await store([
		{ url: 'https://github.com/Kmschr/XiaoMount', interface: 16001 },
		{ url: 'https://github.com/Kmschr/XiaoMount-forever', interface: 16001 },
		{ url: 'https://github.com/someone/SomeDll', interface: 16001 },
		// A link no page has, such as a queued import, is not kept.
		{ url: 'https://github.com/someone/Queued', interface: 16001 }
	]), 1);
	assert.deepEqual((await open()).map((r) => r.name), ['XiaoMount']);
	assert.deepEqual((await call(admin, 'select url from public.link_interfaces')).map((r) => r.url), ['https://github.com/Kmschr/XiaoMount']);
	assert.deepEqual(await call(alice, 'select * from public.link_interfaces'), []);
	await refused(() => db.asVisitor((q) => q('select * from public.link_interfaces')), /permission denied/);
	// A member's report on the same page does not stop the nightly one, nor the reverse.
	await call(alice, 'select public.report_addon((select id from public.addons where name = $1), $2, $3)', ['XiaoMount', 'broken', '']);
	assert.equal((await open()).length, 2);
});
