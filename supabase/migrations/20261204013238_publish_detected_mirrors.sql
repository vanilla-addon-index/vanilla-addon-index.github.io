create or replace function public.publish_import(queue_id bigint, input jsonb default null, destination bigint default null) returns bigint
language plpgsql security definer set search_path = '' as $$
declare q public.import_queue; target bigint; title text; draft jsonb; kept text[]; candidates text[];
 detected_source text;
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
$$;

-- A log entry identifies one approval. A newer import on the same page must
-- never be requeued in its place.
create or replace function public.requeue_import_approval(log_id bigint) returns boolean
language plpgsql security definer set search_path = '' as $$
declare e public.activity_log; q public.import_queue; a public.addons; published_key text; detected_source text;
begin
 if not public.is_admin() then raise exception 'Only admins can review imports.'; end if;
 select * into e from public.activity_log where id = log_id and action in ('import.approve', 'import.attach');
 if e.id is null then raise exception 'That log entry does not record an import approval.'; end if;
 begin
  select * into strict q from public.import_queue
  where status = 'approved' and addon_id = e.addon_id and decided_at = e.at
   and decided_by is not distinct from e.actor
   and (e.details ->> 'import_id' is null or id::text = e.details ->> 'import_id')
   and (e.details ->> 'url' is null or key = public.link_key(e.details ->> 'url'))
  for update;
 exception
  when no_data_found then return false;
  when too_many_rows then raise exception 'This older approval cannot be matched to one import safely.';
 end;
 detected_source := e.details ->> 'mirror_source';
 published_key := coalesce(public.link_key(detected_source), q.key);
 select * into a from public.addons where id = e.addon_id for update;
 if a.id is null or not (a.link_keys @> array[published_key]) then return false; end if;
 if detected_source is not null then
  delete from public.addon_mirror_decisions
  where addon_id = a.id and url = public.mirror_repository_root(q.url) and source = detected_source and decision = 'mirror';
  if not found then return false; end if;
  -- Reopen the source candidate if this approval also resolved it as a submitted link.
  update public.import_queue set status = 'pending', decided_at = null, decided_by = null, addon_id = null, problem = null
  where status = 'submitted' and addon_id = a.id and key = published_key and decided_at = e.at
   and decided_by is not distinct from e.actor;
 end if;
 if not a.shared and jsonb_array_length(a.versions) = 1 then
  delete from public.addons where id = a.id;
 else
  update public.addons set versions = (
   select coalesce(jsonb_agg(v order by n), '[]')
   from jsonb_array_elements(a.versions) with ordinality as versions(v, n)
   where public.link_key(v ->> 'url') <> published_key
  ) where id = a.id;
 end if;
 update public.import_queue set status = 'pending', decided_at = null, decided_by = null, addon_id = null, problem = null
 where id = q.id;
 perform public.log_action('import.requeue', q.name, a.id,
  jsonb_build_object('url', q.url, 'import_id', q.id, 'undid', e.id));
 return true;
end;
$$;

notify pgrst, 'reload schema';
