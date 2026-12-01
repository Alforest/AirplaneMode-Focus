-- Run against a disposable PostgreSQL database: psql -v ON_ERROR_STOP=1 -f tests/privateCrew.sql
\set ON_ERROR_STOP on
begin;
create role anon;
create role authenticated;
create schema auth;
create table auth.users(id uuid primary key, email text, email_confirmed_at timestamptz, raw_app_meta_data jsonb);
create function auth.uid() returns uuid language sql stable as $$
  select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
$$;
grant usage on schema auth to anon, authenticated;
grant execute on function auth.uid() to anon, authenticated;
insert into auth.users values
  ('00000000-0000-4000-8000-000000000001','owner@example.test',now(),'{"provider":"google"}'),
  ('00000000-0000-4000-8000-000000000002','tester@example.test',now(),'{"provider":"google"}'),
  ('00000000-0000-4000-8000-000000000003','outsider@example.test',now(),'{"provider":"google"}'),
  ('00000000-0000-4000-8000-000000000004','unconfirmed@example.test',null,'{"provider":"google"}');
\ir ../supabase/migrations/202611140001_flight_history.sql
\ir ../supabase/migrations/202611140002_thanksgiving_challenge.sql
\ir ../supabase/migrations/202611150001_nickname_moderation.sql
\ir ../supabase/migrations/202611240001_private_crew.sql
create function pg_temp.assert_true(value boolean, message text) returns void language plpgsql as $$
begin if value is distinct from true then raise exception 'FAILED: %', message; end if; end;
$$;
set local role anon;
select pg_temp.assert_true(not has_function_privilege(current_user, 'public.preview_crew_access()', 'execute'), 'guests cannot query crew access');
reset role;
set local request.jwt.claim.sub = '00000000-0000-4000-8000-000000000001';
set local role authenticated;
select pg_temp.assert_true(public.preview_crew_access() is null, 'migration alone grants nobody access');
reset role;
insert into focusflight_private.crew_owner(user_id) values ('00000000-0000-4000-8000-000000000001');

set local role authenticated;
select pg_temp.assert_true(public.preview_crew_access()->>'role' = 'owner', 'only configured owner has access');
select pg_temp.assert_true(public.preview_crew_board()->'entries' = '[]'::jsonb, 'owner must opt in to view leaderboard');
select pg_temp.assert_true(public.preview_crew_invite(' TESTER@example.test ', true)->'invitations' = '["tester@example.test"]'::jsonb, 'owner approves exact email');
select public.preview_crew_invite('unconfirmed@example.test', true);
select public.preview_crew_sharing('Owner Air');
set local request.jwt.claim.sub = '00000000-0000-4000-8000-000000000004';
select pg_temp.assert_true(public.preview_crew_access() is null, 'unconfirmed email never grants access');
set local request.jwt.claim.sub = '00000000-0000-4000-8000-000000000003';
select pg_temp.assert_true(public.preview_crew_access() is null, 'outside Google account is denied');
select pg_temp.assert_true(public.preview_crew_board() is null, 'outside Google account cannot see leaderboard');
set local request.jwt.claim.sub = '00000000-0000-4000-8000-000000000002';
select pg_temp.assert_true(public.preview_crew_access()->>'role' = 'tester', 'confirmed approved account can enter');
select pg_temp.assert_true(public.preview_crew_board()->'invitations' = '[]'::jsonb, 'testers cannot see invite emails');
select pg_temp.assert_true(public.preview_crew_board()->'entries' = '[]'::jsonb, 'testers must opt in to view leaderboard');
select pg_temp.assert_true(public.preview_crew_invite('outsider@example.test', true) is null, 'testers cannot invite');
select public.preview_crew_sharing('Test Air');
reset role;

insert into public.flight_history (user_id, id, flight, deleted, created_at)
select '00000000-0000-4000-8000-000000000002', v.id, jsonb_build_object(
  'id',v.id,'departure',jsonb_build_object('iata','JFK'),'destination',jsonb_build_object('iata',v.airport),
  'durationMinutes',v.minutes,'distanceKm',100,'date',now(),'flightNumber','T100','airline','Test Air'
), v.deleted, clock_timestamp() + v.age
from (values
  ('10000000-0000-4000-8000-000000000001'::uuid, 'LAX', 60, false, interval '1 second'),
  ('10000000-0000-4000-8000-000000000002'::uuid, 'LAX', 90, false, interval '1 second'),
  ('10000000-0000-4000-8000-000000000003'::uuid, 'LHR', 60, true, interval '1 second'),
  ('10000000-0000-4000-8000-000000000004'::uuid, 'SFO', 80, false, interval '-1 day')
) v(id,airport,minutes,deleted,age);

set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-4000-8000-000000000001';
select pg_temp.assert_true(public.preview_crew_board()->'entries'->0 = '{"nickname":"Test Air","minutes":150,"destinations":1,"is_you":false}', 'leaderboard counts synced hours and unique destinations, excluding deleted and pre-opt-in');
select public.preview_crew_invite('tester@example.test', false);
select pg_temp.assert_true(jsonb_array_length(public.preview_crew_board()->'entries') = 1, 'removed testers no longer appear in rankings');
set local request.jwt.claim.sub = '00000000-0000-4000-8000-000000000002';
select pg_temp.assert_true(public.preview_crew_access() is null, 'removed tester loses access');
select pg_temp.assert_true(public.preview_crew_sharing('Second Attempt') is null, 'removed tester cannot opt back in');
rollback;
