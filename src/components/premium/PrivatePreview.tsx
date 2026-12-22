import { hostedPremium } from '../../lib/privatePreview';
import type { PremiumEntry } from '../../lib/premiumAnalytics';
import type { PremiumDepartureRow } from './PremiumBoardRows';
import { createContext, lazy, Suspense, useContext, useEffect, useState, type ReactNode } from 'react';
import { privatePreviewEmail } from '../../lib/privatePreview';
import { supabase } from '../../lib/supabase';
import type { BoardFlight } from '../../utils/departureBoard';
import { useAuthStore } from '../../store/authStore';
import { readRoomLink } from './aviationClient';

const PreviewContext = createContext<string | null>(null);
const SubscriberContext = createContext(false);
const UpgradeContext = createContext<((entry: PremiumEntry) => void) | null>(null);
const UpgradeDialog = (import.meta.env.DEV || import.meta.env.VITE_PREMIUM_HOSTED === 'true') ? lazy(() => import('./PremiumUpgrade')) : null;
export const usePremiumSubscriber = () => useContext(SubscriberContext);
export const usePremiumUpgrade = () => useContext(UpgradeContext);
export const usePreviewOwner = () => useContext(PreviewContext);

export function PrivatePreview({ children }: { children: ReactNode }) {
  const user = useAuthStore(state => state.user);
  const ready = useAuthStore(state => state.ready);
  const [offer, setOffer] = useState<PremiumEntry | null>(null);
  const [access, setAccess] = useState<{ account: NonNullable<typeof user>; eligible: boolean; premium: boolean; subscriber?: boolean }>();
  const [publicOffers, setPublicOffers] = useState(false);

  useEffect(() => {
    if (import.meta.env.VITE_PREMIUM_HOSTED !== 'true') return;
    const controller = new AbortController();
    void fetch('/__preview/checkout/config', { signal: controller.signal })
      .then(response => response.ok ? response.json() : null)
      .then(config => { if (!controller.signal.aborted) setPublicOffers(config?.publicOffers === true); })
      .catch(() => undefined);
    return () => controller.abort();
  }, []);

  useEffect(() => {
    if ((!privatePreviewEmail && !hostedPremium) || !supabase || !user) return;
    const client = supabase;
    const accountUser = user;
    const controller = new AbortController();
    let checking = false;
    async function verify() {
      if (checking || controller.signal.aborted) return;
      checking = true;
      try {
        let premium = false;
        if (!hostedPremium && accountUser.email?.toLowerCase() === privatePreviewEmail && import.meta.env.VITE_PRIVATE_PREVIEW_OWNER_ACCESS !== 'false') {
          const { data, error } = await client.auth.getUser();
          const account = data.user;
          premium = !error && account?.id === accountUser.id && !!account.email_confirmed_at && account.app_metadata.provider === 'google';
        } else {
          const { data } = await client.auth.getSession();
          if (!data.session || data.session.user.id !== accountUser.id || controller.signal.aborted) return;
          const response = await fetch('/__preview/checkout/access', {
            headers: { Authorization: `Bearer ${data.session.access_token}` }, signal: controller.signal,
          });
          const result = response.ok ? await response.json() : null;
          if (hostedPremium) {
            if (!controller.signal.aborted) setAccess({
              account: accountUser, eligible: result?.eligible === true, premium: result?.premium === true,
              subscriber: result?.subscriber === true,
            });
            return;
          }
          premium = result?.premium === true;
        }
        if (!controller.signal.aborted) setAccess({ account: accountUser, premium, eligible: true });
      } catch {
        if (!controller.signal.aborted) setAccess(undefined);
      } finally {
        checking = false;
      }
    }
    void verify();
    const interval = window.setInterval(() => { if (!document.hidden) void verify(); }, 15000);
    const refresh = () => { void verify(); };
    window.addEventListener('focus', refresh);
    window.addEventListener('focusflight-billing-updated', refresh);
    return () => {
      controller.abort();
      window.clearInterval(interval);
      window.removeEventListener('focus', refresh);
      window.removeEventListener('focusflight-billing-updated', refresh);
    };
  }, [user]);

  const accountAccess = access && access.account === user ? access : undefined;
  const owner = user && accountAccess?.premium ? user.id : null;
  const canUpgrade = ready && !owner && (hostedPremium ? publicOffers || accountAccess?.eligible : !!privatePreviewEmail);
  return <PreviewContext.Provider value={owner}>
    <SubscriberContext.Provider value={accountAccess?.subscriber === true}>
    <UpgradeContext.Provider value={canUpgrade ? setOffer : null}>
      {children}
      {UpgradeDialog && canUpgrade && offer && <Suspense fallback={null}>
        <UpgradeDialog {...offer} close={() => setOffer(null)} />
      </Suspense>}
    </UpgradeContext.Provider>
    </SubscriberContext.Provider>
  </PreviewContext.Provider>;
}

