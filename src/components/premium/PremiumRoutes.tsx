import { trackPremium } from '../../lib/premiumAnalytics';
import { useRef, useEffect, useState, type FormEvent } from 'react';
import { findAirportByIata } from '../../data/airports';
import { supabase } from '../../lib/supabase';
import { useFlightStore } from '../../store/flightStore';
import { makeRecordedReplay, replayRemainingDistances } from '../../utils/recordedReplay';

export type RecordedDeparture = {
  icao: string;
  callsign: string;
  t?: string;
  from: { iata: string; time: number };
  to: { iata: string; time: number };
  duration_min: number;
  day: string;
};

export function validDeparture(value: unknown): value is RecordedDeparture {
  const flight = value as RecordedDeparture | null;
  return !!flight && /^[0-9a-f]{6}$/i.test(flight.icao) &&
    typeof flight.callsign === 'string' && /^[A-Z0-9]{2,12}$/.test(flight.callsign.trim()) &&
    !!flight.from && !!flight.to && typeof flight.from.iata === 'string' && typeof flight.to.iata === 'string' &&
    Number.isFinite(flight.from.time) && flight.from.time > 0 && Number.isFinite(flight.to.time) && flight.to.time < 1e10 && flight.to.time > flight.from.time &&
    flight.to.time - flight.from.time < 86400 * 2 && Number.isFinite(flight.duration_min) &&
    /^\d{4}-\d{2}-\d{2}$/.test(flight.day);
}

export async function fetchAviation(path: string, signal: AbortSignal) {
  const { data } = await supabase!.auth.getSession();
  if (!data.session) throw new Error('Sign in to request a premium route.');
  const request = async () => {
    const response = await fetch(`/__preview/aviation/${path}`, {
      headers: { Authorization: `Bearer ${data.session.access_token}` },
      signal,
    });
    return { response, body: await response.json() };
  };
  let result = await request();
  if (result.response.status === 429 && result.body.error === 'Wait a few seconds and try again.') {
    await new Promise<void>(resolve => window.setTimeout(resolve, 3100));
    result = await request();
  }
  if (!result.response.ok) throw new Error(result.body.error ?? 'FlyItalyADSB lookup failed.');
  return result.body;
}

const field = 'max-w-full rounded-lg border border-gold/20 bg-navy px-2 py-2 font-mono';
const button = 'rounded-lg bg-gold px-3 py-2 font-semibold text-navy disabled:opacity-50';
const toUtcDay = (seconds: number) => new Date(seconds * 1000).toISOString().slice(0, 10);

export async function boardRecordedDeparture(selected: RecordedDeparture, duration: number, signal: AbortSignal,
  source: 'landing_board' | 'departures_board' = 'landing_board') {
  const from = findAirportByIata(selected.from.iata);
  const to = findAirportByIata(selected.to.iata);
  if (!from || !to) return;
  const start = selected.from.time;
  const end = selected.to.time;
  const firstDay = Math.floor(start / 86400) * 86400;
  const traces: unknown[] = [];
  for (let day = firstDay; day <= end; day += 86400) {
    try {
      traces.push(await fetchAviation(`history/${selected.icao.toLowerCase()}/${toUtcDay(day)}`, signal));
    } catch (cause) {
      if (!(cause instanceof Error) || cause.message !== 'No observation found.') throw cause;
    }
  }
  if (signal.aborted) return;
  const replay = makeRecordedReplay(traces, selected.day, start, end);
  if (!replay) throw new Error('There aren’t enough recorded positions for this flight. Try another departure.');
  const callsign = selected.callsign.trim();
  trackPremium('premium_feature_used', { feature: 'replay', surface: source === 'departures_board' ? 'airport_board' : 'home_board' });
  useFlightStore.getState().selectFlight(from, {
    destination: to,
    distanceKm: replayRemainingDistances(replay)[0],
    durationMinutes: duration,
    airline: 'Recorded flight',
    airlineCode: '',
    aircraft: selected.t || 'Unknown aircraft',
    flightNumber: callsign,
    isReal: true,
    historicalReplay: replay,
  }, source);
}

