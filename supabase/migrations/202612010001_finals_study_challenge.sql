-- Close at the end of Sunday, December 20 in Eastern time.
-- Keep the previous challenge and its versioned clients available.
insert into public.study_challenges(id, starts_at, ends_at)
values ('december-finals-2026', '2026-12-01 00:00:00-05', '2026-12-21 00:00:00-05');

create function public.join_study_challenge_for(p_challenge_id text, p_nickname text) returns void
language plpgsql security definer set search_path = '' as $$
declare c public.study_challenges; u uuid := auth.uid(); chosen text;
begin
  if u is null then raise exception 'Sign in to join.'; end if;
  select * into c from public.study_challenges where id = p_challenge_id;
  if not found or now() < c.starts_at or now() >= c.ends_at then raise exception 'Challenge is not open.'; end if;
  perform 1 from auth.users where id = u for update;
  select nickname into chosen from public.user_profiles where user_id = u;
  if not found then
    perform public.save_study_profile(p_nickname, null);
    chosen := btrim(p_nickname);
  end if;
  insert into public.challenge_members(challenge_id, user_id, nickname)
    values(c.id, u, chosen) on conflict (challenge_id, user_id) do nothing;
end;
$$;
create function public.start_challenge_flight_for(p_challenge_id text, p_id uuid, p_minutes integer) returns void
language plpgsql security definer set search_path = '' as $$
declare c public.study_challenges; u uuid := auth.uid(); existing public.challenge_flights;
begin
  select * into c from public.study_challenges where id = p_challenge_id;
  -- Lock enrollment: concurrent tabs cannot start or finish overlapping scores.
  perform 1 from public.challenge_members where challenge_id = c.id and user_id = u for update;
  if not found then raise exception 'Join the challenge before takeoff.'; end if;
  select * into existing from public.challenge_flights where id = p_id;
  if found then
    if existing.user_id = u and existing.challenge_id = c.id and existing.duration_minutes = p_minutes then return; end if;
    raise exception 'Flight ID already used.';
  end if;
  if p_minutes is null or p_minutes not between 1 and 1440 then raise exception 'Invalid duration.'; end if;
  if now() < c.starts_at or now() + make_interval(mins => p_minutes) >= c.ends_at then
    raise exception 'Flight must finish before the challenge closes.';
  end if;
  update public.challenge_flights set cancelled = true where user_id = u and completed_at is null and not cancelled;
  insert into public.challenge_flights(id, challenge_id, user_id, duration_minutes) values(p_id, c.id, u, p_minutes);
end;
$$;

create or replace function public.finish_challenge_flight(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare f public.challenge_flights; c public.study_challenges; u uuid := auth.uid();
begin
  select * into f from public.challenge_flights where id = p_id and user_id = u;
  if not found then raise exception 'No eligible challenge flight.'; end if;
  -- Take the membership lock before the flight lock, as the start RPC does.
  perform 1 from public.challenge_members where challenge_id = f.challenge_id and user_id = u for update;
  select * into f from public.challenge_flights where id = p_id and user_id = u for update;
  if not found or f.cancelled then raise exception 'No eligible challenge flight.'; end if;
  if f.completed_at is not null then return; end if;
  select * into c from public.study_challenges where id = f.challenge_id;
  if now() >= c.ends_at then raise exception 'Challenge has closed.'; end if;
  if now() < f.started_at + make_interval(mins => f.duration_minutes) then raise exception 'Flight has not finished yet.'; end if;
  update public.challenge_flights set completed_at = now() where id = p_id;
end;
$$;

create function public.study_challenge_board_for(p_challenge_id text) returns jsonb
language sql stable security definer set search_path = '' as $$
  with scores as (
    select m.user_id, m.nickname, m.joined_at, coalesce(sum(f.duration_minutes), 0)::bigint as minutes
    from public.challenge_members m left join public.challenge_flights f
      on f.challenge_id = m.challenge_id and f.user_id = m.user_id and f.completed_at is not null
    where m.challenge_id = p_challenge_id group by m.user_id, m.nickname, m.joined_at
  ), ranked as (
    select *, rank() over(order by minutes desc) as position from scores
  ), rows as (
    select nickname, minutes, position, user_id = auth.uid() as is_you
    from ranked order by minutes desc, joined_at, user_id limit 50
  )
  select jsonb_build_object(
    'challenge_id', c.id,
    'starts_at', c.starts_at, 'ends_at', c.ends_at, 'server_now', now(),
    'entries', coalesce((select jsonb_agg(to_jsonb(rows)) from rows), '[]'::jsonb),
    'participant_count', (select count(*) from scores),
    'me', (select jsonb_build_object('nickname', nickname, 'minutes', minutes, 'position', position) from ranked where user_id = auth.uid())
  ) from public.study_challenges c where id = p_challenge_id;
$$;
revoke all on function public.join_study_challenge_for(text, text), public.start_challenge_flight_for(text, uuid, integer), public.study_challenge_board_for(text) from public, anon, authenticated;
grant execute on function public.study_challenge_board_for(text) to anon, authenticated;
grant execute on function public.join_study_challenge_for(text, text), public.start_challenge_flight_for(text, uuid, integer) to authenticated;
