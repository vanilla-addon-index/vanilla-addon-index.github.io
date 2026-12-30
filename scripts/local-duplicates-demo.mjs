// Local preview data for the admin panel's Possible duplicates tab.
const quote = (value) => `'${String(value ?? '').replaceAll("'", "''")}'`;

// Real cases from the site: versions that got a page of their own, and extensions that
// rightly have one.
const pages = [
	['FlightMap', 'Map & Minimap', 'TrangOul', 'https://github.com/TrangOul/FlightMap', 'Shows flight master locations, flight durations and flight lines.'],
	['FlightMapEnhanced-Vanilla', 'Map & Minimap', 'Original addon: Dhask; Enhanced version: Drakensangs', 'https://github.com/Drakensangs/FlightMapEnhanced-Vanilla', 'FlightMap updated with complete multi-hop flight data and several new features.'],
	['ShaguPlates', 'Unit Frames', 'shagu', 'https://github.com/shagu/ShaguPlates', 'modifies and extends the default nameplates'],
	['ShaguPlates-extra', 'Unit Frames', 'Redbu11dev', 'https://github.com/Redbu11dev/ShaguPlates-extra', 'ShaguPlates, but restyled and with extra stuff'],
	['pfQuest', 'Quests & Leveling', 'rivi-s', 'https://github.com/rivi-s/pfQuest', 'A lightweight quest helper and ingame database'],
	['pfQuest-HDB', 'Quests & Leveling', 'lightblade', 'https://octowow.st/git/lightblade/pfQuest-HDB', 'pfQuest-HDB is the HearthDB edition of pfQuest for World of Warcraft 1.12.'],
	['pfQuest-icons', 'Map & Minimap', 'shagu', 'https://github.com/shagu/pfQuest-icons', 'An extension for pfQuest to use Gatherer icons on resource nodes'],
	['pfQuest-Router', 'Map & Minimap', '', 'https://github.com/akzkak/pfQuest-Router', 'An extension for pfQuest that turns the spawn points of a database search into a closed loop.']
];
// What the nightly check learned from GitHub. The published list leaves this out.
const forks = [
	['https://github.com/Redbu11dev/ShaguPlates-extra', 'https://github.com/shagu/ShaguPlates'],
	['https://github.com/MarcelineVQ/ShaguPlatesX', 'https://github.com/shagu/ShaguPlates'],
	['https://github.com/Siventt/AttackBar-TWoW', 'https://github.com/Road-block/AttackBar'],
	['https://github.com/akzkak/RaidSummonPlus', 'https://github.com/Linae-Kronos/RaidSummon']
];

/** Adds missing entries only, and none that was merged away or deleted since. */
export function duplicatesDemoSql() {
	return [
		...pages.map(([name, category, author, url, description]) => `
insert into public.addons (name, description, category, author, versions, source, owner)
select ${quote(name)}, ${quote(description)}, ${quote(category)}, ${quote(author)}, jsonb_build_array(jsonb_build_object('url', ${quote(url)}, 'note', '')), 'Local Duplicates demo', null
where not exists (select 1 from public.addons where entry_type <> 'forever' and public.addon_name_key(name) = public.addon_name_key(${quote(name)}))
 and not exists (select 1 from public.addons where public.link_key(${quote(url)}) = any(link_keys))
 and not exists (select 1 from public.addon_trash where name = ${quote(name)});`),
		...forks.map(([url, parent]) => `
insert into public.repo_stats (key, archived, missing, interface, canonical, fork_of)
values (public.link_key(${quote(url)}), false, false, 11200, public.link_key(${quote(url)}), public.link_key(${quote(parent)}))
on conflict (key) do nothing;`)
	].join('\n');
}

/**
 * Swaps the generated addons for the published list and prints how many entries were added.
 * Their made-up names ("RaidHelper 2") look like versions of each other and would bury the
 * real matches.
 */
export function catalogueSql(addons) {
	return `
\\pset tuples_only on
\\pset format unaligned
create temporary table before_import as select
 (select coalesce(max(id), 0) from public.activity_log) as log_id,
 (select coalesce(max(id), 0) from public.addon_trash) as trash_id;
delete from public.addons where source = 'Local Duplicates demo'
 or description like '%It was imported from the wiki for the local test data.';
create temporary table published (item jsonb);
insert into published select jsonb_array_elements(${quote(JSON.stringify(addons))}::jsonb);
do $$
declare p jsonb;
begin
 for p in select item from published loop
  begin
   insert into public.addons (name, description, category, entry_type, author, versions, images, source, owner, shared, created_at)
   values (p ->> 'name', p ->> 'description', p ->> 'category', coalesce(p ->> 'entry_type', 'addon'), p ->> 'author', p -> 'versions',
    array(select jsonb_array_elements_text(p -> 'images')), p ->> 'source', null, coalesce((p ->> 'shared')::boolean, false), (p ->> 'created_at')::timestamptz);
  exception when unique_violation or raise_exception or check_violation then
   -- The name or a link is taken, by the test data or an earlier run.
   update published set item = null where item = p;
  end;
 end loop;
end $$;
-- Filling the database is not something that happened on the site.
delete from public.activity_log where id > (select log_id from before_import);
delete from public.addon_trash where id > (select trash_id from before_import);
select count(item) from published;
`;
}
