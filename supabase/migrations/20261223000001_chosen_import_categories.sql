-- Admins pick an import's category on the review card; categories the import pipeline
-- stores are only hints and stay hidden there (#118). An admin may also choose a category
-- ahead of review, for example from the database. category_chosen marks that choice: the
-- review card shows it, and the import counts as complete.
alter table public.import_queue add column category_chosen boolean not null default false;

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
     where exists (select 1 from unnest(a.link_keys) k where public.repository_key(k) = public.link_key(facts.fork_of))
     limit 2
    ) matches
   ) = 1)
   or ((q.returned_link is not null or q.category_chosen) and (q.entry_type = 'dll' or q.category <> '')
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
 coalesce(facts.missing, false) as repository_missing, q.returned_link, q.category_chosen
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
 q.sort_name,q.search_document,q.same_name_count,q.review_bucket,q.review_stats,q.repository_missing,q.returned_link,q.category_chosen
from public.import_waiting_reviews q
left join public.repo_stats unavailable on unavailable.key = public.link_key(q.mirror_source)
left join lateral (
 select a.id from public.addons a
 where a.entry_type = q.entry_type and not coalesce(unavailable.missing,false)
  and a.link_keys @> array[public.link_key(q.mirror_source)]
  and exists (select 1 from jsonb_array_elements(a.versions) v where public.mirror_repository_root(v->>'url') = q.mirror_source)
 order by a.id limit 1
) destination on true;

-- The Forever imports whose categories were chosen ahead of review on 2026-12-21.
update public.import_queue set category_chosen = true
where status = 'pending' and category <> '' and id in (69905, 69906, 70327, 70328, 70329, 70331, 70848, 71356, 71360, 71362, 71706, 71707, 71709, 71710, 71711, 71713, 71714, 71715, 71716, 71717, 71718, 71719, 71721, 71722, 71723, 71724, 71727, 71730, 71731, 71732, 71734, 71872, 71882, 72729, 73038, 73214, 73393, 73427, 73950, 73951, 75649, 75650, 75651, 75652, 75653, 75654, 75869, 76040);

notify pgrst, 'reload schema';
