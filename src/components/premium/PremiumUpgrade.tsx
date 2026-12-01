import type { StripeEmbeddedCheckout } from '@stripe/stripe-js';
import { supabase } from '../../lib/supabase';
import { useEffect, useRef, useState } from 'react';
import { useAuthStore } from '../../store/authStore';

export const premiumFeatures = {
  live: { label: 'Shared live flights', description: 'Board a real aircraft together and follow its position on a synchronized focus flight.' },
  replay: { label: 'Recorded routes', description: 'Replay a past flight’s track during your focus session.' },
  map: { label: 'Route map', description: 'See which airports are within your focus-time range and choose a destination on the map.' },
  passport: { label: 'Passport map and activity', description: 'Explore your focus records and download a passport with your logged routes.' },
  seat: { label: 'Seat selection', description: 'Choose a seat from the cabin layout before boarding.' },
  sound: { label: 'Engine hum', description: 'Turn on steady cabin audio while you focus.' },
} as const;

export type PremiumFeature = keyof typeof premiumFeatures;

export function PremiumMark() {
  return <span className="inline-flex shrink-0 items-center gap-1 rounded border border-gold/30 bg-gold/10 px-1.5 py-0.5 font-mono text-[0.6rem] font-semibold uppercase tracking-wider text-gold"><span aria-hidden="true">✦</span> Premium</span>;
}

function testCheckoutUrl() {
  const configured = import.meta.env.VITE_PREMIUM_PREVIEW_CHECKOUT_URL;
  try {
    const url = new URL(configured);
    return url.origin === 'https://buy.stripe.com' && url.pathname.startsWith('/test_') ? url.href : null;
  } catch {
    return null;
  }
}

export default function PremiumUpgrade({ feature, close }: { feature: PremiumFeature; close: () => void }) {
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
    return () => {
      element.close();
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus({ preventScroll: true });
    };
  }, []);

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
          if (controller.signal.aborted) return;
          setCheckoutState('complete');
          if (billing?.live) window.dispatchEvent(new Event('focusflight-billing-updated'));
        },
      });
      if (controller.signal.aborted || !mount.current) {
        checkout.destroy();
        return;
      }
      widget.current = checkout;
      checkout.mount(mount.current);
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
        <p className="mt-3 text-sm leading-relaxed"><strong>{selected.label}</strong> is a Premium feature. {selected.description}</p>
        <ul className="mt-5 space-y-2 border-y border-gold/15 py-4 text-sm">
          {(['live', 'replay', 'map', 'passport', 'seat', 'sound'] as const).map(item =>
            <li key={item} className="flex items-center gap-2"><span aria-hidden="true" className="text-gold">✦</span>{premiumFeatures[item].label}</li>
          )}
        </ul>
        {embedded ? <div className="mt-5 space-y-3">
          <p className="text-sm text-muted-white/70">{billing?.live ? 'Paid monthly subscription · Billed by Stripe' : 'Stripe test mode. No real payments are collected.'}</p>
          {user ? <>
            {checkoutState === 'idle' && <div className="flex flex-wrap items-center gap-3">
              <label className="text-sm">Billing currency <select className="rounded bg-navy p-2" value={currency} onChange={event => setCurrency(event.target.value === 'eur' ? 'eur' : 'usd')}>
                <option value="usd">USD</option><option value="eur">EUR</option>
              </select></label>
              <button type="button" onClick={() => void startCheckout()} className="rounded-lg bg-gold px-4 py-2.5 text-sm font-semibold text-navy">{billing?.live ? 'Continue to checkout' : 'Continue to test checkout'}</button>
            </div>}
            {checkoutState === 'loading' && <p role="status" className="text-sm">Loading Stripe Checkout…</p>}
            {checkoutState === 'complete' && <p role="status" className="text-sm text-gold">{billing?.live ? 'Checkout complete. Checking your Premium access…' : 'Test checkout complete. Your account still has its original access.'}</p>}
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
