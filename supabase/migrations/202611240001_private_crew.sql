-- Configure the crew owner in the private schema as a database administrator.
-- No accounts receive access until an owner is configured.
-- insert into focusflight_private.crew_owner(user_id) values ('<verified-owner-auth-uuid>');
create schema focusflight_private;
revoke all on schema focusflight_private from public, anon, authenticated;

create table focusflight_private.crew_owner (
  singleton boolean primary key default true check (singleton),
  user_id uuid not null references auth.users(id) on delete cascade
);

create table focusflight_private.crew_invites (
  email text primary key check (email = lower(btrim(email))),
  approved_at timestamptz not null default now()
);

create table focusflight_private.crew_sharing (
  user_id uuid primary key references auth.users(id) on delete cascade,
  nickname text not null check (char_length(nickname) between 2 and 28),
  sharing_since timestamptz not null default now()
);

alter table focusflight_private.crew_owner enable row level security;
alter table focusflight_private.crew_invites enable row level security;
alter table focusflight_private.crew_sharing enable row level security;

-- Access follows the current auth account and confirmed address. An invitation
-- has no effect until the named person signs in with a matching Google account.
create function focusflight_private.crew_role(p_user uuid) returns text
language sql stable security definer set search_path = '' as $$
  select case
    when exists (select from focusflight_private.crew_owner where user_id = u.id) then 'owner'
    when exists (select from focusflight_private.crew_owner)
      and exists (select from focusflight_private.crew_invites where email = lower(u.email)) then 'tester'
  end
  from auth.users u
  where u.id = p_user and u.email_confirmed_at is not null
    and u.raw_app_meta_data->>'provider' = 'google'
$$;
revoke all on function focusflight_private.crew_role(uuid) from public, anon, authenticated;

create function public.preview_crew_access() returns jsonb
language sql stable security definer set search_path = '' as $$
  select case when role is not null then jsonb_build_object('role', role) end
  from (select focusflight_private.crew_role(auth.uid()) as role) current_user_role
$$;

create function public.preview_crew_board() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  caller uuid := auth.uid();
  caller_role text := focusflight_private.crew_role(caller);
  own_nickname text;
  entries jsonb := '[]'::jsonb;
  invitations jsonb := '[]'::jsonb;
begin
  if caller_role is null then return null; end if;
  select nickname into own_nickname from focusflight_private.crew_sharing where user_id = caller;

  if own_nickname is not null then
    with members as (
      select user_id, nickname, sharing_since
      from focusflight_private.crew_sharing
      where focusflight_private.crew_role(user_id) is not null
    ), scores as (
      select m.user_id, m.nickname,
        coalesce(sum((h.flight->>'durationMinutes')::numeric) filter (
          where h.flight->>'durationMinutes' ~ '^[0-9]{1,4}$'
            and (h.flight->>'durationMinutes')::numeric between 1 and 1440
        ), 0) as minutes,
        count(distinct h.flight->'destination'->>'iata') filter (
          where h.flight->'destination'->>'iata' ~ '^[A-Z]{3}$'
        ) as destinations
      from members m
      left join public.flight_history h
        on h.user_id = m.user_id and not h.deleted and h.created_at >= m.sharing_since
      group by m.user_id, m.nickname
    )
    select coalesce(jsonb_agg(jsonb_build_object(
      'nickname', nickname, 'minutes', minutes, 'destinations', destinations, 'is_you', user_id = caller
    ) order by minutes desc, destinations desc, nickname), '[]'::jsonb)
    into entries from scores;
  end if;

  if caller_role = 'owner' then
    select coalesce(jsonb_agg(email order by email), '[]'::jsonb)
    into invitations from focusflight_private.crew_invites;
  end if;

  return jsonb_build_object('role', caller_role, 'nickname', own_nickname,
    'entries', entries, 'invitations', invitations);
end;
$$;

create function public.preview_crew_sharing(p_nickname text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  caller uuid := auth.uid();
  chosen text := nullif(btrim(p_nickname), '');
begin
  if focusflight_private.crew_role(caller) is null then return null; end if;
  if chosen is null then
    delete from focusflight_private.crew_sharing where user_id = caller;
  else
    if char_length(chosen) not between 2 and 28 or not public.challenge_nickname_allowed(chosen) then
      raise exception 'Choose an appropriate name of 2 to 28 characters.';
    end if;
    insert into focusflight_private.crew_sharing(user_id, nickname, sharing_since)
      values (caller, chosen, clock_timestamp())
      on conflict (user_id) do update set nickname = excluded.nickname;
  end if;
  return public.preview_crew_board();
end;
$$;

create function public.preview_crew_invite(p_email text, p_approve boolean) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  target_email text := lower(btrim(p_email));
begin
  if focusflight_private.crew_role(auth.uid()) is distinct from 'owner' then return null; end if;
  if target_email is null or char_length(target_email) > 254 or
    target_email !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' then
    raise exception 'Enter a valid email address.';
  end if;
  if p_approve then
    insert into focusflight_private.crew_invites(email) values (target_email) on conflict do nothing;
  else
    delete from focusflight_private.crew_invites where email = target_email;
    delete from focusflight_private.crew_sharing s using auth.users u
      where s.user_id = u.id and lower(u.email) = target_email and u.id <> auth.uid();
  end if;
  return public.preview_crew_board();
end;
$$;

revoke all on function public.preview_crew_access() from public, anon, authenticated;
revoke all on function public.preview_crew_board() from public, anon, authenticated;
revoke all on function public.preview_crew_sharing(text) from public, anon, authenticated;
revoke all on function public.preview_crew_invite(text, boolean) from public, anon, authenticated;
grant execute on function public.preview_crew_access() to authenticated;
grant execute on function public.preview_crew_board() to authenticated;
grant execute on function public.preview_crew_sharing(text) to authenticated;
grant execute on function public.preview_crew_invite(text, boolean) to authenticated;
