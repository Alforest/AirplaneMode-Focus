import type { IncomingMessage, ServerResponse } from 'node:http';
import type { HostedCheckout } from './hostedBilling';
import type { Plugin } from 'vite';
import { stripeBillingState, verifyStripeEvent } from './stripeBillingState';

export function createStripeHandler(env: Record<string, string>, billing: ReturnType<typeof stripeBillingState>, hosted?: HostedCheckout) {
  const accountRequests = new Map<string, number>();

  async function handle(req: IncomingMessage, res: ServerResponse) {
    const send = (status: number, payload: object) => {
      res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify(payload));
    };
    if (!hosted && billing.live && !['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket?.remoteAddress ?? '')) {
      return send(403, { error: 'Live preview checkout is localhost only.' });
    }
    if (req.method === 'GET' && req.url === '/config') {
      return send(200, { live: billing.live, publishable: (hosted?.ready ?? billing.ready) ? billing.publishable : null, publicOffers: hosted?.publicOffers ?? false });
    }
    if (req.method === 'POST' && req.url === '/webhook') {
      const signature = req.headers['stripe-signature'];
      const secret = env[`STRIPE_${billing.mode}_WEBHOOK_SECRET`];
      if (typeof signature !== 'string' || !secret?.startsWith('whsec_')) return send(400, { error: 'Missing webhook signature.' });
      let event;
      try {
        const chunks: Buffer[] = [];
        let size = 0;
        for await (const chunk of req) {
          size += chunk.length;
          if (size > 1024 * 1024) return send(413, { error: 'Webhook is too large.' });
          chunks.push(chunk);
        }
        const body = Buffer.concat(chunks);
        if (!verifyStripeEvent(body, signature, secret)) return send(400, { error: 'Invalid webhook signature.' });
        event = JSON.parse(body.toString('utf8'));
        if (!event || typeof event.type !== 'string') return send(400, { error: 'Invalid webhook payload.' });
      } catch {
        return send(400, { error: 'Invalid webhook payload.' });
      }
      try {
        if (hosted) await hosted.onEvent(event);
        if (event.livemode === billing.live && /^(checkout\.session\.|customer\.subscription\.|invoice\.)/.test(event.type)) {
          billing.invalidate();
        }
        return send(200, { received: true });
      } catch {
        return send(503, { error: 'Webhook processing temporarily unavailable.' });
      }
    }
    const checkingAccess = req.method === 'GET' && req.url === '/access';
    const openingPortal = !!hosted && req.method === 'POST' && req.url === '/portal';
    if (!checkingAccess && req.method !== 'POST') return send(405, { error: 'Use POST.' });

    const currency = req.url === '/usd' ? 'usd' : req.url === '/eur' ? 'eur' : null;
    if (!checkingAccess && !openingPortal && !currency) return send(400, { error: 'Choose USD or EUR.' });
    const priceId = env[`STRIPE_${billing.mode}_PRICE_${currency?.toUpperCase()}`];
    const authorization = req.headers.authorization;
    if ((!hosted && !env.VITE_PRIVATE_PREVIEW_EMAIL) || !authorization?.startsWith('Bearer ')) {
      return send(401, { error: 'Sign in to use checkout.' });
    }
    if ((!hosted && !billing.ready) || !env.VITE_SUPABASE_URL || !env.VITE_SUPABASE_PUBLISHABLE_KEY) {
      return send(503, { error: 'Stripe checkout is not configured.' });
    }

    let checkoutUser: string | undefined;
    try {
      const auth = await fetch(new URL('/auth/v1/user', env.VITE_SUPABASE_URL), {
        headers: { apikey: env.VITE_SUPABASE_PUBLISHABLE_KEY, authorization },
        signal: AbortSignal.timeout(8000),
        redirect: 'error',
      });
      const user = auth.ok ? await auth.json() : null;
      if (typeof user?.id !== 'string' || !user.email_confirmed_at || user.app_metadata?.provider !== 'google') {
        return send(401, { error: 'Sign in with a verified account to continue.' });
      }
      if (hosted && !hosted.eligible(user.id, user.email)) return send(404, { error: 'Premium is unavailable.' });
      if (checkingAccess) {
        const subscription = await hosted?.subscription(user.id);
        const subscriber = hosted ? subscription?.active === true : await billing.hasPremium(user.id);
        return send(200, { premium: subscriber || hosted?.isOwner(user.email) === true, eligible: true, subscriber: !!subscription });
      }
      if (hosted && !hosted.ready) return send(503, { error: 'Stripe checkout is not configured.' });
      if (hosted && openingPortal) {
        const url = await hosted.portal(user.id);
        return url ? send(200, { url }) : send(404, { error: 'No subscription is available to manage.' });
      }
      if (hosted?.isOwner(user.email)) return send(409, { error: 'This account already has Premium.' });
      const now = Date.now();
      for (const [userId, expires] of accountRequests) if (expires <= now) accountRequests.delete(userId);
      if (accountRequests.has(user.id)) return send(429, { error: 'Wait a few seconds before trying again.' });
      checkoutUser = user.id;
      accountRequests.set(user.id, Number.POSITIVE_INFINITY);

      const existing = hosted ? null : await billing.currentSession(user.id);
      if (existing?.premium) return send(409, { error: 'This account already has Premium.' });
      if (existing) {
        if (existing.session.currency === currency && existing.session.client_secret?.startsWith('cs_live_')) {
          return send(200, { clientSecret: existing.session.client_secret });
        }
        return send(409, { error: 'You already have an open checkout in the other currency.' });
      }
      const stripeHeaders = billing.headers;
      const priceResponse = await fetch(`https://api.stripe.com/v1/prices/${priceId}?expand%5B%5D=currency_options`, {
        headers: stripeHeaders, signal: AbortSignal.timeout(8000), redirect: 'error',
      });
      const price = priceResponse.ok ? await priceResponse.json() : null;
      const selectedPrice = price?.currency === currency ? price : price?.currency_options?.[currency!];
      if (price?.livemode !== billing.live || price.active !== true || selectedPrice?.unit_amount !== 199 ||
          selectedPrice.tax_behavior !== 'inclusive' || price.recurring?.interval !== 'month' ||
          price.recurring.interval_count !== 1 || price.recurring.usage_type !== 'licensed') {
        return send(503, { error: 'Configure an active 1.99 monthly Stripe Price with inclusive tax for this currency.' });
      }

      const attempt = await hosted?.start(user.id, currency!);
      if (attempt?.error) return send(409, { error: attempt.error });
      if (attempt?.clientSecret) return send(200, { clientSecret: attempt.clientSecret });
      const response = await fetch('https://api.stripe.com/v1/checkout/sessions', {
        method: 'POST',
        headers: { ...stripeHeaders, ...(attempt?.attemptId && { 'Idempotency-Key': `focusflight-${attempt.attemptId}` }) },
        body: new URLSearchParams({
          mode: 'subscription',
          ui_mode: 'embedded_page',
          redirect_on_completion: 'never',
          // Live checkout uses the account's Managed Payments settings.
          ...(!billing.live && { 'automatic_tax[enabled]': 'true', 'adaptive_pricing[enabled]': 'false' }),
          currency: currency!,
          'line_items[0][price]': priceId,
          'line_items[0][quantity]': '1',
          client_reference_id: user.id,
          'subscription_data[metadata][focusflight_user_id]': user.id,
        }),
        signal: AbortSignal.timeout(10000),
        redirect: 'error',
      });
      const session = response.ok ? await response.json() : null;
      if (session?.livemode !== billing.live || session.currency !== currency || session.amount_total !== 199 ||
          typeof session.client_secret !== 'string' || !session.client_secret.startsWith(`cs_${billing.mode.toLowerCase()}_`) ||
          (billing.live && !/^cs_live_[A-Za-z0-9]+$/.test(session.id ?? ''))) {
        return send(502, { error: 'Stripe could not start checkout. Check the Prices and Stripe Tax settings.' });
      }
      if (hosted && attempt?.attemptId) await hosted.remember(user.id, attempt.attemptId, session.id);
      else billing.remember(user.id, session.id);
      send(200, { clientSecret: session.client_secret });
    } catch {
      send(502, { error: 'Checkout is temporarily unavailable.' });
    } finally {
      if (checkoutUser) accountRequests.set(checkoutUser, Date.now() + 20_000);
    }
  }
  return { handle };
}

export function stripePreview(env: Record<string, string>, billing = stripeBillingState(env)): Plugin {
  return {
    name: 'stripe-preview',
    apply: 'serve',
    configureServer(server) {
      const service = createStripeHandler(env, billing);
      server.middlewares.use('/__preview/checkout', service.handle);
    },
  };
}
