import { createHmac, timingSafeEqual } from 'node:crypto';
import { readFileSync, renameSync, writeFileSync } from 'node:fs';

export const stripeApiVersion = '2026-11-18.endive';
const sessionIdPattern = /^cs_live_[A-Za-z0-9]+$/;

export function stripeBillingState(env: Record<string, string>, registry: string | null = '.env.focusflight-billing.local') {
  const live = env.STRIPE_PREVIEW_MODE === 'live';
  const mode = live ? 'LIVE' : 'TEST';
  const secret = env[`STRIPE_${mode}_SECRET_KEY`];
  const publishable = env[`VITE_STRIPE_${mode}_PUBLISHABLE_KEY`];
  const ready = new RegExp(`^(sk|rk)_${mode.toLowerCase()}_`).test(secret ?? '') &&
    publishable?.startsWith(`pk_${mode.toLowerCase()}_`) === true &&
    ['USD', 'EUR'].every(currency => /^price_[A-Za-z0-9]+$/.test(env[`STRIPE_${mode}_PRICE_${currency}`] ?? ''));
  const headers = { Authorization: `Bearer ${secret}`, 'Stripe-Version': stripeApiVersion };
  const sessions = new Map<string, string[]>();
  const cached = new Map<string, { premium: boolean; expires: number }>();
  let revision = 0;

  if (live && registry) {
    try {
      const items = JSON.parse(readFileSync(registry, 'utf8'));
      for (const [user, ids] of Object.entries(items)) {
        if (!Array.isArray(ids) || !ids.every(id => typeof id === 'string' && sessionIdPattern.test(id))) {
          throw new Error('Invalid local billing registry.');
        }
        sessions.set(user, ids);
      }
    } catch (cause) {
      if ((cause as NodeJS.ErrnoException).code !== 'ENOENT') throw cause;
    }
  }

  function remember(user: string, id: string) {
    if (!registry || !live || !sessionIdPattern.test(id)) return;
    const next = new Map(sessions);
    next.set(user, [...new Set([id, ...(sessions.get(user) ?? [])])]);
    writeFileSync(`${registry}.tmp`, JSON.stringify(Object.fromEntries(next)), { mode: 0o600 });
    renameSync(`${registry}.tmp`, registry);
    sessions.set(user, next.get(user)!);
    invalidate();
  }

  type Session = {
    id: string; livemode: boolean; mode: string; currency: string; client_reference_id: string;
    status: string; payment_status: string; client_secret?: string;
    subscription?: { status: string; livemode: boolean; metadata?: { focusflight_user_id?: string }; items?: { data?: { price?: { id?: string } }[] } };
  };
  async function getSession(id: string): Promise<Session> {
    const response = await fetch(`https://api.stripe.com/v1/checkout/sessions/${id}?expand%5B%5D=subscription`, {
      headers, signal: AbortSignal.timeout(8000), redirect: 'error',
    });
    if (!response.ok) throw new Error('Unable to verify Stripe access.');
    return response.json();
  }

  async function currentSession(user: string) {
    if (!live || !ready) return null;
    const prices = [env.STRIPE_LIVE_PRICE_USD, env.STRIPE_LIVE_PRICE_EUR];
    let open: Session | undefined;
    for (const id of sessions.get(user) ?? []) {
      const session = await getSession(id);
      if (!session.livemode || session.mode !== 'subscription' || session.client_reference_id !== user) continue;
      const sub = session.subscription;
      const premium = session.status === 'complete' && session.payment_status === 'paid' &&
        sub?.livemode === true && sub.status === 'active' && sub.metadata?.focusflight_user_id === user &&
        sub.items?.data?.some(item => prices.includes(item.price?.id ?? '')) === true;
      if (premium) return { session, premium };
      if (session.status === 'open') open ??= session;
    }
    return open ? { session: open, premium: false } : null;
  }

  function invalidate() {
    revision++;
    cached.clear();
  }

  async function hasPremium(user: string): Promise<boolean> {
    if (!live || !ready || !sessions.has(user)) return false;
    const existing = cached.get(user);
    if (existing && existing.expires > Date.now()) return existing.premium;
    const version = revision;
    const premium = (await currentSession(user))?.premium === true;
    if (version === revision) cached.set(user, { premium, expires: Date.now() + 10_000 });
    return premium;
  }

  return { live, mode, publishable, ready, headers, hasPremium, currentSession, remember, invalidate };
}

export function verifyStripeEvent(payload: Buffer, signature: string, secret: string): boolean {
  const fields = signature.split(',').map(field => field.trim().split('='));
  const timestamp = fields.find(([key]) => key === 't')?.[1];
  if (!timestamp || !/^\d+$/.test(timestamp) || Math.abs(Date.now() / 1000 - Number(timestamp)) > 300) return false;
  const expected = createHmac('sha256', secret).update(`${timestamp}.`).update(payload).digest();
  return fields.some(([key, value]) => key === 'v1' && /^[a-f0-9]{64}$/i.test(value ?? '') &&
    timingSafeEqual(Buffer.from(value, 'hex'), expected));
}
