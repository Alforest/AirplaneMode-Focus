\set ON_ERROR_STOP on
begin;
create role anon;
create role authenticated;
create role service_role;
\ir ../supabase/migrations/202612010002_premium_recording_cache.sql

do $$
begin
  if has_function_privilege('anon', 'public.read_premium_recording_cache(text)', 'execute') or
     has_function_privilege('authenticated', 'public.write_premium_recording_cache(text, jsonb)', 'execute') or
     has_schema_privilege('authenticated', 'focusflight_archive', 'usage') then
    raise exception 'Cache access escaped the server role';
  end if;
end;
$$;

set local role service_role;
select public.write_premium_recording_cache('departures:JFK:latest', '{"flights": []}');
select public.write_premium_recording_cache('track:abc123:2026-11-30', '{"trace": [[0, 40, -74]]}');
select public.write_premium_recording_cache('track:abc123:2026-11-30', '{"trace": [[0, 42, -73]]}');
do $$
begin
  if public.read_premium_recording_cache('track:abc123:2026-11-30')->'payload' is distinct from '{"trace": [[0, 42, -73]]}'::jsonb then
    raise exception 'Server role could not write and update a track';
  end if;
end;
$$;
reset role;

do $$
begin
  if (select expires_at - fetched_at from focusflight_archive.recordings where cache_key = 'departures:JFK:latest') is distinct from interval '6 hours' or
     (select expires_at - fetched_at from focusflight_archive.recordings where cache_key = 'track:abc123:2026-11-30') is distinct from interval '7 days' then
    raise exception 'Unexpected expiration';
  end if;
end;
$$;

update focusflight_archive.recordings
set fetched_at = now() - interval '9 days', expires_at = now() - interval '2 days'
where cache_key = 'track:abc123:2026-11-30';
set local role service_role;
do $$
begin
  if public.read_premium_recording_cache('track:abc123:2026-11-30') is not null then
    raise exception 'Expired cache data was returned';
  end if;
end;
$$;
select public.write_premium_recording_cache('departures:LHR:latest', '{"flights": []}');
reset role;
do $$
begin
  if exists (select from focusflight_archive.recordings where cache_key = 'track:abc123:2026-11-30') then
    raise exception 'Expired cache data was not cleaned up';
  end if;
end;
$$;
rollback;
\echo 'Private recorded flight cache tests passed.'
