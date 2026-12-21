-- Forever: addons for the OctoWoW Forever client (WowB.exe 1.60.1, Interface 16001).
-- A third collection beside addons and DLL mods. Forever addons use the addon
-- categories, and members may submit them. Forever names form their own name space, so a
-- Forever port can share its name with the 1.12 original; addons and DLL mods keep sharing
-- one, as before. Page addresses stay unique across the site: a Forever page whose name is
-- taken gets "-forever" appended.

alter table public.addons drop constraint addons_entry_type_check;
alter table public.addons add constraint addons_entry_type_check check (entry_type in ('addon', 'dll', 'forever'));
alter table public.import_queue drop constraint import_queue_entry_type_check;
alter table public.import_queue add constraint import_queue_entry_type_check check (entry_type in ('addon', 'dll', 'forever'));

alter table public.addons drop constraint addons_category_check;
alter table public.addons add constraint addons_category_check check (
 (entry_type in ('addon', 'forever') and category in (
 'Action Bars', 'Auction & Economy', 'Bags & Inventory', 'Boss Mods',
 'Buffs & Debuffs', 'Chat & Social', 'Class', 'Combat', 'Hardcore', 'Libraries', 'Loot Distribution',
 'Macros', 'Map & Minimap', 'Professions', 'PvP', 'Quests & Leveling', 'Raid & Party',
 'Roleplay', 'Tooltip', 'UI & Appearance', 'Unit Frames', 'Miscellaneous'
 )) or (entry_type = 'dll' and category in ('Util','DLL','MPQ'))
);

-- Forever names are unique among Forever entries; other names among all the rest.
drop index public.addons_canonical_name;
create unique index addons_canonical_name on public.addons ((entry_type = 'forever'), public.addon_name_key(name));

CREATE OR REPLACE FUNCTION public.addons_name_claim()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
 perform pg_advisory_xact_lock(hashtextextended(public.addon_name_key(new.name), 0));
 if exists(select 1 from public.addons a where a.id is distinct from new.id
  and (a.entry_type = 'forever') = (new.entry_type = 'forever')
  and public.addon_name_key(a.name) = public.addon_name_key(new.name)) then
  raise exception 'An addon with this name already exists. Add its link to that page.';
 end if;
 new.separate_name := false;
 return new;
end;
$function$;

drop trigger addons_ab_name_claim on public.addons;
create trigger addons_ab_name_claim before insert or update of name, separate_name, entry_type on public.addons
 for each row execute function public.addons_name_claim();

CREATE OR REPLACE FUNCTION public.addons_client_kind()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
 if new.entry_type = 'dll' and new.category not in ('Util','DLL','MPQ') then
  new.category := 'DLL';
 elsif new.entry_type in ('addon', 'forever') and new.category in ('Util','DLL','MPQ') then
  new.category := 'Miscellaneous';
 end if;
 return new;
end;
$function$;

CREATE OR REPLACE FUNCTION public.addons_slug()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
	key text := public.link_key(new.versions -> 0 ->> 'url');
	host text;
	stem text;
	n integer := 1;
begin
	-- A restored addon gets back the address it had.
	if public.doing('restore') then
		return new;
	end if;

	stem := coalesce(nullif(public.slugify(new.name), ''), 'addon');
	new.slug := stem;
	-- An address that once led to an addon merged into another still belongs to that one.
	if exists (select 1 from public.addons a where a.id is distinct from new.id and (a.slug = new.slug or new.slug = any (a.aliases))) then
		-- A Forever port usually shares its name with the 1.12 original.
		if new.entry_type = 'forever' then
			stem := stem || '-forever';
			new.slug := stem;
		end if;
		host := public.slugify(
			case when split_part(key, '/', 1) = 'github.com' then split_part(key, '/', 2) else split_part(key, '/', 1) end
		);
		if host <> '' and exists (select 1 from public.addons a where a.id is distinct from new.id and (a.slug = new.slug or new.slug = any (a.aliases))) then
			stem := stem || '-' || host;
			new.slug := stem;
		end if;
	end if;
	while exists (select 1 from public.addons a where a.id is distinct from new.id and (a.slug = new.slug or new.slug = any (a.aliases))) loop
		n := n + 1;
		new.slug := stem || '-' || n;
	end loop;
	if tg_op = 'UPDATE' then
		-- Keep all earlier addresses, including across repeated renames and renames back.
		select coalesce(array_agg(distinct address order by address), '{}'::text[]) into new.aliases
		from unnest(old.aliases || new.aliases || array[old.slug]) address
		where address <> new.slug;
	end if;
	return new;
