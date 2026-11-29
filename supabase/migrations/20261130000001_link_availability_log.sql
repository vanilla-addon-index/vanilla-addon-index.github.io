-- Record published link availability transitions and retain the evidence for retirement.
create or replace function public.store_repo_stats(token text, stats jsonb, report boolean) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare result jsonb; previous_action text; event record;
begin
 result := public.store_repo_stats_facts(token, stats, report);
 for event in
  with started as (
   insert into public.repo_missing_since(key)
   select s.key from public.repo_stats s
   where s.missing and s.key in (select value ->> 'key' from jsonb_array_elements(stats))
    and s.key in (select public.nightly_keys())
   on conflict (key) do nothing
   returning key, since
  ), recovered as (
   delete from public.repo_missing_since m using public.repo_stats s
   where m.key = s.key and not s.missing
    and s.key in (select value ->> 'key' from jsonb_array_elements(stats))
   returning m.key, m.since
  ), transitions as (
   select key, since, 'addon.link_unavailable' as action from started
   union all
   select key, since, 'addon.link_recovered' from recovered
  )
  select a.id, a.name, v.value ->> 'url' as url, t.since, t.action
  from transitions t
  join public.addons a on a.link_keys @> array[t.key]
  cross join lateral jsonb_array_elements(a.versions) v
  where public.link_key(v.value ->> 'url') = t.key
 loop
  perform public.log_action(event.action, event.name, event.id,
   jsonb_build_object('url', event.url, 'missing_since', event.since) ||
   case when event.action = 'addon.link_unavailable'
    then jsonb_build_object('eligible_at', event.since + interval '14 days')
    else '{}'::jsonb
   end);
 end loop;

 -- Availability is system metadata, not a contributor edit in the activity log.
 previous_action := current_setting('app.doing', true);
 perform set_config('app.doing', 'code_refresh', true);
 update public.addons a set unavailable_links = (
  select coalesce(array_agg(v ->> 'url' order by n), '{}')
  from jsonb_array_elements(a.versions) with ordinality x(v,n)
  where exists(select 1 from public.repo_missing_since m where m.key = public.link_key(v ->> 'url'))
 ) where a.link_keys && array(select value ->> 'key' from jsonb_array_elements(stats))
 and a.unavailable_links is distinct from (
  select coalesce(array_agg(v ->> 'url' order by n), '{}')
  from jsonb_array_elements(a.versions) with ordinality x(v,n)
  where exists(select 1 from public.repo_missing_since m where m.key = public.link_key(v ->> 'url'))
 );
 perform set_config('app.doing', coalesce(previous_action, ''), true);
 return result;
end;
$$;

create or replace function public.retire_dead_links(token text, keys text[]) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
 dead_keys text[];
 a public.addons;
 v jsonb;
 kept jsonb;
 removed integer := 0;
 retired integer := 0;
 queued integer := 0;
 q record;
 dead_checks jsonb;
begin
 if not public.is_nightly(token) then raise exception 'Only the nightly job can retire dead links.'; end if;
 select coalesce(array_agg(s.key), '{}'),
  jsonb_object_agg(s.key, jsonb_build_object('missing_since', m.since, 'confirmed_at', c.checked_at))
 into dead_keys, dead_checks
 from public.repo_stats s join public.repo_stats_checks c using (key)
 join public.repo_missing_since m using (key)
 where s.key = any(keys) and s.missing and c.checked_at >= now() - interval '1 hour'
  and m.since <= now() - interval '14 days';

 for q in
  update public.import_queue i set status = 'dead', decided_by = null,
   decided_at = now(), problem = null
  where i.key = any(dead_keys) and i.status in ('pending', 'rejected')
  returning i.id, i.name, i.url
 loop
  queued := queued + 1;
  perform public.log_action('import.dead', q.name, null, jsonb_build_object('url', q.url, 'import_id', q.id));
 end loop;

 for a in select * from public.addons where link_keys && dead_keys order by id for update loop
  select coalesce(jsonb_agg(value order by n), '[]') into kept
  from jsonb_array_elements(a.versions) with ordinality x(value, n)
  where not (public.link_key(value ->> 'url') = any(dead_keys));
  for v in select value from jsonb_array_elements(a.versions) where public.link_key(value ->> 'url') = any(dead_keys) loop
   insert into public.import_queue (key, url, name, description, category, images, status, decided_at, dead_snapshot)
   values (public.link_key(v ->> 'url'), v ->> 'url', a.name, a.description, a.category, a.images, 'dead', now(),
    to_jsonb(a) || jsonb_build_object('removed_link', v))
   on conflict (key) do update set status = 'dead', decided_by = null, decided_at = now(), problem = null,
    dead_snapshot = excluded.dead_snapshot;
   perform public.log_action('addon.retire_link', a.name, a.id,
    (dead_checks -> public.link_key(v ->> 'url')) || jsonb_build_object(
     'url', v ->> 'url', 'addon_moved_to_trash', jsonb_array_length(kept) = 0
    ));
   removed := removed + 1;
  end loop;
  if jsonb_array_length(kept) = 0 then
   delete from public.addons where id = a.id;
   retired := retired + 1;
  else
   perform set_config('app.doing', 'remove_link', true);
   update public.addons set versions = kept,
    pinned_link = case when public.link_key(pinned_link) = any(dead_keys) then null else pinned_link end
   where id = a.id;
   perform set_config('app.doing', '', true);
  end if;
 end loop;
 return jsonb_build_object('queued', queued, 'links_removed', removed, 'addons_removed', retired);
end;
$$;
