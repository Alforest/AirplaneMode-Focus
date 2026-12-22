import { randomUUID } from 'node:crypto';
import { stripeBillingState } from './stripeBillingState';

type Env = Record<string, string | undefined>;
type Currency = 'usd' | 'eur';
type Attempt = { attempt_id: string; currency: Currency; session_id: string | null; created_at: string };
type Subscription = {
  id: string; customer: string; livemode: boolean; status: string;
  metadata?: { focusflight_user_id?: string };
  items?: { data?: { price?: { id?: string } }[] };
  latest_invoice?: { status?: string };
};

export type HostedCheckout = ReturnType<typeof hostedBilling>;
const stripeId = (value: unknown, prefix: string): value is string =>
  typeof value === 'string' && new RegExp(`^${prefix}_[A-Za-z0-9]+$`).test(value);

export function hostedBilling(env: Env, configuration: ReturnType<typeof stripeBillingState>) {
  const { live, mode, headers } = configuration;
  const databaseKey = env.SUPABASE_PREMIUM_BILLING_SECRET_KEY;
  const webhookSecret = env[`STRIPE_${mode}_WEBHOOK_SECRET`];
  const prices = [env[`STRIPE_${mode}_PRICE_USD`], env[`STRIPE_${mode}_PRICE_EUR`]].filter(Boolean);
  const testers = new Set(env.PREMIUM_TESTER_IDS?.split(',').map(id => id.trim()).filter(Boolean));
  const publicOffers = env.PREMIUM_ACCESS === 'public' && live;
  const ownerEmail = env.VITE_PRIVATE_PREVIEW_EMAIL?.trim().toLowerCase();
  const ready = configuration.ready && !!databaseKey && /^https:\/\//.test(env.VITE_SUPABASE_URL ?? '') &&
    !!env.VITE_SUPABASE_PUBLISHABLE_KEY && webhookSecret?.startsWith('whsec_') === true;

  async function database(path: string, method = 'GET', body?: object, prefer?: string) {
    if (!databaseKey || !env.VITE_SUPABASE_URL) throw new Error('Billing database is unavailable.');
    const response = await fetch(new URL(`/rest/v1/${path}`, env.VITE_SUPABASE_URL), {
      method, headers: {
        apikey: databaseKey, ...(databaseKey.startsWith('eyJ') && { Authorization: `Bearer ${databaseKey}` }),
        'Content-Type': 'application/json', ...(prefer && { Prefer: prefer }),
      },
      body: body && JSON.stringify(body), signal: AbortSignal.timeout(8000), redirect: 'error',
    });
    if (!response.ok) throw new Error('Billing database request failed.');
    if (response.status !== 204) return response.json();
  }

  const scope = (id: string) => `user_id=eq.${encodeURIComponent(id)}&live=eq.${live}`;
  const attemptPath = (id: string) => `premium_checkout_sessions?${scope(id)}`;
  async function getAttempt(id: string): Promise<Attempt | undefined> {
    const [attempt] = await database(attemptPath(id));
    return attempt;
  }

  async function stripe(path: string, body?: URLSearchParams) {
    const response = await fetch(`https://api.stripe.com/v1/${path}`, {
      method: body ? 'POST' : 'GET', headers, body,
      signal: AbortSignal.timeout(8000), redirect: 'error',
    });
    if (!response.ok) throw new Error('Stripe billing request failed.');
    return response.json();
  }

  async function syncSubscription(id: string) {
    const observedAt = new Date().toISOString();
    const sub: Subscription = await stripe(`subscriptions/${id}?expand%5B%5D=latest_invoice`);
    const user = sub.metadata?.focusflight_user_id;
    if (sub.id !== id || sub.livemode !== live || !stripeId(sub.customer, 'cus') ||
        !user || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(user)) return;
    const active = sub.items?.data?.some(item => prices.includes(item.price?.id)) === true &&
      sub.status === 'active' && sub.latest_invoice?.status === 'paid';
    await database('rpc/sync_premium_subscription', 'POST', {
      p_subscription: id, p_user: user, p_customer: sub.customer, p_live: live,
      p_active: active, p_observed_at: observedAt,
    });
    return { active, user, status: sub.status };
  }

  async function onEvent(event: { livemode?: boolean; type?: string; data?: { object?: Record<string, any> } }) {
    const object = event.data?.object;
    if (event.livemode !== live || !object) return;
    const type = event.type ?? '';
    const id = type.startsWith('customer.subscription.') ? object.id :
      type.startsWith('checkout.session.') ? object.subscription :
      type.startsWith('invoice.') ? object.parent?.subscription_details?.subscription ?? object.subscription : null;
    if (stripeId(id, 'sub')) await syncSubscription(id);
  }

  async function subscription(user: string) {
    if (!ready) return null;
    const [sub] = await database(`premium_subscriptions?${scope(user)}&select=customer_id,active&order=active.desc,observed_at.desc&limit=1`);
    return sub ?? null;
  }

  async function start(user: string, currency: Currency) {
    if ((await subscription(user))?.active) return { error: 'This account already has Premium.' };
    const attempt = await getAttempt(user);
    if (attempt?.session_id) {
      const session = await stripe(`checkout/sessions/${attempt.session_id}`);
      if (session.client_reference_id !== user || session.livemode !== live || session.mode !== 'subscription') {
        throw new Error('Checkout attempt account mismatch.');
      }
      if (session.status === 'open' && session.currency === currency && typeof session.client_secret === 'string') {
        return { clientSecret: session.client_secret };
      }
      if (session.status === 'open') return { error: 'You already have an open checkout in the other currency.' };
      if (session.status === 'complete' && stripeId(session.subscription, 'sub')) {
        const sub = await syncSubscription(session.subscription);
        if (!sub || sub.user !== user || !['canceled', 'incomplete_expired'].includes(sub.status)) {
          return { error: 'This account already has a subscription. Manage it before starting another checkout.' };
        }
      } else if (session.status !== 'expired') {
        return { error: 'Your previous checkout is still processing.' };
      }
    }
    if (attempt && !attempt.session_id) {
      if (Date.now() - Date.parse(attempt.created_at) >= 23 * 60 * 60_000) {
        return { error: 'Checkout needs to be reconciled. Please contact support.' };
      }
      return attempt.currency === currency ? { attemptId: attempt.attempt_id } :
        { error: 'Retry checkout with the currency you originally selected.' };
    }
    const id = randomUUID();
    const fields = { attempt_id: id, currency, session_id: null, created_at: new Date().toISOString() };
    const [saved] = attempt
      ? await database(`${attemptPath(user)}&attempt_id=eq.${attempt.attempt_id}`, 'PATCH', fields, 'return=representation')
      : await database('premium_checkout_sessions?on_conflict=user_id,live', 'POST',
        { user_id: user, live, ...fields }, 'resolution=ignore-duplicates,return=representation');
    if (saved) return { attemptId: id };
    return { error: 'Checkout changed while you were opening it. Please try again.' };
  }

  async function remember(user: string, attempt: string, session: string) {
    if (!stripeId(session, live ? 'cs_live' : 'cs_test')) throw new Error('Invalid Stripe session ID.');
    await database(`${attemptPath(user)}&attempt_id=eq.${attempt}`, 'PATCH', { session_id: session }, 'return=minimal');
  }

  async function portal(user: string) {
    const sub = await subscription(user);
    if (!sub || !env.PREMIUM_SITE_URL) return null;
    const session = await stripe('billing_portal/sessions', new URLSearchParams({
      customer: sub.customer_id, return_url: env.PREMIUM_SITE_URL,
    }));
    return new URL(session.url).origin === 'https://billing.stripe.com' ? session.url as string : null;
  }

  return {
    ready, publicOffers, start, remember, onEvent, portal,
    eligible: (id: string, email?: string) => publicOffers || testers.has(id) || (!!ownerEmail && email?.toLowerCase() === ownerEmail),
    isOwner: (email?: string) => !!ownerEmail && email?.toLowerCase() === ownerEmail && env.VITE_PRIVATE_PREVIEW_OWNER_ACCESS !== 'false',
    subscription,
    hasPremium: async (id: string) => (await subscription(id))?.active === true,
  };
}
