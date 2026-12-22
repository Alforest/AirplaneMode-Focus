\set ON_ERROR_STOP on
begin;
create role anon;
create role authenticated;
create role service_role bypassrls;
create schema auth;
create table auth.users (id uuid primary key);
insert into auth.users values ('b2e2c4fc-e4a1-4c49-a231-8f02b2d56a2c');
\ir ../supabase/migrations/202612010003_premium_billing.sql

do $$
begin
  if has_table_privilege('anon', 'public.premium_checkout_sessions', 'select') or
     has_table_privilege('authenticated', 'public.premium_subscriptions', 'update') or
     has_function_privilege('authenticated', 'public.sync_premium_subscription(text, uuid, text, boolean, boolean, timestamptz)', 'execute') then
    raise exception 'Browser roles can access server billing records';
  end if;
end;
$$;

set local role service_role;
select public.sync_premium_subscription('sub_A', 'b2e2c4fc-e4a1-4c49-a231-8f02b2d56a2c', 'cus_A', true, true, '2026-12-01 10:00Z');
select public.sync_premium_subscription('sub_A', 'b2e2c4fc-e4a1-4c49-a231-8f02b2d56a2c', 'cus_A', true, false, '2026-12-01 11:00Z');
select public.sync_premium_subscription('sub_A', 'b2e2c4fc-e4a1-4c49-a231-8f02b2d56a2c', 'cus_A', true, true, '2026-12-01 10:30Z');
select public.sync_premium_subscription('sub_A', 'b2e2c4fc-e4a1-4c49-a231-8f02b2d56a2c', 'cus_B', true, true, '2026-12-01 12:00Z');
do $$
begin
  if (select active from public.premium_subscriptions where subscription_id = 'sub_A') is distinct from false then
    raise exception 'A stale snapshot or a mismatched customer overwrote cancellation';
  end if;
end;
$$;
rollback;
