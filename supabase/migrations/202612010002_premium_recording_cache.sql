-- Private cache of FlyItalyADSB historical data, licensed CC BY-SA 4.0.
-- The trusted aviation server is the only reader and writer.
create schema if not exists focusflight_archive;
revoke all on schema focusflight_archive from public, anon, authenticated;

create table focusflight_archive.recordings (
  cache_key text primary key check (
    cache_key ~ '^departures:[A-Z]{3}:(latest|[0-9]{4}-[0-9]{2}-[0-9]{2})$' or
    cache_key ~ '^track:[0-9a-f]{6}:[0-9]{4}-[0-9]{2}-[0-9]{2}$'
  ),
  payload jsonb not null check (jsonb_typeof(payload) = 'object' and octet_length(payload::text) <= 2097152),
  fetched_at timestamptz not null default clock_timestamp(),
  expires_at timestamptz not null check (expires_at > fetched_at)
);
create index recordings_expiration on focusflight_archive.recordings(expires_at);
alter table focusflight_archive.recordings enable row level security;
revoke all on focusflight_archive.recordings from public, anon, authenticated;

create function public.read_premium_recording_cache(p_key text) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('payload', payload, 'expires_at', expires_at)
  from focusflight_archive.recordings
  where cache_key = p_key and expires_at > now()
$$;

create function public.write_premium_recording_cache(p_key text, p_payload jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare
  fetched timestamptz := clock_timestamp();
begin
  delete from focusflight_archive.recordings
  where cache_key in (
    select cache_key from focusflight_archive.recordings
    where expires_at <= fetched
    order by expires_at limit 64 for update skip locked
  );

  insert into focusflight_archive.recordings(cache_key, payload, fetched_at, expires_at)
  values (p_key, p_payload, fetched, fetched + case
    when p_key like '%:latest' then interval '6 hours' else interval '7 days' end)
  on conflict (cache_key) do update set
    payload = excluded.payload, fetched_at = excluded.fetched_at, expires_at = excluded.expires_at
  where focusflight_archive.recordings.fetched_at <= excluded.fetched_at;
end;
$$;

revoke all on function public.read_premium_recording_cache(text), public.write_premium_recording_cache(text, jsonb)
  from public, anon, authenticated;
grant execute on function public.read_premium_recording_cache(text), public.write_premium_recording_cache(text, jsonb)
  to service_role;
