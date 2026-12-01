import type { PremiumFeature } from './PremiumUpgrade';
import type { PremiumDepartureRow } from './PremiumBoardRows';
import { createContext, lazy, Suspense, useContext, useEffect, useState, type ReactNode } from 'react';
import { privatePreviewEmail } from '../../lib/privatePreview';
import { supabase } from '../../lib/supabase';
import type { BoardFlight } from '../../utils/departureBoard';
import { useAuthStore } from '../../store/authStore';
import { readRoomLink } from './aviationClient';

const PreviewContext = createContext<string | null>(null);
const UpgradeContext = createContext<((feature: PremiumFeature) => void) | null>(null);
const UpgradeDialog = import.meta.env.DEV ? lazy(() => import('./PremiumUpgrade')) : null;
export const usePremiumUpgrade = () => useContext(UpgradeContext);
export const usePreviewOwner = () => useContext(PreviewContext);

export function PrivatePreview({ children }: { children: ReactNode }) {
  const user = useAuthStore(state => state.user);
  const ready = useAuthStore(state => state.ready);
  const [offer, setOffer] = useState<PremiumFeature | null>(null);
  const [verifiedUser, setVerifiedUser] = useState<typeof user>(null);

  useEffect(() => {
    if (!privatePreviewEmail || !supabase || !user) return;
    const client = supabase;
    const accountUser = user;
    const controller = new AbortController();
    let checking = false;
    async function verify() {
      if (checking || controller.signal.aborted) return;
      checking = true;
      try {
        let premium = false;
        if (accountUser.email?.toLowerCase() === privatePreviewEmail) {
          if (import.meta.env.VITE_PRIVATE_PREVIEW_OWNER_ACCESS !== 'false') {
            const { data, error } = await client.auth.getUser();
            const account = data.user;
            premium = !error && account?.id === accountUser.id && !!account.email_confirmed_at && account.app_metadata.provider === 'google';
          }
        } else {
          const { data } = await client.auth.getSession();
          if (!data.session || data.session.user.id !== accountUser.id || controller.signal.aborted) return;
          const response = await fetch('/__preview/checkout/access', {
            headers: { Authorization: `Bearer ${data.session.access_token}` }, signal: controller.signal,
          });
          premium = response.ok && (await response.json()).premium === true;
        }
        if (!controller.signal.aborted) setVerifiedUser(premium ? accountUser : null);
      } catch {
        if (!controller.signal.aborted) setVerifiedUser(null);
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

  const owner = user && verifiedUser === user ? user.id : null;
  return <PreviewContext.Provider value={owner}>
    <UpgradeContext.Provider value={privatePreviewEmail && ready && !owner ? setOffer : null}>
      {children}
      {UpgradeDialog && privatePreviewEmail && !owner && offer && <Suspense fallback={null}>
        <UpgradeDialog feature={offer} close={() => setOffer(null)} />
      </Suspense>}
    </UpgradeContext.Provider>
  </PreviewContext.Provider>;
}

const BoardRows = import.meta.env.DEV ? lazy(() => import('./PremiumBoardRows')) : null;
const Passport = import.meta.env.DEV ? lazy(() => import('./PassportActivity')) : null;
const RouteMap = import.meta.env.DEV ? lazy(() => import('./RouteMap')) : null;
const SharedFlightRoom = import.meta.env.DEV ? lazy(() => import('./SharedFlightRoom')) : null;
const Cabin = import.meta.env.DEV ? lazy(() => import('./Cabin')) : null;
const SeatPicker = import.meta.env.DEV ? lazy(() => import('./SeatPicker')) : null;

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
  const [roomId, setRoomId] = useState(() => privatePreviewEmail ? readRoomLink() : null);
  useEffect(() => {
    if (!privatePreviewEmail) return;
    const update = () => setRoomId(readRoomLink());
    window.addEventListener('focusflight-preview-room', update);
    return () => window.removeEventListener('focusflight-preview-room', update);
  }, []);

  return SharedFlightRoom && privatePreviewEmail && roomId && <Suspense fallback={null}><SharedFlightRoom key={userId} /></Suspense>;
}