end;
$function$;

CREATE OR REPLACE FUNCTION public.propose_addon_edit(target bigint, input jsonb, base jsonb)
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare a public.addons; patch jsonb := '{}'; prior jsonb := '{}'; field text; made bigint; value jsonb;
begin
 if input ? 'entry_type' and input -> 'entry_type' is distinct from base -> 'entry_type' then
  raise exception 'Only admins and the site owner can change entry type.' using errcode = '42501';
 end if;
 if input ? 'similar_addons' and input -> 'similar_addons' is distinct from base -> 'similar_addons' then
  raise exception 'Only admins can edit similar addons.' using errcode = '42501';
 end if;
 if not coalesce((public.addon_contribution_access(target) ->> 'can_propose')::boolean, false) then raise exception 'Only contributors can propose edits to this shared page.'; end if;
 if jsonb_typeof(input) is distinct from 'object' or jsonb_typeof(base) is distinct from 'object' or octet_length(input::text) > 65536 then raise exception 'Invalid edit proposal.'; end if;
 select * into a from public.addons where id = target for update;
 foreach field in array array['name','description','entry_type','category','author','images','versions'] loop
  if input ? field and input -> field is distinct from base -> field then
   if base -> field is distinct from to_jsonb(a) -> field then raise exception 'The page changed while you were editing. Reload it before proposing changes.'; end if;
   value := input -> field;
   if field = 'images' then value := to_jsonb(public.screenshot_candidates(value)); end if;
   if value = 'null'::jsonb then raise exception 'An edit field cannot be null.'; end if;
   if field in ('name','description','entry_type','category','author') and jsonb_typeof(value) <> 'string' then raise exception 'Invalid edit field.'; end if;
   if field in ('images','versions') and jsonb_typeof(value) <> 'array' then raise exception 'Invalid edit list.'; end if;
   if field = 'entry_type' and (value #>> '{}') not in ('addon','dll','forever') then raise exception 'Invalid entry type.'; end if;
   if field = 'name' and (char_length(input ->> field) not between 2 and 60 or public.addon_name_key(input ->> field) = '') then raise exception 'Invalid addon name.'; end if;
   if field = 'similar_addons' and char_length(value #>> '{}') > 500 then raise exception 'Similar addons can be at most 500 characters.'; end if;
   if field = 'description' and char_length(input ->> field) > 5000 then raise exception 'The description is too long.'; end if;
   if field in ('entry_type','category','author') and char_length(input ->> field) > 60 then raise exception 'That field is too long.'; end if;
   if field = 'images' and (jsonb_array_length(value) > 5 or exists(select 1 from jsonb_array_elements(value) image where jsonb_typeof(image) <> 'string' or (image #>> '{}') !~ '^https://\S+$' or char_length(image #>> '{}') > 500)) then raise exception 'Invalid screenshot links.'; end if;
   if field = 'versions' and (jsonb_array_length(value) > 100 or exists(select 1 from jsonb_array_elements(value) v where jsonb_typeof(v) <> 'object' or jsonb_typeof(v -> 'url') is distinct from 'string' or (v ->> 'url') !~ '^https://\S+$' or char_length(v ->> 'url') > 300 or (v ? 'note' and jsonb_typeof(v -> 'note') <> 'string') or char_length(coalesce(v ->> 'note','')) > 80)) then raise exception 'Invalid download links.'; end if;
   patch := patch || jsonb_build_object(field, value); prior := prior || jsonb_build_object(field, base -> field);
  end if;
 end loop;
 if patch = '{}' then raise exception 'There are no changes to review.'; end if;
 if (select count(*) from public.addon_edit_requests where proposed_by = auth.uid() and created_at > now() - interval '1 day') >= 20
  and not exists(select 1 from public.addon_edit_requests where addon_id = target and proposed_by = auth.uid() and status = 'pending') then raise exception 'You can propose at most 20 edits a day.' using errcode = 'LIMIT'; end if;
 insert into public.addon_edit_requests(addon_id,proposed_by,base,changes) values(target,auth.uid(),prior,patch)
 on conflict(addon_id,proposed_by) where status = 'pending' do update set base = excluded.base, changes = excluded.changes, updated_at = now()
 returning id into made;
 return made;
end;
$function$;

CREATE OR REPLACE FUNCTION public.submit_addon(input jsonb)
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare target bigint; title text := btrim(input ->> 'name');
begin
 if input ->> 'entry_type' = 'dll' and not public.is_admin() then
  raise exception 'Only admins and the site owner can post DLL mods.' using errcode = '42501';
 end if;
 if auth.uid() is null or public.is_banned() then raise exception 'You cannot submit addons.'; end if;
 if input ? 'without_owner' then
  if jsonb_typeof(input -> 'without_owner') is distinct from 'boolean' then raise exception 'Invalid submission ownership option.'; end if;
  if input -> 'without_owner' = 'true'::jsonb and not public.is_admin() then
   raise exception 'Only admins can submit addons without an owner.' using errcode = '42501';
  end if;
 end if;
 if title is null or char_length(title) not between 2 and 60 or public.addon_name_key(title) = '' then raise exception 'The name needs 2 to 60 characters.'; end if;
 perform pg_advisory_xact_lock(hashtextextended(public.addon_name_key(title), 0));
 select id into target from public.addons where (entry_type = 'forever') = (input ->> 'entry_type' is not distinct from 'forever') and public.addon_name_key(name) = public.addon_name_key(title)
 order by separate_name, created_at, id limit 1;
 if target is not null then
  if jsonb_array_length(input -> 'versions') is distinct from 1 then raise exception 'Submit one link at a time.'; end if;
  return public.request_addon_link(target, input -> 'versions' -> 0 ->> 'url', coalesce(input -> 'images','[]'::jsonb));
 end if;
 return public.submit_addon_before_link_reviews(input);
end;
$function$;

CREATE OR REPLACE FUNCTION public.submit_addon_before_link_reviews(input jsonb)
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare target bigint; title text := btrim(input ->> 'name');
begin
 if auth.uid() is null or public.is_banned() then raise exception 'You cannot submit addons.'; end if;
 if input ? 'without_owner' then
  if jsonb_typeof(input -> 'without_owner') is distinct from 'boolean' then raise exception 'Invalid submission ownership option.'; end if;
  if input -> 'without_owner' = 'true'::jsonb and not public.is_admin() then
   raise exception 'Only admins can submit addons without an owner.' using errcode = '42501';
  end if;
 end if;
 if title is null or char_length(title) not between 2 and 60 or public.addon_name_key(title) = '' then raise exception 'The name needs 2 to 60 characters.'; end if;
 perform pg_advisory_xact_lock(hashtextextended(public.addon_name_key(title), 0));
 select id into target from public.addons where (entry_type = 'forever') = (input ->> 'entry_type' is not distinct from 'forever') and public.addon_name_key(name) = public.addon_name_key(title)
 order by separate_name, created_at, id limit 1;
 if target is not null then
  if jsonb_array_length(input -> 'versions') is distinct from 1 then raise exception 'Submit one link at a time.'; end if;
  return public.add_addon_link(target, btrim(input -> 'versions' -> 0 ->> 'url'));
 end if;
 insert into public.addons(name, description, similar_addons, entry_type, category, author, versions, images, owner)
 values(title, coalesce(input ->> 'description', ''), coalesce(input ->> 'similar_addons', ''), coalesce(input ->> 'entry_type', 'addon'), input ->> 'category', coalesce(input ->> 'author', ''),
  input -> 'versions', array(select jsonb_array_elements_text(coalesce(input -> 'images', '[]'))),
  case when input -> 'without_owner' = 'true'::jsonb then null else auth.uid() end) returning id into target;
 return target;
end;
$function$;

CREATE OR REPLACE FUNCTION public.publish_import(queue_id bigint, input jsonb DEFAULT NULL::jsonb, destination bigint DEFAULT NULL::bigint)
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare q public.import_queue; target bigint; title text; draft jsonb; kept text[]; candidates text[];
 detected_source text;
begin
 if not public.is_admin() then raise exception 'Only admins can approve imports.'; end if;
 select * into q from public.import_queue where id = queue_id and status = 'pending' for update;
 if q.id is null then raise exception 'That import is no longer pending.'; end if;
 title := left(regexp_replace(coalesce(input ->> 'name', q.name), '[[:space:]' || chr(160) || ']+', '', 'g'), 60);
 perform pg_advisory_xact_lock(hashtextextended(public.addon_name_key(title), 0));
 select id into target from public.addons where (entry_type = 'forever') = (coalesce(input ->> 'entry_type', q.entry_type) = 'forever') and public.addon_name_key(name) = public.addon_name_key(title)
 order by separate_name, created_at, id limit 1;
 target := coalesce(destination, target);
 if target is not null then
  -- Lock the destination while filling its remaining screenshot slots.
  select images into kept from public.addons where id = target for update;
  candidates := case when input ? 'images' then
   array(select jsonb_array_elements_text(input -> 'images')) else q.images end;
  kept := public.append_screenshots(kept, candidates);
  perform private.add_addon_link(target, q.url, coalesce(q.returned_link ->> 'note', ''));
  update public.addons set images = kept where id = target and images is distinct from kept;
  perform public.log_action('import.attach', (select name from public.addons where id = target), target,
   jsonb_build_object('url', q.url, 'import_id', q.id));
 else
  -- A new page for a detected mirror can publish its source and attach the mirror in the same approval.
  select p.mirror_source into detected_source from public.pending_imports p
  where p.id = q.id and p.returned_link is null and p.mirror_addon_id is null and not p.mirror_source_unavailable;
  draft := coalesce(input, jsonb_build_object('name', title, 'description', btrim(q.description), 'category', q.category,
   'author', coalesce(q.returned_link ->> 'author', public.link_author(q.url)), 'images', to_jsonb(q.images[1:5])));
  insert into public.addons(name, description, entry_type, category, author, versions, images, source)
  values(title, coalesce(draft ->> 'description', ''), coalesce(draft ->> 'entry_type', q.entry_type), draft ->> 'category', coalesce(draft ->> 'author', ''),
   jsonb_build_array(jsonb_build_object('url', coalesce(detected_source, q.url), 'note', coalesce(q.returned_link ->> 'note', ''))),
   array(select jsonb_array_elements_text(coalesce(draft -> 'images', '[]'))), q.source) returning id into target;
  if detected_source is not null then
   update public.import_queue set entry_type = (select entry_type from public.addons where id = target) where id = q.id;
   perform public.decide_addon_mirror(target, q.url, detected_source, 'mirror', q.id);
   update public.activity_log set details = jsonb_build_object('url', q.url, 'import_id', q.id, 'mirror_source', detected_source)
   where action = 'import.approve' and addon_id = target;
  end if;
 end if;
 update public.import_queue set entry_type = (select entry_type from public.addons where id = target), status = 'approved', decided_by = auth.uid(), decided_at = now(), addon_id = target, problem = null where id = queue_id;
 return target;
end;
$function$;

CREATE OR REPLACE FUNCTION public.split_addon_link(target bigint, link text, new_name text DEFAULT NULL::text)
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare a public.addons; q public.import_queue; made bigint; kept jsonb; moved jsonb; contributor uuid; title text;
 prior_action text := current_setting('app.doing', true);
begin
 if not public.is_admin() then raise exception 'Only admins can separate links.'; end if;
 select * into a from public.addons where id = target for update;
 select v into moved from jsonb_array_elements(a.versions) v where v ->> 'url' = link;
 if a.id is null or moved is null then raise exception 'That link no longer exists.'; end if;
 if jsonb_array_length(a.versions) < 2 then raise exception 'The only link cannot be separated.'; end if;
 -- Only an exact queued link provides independent content. Alternate links do not.
 select * into q from public.import_queue where key = public.link_key(link);
 title := btrim(regexp_replace(coalesce(new_name, nullif(q.name, ''), a.name), '\s+', ' ', 'g'));
 if char_length(title) not between 2 and 60 or public.addon_name_key(title) = '' then
  raise exception 'Enter an addon name between 2 and 60 characters.';
 end if;
 perform pg_advisory_xact_lock(hashtextextended(public.addon_name_key(title), 0));
 if exists(select 1 from public.addons where (entry_type = 'forever') = (a.entry_type = 'forever') and public.addon_name_key(name) = public.addon_name_key(title)) then
  raise exception using errcode = 'PNA01', message = 'Choose a different name. Addons with matching names stay grouped.';
 end if;
 select submitted_by into contributor from public.addon_link_contributions where addon_id = target and url = link;
 select jsonb_agg(v) into kept from jsonb_array_elements(a.versions) v where v ->> 'url' <> link;
 update public.addons set versions = kept where id = target;
 perform set_config('app.doing', 'split', true);
 insert into public.addons(name, description, entry_type, category, author, versions, images, source, separate_name, shared)
 values(title, coalesce(q.description, ''),
  a.entry_type, coalesce(nullif(q.category, ''), 'Miscellaneous'), public.link_author(link),
  jsonb_build_array(moved), coalesce(q.images[1:5], '{}'::text[]), coalesce(q.source, ''), false, true)
 returning id into made;
 perform set_config('app.doing', coalesce(prior_action, ''), true);
 update public.addon_link_contributions set submitted_by = contributor where addon_id = made and url = link;
 insert into public.addon_contributors(addon_id, user_id)
 select made, submitted_by from public.addon_link_contributions where addon_id = made and submitted_by is not null
 on conflict do nothing;
 update public.import_queue set addon_id = made where id = q.id and status = 'approved';
 perform public.log_action('addon.split', a.name, a.id,
  jsonb_build_object('url', link, 'related_addon_id', made, 'target', title));
 return made;
end;
$function$;

-- Name matches in the review queue only count within the same name space.
create or replace view public.import_waiting_reviews with (security_invoker = true) as
select q.id,q.key,q.url,q.name,q.description,q.images,q.alts,q.category,
 q.obsolete,q.parent,q.group_key,q.status,q.problem,q.readme_checked_at,
 q.rejected_by_owner,q.wiki_source,q.wiki_recommended,q.source,q.entry_type,
 lower(q.name) as sort_name,
 lower(concat_ws(' ', q.name, q.description, q.url, q.category)) as search_document,
 (select count(*) from public.import_queue siblings where siblings.status = 'pending'
  and (siblings.entry_type = 'forever') = (q.entry_type = 'forever')
  and public.addon_name_key(siblings.name) = public.addon_name_key(q.name)) as same_name_count,
 m.source as mirror_source,
 case
  when coalesce(facts.missing, false) then 'dead'
  when btrim(q.url) ~* '^https?://(www\.)?turtle-wow\.fandom\.com(:[0-9]+)?/'
   and btrim(q.url) ~ '^[^:]+://[^/]+/wiki/' then 'wiki'
  when exists (select 1 from public.addons a where (a.entry_type = 'forever') = (q.entry_type = 'forever') and public.addon_name_key(a.name) = public.addon_name_key(q.name))
   or (facts.fork_of is not null and (
    select count(*) from (
     select 1 from public.addons a
     where a.link_keys @> array[public.link_key(facts.fork_of)]
     limit 2
    ) matches
   ) = 1)
   or (q.returned_link is not null and (q.entry_type = 'dll' or q.category <> '')
    and btrim(q.description) <> '' and coalesce(nullif(q.returned_link ->> 'author', ''), public.link_author(q.url), '') <> '')
  then case
   when facts.canonical <> q.key and exists (select 1 from public.addons a where a.link_keys @> array[facts.canonical])
   then 'duplicate' else 'fine' end
  else 'incomplete'
 end as review_bucket,
 case when facts.key is not null then jsonb_build_object(
  'key', facts.key, 'stars', facts.stars, 'pushed_at', facts.pushed_at,
  'archived', facts.archived, 'fork_of', facts.fork_of, 'missing', facts.missing,
  'interface', facts.interface, 'canonical', facts.canonical
 ) end as review_stats,
 coalesce(facts.missing, false) as repository_missing, q.returned_link
from public.import_queue q
left join public.repo_stats facts on facts.key = q.key
left join public.addon_mirror_decisions d on d.url = public.mirror_repository_root(q.url)
left join public.repository_mirrors m on m.url = public.mirror_repository_root(q.url) and d.url is null
where q.status = 'pending';
