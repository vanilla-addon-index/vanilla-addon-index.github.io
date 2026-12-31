import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'node:test';
import { addon, post } from '../helpers/db.mjs';
import { createRulesContext } from '../helpers/rules-context.mjs';

let db, owner, admin, admin2, alice, refused, call, live, logged, one, two;
beforeEach(async () => {
	({ db, owner, admin, admin2, alice, refused, call, live, logged } = await createRulesContext());
	one = await post(db, alice, addon('FlightMap', 'https://github.com/a/FlightMap'));
	two = await post(db, alice, addon('FlightMap Enhanced', 'https://github.com/b/FlightMapEnhanced'));
});
afterEach(() => db.close());

const keep = (user) => call(user, 'select public.dismiss_pair($1, $2)', [two.id, one.id]);
const reopen = (user) => call(user, 'select public.reopen_pair($1, $2)', [one.id, two.id]);
const merge = (user) => call(user, 'select public.merge_addons($1, $2)', [two.id, one.id]);
const pairs = () => db.sql('select status, rejected_by_owner from public.group_suggestions');

describe('pairs kept separate', () => {
	test('any admin can put back or merge what an admin kept separate', async () => {
		await keep(admin);
		assert.deepEqual(await pairs(), [{ status: 'rejected', rejected_by_owner: false }]);
		await reopen(admin2);
		assert.deepEqual(await pairs(), []);
		assert.equal((await logged()).at(-1), 'group.reopen');
		await keep(admin);
		await merge(admin2);
		assert.deepEqual(await live(), ['FlightMap']);
	});

	test('only the owner can put back what the owner kept separate', async () => {
		await keep(owner);
		await refused(() => reopen(admin), /Only the owner/);
		assert.deepEqual(await pairs(), [{ status: 'rejected', rejected_by_owner: true }]);
		await reopen(owner);
		assert.deepEqual(await pairs(), []);
	});

	test('only the owner can merge it, whichever way round', async () => {
		await keep(owner);
		await refused(() => merge(admin), /owner kept these two separate/);
		await refused(() => call(admin, 'select public.merge_addons($1, $2)', [one.id, two.id]), /owner kept these two separate/);
		assert.equal((await live()).length, 2);
		await merge(owner);
		assert.deepEqual(await live(), ['FlightMap']);
	});

	test('an admin keeping it separate again does not take over the decision', async () => {
		await keep(owner);
		await keep(admin);
		await refused(() => reopen(admin), /Only the owner/);
	});

	test('the decision outlives the owner stepping down', async () => {
		await keep(owner);
		await db.sql('update public.profiles set is_owner = false where id = $1', [owner.id]);
		await refused(() => reopen(admin), /Only the owner/);
	});

	test('members can do none of it', async () => {
		await keep(admin);
		await refused(() => reopen(alice), /Only admins/);
		await refused(() => merge(alice), /Only admins/);
	});
});
