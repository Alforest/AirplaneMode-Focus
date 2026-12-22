import { trackPremium } from '../../lib/premiumAnalytics';
import { PremiumMark } from './PremiumFeatures';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useHistoryStore } from '../../store/historyStore';
import { useProfileStore } from '../../store/profileStore';
import type { CompletedFlight } from '../../types/history';
import { personalTime } from '../../utils/personalStats';
import { drawPassport, passportSize } from './drawPassport';
import { passportHighlights, passportStats } from './passportStats';

const emptyFlights: CompletedFlight[] = [];

export default function PassportActivity({ owner }: { owner: string }) {
  const flights = useHistoryStore(state => state.owner === owner ? state.flights : emptyFlights);
  const nickname = useProfileStore(state => state.profile?.nickname);
  const stats = useMemo(() => passportStats(flights), [flights]);
  const opened = useRef(false);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [downloadFailed, setDownloadFailed] = useState(false);
  const maxWeek = Math.max(1, ...stats.weeks.map(week => week.minutes));

  useEffect(() => {
    if (opened.current) return;
    opened.current = true;
    trackPremium('premium_feature_used', { feature: 'passport', surface: 'passport' });
  }, []);

  useEffect(() => {
    if (canvas.current && flights.length) drawPassport(canvas.current, flights, stats, nickname);
  }, [flights, stats, nickname]);

  function download() {
    setDownloadFailed(false);
    canvas.current?.toBlob(blob => {
      if (!blob) {
        setDownloadFailed(true);
        return;
      }
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = 'focusflight-passport.png';
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    }, 'image/png');
  }

  return (
    <section aria-labelledby="passport-activity-title" className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2"><h3 id="passport-activity-title" className="font-serif text-2xl text-gold">Flight activity</h3><PremiumMark /></div>
        {flights.length > 0 && <button type="button" onClick={download}
          className="rounded-lg border border-gold/30 bg-gold/10 px-3 py-2 text-sm font-medium text-gold hover:bg-gold/20 focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold">
          Download passport PNG
        </button>}
      </div>
      {downloadFailed && <p role="alert" className="text-sm text-gold">The image couldn’t be downloaded. Try again.</p>}
      {flights.length === 0 ? <p className="rounded-xl border border-gold/15 bg-navy/50 p-4 text-sm text-muted-white/70">Log your first flight to start filling in your route map and passport stats.</p> : <>
        <canvas ref={canvas} width={passportSize.width} height={passportSize.height}
          role="img" aria-label={`World map of your logged routes. ${stats.flightCount} flights, ${personalTime(stats.totalMinutes)} focused, ${stats.distanceKm.toLocaleString()} kilometers, and ${stats.airports} airports.`}
          className="block h-auto w-full rounded-2xl border border-gold/15" />
        <div className="grid gap-4 sm:grid-cols-2">
          <section aria-label="Flights by weekday" className="min-w-0 rounded-xl border border-gold/15 bg-navy/50 p-3">
            <h4 className="mb-3 text-sm font-semibold">Flights by weekday</h4>
            <dl className="grid grid-cols-7 gap-0.5 text-center">
              {stats.days.map(day => <div key={day.label} className="rounded-md bg-midnight px-0.5 py-2">
                <dt className="text-[0.65rem] text-muted-white/70">{day.label}</dt>
                <dd className="mt-1 font-mono text-sm text-gold">{day.count}</dd>
              </div>)}
            </dl>
          </section>
          <section aria-label="Focus in the last eight weeks" className="min-w-0 rounded-xl border border-gold/15 bg-navy/50 p-3">
            <h4 className="mb-3 text-sm font-semibold">Focus minutes over eight weeks</h4>
            <div className="grid grid-cols-8 items-end gap-1">
              {stats.weeks.map(week => <div key={week.start.toISOString()} className="flex min-w-0 flex-col items-center gap-1 text-[0.6rem]"
                title={`Week of ${week.start.toLocaleDateString()}: ${week.minutes} min`}>
                <span className="max-w-full truncate">{week.minutes}</span>
                <div aria-hidden="true" className="w-full rounded-t bg-gold/70" style={{ height: 2 + 52 * week.minutes / maxWeek }} />
                <time dateTime={week.start.toISOString()} className="max-w-full truncate text-muted-white/60">{week.start.toLocaleDateString(undefined, { month: 'numeric', day: 'numeric' })}</time>
              </div>)}
            </div>
          </section>
        </div>
        <details className="rounded-xl border border-gold/15 bg-navy/50 p-3">
          <summary className="cursor-pointer text-sm font-medium text-gold">All-time records</summary>
          <dl className="mt-3 grid grid-cols-2 gap-3 text-sm sm:grid-cols-3">
            {[...passportHighlights(stats), ['Current streak', `${stats.streak} ${stats.streak === 1 ? 'day' : 'days'}`], ['This week', personalTime(stats.weekMinutes)], ['Countries and territories', String(stats.countries)]]
              .map(([label, value]) => <div key={label}><dt className="text-xs text-muted-white/65">{label}</dt><dd className="mt-1 break-words font-mono text-gold">{value}</dd></div>)}
          </dl>
        </details>
      </>}
    </section>
  );
}
