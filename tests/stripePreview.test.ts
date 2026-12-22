import assert from 'node:assert/strict';
import { test } from 'node:test';
import { stripePreview } from '../scripts/stripePreview';

test('checkout requires sandbox keys and verifies price, identity, and embedded session parameters', async t => {
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async (input: string | URL, init?: RequestInit) => {
    calls++;
    const url = new URL(input);
    if (url.hostname === 'auth.example') return Response.json({ id: 'verified-account', email_confirmed_at: 'now', app_metadata: { provider: 'google' } });
    if (url.pathname === '/v1/prices/price_eur') return Response.json({
      active: true, livemode: false, unit_amount: 199, currency: 'usd', tax_behavior: 'inclusive',
      currency_options: { eur: { unit_amount: 199, tax_behavior: 'inclusive' } },
      recurring: { interval: 'month', interval_count: 1, usage_type: 'licensed' },
    });
    assert.equal(url.pathname, '/v1/checkout/sessions');
    const body = init?.body as URLSearchParams;
    assert.equal(body.get('ui_mode'), 'embedded_page');
    assert.equal(body.get('mode'), 'subscription');
    assert.equal(body.has('allowed_payment_method_types[0]'), false);
    assert.equal(body.has('payment_method_types[0]'), false);
    assert.equal(body.get('currency'), 'eur');
    assert.equal(body.get('client_reference_id'), 'verified-account');
    assert.equal(body.get('line_items[0][price]'), 'price_eur');
    return Response.json({ livemode: false, currency: 'eur', amount_total: 199, client_secret: 'cs_test_fixture' });
  });
  const env = {
    VITE_PRIVATE_PREVIEW_EMAIL: 'owner@example.com', VITE_SUPABASE_URL: 'https://auth.example',
    VITE_SUPABASE_PUBLISHABLE_KEY: 'fixture', VITE_STRIPE_TEST_PUBLISHABLE_KEY: 'pk_test_fixture',
    STRIPE_TEST_SECRET_KEY: 'sk_test_fixture', STRIPE_TEST_PRICE_EUR: 'price_eur', STRIPE_TEST_PRICE_USD: 'price_usd',
  };
  let handler!: (req: unknown, res: unknown) => Promise<void>;
  const setup = (config: typeof env) => (stripePreview(config).configureServer as Function)({
    middlewares: { use(_prefix: string, fn: typeof handler) { handler = fn; } },
  });
  async function request(bearer?: string) {
    let status = 0;
    let body: object = {};
    await handler({ url: '/eur', method: 'POST', headers: { authorization: bearer } }, {
      writeHead(code: number) { status = code; },
      end(text: string) { body = JSON.parse(text); },
    });
    return { status, body };
  }
  setup({ ...env, STRIPE_TEST_SECRET_KEY: 'sk_live_fixture' });
  assert.equal((await request('Bearer token')).status, 503);
  assert.equal(calls, 0);
  setup(env);
  assert.equal((await request()).status, 401);
  assert.deepEqual(await request('Bearer token'), { status: 200, body: { clientSecret: 'cs_test_fixture' } });
  assert.equal((await request('Bearer token')).status, 429);
});
