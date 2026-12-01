import AviationLookup from './AviationLookup';
import { useEffect, useState } from 'react';
import { supabase } from '../../lib/supabase';
import { findAirportByIata } from '../../data/airports';
import { useFlightStore } from '../../store/flightStore';
import { useProfileStore } from '../../store/profileStore';
import type { AirportSnapshot, SharedFlight } from '../../types/sharedFlight';
import { aviationRequest, setRoomLink } from './aviationClient';

function AirportObservations({ code }: { code: string }) {
  const [snapshot, setSnapshot] = useState<AirportSnapshot>();
  const [error, setError] = useState('');
  const [roomError, setRoomError] = useState('');
  const [duration, setDuration] = useState(25);
  const [creating, setCreating] = useState<string>();

  useEffect(() => {
    const abort = new AbortController();
    let pending = false;
    async function refresh() {
      if (document.hidden || pending || abort.signal.aborted) return;
      pending = true;
      try {
        const body = await aviationRequest<AirportSnapshot>(`departures/${code}`, { signal: abort.signal });
        if (abort.signal.aborted) return;
        setSnapshot(body);
        setError('');
      } catch (cause) {
        if (!abort.signal.aborted) {
          setSnapshot(undefined);
          setError(cause instanceof Error ? cause.message : 'Live aircraft unavailable.');
        }
      } finally {
        pending = false;
      }
    }
    void refresh();
    const interval = window.setInterval(refresh, 30000);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      abort.abort();
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [code]);

  async function createRoom(hex: string) {
    setCreating(hex);
    setRoomError('');
    try {
      const room = await aviationRequest<SharedFlight>(`rooms/${code}/${hex}/${duration}`, { method: 'POST' });
      setRoomLink(room.id);
    } catch (cause) {
      setRoomError(cause instanceof Error ? cause.message : 'Shared flight unavailable.');
    } finally {
      setCreating(undefined);
    }
  }

  return (
    <>
      <p className="mt-2 text-sm">Aircraft observed moving on the ground. Destinations are estimates from recent observed routes.</p>
      {error && <p className="mt-2 text-sm" role="status">{error}</p>}
      {!snapshot && !error && <p className="mt-2 text-sm">Checking {code}…</p>}
      {snapshot && !snapshot.flights.length && <p className="mt-2 text-sm">No matching aircraft observed at {code}.</p>}
      {snapshot && snapshot.flights.length > 0 && <>
        <label className="mt-3 flex flex-wrap items-center gap-2 text-sm">
          Group focus time
          <select className="rounded bg-navy p-1" value={duration} onChange={event => setDuration(Number(event.target.value))}>
            {[15, 25, 30, 45, 60, 90, 120].map(minutes => <option key={minutes} value={minutes}>{minutes} min</option>)}
          </select>
        </label>
        <ul className="mt-2 divide-y divide-gold/15">
          {snapshot.flights.map(flight => (
            <li key={flight.hex} className="grid grid-cols-[1fr_auto] items-center gap-x-3 gap-y-1 py-3 text-sm">
              <span><strong className="font-mono text-gold">{flight.callsign}</strong> · {flight.aircraft || flight.hex}</span>
              <span className="col-start-1 row-start-2 text-muted-white/65">{findAirportByIata(flight.destination)?.city ?? flight.destination} ({flight.destination})</span>
              <button type="button" className="col-start-2 row-span-2 row-start-1 min-h-10 rounded-lg border border-gold/30 px-3 text-gold hover:bg-gold/10 disabled:opacity-50" disabled={!!creating} onClick={() => void createRoom(flight.hex)}>
                {creating === flight.hex ? 'Opening…' : 'Open room'}
              </button>
            </li>
          ))}
        </ul>
      </>}
      {roomError && <p role="alert" className="mt-2 text-sm">{roomError}</p>}
      {snapshot && <p className="mt-2 text-xs">Checked {new Date(snapshot.observedAt).toLocaleTimeString()}</p>}
      <a className="text-xs underline" href="https://flyitalyadsb.com/" target="_blank" rel="noreferrer">Aircraft data by FlyItalyADSB</a>
    </>
  );
}

export default function AviationDepartures({ mode }: { mode?: 'home'; owner?: string }) {
  const departure = useFlightStore(state => state.departure?.iata);
  const homeAirport = useProfileStore(state => state.profile?.home_airport);
  const [searchedCode, setSearchedCode] = useState<string>();
  const [input, setInput] = useState<string>();
  const [error, setError] = useState('');
  const code = mode === 'home' ? searchedCode ?? homeAirport : departure;
  if (!supabase || (!code && mode !== 'home')) return null;

  return (
    <section aria-label="Live aircraft" className="space-y-4 rounded-2xl border border-gold/15 bg-[#0a111f] p-4 sm:p-6">
      <div className="flex items-center gap-2 border-b border-gold/15 pb-3">
        <span className="h-2 w-2 rounded-full bg-emerald-300" aria-hidden="true" />
        <h2 className="font-mono text-xs uppercase tracking-widest text-gold">{mode === 'home' ? 'Shared live flights' : `Live aircraft near ${code}`}</h2>
      </div>
      {mode === 'home' && <form className="mt-3 flex flex-wrap gap-2" onSubmit={event => {
        event.preventDefault();
        const airport = findAirportByIata((input ?? code ?? '').trim().toUpperCase());
        if (!airport) return setError('Enter a valid airport code.');
        setError('');
        setSearchedCode(airport.iata);
      }}>
        <label className="flex items-center gap-2 text-sm">Departure airport
          <input className="w-16 rounded bg-navy p-1 font-mono" maxLength={3} value={input ?? code ?? ''} placeholder="JFK"
            onChange={event => setInput(event.target.value.toUpperCase())} required />
        </label>
        <button className="rounded border border-gold/30 px-3 text-sm text-gold">Find aircraft</button>
      </form>}
      {error && <p className="mt-2 text-sm" role="alert">{error}</p>}
      {code && <AirportObservations key={code} code={code} />}
      {mode === 'home' && <details className="border-t border-gold/15 pt-3 text-sm">
        <summary className="cursor-pointer text-muted-white/70 hover:text-gold">Search by flight number</summary>
        <div className="mt-3"><AviationLookup /></div>
      </details>}
    </section>
  );
}
