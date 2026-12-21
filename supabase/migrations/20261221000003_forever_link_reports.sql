-- Some authors port a 1.12 repository to the OctoWoW Forever client in place, so a live
-- 1.12 page's link quietly starts serving Forever code. The nightly job now stores the
-- interface each 1.12 addon link's .toc declares, and files a "wrong client" report the
-- night a link starts declaring Interface 16001 (FOREVER_INTERFACE in collections.ts).
-- The report waits with the others: it is counted in the admin badge and the nightly
-- GitHub notice. The fix is the admin's: point the link at the branch with the 1.12 code
-- (/tree/<branch>), and add a Forever page if wanted.
--
-- Kept per link, not per repository: a repository's key leaves out the branch, so
-- repo_stats cannot tell a link to the 1.12 branch from one to the default branch.

create table public.link_interfaces (
 url text primary key,
 -- What the link's .toc declares; null when it has none.
 interface integer,
 changed_at timestamptz not null default now()
);
alter table public.link_interfaces enable row level security;
revoke all on public.link_interfaces from public, anon, authenticated, service_role;
grant select on public.link_interfaces to authenticated;
create policy "admins read link interfaces" on public.link_interfaces for select to authenticated
 using (public.is_admin());

-- items: [{url, interface}] for links whose .toc check completed. Returns the number of
-- reports filed. A report is filed only when a link changes to 16001 (or is first seen
-- with it), so a dismissed report stays dismissed until the link changes again.
create function public.store_link_interfaces(token text, items jsonb) returns integer
language plpgsql security definer set search_path = '' as $$
declare
 filed integer := 0;
 hit record;
 made bigint;
begin
 if not public.is_nightly(token) then raise exception 'Only the nightly job can store link interfaces.'; end if;

 -- A link that is no longer on a 1.12 addon page is forgotten, so it is looked at afresh
 -- if it comes back.
 delete from public.link_interfaces l where not exists (
  select 1 from public.addons a, jsonb_array_elements(a.versions) v
  where a.entry_type = 'addon' and v ->> 'url' = l.url
 );

 for hit in
  with incoming as (
   select distinct on (i.url) i.url, i.interface
   from jsonb_to_recordset(items) i(url text, interface integer)
   where i.url in (
    select v ->> 'url' from public.addons a, jsonb_array_elements(a.versions) v where a.entry_type = 'addon'
   )
  ), changed as (
   insert into public.link_interfaces as l (url, interface)
   select url, interface from incoming
   on conflict (url) do update set interface = excluded.interface, changed_at = now()
   where l.interface is distinct from excluded.interface
   returning l.url, l.interface
  )
  select a.id, a.name, c.url from changed c
  join public.addons a on a.entry_type = 'addon'
   and a.versions @> jsonb_build_array(jsonb_build_object('url', c.url))
  where c.interface = 16001
  order by a.id, c.url
 loop
  -- Reports without an account are the nightly job's; one open report per link.
  if exists (select 1 from public.reports r where r.addon_id = hit.id and r.status = 'open'
   and r.reported_by is null and r.reported_by_name is null and strpos(r.note, hit.url) > 0) then
   continue;
  end if;
  insert into public.reports (addon_id, reason, note)
  values (hit.id, 'wrong-client', left(
   hit.url || ' now declares Interface 16001, the OctoWoW Forever client. Point the link at the branch ' ||
   'with the 1.12 code (/tree/<branch>), and add a Forever page if wanted.', 500))
  returning id into made;
  perform public.log_action('report.create', hit.name, hit.id,
   jsonb_build_object('reason', 'wrong-client', 'report_id', made, 'url', hit.url, 'interface', 16001));
  filed := filed + 1;
 end loop;
 return filed;
end;
$$;
revoke all on function public.store_link_interfaces(text, jsonb) from public, authenticated, service_role;
grant execute on function public.store_link_interfaces(text, jsonb) to anon;
notify pgrst, 'reload schema';
