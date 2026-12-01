import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { stripeBillingState, verifyStripeEvent } from '../scripts/stripeBillingState';

test('a paid live subscription unlocks only its account and survives a server restart', async t => {
  const folder = await mkdtemp(join(tmpdir(), 'focusflight-stripe-test-'));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const registry = join(folder, 'registry');
  const env = {
    STRIPE_PREVIEW_MODE: 'live',
    VITE_STRIPE_LIVE_PUBLISHABLE_KEY: 'pk_live_fixture', STRIPE_LIVE_SECRET_KEY: 'rk_live_fixture',
    STRIPE_LIVE_PRICE_USD: 'price_usd', STRIPE_LIVE_PRICE_EUR: 'price_eur',
  };
  let status = 'active';
  t.mock.method(globalThis, 'fetch', async () => Response.json({
    id: 'cs_live_fixture', livemode: true, mode: 'subscription', client_reference_id: 'buyer',
    status: 'complete', payment_status: 'paid',
    subscription: {
      status, livemode: true, metadata: { focusflight_user_id: 'buyer' },
      items: { data: [{ price: { id: 'price_usd' } }] },
    },
  }));
  const first = stripeBillingState(env, registry);
  assert.equal(await first.hasPremium('buyer'), false);
  first.remember('buyer', 'cs_live_fixture');
  const reopened = stripeBillingState(env, registry);
  assert.equal(await reopened.hasPremium('buyer'), true);
  assert.equal(await reopened.hasPremium('another-account'), false);
  status = 'canceled';
  reopened.invalidate();
  assert.equal(await reopened.hasPremium('buyer'), false);
  assert.equal(await stripeBillingState({ ...env, STRIPE_PREVIEW_MODE: 'test' }, registry).hasPremium('buyer'), false);
});

test('webhook verification accepts only a recent signature over the exact body', () => {
  const secret = 'whsec_fixture';
  const raw = Buffer.from('{"type":"customer.subscription.deleted"}');
  const timestamp = Math.floor(Date.now() / 1000);
  const signer = (time: number) => `t=${time},v1=${createHmac('sha256', secret).update(`${time}.`).update(raw).digest('hex')}`;
  assert.equal(verifyStripeEvent(raw, signer(timestamp), secret), true);
  assert.equal(verifyStripeEvent(Buffer.concat([raw, Buffer.from(' ')]), signer(timestamp), secret), false);
  assert.equal(verifyStripeEvent(raw, signer(timestamp - 301), secret), false);
});
