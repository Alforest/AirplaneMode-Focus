import { usePreviewOwner } from '../premium/PrivatePreview';
import { useAuthStore } from '../../store/authStore';
import { useProfileStore } from '../../store/profileStore';
import { useAccountUI } from '../../store/accountUIStore';
import { supabase } from '../../lib/supabase';

export default function AccountButton({ source = 'homepage_header' }: { source?: 'homepage_header' | 'departures_header' }) {
  const premium = usePreviewOwner();
  const user = useAuthStore(state => state.user);
  const nickname = useProfileStore(state => state.profile?.nickname);
  const open = useAccountUI(state => state.open);
  const label = user ? nickname ?? 'Account' : supabase ? 'Sign in' : 'Flight log';
  return <button type="button" onClick={() => open(source)} aria-label={user ? (import.meta.env.DEV || import.meta.env.VITE_PREMIUM_HOSTED === 'true') && premium ? 'Open your premium account' : 'Open your account' : 'Open your traveler passport'} aria-haspopup="dialog"
    className="flex min-h-[44px] items-center gap-2 rounded-full border border-gold/20 bg-gold/5 px-3 py-1.5 text-gold/90 transition-colors hover:border-gold/50 hover:bg-gold/10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold">
    <span aria-hidden="true" className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-gold/15 font-mono text-xs">{user ? (nickname?.[0] ?? '✈').toUpperCase() : '✈'}</span>
    <span className="max-w-[72px] truncate font-mono text-xs sm:max-w-[160px]">{label}</span>
    {(import.meta.env.DEV || import.meta.env.VITE_PREMIUM_HOSTED === 'true') && premium && <span aria-hidden="true" title="Premium account"
      className="grid h-5 w-5 shrink-0 place-items-center rounded-md border border-gold/30 bg-gold/10 text-xs leading-none text-gold">✦</span>}
  </button>;
}
