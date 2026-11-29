-- Keep the listing author and the selected version note through a fresh review.
alter table public.import_queue add column returned_link jsonb;

create function public.requeue_published_link(target bigint, link text, expect_trash boolean) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
 a public.addons;
 moved jsonb;
 queued_id bigint;
 trash_page boolean;
 prior_action text := current_setting('app.doing', true);
begin
 if not public.is_admin() then
  raise exception 'Only admins can return download links to the import queue.' using errcode = '42501';
 end if;

 -- Import decisions lock the queue row before changing an addon.
 perform 1 from public.import_queue where key = public.link_key(link) for update;
 select * into a from public.addons where id = target for update;
 select v into moved from jsonb_array_elements(a.versions) v where v ->> 'url' = link;
 if moved is null then raise exception 'That link is no longer on this page.'; end if;

 trash_page := not a.shared and jsonb_array_length(a.versions) = 1;
 if trash_page is distinct from expect_trash then
  raise exception 'The download links changed. Refresh the page and try again.';
 end if;

 insert into public.import_queue
  (key, url, name, description, category, images, entry_type, source, returned_link)
 values (public.link_key(link), link, a.name, a.description, a.category, a.images, a.entry_type,
  'Addon page', jsonb_build_object('author', a.author, 'note', coalesce(moved ->> 'note', '')))
 on conflict (key) do update set
  url = excluded.url, name = excluded.name, description = excluded.description,
  category = excluded.category, images = excluded.images, entry_type = excluded.entry_type,
  returned_link = excluded.returned_link, status = 'pending',
  addon_id = null, decided_at = null, decided_by = null, problem = null, dead_snapshot = null
 returning id into queued_id;

 if trash_page then
  delete from public.addons where id = a.id;
 else
  perform set_config('app.doing', 'remove_link', true);
  update public.addons set versions = (
   select coalesce(jsonb_agg(v order by n), '[]')
   from jsonb_array_elements(a.versions) with ordinality as versions(v, n)
   where v ->> 'url' <> link
  ) where id = a.id;
  perform set_config('app.doing', coalesce(prior_action, ''), true);
 end if;

 perform public.log_action('import.requeue', a.name, a.id,
  jsonb_build_object('url', link, 'import_id', queued_id, 'addon_moved_to_trash', trash_page));
 return trash_page;
end;
$$;
revoke all on function public.requeue_published_link(bigint, text, boolean) from public, anon, service_role;
grant execute on function public.requeue_published_link(bigint, text, boolean) to authenticated;

create or replace view public.import_waiting_reviews with (security_invoker = true) as
select q.id,q.key,q.url,q.name,q.description,q.images,q.alts,q.category,
 q.obsolete,q.parent,q.group_key,q.status,q.problem,q.readme_checked_at,
 q.rejected_by_owner,q.wiki_source,q.wiki_recommended,q.source,q.entry_type,
 lower(q.name) as sort_name,
 lower(concat_ws(' ', q.name, q.description, q.url, q.category)) as search_document,
 (select count(*) from public.import_queue siblings where siblings.status = 'pending'
  and public.addon_name_key(siblings.name) = public.addon_name_key(q.name)) as same_name_count,
 m.source as mirror_source,
 case
  when coalesce(facts.missing, false) then 'dead'
  when btrim(q.url) ~* '^https?://(www\.)?turtle-wow\.fandom\.com(:[0-9]+)?/'
   and btrim(q.url) ~ '^[^:]+://[^/]+/wiki/' then 'wiki'
  when exists (select 1 from public.addons a where public.addon_name_key(a.name) = public.addon_name_key(q.name))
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

create or replace view public.pending_imports with (security_invoker = true) as
select q.id,q.key,q.url,q.name,q.description,q.images,q.alts,q.category,
 q.obsolete,q.parent,q.group_key,q.status,q.problem,q.readme_checked_at,
 q.rejected_by_owner,q.wiki_source,q.wiki_recommended,q.source,q.entry_type,
 q.mirror_source,destination.id as mirror_addon_id,
 coalesce(unavailable.missing,false) as mirror_source_unavailable,
 q.sort_name,q.search_document,q.same_name_count,q.review_bucket,q.review_stats,q.repository_missing,q.returned_link
