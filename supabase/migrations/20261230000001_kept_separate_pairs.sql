-- Pairs kept separate follow the rule of rejected imports: what the owner decided, only
-- the owner can undo. The authority is remembered even if account roles later change.
alter table public.group_suggestions add column rejected_by_owner boolean not null default false;
update public.group_suggestions s set rejected_by_owner = true
from public.profiles p where s.status = 'rejected' and s.decided_by = p.id and p.is_owner;

create function public.protect_owner_kept_pair() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
 if tg_op = 'UPDATE' and old.status = 'rejected' then
  if old.rejected_by_owner and new.status <> 'rejected' and not public.is_owner() then
   raise exception 'Only the owner can change a pair the owner kept separate.';
  end if;
  new.rejected_by_owner := new.status = 'rejected' and old.rejected_by_owner;
 else
  new.rejected_by_owner := new.status = 'rejected' and public.is_owner();
 end if;
 return new;
end;
$$;
revoke all on function public.protect_owner_kept_pair() from public, anon, authenticated, service_role;
create trigger protect_owner_kept_pair before insert or update on public.group_suggestions
for each row execute function public.protect_owner_kept_pair();

-- Offers a pair kept separate for review again.
create function public.reopen_pair(addon bigint, target bigint) returns void
language plpgsql security definer set search_path = '' as $$
declare s public.group_suggestions;
begin
 if not public.is_admin() then raise exception 'Only admins can decide on suggestions.'; end if;
 select * into s from public.group_suggestions
 where pair = least(addon, target)::text || ':' || greatest(addon, target)::text and status = 'rejected' for update;
 if s.id is null then raise exception 'That pair is no longer kept separate.'; end if;
 if s.rejected_by_owner and not public.is_owner() then
  raise exception 'Only the owner can change a pair the owner kept separate.';
 end if;
 delete from public.group_suggestions where id = s.id;
 perform public.log_action('group.reopen', (select name from public.addons where id = s.addon_id), s.addon_id,
  jsonb_build_object('target', (select name from public.addons where id = s.target_id)));
end;
$$;
revoke all on function public.reopen_pair(bigint, bigint) from public, anon, service_role;
grant execute on function public.reopen_pair(bigint, bigint) to authenticated;

-- Merging would undo the owner's decision just the same, from any page that offers it.
create or replace function public.merge_addons(source_id bigint, target_id bigint) returns void
language plpgsql security definer set search_path = '' as $$
begin
 if not public.is_admin() then raise exception 'Only admins can merge addons.'; end if;
 if not public.is_owner() and exists (
  select 1 from public.group_suggestions s
  where s.pair = least(merge_addons.source_id, merge_addons.target_id)::text
   || ':' || greatest(merge_addons.source_id, merge_addons.target_id)::text
   and s.status = 'rejected' and s.rejected_by_owner
 ) then
  raise exception 'The owner kept these two separate. Only the owner can merge them.';
 end if;
 perform public.merge_addon_links(source_id, target_id);
end;
$$;
notify pgrst, 'reload schema';
