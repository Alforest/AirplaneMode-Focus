import { lazy, Suspense, useCallback, useEffect, useState } from 'react';
import { supabase } from '../../lib/supabase';
import { useAuthStore } from '../../store/authStore';

const Crew = import.meta.env.DEV ? lazy(() => import('./PrivateCrew')) : null;
export default function PrivateCrewPreview() {
  const user = useAuthStore(state => state.user);
  const [verifiedUser, setVerifiedUser] = useState<typeof user>(null);
  const revokeAccess = useCallback(() => setVerifiedUser(null), []);

  useEffect(() => {
    if (!user || !Crew || !supabase) return;
    let cancelled = false;
    void Promise.resolve(supabase.rpc('preview_crew_access')).then(({ data, error }) => {
      if (!cancelled && !error && (data?.role === 'owner' || data?.role === 'tester')) {
        setVerifiedUser(user);
      }
    }).catch(() => undefined);
    return () => { cancelled = true; };
  }, [user]);

  if (!Crew || !user || verifiedUser !== user) return null;
  return <Suspense fallback={null}><Crew key={user.id} onAccessRevoked={revokeAccess} /></Suspense>;
}
