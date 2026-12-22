import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { Readable } from 'node:stream';
import { test } from 'node:test';
import { hostedBilling } from '../scripts/hostedBilling';
import { stripeBillingState } from '../scripts/stripeBillingState';
import { createStripeHandler } from '../scripts/stripePreview';

const user = 'b2e2c4fc-e4a1-4c49-a231-8f02b2d56a2c';
const signingSecret = 'whsec_example';
const env = {
  VITE_SUPABASE_URL: 'https://db.example',
  VITE_SUPABASE_PUBLISHABLE_KEY: 'example',
  VITE_PRIVATE_PREVIEW_EMAIL: 'owner@example.com',
  PREMIUM_TESTER_IDS: user,
  SUPABASE_PREMIUM_BILLING_SECRET_KEY: 'example',
  STRIPE_TEST_SECRET_KEY: 'sk_test_example',
  VITE_STRIPE_TEST_PUBLISHABLE_KEY: 'pk_test_example',
  STRIPE_TEST_PRICE_USD: 'price_USD',
  STRIPE_TEST_PRICE_EUR: 'price_EUR',
  STRIPE_TEST_WEBHOOK_SECRET: signingSecret,
};

test('hosted billing rejects unsigned requests and uses current Stripe state for access', async t => {
  const configuration = stripeBillingState(env, null);
  const billing = hostedBilling(env, configuration);
  const { handle } = createStripeHandler(env, configuration, billing);
  let state = 'active';
  let invoice = 'paid';
  let premium = false;
  let stripeReads = 0;
  let unavailable = false;
  t.mock.method(globalThis, 'fetch', async (target: unknown, options: RequestInit) => {
    const url = new URL(String(target));
    if (url.hostname === 'api.stripe.com' && url.pathname === '/v1/subscriptions/sub_A') {
      stripeReads++;
      return Response.json({
        id: 'sub_A', customer: 'cus_A', livemode: false, status: state,
        metadata: { focusflight_user_id: user }, items: { data: [{ price: { id: 'price_USD' } }] },
        latest_invoice: { status: invoice },
      });
    }
    if (url.pathname === '/rest/v1/rpc/sync_premium_subscription') {
      if (unavailable) return new Response(null, { status: 503 });
      const input = JSON.parse(String(options.body));
      assert.equal(input.p_user, user);
      assert.equal(input.p_live, false);
      premium = input.p_active;
      return new Response(null, { status: 204 });
    }
    if (url.pathname === '/rest/v1/premium_subscriptions') {
      assert.equal(url.searchParams.get('live'), 'eq.false');
      return Response.json([{ active: premium, customer_id: 'cus_A' }]);
    }
    throw new Error('Unexpected request: ' + url.pathname);
  });

  async function deliver(type: string, valid = true, livemode = false) {
    const body = JSON.stringify({ type, livemode, data: { object: { id: 'sub_A' } } });
    const timestamp = Math.floor(Date.now() / 1000);
    const signature = createHmac('sha256', signingSecret).update(timestamp + '.' + body).digest('hex');
    const req = Object.assign(Readable.from([Buffer.from(body)]), {
      method: 'POST', url: '/webhook', headers: { 'stripe-signature': 't=' + timestamp + ',v1=' + (valid ? signature : '0'.repeat(64)) },
    });
    let status = 0;
    const res = { writeHead(code: number) { status = code; }, end() {} };
    await handle(req as any, res as any);
    return status;
  }

  assert.equal(await deliver('customer.subscription.updated', false), 400);
  assert.equal(await deliver('customer.subscription.updated', true, true), 200);
  assert.equal(stripeReads, 0);
  invoice = 'open';
  assert.equal(await deliver('customer.subscription.updated'), 200);
  assert.equal(await billing.hasPremium(user), false);
  invoice = 'paid';
  assert.equal(await deliver('customer.subscription.updated'), 200);
  assert.equal(await billing.hasPremium(user), true);
  state = 'canceled';
  unavailable = true;
  assert.equal(await deliver('customer.subscription.deleted'), 503);
  unavailable = false;
  assert.equal(await deliver('customer.subscription.deleted'), 200);
  assert.equal(await deliver('customer.subscription.updated'), 200);
  assert.equal(await billing.hasPremium(user), false);
});

test('hosted access defaults to an allowlist and test mode cannot expose public offers', () => {
  const billing = hostedBilling({ ...env, PREMIUM_ACCESS: 'public' }, stripeBillingState(env, null));
  assert.equal(billing.publicOffers, false);
  assert.equal(billing.eligible('another-account', 'other@example.com'), false);
  assert.equal(billing.eligible(user, 'tester@example.com'), true);
  assert.equal(billing.isOwner('owner@example.com'), true);
  assert.equal(billing.eligible('other'), false);
});

test('checkout keeps its attempt key across restarts and reuses an open session', async t => {
  let attempt: Record<string, unknown> | undefined;
  t.mock.method(globalThis, 'fetch', async (target: unknown, options: RequestInit = {}) => {
    const url = new URL(String(target));
    if (url.pathname === '/rest/v1/premium_subscriptions') return Response.json([]);
    if (url.pathname === '/rest/v1/premium_checkout_sessions') {
      if (options.method === 'POST') {
        attempt = JSON.parse(String(options.body));
        return Response.json([attempt]);
      }
      if (options.method === 'PATCH') {
        assert.equal(url.searchParams.get('attempt_id'), 'eq.' + attempt?.attempt_id);
        attempt = { ...attempt, ...JSON.parse(String(options.body)) };
        return new Response(null, { status: 204 });
      }
      return Response.json(attempt ? [attempt] : []);
    }
    if (url.pathname === '/v1/checkout/sessions/cs_test_A') return Response.json({
      client_reference_id: user, livemode: false, mode: 'subscription', status: 'open',
      currency: 'usd', client_secret: 'cs_test_A_secret_example',
    });
    throw new Error('Unexpected request: ' + url.pathname);
  });
  const newService = () => hostedBilling(env, stripeBillingState(env, null));
  const first = await newService().start(user, 'usd');
  assert.ok(first.attemptId);
  assert.deepEqual(await newService().start(user, 'usd'), first);
  assert.ok((await newService().start(user, 'eur')).error);
  await newService().remember(user, first.attemptId, 'cs_test_A');
  assert.deepEqual(await newService().start(user, 'usd'), { clientSecret: 'cs_test_A_secret_example' });
  assert.ok((await newService().start(user, 'eur')).error);
});
