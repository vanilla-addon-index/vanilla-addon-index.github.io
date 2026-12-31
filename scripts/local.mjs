// A copy of the whole backend on this computer, for trying things out and for the browser
// tests: real Postgres, the real API and the real login service, built from the project's
// own migrations, with test data in place. Nothing here touches the hosted database.
//
//   node scripts/local.mjs up      start it if needed, then wipe and fill it
//   node scripts/local.mjs reset   wipe and fill it (it must be running)
//   node scripts/local.mjs demo-dates   add missing dates to the running fixture catalogue
//   node scripts/local.mjs down    stop it
//   node scripts/local.mjs demo-admin   add preview data without resetting the database
//   node scripts/local.mjs demo-forever add Forever collection preview entries
//   node scripts/local.mjs demo-catalogue swap the generated addons for those published on the real site
//
// Needs Docker. `npm run dev:local` then serves the site against it on port 5174, where
// the login page offers one account of each kind. See src/lib/local-accounts.ts.
import { execSync, spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { CATEGORIES, SITE_URL } from '../src/lib/config.ts';
import { LOCAL_ACCOUNTS, LOCAL_PASSWORD } from '../src/lib/local-accounts.ts';
import { dllDemoSql } from './local-dll-demo.mjs';
import { foreverDemoSql } from './local-forever-demo.mjs';
import { adminDemoSql } from './local-admin-demo.mjs';
import { catalogueSql, duplicatesDemoSql } from './local-duplicates-demo.mjs';
import { logDemoSql } from './local-log-demo.mjs';

// The site only needs the database, the API and the login service.
const LEFT_OUT = 'realtime,storage-api,imgproxy,mailpit,logflare,vector,supavisor';
const DB_CONTAINER = 'supabase_db_vanilla-addon-index';
const ENV_FILE = '.env.localdb';

const supabase = (args, options = {}) => execSync(`npx supabase ${args}`, { stdio: 'inherit', ...options });

function status() {
	try {
		const out = execSync('npx supabase status -o json', { stdio: ['ignore', 'pipe', 'ignore'] }).toString();
		const info = JSON.parse(out.slice(out.indexOf('{')));
		return info.API_URL ? info : null;
	} catch {
		return null;
	}
}

/** Runs SQL as the database owner, the way the Supabase SQL editor does. */
function sql(text, label) {
	const run = spawnSync(
		'docker',
		['exec', '-i', DB_CONTAINER, 'psql', '-U', 'postgres', '-d', 'postgres', '-q', '-v', 'ON_ERROR_STOP=1'],
		{ input: text, encoding: 'utf8' }
	);
	if (run.status !== 0) throw new Error(`${label} failed:\n${run.stderr || run.stdout}`);
	return run.stdout;
}

async function createAccounts({ API_URL, SERVICE_ROLE_KEY }) {
	for (const account of LOCAL_ACCOUNTS) {
		const res = await fetch(`${API_URL}/auth/v1/admin/users`, {
			method: 'POST',
			headers: { apikey: SERVICE_ROLE_KEY, Authorization: `Bearer ${SERVICE_ROLE_KEY}`, 'Content-Type': 'application/json' },
			body: JSON.stringify({
				email: account.email,
				password: LOCAL_PASSWORD,
				email_confirm: true,
				user_metadata: { username: account.username }
			})
		});
		if (!res.ok) throw new Error(`Creating ${account.username} failed: ${res.status} ${await res.text()}`);
	}
}

// Enough of everything to look like the real site a few months in: a list long enough to
// scroll and search, groups, a full import queue with every kind of verdict, and addons
// posted by members.
const WORDS = ['Raid', 'Quest', 'Bag', 'Buff', 'Map', 'Chat', 'Bar', 'Frame', 'Auction', 'Threat', 'Loot', 'Totem'];
const THINGS = ['Helper', 'Tracker', 'Timers', 'Plus', 'Lite', 'Master', 'Watch', 'Notes', 'Alert', 'Sort', 'Stats', 'Mate'];
const name = (i) => `${WORDS[i % WORDS.length]}${THINGS[Math.floor(i / WORDS.length) % THINGS.length]}${i >= 144 ? ` ${Math.floor(i / 144) + 1}` : ''}`;
const quote = (text) => `'${String(text).replace(/'/g, "''")}'`;
const importedAddons = Array.from({ length: 240 }, (_, i) => {
	const title = name(i);
	return { title, url: `https://github.com/author${i % 40}/${title.replace(/\s+/g, '-')}` };
});

function seedCodeDates() {
	// The original RaidHelper date stays newer than the other downloads on its shared page.
	const sharedDates = new Map([
		[0, '2024-06-14T14:00:48Z'],
		[12, '2021-03-18T12:00:00Z'],
		[24, '2019-09-07T12:00:00Z']
	]);
	const fixtures = importedAddons.flatMap(({ url }, i) => {
		if (i % 13 === 6) return []; // Keep some dates unknown.
		const days = i * 2 + (i % 7 === 0 ? 3650 : i % 3 === 0 ? 900 : 0);
		const date = sharedDates.has(i) ? `timestamptz ${quote(sharedDates.get(i))}`
			: `(current_date - ${days} + time '12:00') at time zone 'UTC'`;
		return [`(${quote(url)}, ${date})`];
	});

	sql(`
begin;
create temporary table demo_code_dates (url text primary key, committed_at timestamptz) on commit drop;
insert into demo_code_dates values
${fixtures.join(',\n')};

insert into public.repo_code_updates (url, committed_at, history_url)
select demo.url, demo.committed_at, demo.url || '/commits/HEAD'
from demo_code_dates demo
where exists (
	select 1 from public.addons a, jsonb_array_elements(a.versions) v
	where v ->> 'url' = demo.url
)
on conflict (url) do nothing;

-- Rebuild the public dates through the usual trigger, without adding activity log entries.
select set_config('app.doing', 'code_refresh', true);
update public.addons a set versions = a.versions
where exists (
	select 1 from jsonb_array_elements(a.versions) v
	join demo_code_dates demo on demo.url = v ->> 'url'
	join public.repo_code_updates r on r.url = demo.url
	where a.link_code_updates -> demo.url is distinct from
		jsonb_build_object('date', r.committed_at, 'url', r.history_url)
);
commit;
`, 'seeding local code dates');
}

// Keep the larger, fixed queue for browser-test counts and filtering fixtures.
function testImportSql() {
	// The import queue, with what the nightly job would have found out about each repository.
	const queued = Array.from({ length: 40 }, (_, i) => {
		const title = `Queued${WORDS[i % WORDS.length]}${i}`;
		const key = `github.com/wiki${i}/${title.toLowerCase()}`;
		return {
			title,
			key,
			queue: `(${quote(key)}, ${quote(`https://github.com/wiki${i}/${title}`)}, ${quote(title)}, ${quote(i % 7 === 0 ? '' : `${title} is waiting in the import queue of the local test data.`)}, ${quote(CATEGORIES[i % CATEGORIES.length])}, ${i % 13 === 5})`,
			stats: `(${quote(key)}, ${i * 3}, now() - interval '${i % 9 === 4 ? 7 : 1} years', ${i % 11 === 3}, ${i % 10 === 6}, ${i % 8 === 2 ? 20504 : 11200}, ${quote(key)})`
		};
	});

	return `
insert into public.import_queue (key, url, name, description, category, obsolete) values
${queued.map((q) => q.queue).join(',\n')};
insert into public.repo_stats (key, stars, pushed_at, archived, missing, interface, canonical) values
${queued.map((q) => q.stats).join(',\n')};
-- One queued entry is a fork of a live addon, and one has the name of a live addon.
update public.repo_stats set fork_of = (select link_keys[1] from public.addons where name = 'QuestHelper')
where key = ${quote(queued[1].key)};
update public.import_queue set name = 'BagHelper' where key = ${quote(queued[2].key)};
`;
}

function seedSql(includeTestImports) {
	const flags = LOCAL_ACCOUNTS.map(
		(a) =>
			`update public.profiles set is_owner = ${a.role === 'owner'}, is_admin = ${a.role === 'admin'}, banned = ${Boolean(a.banned)} where username = ${quote(a.username)};`
	).join('\n');

	// Imports an admin approved: the bulk of the list.
	const imported = importedAddons.map(({ title, url }, i) => {
		return `(${quote(title)}, ${quote(`${title} does one thing well. It was imported from the wiki for the local test data.`)}, ${quote(CATEGORIES[i % CATEGORIES.length])}, ${quote(`author${i % 40}`)}, jsonb_build_array(jsonb_build_object('url', ${quote(url)}, 'note', '')), 'Turtle WoW Wiki', (select id from public.profiles where username = 'admin'), now() - interval '${i} hours')`;
	}).join(',\n');

	const posted = [
		['member', 'Member Bars', 'Action Bars', 'Posted by the test member. Moves and resizes the action bars.'],
		['member', 'Member Bags', 'Bags & Inventory', 'Posted by the test member. One big bag instead of five small ones.'],
		['member', 'Member Map', 'Map & Minimap', 'Posted by the test member. Coordinates and notes on the world map.'],
		['member2', 'Second Member Chat', 'Chat & Social', 'Posted by the second test member. Timestamps and class colours in chat.'],
		['banned', 'Banned Tooltip', 'Tooltip', 'Posted by the banned test member before the ban. Extra lines in tooltips.']
	]
		.map(
			([user, title, category, description]) =>
				`(${quote(title)}, ${quote(description)}, ${quote(category)}, '', jsonb_build_array(jsonb_build_object('url', 'https://github.com/${user}/${title.replace(/\s+/g, '-')}', 'note', '')), '', (select id from public.profiles where username = ${quote(user)}), now() - interval '2 days')`
		)
		.join(',\n');


	return `
${flags}

insert into public.addons (name, description, category, author, versions, source, owner, created_at) values
${imported};

insert into public.addons (name, description, category, author, versions, source, owner, created_at) values
${posted};

-- One shared canonical page with three repository links.
select public.merge_addon_links((select id from public.addons where name = 'RaidTracker'), (select id from public.addons where name = 'RaidHelper'));
select public.merge_addon_links((select id from public.addons where name = 'RaidTimers'), (select id from public.addons where name = 'RaidHelper'));

${includeTestImports ? testImportSql() : ''}

-- Seeding is not something that happened on the site.
${dllDemoSql()}

delete from public.activity_log;
`;
}

function seedAdminDemo() {
	sql(adminDemoSql, 'adding local admin demo fixtures');
	sql(logDemoSql, 'adding local log demo fixtures');
	sql(foreverDemoSql(), 'adding local Forever demo entries');
	sql(duplicatesDemoSql(), 'adding local Duplicates demo entries');
	console.log('Local admin demo data is ready. Existing entries were preserved.');
}

async function fill(includeDemo) {
	const info = status();
	if (!info) throw new Error('The local backend is not running. Start it with: node scripts/local.mjs up');

	// Rebuilds it from supabase/migrations, the same way the hosted database was built.
	console.log('Wiping the local database and applying the migrations…');
	supabase('db reset --local --no-seed', { stdio: ['ignore', 'ignore', 'inherit'] });

	console.log('Creating the test accounts and data…');
	await createAccounts(info);
	sql(seedSql(!includeDemo), 'seeding');
	seedCodeDates();
	if (includeDemo) seedAdminDemo();

	writeFileSync(
		ENV_FILE,
		`# Written by scripts/local.mjs. Points \`npm run dev:local\` at the backend on this computer.\nVITE_SUPABASE_URL=${info.API_URL}\nVITE_SUPABASE_ANON_KEY=${info.ANON_KEY}\n`
	);
	console.log(`Ready: ${info.API_URL}. Accounts: ${LOCAL_ACCOUNTS.map((a) => a.username).join(', ')}.`);
}

const [command, option] = process.argv.slice(2);
if (command === 'up') {
	if (!status()) supabase(`start -x ${LEFT_OUT}`);
	await fill(option === '--demo');
} else if (command === 'reset') {
	await fill(option === '--demo');
} else if (command === 'down') {
	supabase('stop');
} else if (command === 'demo-admin') {
	seedAdminDemo();
} else if (command === 'demo-dll') {
	sql(dllDemoSql(), 'adding local DLL demo entries');
	console.log('Local DLL demo entries added. Existing data was preserved.');
} else if (command === 'demo-forever') {
	sql(foreverDemoSql(), 'adding local Forever demo entries');
	console.log('Local Forever demo entries added. Existing data was preserved.');
} else if (command === 'demo-catalogue') {
	// The public list, read like any visitor would; it only goes into the local database.
	const response = await fetch(`${SITE_URL}/addons.json`);
	if (!response.ok) throw new Error(`The published list could not be read: ${response.status}`);
	const added = sql(catalogueSql(await response.json()), 'adding the published addons').trim();
	console.log(`Published addons added: ${added}. Those whose name or link is taken by other test data were skipped.`);
} else if (command === 'demo-dates') {
	seedCodeDates();
	console.log('Local addon update dates filled in.');
} else {
	console.log('Usage: node scripts/local.mjs up [--demo] | reset [--demo] | down | demo-admin | demo-dll | demo-forever | demo-catalogue | demo-dates');
	process.exit(1);
}
