// Local preview fixtures for the Forever collection. The links point at a made-up
// OctoWoW account, so nothing here leads to a real download.
const root = 'https://octowow.st/git/forever-demo/';

// Live pages. RaidHelper shares its name with a seeded 1.12 addon on purpose.
const live = [
	['RaidHelper', 'Raid & Party', 'Raid helper ported to the OctoWoW Forever client. Shares its name with the 1.12 addon.'],
	['Bartender4', 'Action Bars', 'Action bar replacement tested on the OctoWoW Forever client.'],
	['Details', 'Combat', 'Damage meter ported to the OctoWoW Forever client.']
];

// Queued imports: two already typed Forever, as the requeue migration leaves them, and one
// queued as an addon whose .toc declares the Forever interface, so review should suggest Forever.
const queued = [
	['QuestHelper', 'forever', null, 'Quest helper ported to the OctoWoW Forever client. Shares its name with the 1.12 addon.'],
	['Leatrix_Plus', 'forever', null, 'Leatrix Plus Forever build, tested on OctoWoW client 70334.'],
	['Masque', 'addon', 16001, 'Button skinning addon tested on the Forever client.']
];

const quote = (value) => `'${String(value).replaceAll("'", "''")}'`;

/** Adds missing Forever demo entries only; existing entries and local edits stay. */
export function foreverDemoSql() {
	const pages = live.map(([name, category, description]) => `
insert into public.addons (name, description, category, author, entry_type, versions, shared, source, owner)
select ${quote(name)}, ${quote(`${description}\n\nLocal demo data for layout review.`)}, ${quote(category)}, 'forever-demo', 'forever',
 jsonb_build_array(jsonb_build_object('url', ${quote(root + name)}, 'note', '')), true, 'Local Forever demo', null
where not exists (select 1 from public.addons where entry_type = 'forever' and public.addon_name_key(name) = public.addon_name_key(${quote(name)}));
`);
	const imports = queued.map(([name, type, toc, description]) => `
with queued as (
 insert into public.import_queue (key, url, name, description, category, entry_type, source)
 values (public.link_key(${quote(root + name + '-queued')}), ${quote(root + name + '-queued')}, ${quote(name)}, ${quote(description)}, '', ${quote(type)}, 'OctoWoW')
 on conflict (key) do nothing
 returning key
)
insert into public.repo_stats (key, stars, pushed_at, archived, missing, interface, canonical)
select key, 3, now() - interval '5 days', false, false, ${toc ?? 'null'}, key from queued
on conflict (key) do nothing;
`);
	return [...pages, ...imports].join('\n');
}
