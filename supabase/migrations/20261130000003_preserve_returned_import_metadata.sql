-- Reopen the original import without replacing its repository-specific listing details.
create or replace function public.requeue_published_link(target bigint, link text, expect_trash boolean) returns boolean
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

 insert into public.import_queue as queued
  (key, url, name, description, category, images, entry_type, source, returned_link)
 values (public.link_key(link), link, a.name, a.description, a.category, a.images, a.entry_type,
  'Addon page', jsonb_build_object(
   'author', case when a.shared then public.link_author(link) else a.author end,
   'note', coalesce(moved ->> 'note', '')
  ))
 on conflict (key) do update set
  url = excluded.url,
  category = coalesce(nullif(queued.category, ''), excluded.category),
  entry_type = excluded.entry_type,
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