export default function PremiumRoutes() {
  const [origin, setOrigin] = useState('');
  const [destination, setDestination] = useState('');
  const [date, setDate] = useState('');
  const [matches, setMatches] = useState<RecordedDeparture[]>();
  const [selected, setSelected] = useState<RecordedDeparture>();
  const [duration, setDuration] = useState(45);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState<'search' | 'board'>();
  const request = useRef<AbortController>();
  useEffect(() => () => request.current?.abort(), []);

  async function search(event: FormEvent) {
    event.preventDefault();
    if (!supabase || busy) return;
    setError('');
    setMatches(undefined);
    setSelected(undefined);
    if (!findAirportByIata(origin) || (destination && !findAirportByIata(destination)) || origin === destination) {
      setError('Enter different, valid IATA airport codes.');
      return;
    }
    const controller = new AbortController();
    request.current = controller;
    setBusy('search');
    try {
      const result = await fetchAviation(`flights/airport/${origin}${date ? `?date=${date}` : ''}`, controller.signal);
      if (controller.signal.aborted) return;
      if (!Array.isArray(result.flights)) throw new Error('Flight history is unavailable.');
      const available = result.flights.filter(validDeparture).filter((flight: RecordedDeparture) =>
        flight.from.iata === origin && flight.to.iata !== origin && !!findAirportByIata(flight.to.iata) &&
        (!destination || flight.to.iata === destination)
      ).sort((a: RecordedDeparture, b: RecordedDeparture) => b.from.time - a.from.time);
      setMatches(available.slice(0, 24));
    } catch (cause) {
      if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : 'Route search failed.');
    } finally {
      if (!controller.signal.aborted) setBusy(undefined);
    }
  }

  async function board(event: FormEvent) {
    event.preventDefault();
    if (!selected || busy || !supabase || !Number.isInteger(duration) || duration < 5 || duration > 720) return;

    const controller = new AbortController();
    request.current = controller;
    setBusy('board');
    setError('');
    try {
      await boardRecordedDeparture(selected, duration, controller.signal);
    } catch (cause) {
      if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : 'Track retrieval failed.');
    } finally {
      if (!controller.signal.aborted) setBusy(undefined);
    }
  }

  return (
    <section className="space-y-4">
      <h2 className="font-serif text-2xl text-gold">Replay a recorded flight</h2>
      <p className="text-sm text-muted-white/65">Choose a past departure and fly its track at your own pace.</p>
      <form onSubmit={search}>
        <fieldset disabled={!!busy} className="flex flex-wrap items-end gap-2">
          <label>From IATA<input className={`mt-1 block w-24 ${field}`} autoComplete="off" pattern="[A-Z]{3}" required maxLength={3} placeholder="JFK" value={origin} onChange={event => setOrigin(event.target.value.toUpperCase())} /></label>
          <label>To IATA<input className={`mt-1 block w-28 ${field}`} autoComplete="off" pattern="[A-Z]{3}" maxLength={3} placeholder="Any" value={destination} onChange={event => setDestination(event.target.value.toUpperCase())} /></label>
          <label>UTC date <span className="text-muted-white/60">(optional)</span><input type="date" className={`mt-1 block ${field}`} value={date} max={toUtcDay(Date.now() / 1000 - 86400)} onChange={event => setDate(event.target.value)} /></label>
          <button type="submit" className={button}>{busy === 'search' ? 'Searching…' : 'Find recorded flights'}</button>
        </fieldset>
      </form>
      {matches && matches.length === 0 && <p role="status">No matching departures were recorded on that day. Try another date or airport.</p>}
      {!!matches?.length && <form onSubmit={board} className="space-y-3 border-t border-gold/15 pt-3">
        <fieldset disabled={!!busy} className="space-y-3">
          <legend className="mb-2 font-mono text-xs uppercase tracking-widest text-muted-white/65">Recorded departures</legend>
          <div className="max-h-56 divide-y divide-gold/10 overflow-y-auto rounded-xl border border-gold/15 bg-[#070c16]">
            {matches.map((flight, index) => (
              <label key={`${flight.icao}-${flight.from.time}-${index}`} className={`grid cursor-pointer grid-cols-[auto_1fr_auto] items-center gap-2 px-3 py-2.5 hover:bg-gold/5 ${selected === flight ? 'bg-gold/10' : ''}`}>
                <input type="radio" name="recorded-flight" required checked={selected === flight} onChange={() => setSelected(flight)} className="accent-gold" />
                <span className="min-w-0">
                  <strong className="block font-mono text-sm text-gold">{flight.from.iata} → {flight.to.iata}</strong>
                  <span className="block truncate text-xs text-muted-white/70">{flight.callsign.trim()} · {flight.day}</span>
                </span>
                <span className="text-right font-mono text-xs text-muted-white/70">{new Date(flight.from.time * 1000).toISOString().slice(11, 16)} UTC<br />{flight.duration_min} min</span>
              </label>
            ))}
          </div>
          <div className="flex flex-wrap items-end gap-2">
            <label className="text-sm">Focus minutes<input type="number" className={`mt-1 block w-24 ${field}`} required min={5} max={720} value={duration || ''} onChange={event => setDuration(Number(event.target.value))} /></label>
            <button type="submit" className={button} disabled={!selected}>{busy === 'board' ? 'Loading track…' : 'Get boarding pass'}</button>
          </div>
        </fieldset>
      </form>}
      {error && <p role="alert" className="text-gold">{error}</p>}
      <a className="text-xs underline" href="https://flyitalyadsb.com/" target="_blank" rel="noreferrer">Recorded tracks by FlyItalyADSB</a>
    </section>
  );
}
