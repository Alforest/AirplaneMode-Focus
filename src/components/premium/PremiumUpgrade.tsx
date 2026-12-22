import { PremiumMark, premiumFeatures, type PremiumFeature } from './PremiumFeatures';
import { hostedPremium } from '../../lib/privatePreview';
import { trackPremium, type PremiumEntry } from '../../lib/premiumAnalytics';
import type { StripeEmbeddedCheckout } from '@stripe/stripe-js';
import { supabase } from '../../lib/supabase';
import { useEffect, useRef, useState } from 'react';
import { useAuthStore } from '../../store/authStore';

function testCheckoutUrl() {
  if (hostedPremium) return null;
  const configured = import.meta.env.VITE_PREMIUM_PREVIEW_CHECKOUT_URL;
  try {
    const url = new URL(configured);
    return url.origin === 'https://buy.stripe.com' && url.pathname.startsWith('/test_') ? url.href : null;
  } catch {
    return null;
  }
}

export default function PremiumUpgrade({ feature, surface, close }: PremiumEntry & { close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const user = useAuthStore(state => state.user);
  const busy = useAuthStore(state => state.busy);
  const error = useAuthStore(state => state.error);
  const signIn = useAuthStore(state => state.signIn);
  const selected = premiumFeatures[feature];
  const [billing, setBilling] = useState<{ live: boolean; publishable: string | null }>();
  const key = billing?.publishable;
  const embedded = !!key && key.startsWith(billing?.live ? 'pk_live_' : 'pk_test_');
  const mount = useRef<HTMLDivElement>(null);
  const widget = useRef<StripeEmbeddedCheckout | null>(null);
  const request = useRef<AbortController | null>(null);
  const [currency, setCurrency] = useState<'usd' | 'eur'>('usd');
  const [checkoutState, setCheckoutState] = useState<'idle' | 'loading' | 'mounted' | 'complete'>('idle');
  const offerTracked = useRef(false);
  const [checkoutError, setCheckoutError] = useState('');
  const checkout = billing?.live ? null : testCheckoutUrl();

  useEffect(() => {
    const controller = new AbortController();
    void fetch('/__preview/checkout/config', { signal: controller.signal })
      .then(response => response.ok ? response.json() : undefined)
      .then(config => { if (config && !controller.signal.aborted) setBilling(config); })
      .catch(() => undefined);
    return () => controller.abort();
  }, []);

  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    const previous = document.activeElement;
    element.showModal();
    if (!offerTracked.current) {
      offerTracked.current = true;
      trackPremium('premium_offer_opened', { feature, surface });
    }
    return () => {
      element.close();
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus({ preventScroll: true });
    };
  }, [feature, surface]);

  useEffect(() => () => {
    request.current?.abort();
    widget.current?.destroy();
    widget.current = null;
  }, [user?.id]);

  async function startCheckout() {
    if (!embedded || !supabase || checkoutState !== 'idle' || request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setCheckoutState('loading');
    setCheckoutError('');
    const details = { feature, surface, currency, checkout_mode: billing?.live ? 'live' as const : 'test' as const };
    trackPremium('premium_checkout_started', details);
    let completed = false;
    try {
      const { data } = await supabase.auth.getSession();
      if (!data.session || controller.signal.aborted) return;
      const response = await fetch(`/__preview/checkout/${currency}`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${data.session.access_token}` },
        signal: controller.signal,
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error);
      const { loadStripe } = await import('@stripe/stripe-js/pure');
      const stripe = await loadStripe(key);
      if (controller.signal.aborted) return;
      if (!stripe) throw new Error('Stripe could not load.');
      const checkout = await stripe.createEmbeddedCheckoutPage({
        clientSecret: result.clientSecret,
        onComplete: () => {
          if (controller.signal.aborted || completed) return;
          completed = true;
          trackPremium('premium_checkout_completed', details);
          setCheckoutState('complete');
          if (billing?.live || hostedPremium) window.dispatchEvent(new Event('focusflight-billing-updated'));
        },
      });
      if (controller.signal.aborted || !mount.current) {
        checkout.destroy();
        return;
      }
      widget.current = checkout;
      checkout.mount(mount.current);
      trackPremium('premium_checkout_opened', details);
      setCheckoutState('mounted');
    } catch (cause) {
      if (!controller.signal.aborted) setCheckoutError(cause instanceof Error ? cause.message : 'Unable to start checkout.');
    } finally {
      if (request.current === controller) request.current = null;
      if (!controller.signal.aborted) setCheckoutState(state => state === 'loading' ? 'idle' : state);
    }
  }

  return (
    <dialog ref={dialog} aria-labelledby="premium-upgrade-title" onCancel={event => { event.preventDefault(); close(); }}
      onClick={event => { if (event.target === dialog.current) close(); }}
      className="m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-lg overflow-y-auto rounded-2xl border border-gold/25 bg-midnight p-0 text-muted-white shadow-2xl backdrop:bg-navy/85">
      <div className="p-5 sm:p-7">
        <div className="flex items-center justify-between">
          <PremiumMark />
          <button type="button" aria-label="Close upgrade offer" onClick={close} className="rounded-lg px-3 py-2 text-gold hover:bg-gold/10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold">✕</button>
        </div>
        <h2 id="premium-upgrade-title" className="mt-3 font-serif text-3xl text-gold">Upgrade to FocusFlight Premium</h2>
        <p className="mt-3 font-mono text-sm text-gold">$1.99 USD or €1.99 EUR per month <span className="text-muted-white/75">· tax included</span></p>
        <div className="mt-4 rounded-xl border border-gold/20 bg-gold/5 p-3">
          <h3 className="text-sm font-semibold text-gold">{selected.label}</h3>
          <p className="mt-1 text-sm leading-relaxed text-muted-white/85">{selected.description}</p>
        </div>
        <details className="mt-4 rounded-xl border border-gold/15">
          <summary className="cursor-pointer rounded-xl px-3 py-2.5 text-sm font-semibold text-muted-white hover:text-gold focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold">What’s included with Premium</summary>
          <ul className="divide-y divide-gold/10 border-t border-gold/10 px-3">
            {(Object.keys(premiumFeatures) as PremiumFeature[]).filter(item => item !== feature).map(item => (
              <li key={item} className="flex items-start gap-2 py-3">
                <span aria-hidden="true" className="text-gold">✦</span>
                <div>
                  <p className="text-sm font-semibold">{premiumFeatures[item].label}</p>
                  <p className="mt-0.5 text-sm leading-relaxed text-muted-white/75">{premiumFeatures[item].description}</p>
                </div>
              </li>
            ))}
          </ul>
        </details>
        {embedded ? <div className="mt-5 space-y-3">
          {hostedPremium && billing?.live && <p className="text-sm text-muted-white/70">
            Renews monthly until canceled. Manage or cancel from your FocusFlight account.
          </p>}
          <p className="text-sm text-muted-white/70">{billing?.live ? 'Paid monthly subscription · Billed by Stripe' : 'Stripe test mode. No real payments are collected.'}</p>
          {user ? <>
            {checkoutState === 'idle' && <div className="flex flex-wrap items-center gap-3">
              <label className="text-sm">Billing currency <select className="rounded bg-navy p-2" value={currency} onChange={event => setCurrency(event.target.value === 'eur' ? 'eur' : 'usd')}>
                <option value="usd">USD</option><option value="eur">EUR</option>
              </select></label>
              <button type="button" onClick={() => void startCheckout()} className="rounded-lg bg-gold px-4 py-2.5 text-sm font-semibold text-navy">{billing?.live ? 'Continue to checkout' : 'Continue to test checkout'}</button>
            </div>}
            {checkoutState === 'loading' && <p role="status" className="text-sm">Loading Stripe Checkout…</p>}
            {checkoutState === 'complete' && <p role="status" className="text-sm text-gold">{(billing?.live || hostedPremium) ? 'Checkout complete. Checking your Premium access…' : 'Test checkout complete. Your account still has its original access.'}</p>}
            {checkoutError && <p role="alert" className="text-sm text-gold">{checkoutError}</p>}
            <div ref={mount} className="overflow-hidden rounded-xl" />
          </> : <button type="button" disabled={busy} onClick={() => void signIn()} className="rounded-lg bg-gold px-4 py-2.5 text-sm font-semibold text-navy disabled:opacity-50">Sign in to continue</button>}
          {error && <p role="alert" className="text-sm text-gold">{error}</p>}
        </div> : checkout ? <div className="mt-5 space-y-2">
          <p className="text-sm text-muted-white/70">Test checkout uses simulated payments.</p>
          {user ? <a href={checkout} target="_blank" rel="noreferrer" className="inline-flex rounded-lg bg-gold px-4 py-2.5 text-sm font-semibold text-navy">Open test checkout</a>
            : <button type="button" disabled={busy} onClick={() => void signIn()} className="rounded-lg bg-gold px-4 py-2.5 text-sm font-semibold text-navy disabled:opacity-50">Sign in to continue</button>}
          {error && <p role="alert" className="text-sm text-gold">{error}</p>}
        </div> : <p className="mt-5 text-sm text-muted-white/70" role="status">Subscriptions aren’t open in this preview. No payment is collected.</p>}
      </div>
    </dialog>
  );
}
