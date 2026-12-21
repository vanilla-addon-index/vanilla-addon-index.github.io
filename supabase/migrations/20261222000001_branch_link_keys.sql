-- A GitHub link that names a branch and no folder is now that branch, not the repository:
-- github.com/owner/repo/tree/branch. An author may keep the 1.12 version on one branch and
-- a Forever port on another, and each needs its own page. Folder links are unchanged (the
-- branch they are read from is still not part of them), and so are other hosts.
-- src/lib/links.ts linkKey() has the same rules; a test compares the two.
create or replace function public.link_key(url text) returns text
language sql immutable set search_path = '' as $$
	select case
		when u ~ '^github\.com/[^/]+/[^/]+' then
			regexp_replace(substring(u from '^github\.com/[^/]+/[^/]+'), '\.git$', '')
				|| coalesce(
					'/' || substring(u from '^github\.com/[^/]+/[^/]+/(?:tree|blob)/[^/]+/(.*[^/])/*$'),
					'/tree/' || substring(u from '^github\.com/[^/]+/[^/]+/(?:tree|blob)/([^/]+)/*$'),
					'')
		else
			regexp_replace(regexp_replace(regexp_replace(u, '/-/.*$', ''), '/+$', ''), '\.git$', '')
	end
	from (
		select regexp_replace(regexp_replace(lower(btrim(public.repository_link(url))), '^https?://(www\.)?', ''), '[?#].*$', '') as u
	) cleaned;
$$;

-- The repository a key belongs to, without the branch a branch key names.
create function public.repository_key(key text) returns text
language sql immutable set search_path = '' as $$
	select regexp_replace(key, '^(github\.com/[^/]+/[^/]+)/tree/[^/]+$', '\1');
$$;

-- A fork names its parent repository; the parent's page may link one of its branches.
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

-- Existing branch links get their new keys. Pages, queued links and link requests take
-- the key of the address they hold; the pages' own content and dates do not change.
update public.addons set versions = versions
where exists (select 1 from jsonb_array_elements(versions) v where v ->> 'url' ~* '^https?://(www\.)?github\.com/[^/]+/[^/]+/(tree|blob)/[^/?#]+/*([?#].*)?$');
update public.import_queue set key = public.link_key(url)
where url ~* '^https?://(www\.)?github\.com/[^/]+/[^/]+/(tree|blob)/[^/?#]+/*([?#].*)?$' and key is distinct from public.link_key(url);
update public.addon_link_requests set key = public.link_key(url)
where url ~* '^https?://(www\.)?github\.com/[^/]+/[^/]+/(tree|blob)/[^/?#]+/*([?#].*)?$' and key is distinct from public.link_key(url);

-- Their repository facts carry over until the nightly check reads the branch itself. The
-- interface and current address depend on the branch, so those are read afresh.
insert into public.repo_stats (key, stars, pushed_at, archived, fork_of, missing, checked_at, interface, canonical)
select distinct on (k.key) k.key, s.stars, s.pushed_at, s.archived, s.fork_of, s.missing, s.checked_at, null, null
from (
 select link_keys[i] as key from public.addons, generate_subscripts(link_keys, 1) i
 union select key from public.import_queue
) k
join public.repo_stats s on s.key = public.repository_key(k.key)
where k.key ~ '^github\.com/[^/]+/[^/]+/tree/[^/]+$'
on conflict (key) do nothing;