const BoardRows = (import.meta.env.DEV || import.meta.env.VITE_PREMIUM_HOSTED === 'true') ? lazy(() => import('./PremiumBoardRows')) : null;
const Passport = (import.meta.env.DEV || import.meta.env.VITE_PREMIUM_HOSTED === 'true') ? lazy(() => import('./PassportActivity')) : null;
const RouteMap = (import.meta.env.DEV || import.meta.env.VITE_PREMIUM_HOSTED === 'true') ? lazy(() => import('./RouteMap')) : null;
const SharedFlightRoom = (import.meta.env.DEV || import.meta.env.VITE_PREMIUM_HOSTED === 'true') ? lazy(() => import('./SharedFlightRoom')) : null;
const Cabin = (import.meta.env.DEV || import.meta.env.VITE_PREMIUM_HOSTED === 'true') ? lazy(() => import('./Cabin')) : null;
const SeatPicker = (import.meta.env.DEV || import.meta.env.VITE_PREMIUM_HOSTED === 'true') ? lazy(() => import('./SeatPicker')) : null;

type PreviewFeatureProps = { feature: 'passport' | 'cabin' | 'seat' }
  | { feature: 'board-rows'; airport?: string; min?: number; max?: number; renderRow: (row: PremiumDepartureRow) => ReactNode }
  | { feature: 'map'; flights: BoardFlight[] };

export function PreviewFeature(props: PreviewFeatureProps) {
  const owner = usePreviewOwner();
  if (!owner) return null;
  if (props.feature === 'board-rows') {
    return BoardRows && <Suspense fallback={null}><BoardRows key={`${owner}:${props.airport ?? 'worldwide'}`} airport={props.airport} min={props.min} max={props.max} renderRow={props.renderRow} /></Suspense>;
  }
  if (props.feature === 'map') {
    return RouteMap && <Suspense fallback={null}><RouteMap key={owner} flights={props.flights} /></Suspense>;
  }
  const Component = { passport: Passport, cabin: Cabin, seat: SeatPicker }[props.feature];
  return Component && <Suspense fallback={null}><Component key={owner} owner={owner} /></Suspense>;
}

export function SharedFlightPreview() {
  const userId = useAuthStore(state => state.user?.id);
  const owner = usePreviewOwner();
  const enabled = hostedPremium || !!privatePreviewEmail;
  const [roomId, setRoomId] = useState(() => enabled ? readRoomLink() : null);
  useEffect(() => {
    if (!enabled) return;
    const update = () => setRoomId(readRoomLink());
    window.addEventListener('focusflight-preview-room', update);
    return () => window.removeEventListener('focusflight-preview-room', update);
  }, [enabled]);

  return SharedFlightRoom && enabled && (!hostedPremium || owner) && roomId && <Suspense fallback={null}><SharedFlightRoom key={userId} /></Suspense>;
}
