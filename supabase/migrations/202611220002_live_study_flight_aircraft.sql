begin;

alter table public.live_study_flights add column aircraft text
  check (char_length(aircraft) between 1 and 100 and aircraft !~ '[[:cntrl:]]');

create function public.publish_study_flight(
  p_key uuid, p_departure text, p_destination text, p_duration_ms integer, p_remaining_ms integer, p_aircraft text
) returns void language plpgsql security definer set search_path = '' as $$
declare
  published timestamptz := statement_timestamp();
begin
  delete from public.live_study_flights where expires_at <= published;
  insert into public.live_study_flights (
    publisher_key, departure, destination, duration_ms, remaining_ms, aircraft, published_at, expires_at
  ) values (
    p_key, p_departure, p_destination, p_duration_ms, p_remaining_ms, p_aircraft, published,
    published + least(p_remaining_ms * interval '1 millisecond', interval '90 seconds')
  )
  on conflict (publisher_key) do update set
    departure = excluded.departure, destination = excluded.destination,
    duration_ms = excluded.duration_ms, remaining_ms = excluded.remaining_ms,
    aircraft = coalesce(excluded.aircraft, live_study_flights.aircraft),
    published_at = excluded.published_at, expires_at = excluded.expires_at;
end;
$$;

-- Keep already-open versions of the tracker publishing through the old signature.
create or replace function public.publish_study_flight(
  p_key uuid, p_departure text, p_destination text, p_duration_ms integer, p_remaining_ms integer
) returns void language sql security definer set search_path = '' as $$
  select public.publish_study_flight(p_key, p_departure, p_destination, p_duration_ms, p_remaining_ms, null);
$$;

drop function public.list_study_flights();
create function public.list_study_flights()
returns table (
  id uuid, departure text, destination text, duration_ms integer, remaining_ms integer, lease_ms integer, aircraft text
) language sql stable security definer set search_path = '' as $$
  select f.id, f.departure, f.destination, f.duration_ms,
    greatest(0, f.remaining_ms - (extract(epoch from statement_timestamp() - f.published_at) * 1000)::integer),
    greatest(0, (extract(epoch from f.expires_at - statement_timestamp()) * 1000)::integer),
    f.aircraft
  from public.live_study_flights f
  where f.expires_at > statement_timestamp();
$$;

revoke all on function public.publish_study_flight(uuid, text, text, integer, integer, text),
  public.list_study_flights() from public;
grant execute on function public.publish_study_flight(uuid, text, text, integer, integer, text),
  public.list_study_flights() to anon, authenticated;

commit;
