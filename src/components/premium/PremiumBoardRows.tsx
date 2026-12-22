import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { findAirportByIata } from '../../data/airports';
import type { Airport } from '../../data/airports';
import type { BoardFlight } from '../../utils/departureBoard';
import type { SharedFlight } from '../../types/sharedFlight';
import { aviationRequest, setRoomLink } from './aviationClient';
import { boardRecordedDeparture, fetchAviation, validDeparture, type RecordedDeparture } from './PremiumRoutes';

export type PremiumDepartureRow = {
  id: string;
  departure: Airport;
  flight: BoardFlight;
  accent: string;
  tint: string;
  symbol: ReactNode;
  descriptionId: string;
  status: string;
  action: string;
  disabled: boolean;
  select: () => void;
};

function FlightSymbol({ live, tooltip }: { live: boolean; tooltip: string }) {
  return (
    <span className="flight-symbol relative inline-flex shrink-0">
      <span aria-hidden="true" className="inline-block text-sm leading-none" style={{ color: live ? '#a7f3d0' : '#ffc08a' }}>{live ? '◉' : '✦'}</span>
      <span id={tooltip} role="tooltip" className="flight-symbol-tooltip pointer-events-none absolute bottom-full right-0 z-20 mb-2 w-36 whitespace-normal break-words rounded-lg sm:w-56 border border-gold/25 bg-midnight p-3 text-left font-sans text-xs font-normal leading-relaxed tracking-normal text-muted-white opacity-0 shadow-xl transition-opacity">
        <strong className="mb-1 block text-gold">Premium · {live ? 'Shared live' : 'Recorded route'}</strong>
        {live ? 'Join before boarding closes. Everyone shares a focus countdown while the map follows the aircraft as positions arrive. The featured pick rotates every 15 minutes.' : 'Fly the route of a past departure. The tracker plays back its recorded positions during your focus session.'}
      </span>
    </span>
  );
}

export default function PremiumBoardRows({ airport, min = 0, max = Infinity, renderRow }: {
  airport?: string;
  min?: number;
  max?: number;
  renderRow: (row: PremiumDepartureRow) => ReactNode;
}) {
  const symbolId = useId();
  const [live, setLive] = useState<SharedFlight | null>(null);
  const [recorded, setRecorded] = useState<RecordedDeparture[]>([]);
  const [busy, setBusy] = useState<number>();
  const [error, setError] = useState('');
  const boarding = useRef<AbortController>();
  const [now, setNow] = useState(Date.now);
  const offset = useRef(0);

  useEffect(() => {
    const abort = new AbortController();
    let loading = false;
    async function refresh() {
      if (document.hidden || abort.signal.aborted || loading) return;
      loading = true;
      try {
        const result = await aviationRequest<{ flight: SharedFlight | null; serverNow: number }>('featured', { signal: abort.signal });
        if (!abort.signal.aborted) {
          offset.current = result.serverNow - Date.now();
          setNow(result.serverNow);
          setLive(result.flight);
        }
      } catch { /* Regular departures remain available. */ }
      finally { loading = false; }
    }
    void refresh();
    const poll = window.setInterval(refresh, 15000);
    const clock = window.setInterval(() => setNow(Date.now() + offset.current), 1000);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      abort.abort();
      boarding.current?.abort();
      window.clearInterval(poll);
      window.clearInterval(clock);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, []);

  useEffect(() => {
    setRecorded([]);
    if (!airport) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      void fetchAviation(`flights/airport/${airport}`, controller.signal).then(body => {
        if (!controller.signal.aborted && Array.isArray(body.flights)) {
          const seen = new Set<string>();
          const flights = body.flights.filter(validDeparture).filter((flight: RecordedDeparture) => {
            const to = flight.to.iata;
            if (flight.from.iata !== airport || to === airport || seen.has(to) || !findAirportByIata(to) ||
                flight.duration_min < 5 || flight.duration_min > 720) return false;
            seen.add(to);
            return true;
          });
          setRecorded(flights);
        }
      }).catch(() => undefined);
    }, 3200);
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [airport]);

  const choices = recorded.filter(flight => flight.duration_min >= min && flight.duration_min < max).slice(0, 2);
  const featured = live && live.startsAt > now ? live : null;

  async function replay(flight: RecordedDeparture) {
    if (boarding.current) return;
    const controller = new AbortController();
    boarding.current = controller;
    setError('');
    setBusy(flight.from.time);
    try {
      await boardRecordedDeparture(flight, Math.round(flight.duration_min), controller.signal, 'departures_board');
    } catch (cause) {
      if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : 'Recorded flight unavailable.');
    } finally {
      boarding.current = undefined;
      if (!controller.signal.aborted) setBusy(undefined);
    }
  }

  if (!choices.length && !featured) return null;
  const entries: PremiumDepartureRow[] = [];

  function addRow(id: string, from: string, to: string, callsign: string, aircraft: string, durationMinutes: number,
    live: boolean, status: string, disabled: boolean, select: () => void) {
    const departure = findAirportByIata(from);
    const destination = findAirportByIata(to);
    if (!departure || !destination) return;
    const descriptionId = `${symbolId}-${id}`;
    entries.push({
      id, departure,
      flight: { destination, flightNumber: callsign, aircraft, durationMinutes, distanceKm: 0,
        airline: live ? `Shared live · ${from}` : 'Recorded flight', airlineCode: '', isReal: true },
      accent: live ? '#a7f3d0' : '#ffc08a',
      tint: live ? 'rgba(110,231,183,.045)' : 'rgba(255,192,138,.055)',
      symbol: <FlightSymbol live={live} tooltip={descriptionId} />,
      descriptionId, status, action: disabled ? 'LOADING' : live ? 'JOIN' : 'REPLAY', disabled, select,
    });
  }
  for (const flight of choices) {
    addRow(flight.to.iata, flight.from.iata, flight.to.iata, flight.callsign.trim(), flight.t ?? '',
      Math.round(flight.duration_min), false, 'REPLAY', busy !== undefined, () => { void replay(flight); });
  }
  if (featured) {
    addRow(featured.id, featured.departure, featured.destination, featured.callsign, featured.aircraft ?? '',
      featured.durationMinutes, true, `IN ${Math.ceil((featured.startsAt - now) / 60_000)} MIN`, false, () => setRoomLink(featured.id));
  }

  return <div aria-label="Premium departures" className="border-t border-gold/10">
    {entries.map(entry => <div key={entry.id}>{renderRow(entry)}</div>)}
    {error && <p className="px-4 py-2 text-sm text-gold" role="alert">{error}</p>}
  </div>;
}
