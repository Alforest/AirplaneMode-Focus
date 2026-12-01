import { useState, type FormEvent } from 'react';
import { supabase } from '../../lib/supabase';

type Live = { hex: string; flight?: string; lat?: number; lon?: number; alt_baro?: number | 'ground'; seen_pos?: number };
type Track = { timestamp: number; trace: [number, number, number][] };

export default function AviationLookup() {
  const [mode, setMode] = useState<'live' | 'history'>('live');
  const [identifier, setIdentifier] = useState('');
  const [date, setDate] = useState('');
  const [result, setResult] = useState<{ kind: 'live'; data: Live } | { kind: 'history'; data: Track }>();
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  async function lookUp(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!supabase || loading) return;
    setLoading(true);
    setResult(undefined);
    setError('');
    try {
      const { data } = await supabase.auth.getSession();
      const token = data.session?.access_token;
      if (!token) throw new Error('Sign in to use the aviation preview.');
      const path = mode === 'live'
        ? `callsign/${encodeURIComponent(identifier.trim().toUpperCase())}`
        : `history/${encodeURIComponent(identifier.trim().toLowerCase())}/${encodeURIComponent(date)}`;
      const response = await fetch(`/__preview/aviation/${path}`, { headers: { Authorization: `Bearer ${token}` } });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error);
      setResult({ kind: mode, data: body });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Lookup failed.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <section>
      <h2 className="mb-2 font-semibold">Aircraft data lookup</h2>
      <form className="flex flex-wrap gap-2" onSubmit={lookUp}>
        <select aria-label="Lookup type" className="rounded bg-navy p-1" disabled={loading} value={mode} onChange={event => {
          setMode(event.target.value === 'live' ? 'live' : 'history');
          setIdentifier('');
          setResult(undefined);
          setError('');
        }}>
          <option value="live">Live position</option>
          <option value="history">Past track</option>
        </select>
        <input aria-label={mode === 'live' ? 'Callsign or flight number' : 'ICAO aircraft hex'} className="rounded bg-navy p-1"
          placeholder={mode === 'live' ? 'Callsign or flight number' : 'ICAO aircraft hex'}
          value={identifier} onChange={event => setIdentifier(event.target.value)} required
          pattern={mode === 'live' ? '[A-Za-z0-9]{2,12}' : '[A-Fa-f0-9]{6}'} />
        {mode === 'history' && <input type="date" aria-label="UTC track date" className="rounded bg-navy p-1" value={date} onChange={event => setDate(event.target.value)} required />}
        <button className="text-gold disabled:opacity-50" disabled={loading}>{loading ? 'Looking up…' : 'Look up'}</button>
      </form>
      {error && <p role="alert" className="mt-2">{error}</p>}
      {result?.kind === 'live' && <p className="mt-2" role="status">
        {result.data.flight?.trim() || result.data.hex} · {result.data.lat == null || result.data.lon == null
          ? 'Position unavailable'
          : `${result.data.lat.toFixed(3)}°, ${result.data.lon.toFixed(3)}°`}
        {result.data.alt_baro != null && (result.data.alt_baro === 'ground' ? ' · On ground' : ` · ${result.data.alt_baro} ft`)}
        {result.data.seen_pos != null && ` · Observed ${Math.round(result.data.seen_pos)} seconds before lookup`}
      </p>}
      {result?.kind === 'history' && <p className="mt-2" role="status">{result.data.trace.length} recorded positions on {date} UTC</p>}
      <p className="mt-2 text-xs"><a className="underline" href="https://flyitalyadsb.com/" target="_blank" rel="noreferrer">Aircraft data by FlyItalyADSB</a></p>
    </section>
  );
}
