create table public.premium_checkout_sessions (
  user_id uuid not null references auth.users(id) on delete cascade,
  live boolean not null,
  attempt_id uuid not null,
  currency text not null check (currency in ('usd', 'eur')),
  session_id text,
  created_at timestamptz not null default now(),
  primary key (user_id, live)
);

create table public.premium_subscriptions (
  subscription_id text primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  customer_id text not null,
  live boolean not null,
  active boolean not null,
  observed_at timestamptz not null
);

create index premium_subscriptions_user_mode on public.premium_subscriptions (user_id, live);

alter table public.premium_checkout_sessions enable row level security;
alter table public.premium_subscriptions enable row level security;
revoke all on public.premium_checkout_sessions, public.premium_subscriptions from public, anon, authenticated;
grant select, insert, update on public.premium_checkout_sessions, public.premium_subscriptions to service_role;

create function public.sync_premium_subscription(
  p_subscription text, p_user uuid, p_customer text, p_live boolean, p_active boolean, p_observed_at timestamptz
) returns void
language sql security invoker set search_path = ''
as $$
  insert into public.premium_subscriptions (subscription_id, user_id, customer_id, live, active, observed_at)
  values (p_subscription, p_user, p_customer, p_live, p_active, p_observed_at)
  on conflict (subscription_id) do update
  set active = excluded.active, observed_at = excluded.observed_at
  where premium_subscriptions.observed_at <= excluded.observed_at
    and premium_subscriptions.user_id = excluded.user_id
    and premium_subscriptions.customer_id = excluded.customer_id
    and premium_subscriptions.live = excluded.live;
$$;

revoke all on function public.sync_premium_subscription(text, uuid, text, boolean, boolean, timestamptz) from public, anon, authenticated;
grant execute on function public.sync_premium_subscription(text, uuid, text, boolean, boolean, timestamptz) to service_role;
