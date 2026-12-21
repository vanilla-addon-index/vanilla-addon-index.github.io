-- Each link carries when its repository was last answered for, and whether it waits in
-- the import queue. Hosts with a request budget (octowow.st) can then ask the pending
-- imports and the longest unchecked repositories first, rather than the same
-- alphabetical start every night.
create or replace function public.nightly_links(token text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
	if not public.is_nightly(token) then
		raise exception 'Only the nightly job can list the repositories to check.';
	end if;
	return (
		select coalesce(
			jsonb_agg(
				jsonb_build_object('key', l.key, 'url', l.url, 'readme', l.readme, 'queued', l.queued,
					'checked_at', coalesce(sc.checked_at, s.checked_at))
					|| case when l.readme then jsonb_build_object('images', to_jsonb(l.images)) else '{}' end
					|| case when c.url is not null then jsonb_build_object('cache', c.state) else '{}' end
				order by l.key, l.url
			),
			'[]'
		)
		from (
			select q.key, q.url, q.readme_checked_at is null as readme, q.images, true as queued
			from public.import_queue q
			where q.status = 'pending'
			union
			select public.link_key(v ->> 'url'), v ->> 'url', false, '{}', false
			from public.addons a, jsonb_array_elements(a.versions) v
		) l
		left join public.repo_check_cache c on c.url = l.url
		left join public.repo_stats s on s.key = l.key
		left join public.repo_stats_checks sc on sc.key = l.key
	);
end;
$$;
notify pgrst, 'reload schema';