from public.import_waiting_reviews q
left join public.repo_stats unavailable on unavailable.key = public.link_key(q.mirror_source)
left join lateral (
 select a.id from public.addons a
 where a.entry_type = q.entry_type and not coalesce(unavailable.missing,false)
  and a.link_keys @> array[public.link_key(q.mirror_source)]
  and exists (select 1 from jsonb_array_elements(a.versions) v where public.mirror_repository_root(v->>'url') = q.mirror_source)
 order by a.id limit 1
) destination on true;

-- Confirmed missing repositories can appear here before the nightly job files
-- them. Each entry appears once, regardless of which path brought it here.
create or replace view public.decided_imports with (security_invoker = true) as
select q.id,q.key,q.url,q.name,q.description,q.images,q.alts,q.category,
 q.obsolete,q.parent,q.group_key,q.status,q.problem,q.readme_checked_at,
 q.rejected_by_owner,q.wiki_source,q.wiki_recommended,q.source,q.entry_type,
 lower(q.name) as sort_name,
 lower(concat_ws(' ',q.name,q.description,q.url,q.category)) as search_document,
 case when q.status = 'rejected' then 'rejected' else 'dead' end as review_bucket, q.returned_link
from public.import_queue q
where q.status in ('rejected','dead')
 or (q.status = 'pending' and exists (select 1 from public.repo_stats r where r.key = q.key and r.missing));

create function private.add_addon_link(target bigint, link text, link_note text) returns bigint
language plpgsql security definer set search_path = '' as $$
declare a public.addons; previous text := coalesce(current_setting('app.doing', true), '');
begin
 select * into a from public.addons where id = target for update;
 if a.id is null then raise exception 'That addon no longer exists.'; end if;
 if link is null or char_length(link) > 300 or link !~ '^https://\S+$' then raise exception 'A valid HTTPS addon link is required.'; end if;
 if not public.is_admin() and not public.host_allowed(link, 'link') then raise exception 'That link host is not allowed.'; end if;
 if public.link_key(link) = any(a.link_keys) then raise exception 'This link is already listed.'; end if;
 perform set_config('app.doing', 'add_link', true);
 update public.addons set versions = versions || jsonb_build_array(jsonb_build_object('url', link, 'note', link_note)) where id = target;
 perform set_config('app.doing', previous, true);
 return target;
end;
$$;
revoke all on function private.add_addon_link(bigint, text, text) from public, anon, authenticated, service_role;

create or replace function public.add_addon_link(target bigint, link text) returns bigint
language sql security definer set search_path = '' as $$
 select private.add_addon_link(target, link, '');
$$;

create or replace function public.publish_import(queue_id bigint, input jsonb default null, destination bigint default null) returns bigint
language plpgsql security definer set search_path = '' as $$
declare q public.import_queue; target bigint; title text; draft jsonb; kept text[]; candidates text[];
begin
 if not public.is_admin() then raise exception 'Only admins can approve imports.'; end if;
 select * into q from public.import_queue where id = queue_id and status = 'pending' for update;
 if q.id is null then raise exception 'That import is no longer pending.'; end if;
 title := left(regexp_replace(coalesce(input ->> 'name', q.name), '[[:space:]' || chr(160) || ']+', '', 'g'), 60);
 perform pg_advisory_xact_lock(hashtextextended(public.addon_name_key(title), 0));
 select id into target from public.addons where public.addon_name_key(name) = public.addon_name_key(title)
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
  draft := coalesce(input, jsonb_build_object('name', title, 'description', btrim(q.description), 'category', q.category,
   'author', coalesce(q.returned_link ->> 'author', public.link_author(q.url)), 'images', to_jsonb(q.images[1:5])));
  insert into public.addons(name, description, entry_type, category, author, versions, images, source)
  values(title, coalesce(draft ->> 'description', ''), coalesce(draft ->> 'entry_type', q.entry_type), draft ->> 'category', coalesce(draft ->> 'author', ''),
   jsonb_build_array(jsonb_build_object('url', q.url, 'note', coalesce(q.returned_link ->> 'note', ''))),
   array(select jsonb_array_elements_text(coalesce(draft -> 'images', '[]'))), q.source) returning id into target;
 end if;
 update public.import_queue set entry_type = (select entry_type from public.addons where id = target), status = 'approved', decided_by = auth.uid(), decided_at = now(), addon_id = target, problem = null where id = queue_id;
 return target;
end;
$$;

notify pgrst, 'reload schema';
