import { useAnalyticsExposure } from '../../hooks/useAnalyticsExposure';
import { track } from '../../lib/analytics';
import { brainfmUrl, type Placement } from '../../lib/brainfm';
import { useAccountUI } from '../../store/accountUIStore';
import { useAuthStore } from '../../store/authStore';
import { useFlightStore } from '../../store/flightStore';

export default function BrainfmLink({ placement }: { placement: Placement }) {
  const ticket = placement === 'boarding_pass';
  const active = useFlightStore(s => s.phase === (ticket ? 'boarding' : 'landing'));
  const modal = useAccountUI(s => s.isOpen);
  const signedIn = useAuthStore(s => Boolean(s.user));
  const props = { placement, design: 'minimal', signed_in: signedIn };
  const exposure = useAnalyticsExposure('brainfm_impression', props, placement, active && !modal, 1000);
  if (!active) return null;

  return (
    <aside ref={exposure} className={ticket
      ? 'relative z-10 border-t border-gold/10 px-6 py-1 cursor-default'
      : 'mt-3 w-fit'}>
      <a href={brainfmUrl} target="_blank" rel="sponsored noopener noreferrer"
        onClick={() => track('brainfm_clicked', props)}
        onAuxClick={event => { if (event.button === 1) track('brainfm_clicked', props); }}
        className="flex min-h-11 items-center gap-3 rounded-sm text-sm text-muted-white hover:text-gold focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold">
        <svg aria-hidden="true" className="shrink-0 text-gold" width="17" height="17"
          viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round">
          <path d="M3 16v-4a9 9 0 0 1 18 0v4" />
          <rect x="3" y="12" width="5" height="9" rx="2" />
          <rect x="16" y="12" width="5" height="9" rx="2" />
        </svg>
        <span>
          <span>
            {ticket ? 'In-flight audio' : 'Focus music for your flight'}
            <span className="text-gold"> · Brain.fm ↗</span>
          </span>
          <span className="block text-xs leading-5 text-muted-white/75">Partner link · We may earn a commission.</span>
          <span className="sr-only">Opens in a new tab</span>
        </span>
      </a>
    </aside>
  );
}
