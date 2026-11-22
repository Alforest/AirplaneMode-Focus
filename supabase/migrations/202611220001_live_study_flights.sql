-- A public snapshot of anonymous, short-lived study flights.
create table public.live_study_flights (
  publisher_key uuid primary key,
  id uuid not null default gen_random_uuid(),
  departure text not null check (departure ~ '^[A-Z]{3}$'),
  destination text not null check (destination ~ '^[A-Z]{3}$' and destination <> departure),
  duration_ms integer not null check (duration_ms between 1 and 86400000),
  remaining_ms integer not null check (remaining_ms between 1 and duration_ms),
  published_at timestamptz not null,
  expires_at timestamptz not null
);
alter table public.live_study_flights enable row level security;
revoke all on public.live_study_flights from public, anon, authenticated;
create index live_study_flights_expiry on public.live_study_flights (expires_at);

create function public.publish_study_flight(
  p_key uuid, p_departure text, p_destination text, p_duration_ms integer, p_remaining_ms integer
) returns void language plpgsql security definer set search_path = '' as $$
declare
  published timestamptz := statement_timestamp();
begin
  delete from public.live_study_flights where expires_at <= published;
  insert into public.live_study_flights (
    publisher_key, departure, destination, duration_ms, remaining_ms, published_at, expires_at
  ) values (
    p_key, p_departure, p_destination, p_duration_ms, p_remaining_ms, published,
    published + least(p_remaining_ms * interval '1 millisecond', interval '90 seconds')
  )
  on conflict (publisher_key) do update set
    departure = excluded.departure, destination = excluded.destination,
    duration_ms = excluded.duration_ms, remaining_ms = excluded.remaining_ms,
    published_at = excluded.published_at, expires_at = excluded.expires_at;
end;
$$;

create function public.remove_study_flight(p_key uuid)
returns void language sql security definer set search_path = '' as $$
  delete from public.live_study_flights where publisher_key = p_key;
$$;

create function public.list_study_flights()
returns table (
  id uuid, departure text, destination text, duration_ms integer, remaining_ms integer, lease_ms integer
) language sql stable security definer set search_path = '' as $$
  select f.id, f.departure, f.destination, f.duration_ms,
    greatest(0, f.remaining_ms - (extract(epoch from statement_timestamp() - f.published_at) * 1000)::integer),
    greatest(0, (extract(epoch from f.expires_at - statement_timestamp()) * 1000)::integer)
  from public.live_study_flights f
  where f.expires_at > statement_timestamp();
$$;

revoke all on function public.publish_study_flight(uuid, text, text, integer, integer),
  public.remove_study_flight(uuid), public.list_study_flights() from public;
grant execute on function public.publish_study_flight(uuid, text, text, integer, integer),
  public.remove_study_flight(uuid), public.list_study_flights() to anon, authenticated;
