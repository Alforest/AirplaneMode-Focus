import { useState } from 'react';
import { findAirportByIata } from '../../data/airports';
import { useFlightStore } from '../../store/flightStore';
import { useHistoryStore } from '../../store/historyStore';
import { haversineKm } from '../../utils/flightCalculations';
import { pickCarrier } from '../../utils/generateFlightInfo';
import type { BoardFlight } from '../../utils/departureBoard';
import { planFocusHops } from './planFocusHops';
import { readPreference, savePreference } from './preferences';

type Itinerary = {
  codes: string[];
  minutes: 30 | 60;
  sessions: (string | null)[];
};

const key = 'focus-itinerary';
const readItinerary = (owner: string) => readPreference<Itinerary | null>(owner, key, null);
const nextLeg = (plan: Itinerary, completed: ReadonlySet<string>) =>
  plan.sessions.findIndex(id => id === null || !completed.has(id));

function prepareLeg(owner: string, plan: Itinerary, index: number) {
  const departure = findAirportByIata(plan.codes[index]);
  const destination = findAirportByIata(plan.codes[index + 1]);
  if (!departure || !destination) return;
  const store = useFlightStore.getState();
  if (store.phase === 'landed') store.reset();
  const distanceKm = haversineKm(departure.lat, departure.lon, destination.lat, destination.lon);
  const carrier = pickCarrier(departure.iata, destination.iata, distanceKm);
  const flight: BoardFlight = {
    destination, distanceKm, durationMinutes: plan.minutes, airline: carrier.airline, airlineCode: carrier.code,
    aircraft: carrier.aircraft, flightNumber: `${carrier.code} ${200 + index}`, isReal: false,
  };
  useFlightStore.getState().selectFlight(departure, flight, 'landing_board');
  const unsubscribe = useFlightStore.subscribe((state, previous) => {
    if (previous.boardFlight !== flight) return;
    if (state.phase === 'tracker' && state.sessionId && state.sessionOwner === owner) {
      const sessions = [...plan.sessions];
      sessions[index] = state.sessionId;
      savePreference(owner, key, { ...plan, sessions });
    }
    if (state.phase !== 'boarding' || state.boardFlight !== flight) unsubscribe();
  });
}

function useCompleted(owner: string) {
  const records = useHistoryStore(state => state.owner === owner ? state.flights : undefined);
  return new Set(records?.map(flight => flight.id));
}

export default function FocusItinerary({ owner }: { owner: string }) {
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [minutes, setMinutes] = useState<30 | 60>(60);
  const [plan, setPlan] = useState(() => readItinerary(owner));
  const [error, setError] = useState('');
  const completed = useCompleted(owner);
  const savedFlight = useFlightStore(state => state.savedFlight);
  const next = plan ? nextLeg(plan, completed) : -1;
  const waitingForSaved = next >= 0 && !!savedFlight && plan?.sessions[next] === savedFlight.sessionId;

  return (
    <section>
      <h2 className="mb-2 font-serif text-xl text-gold">Plan your focus hops</h2>
      <form className="flex flex-wrap items-center gap-3 text-sm" onSubmit={event => {
        event.preventDefault();
        const departure = findAirportByIata(from);
        const destination = findAirportByIata(to);
        if (!departure || !destination || departure.iata === destination.iata) {
          setError('Enter two different airport codes.');
          return;
        }
        const route = planFocusHops(departure, destination, minutes);
        if (!route.length) {
          setError('No route fits those hops. Try a longer hop or a closer destination.');
          return;
        }
        const itinerary = { codes: route.map(airport => airport.iata), minutes, sessions: route.slice(1).map(() => null) };
        if (!savePreference(owner, key, itinerary)) {
          setError('Browser storage is unavailable. The itinerary could not be saved.');
          return;
        }
        setPlan(itinerary);
        setError('');
      }}>
        <input aria-label="Itinerary departure airport" className="w-20 rounded-lg border border-gold/20 bg-navy px-3 py-2 font-mono uppercase" required pattern="[A-Za-z]{3}" maxLength={3} placeholder="EWR" value={from} onChange={event => setFrom(event.target.value.toUpperCase())} />
        <input aria-label="Itinerary destination airport" className="w-20 rounded-lg border border-gold/20 bg-navy px-3 py-2 font-mono uppercase" required pattern="[A-Za-z]{3}" maxLength={3} placeholder="LAX" value={to} onChange={event => setTo(event.target.value.toUpperCase())} />
        <select aria-label="Focus minutes per hop" className="rounded-lg border border-gold/20 bg-navy px-3 py-2" value={minutes} onChange={event => setMinutes(event.target.value === '30' ? 30 : 60)}>
          <option value={30}>30 min per hop</option>
          <option value={60}>60 min per hop</option>
        </select>
        <button className="rounded-lg bg-gold px-3 py-2 font-semibold text-navy">{plan ? 'Replace itinerary' : 'Plan itinerary'}</button>
      </form>
      {error && <p className="mt-2" role="alert">{error}</p>}
      {plan && <div className="mt-3 space-y-2">
        <ol aria-label="Itinerary airports" className="flex flex-wrap items-center gap-x-2 gap-y-2">
          {plan.codes.map((code, index) => (
            <li key={code} className="flex items-center gap-2 font-mono text-sm">
              {index > 0 && <span aria-hidden="true" className="text-muted-white/40">→</span>}
              <span className={`rounded-md border px-2 py-1 ${index === next + 1 ? 'border-gold/50 bg-gold/10 text-gold' : 'border-gold/15 text-muted-white/75'}`}>{code}</span>
            </li>
          ))}
        </ol>
        <p className="text-sm text-muted-white/70">{plan.sessions.length} simulated hops · {plan.minutes} min each · {plan.minutes * plan.sessions.length} min total</p>
        {next === -1 && <p>Itinerary complete</p>}
        {waitingForSaved && <p>Resume your saved hop from the terminal.</p>}
        {next >= 0 && !waitingForSaved && <button className="text-gold underline" onClick={() => prepareLeg(owner, plan, next)}>
          Choose {plan.codes[next]} → {plan.codes[next + 1]}
        </button>}
      </div>}
    </section>
  );
}

export function ContinueItinerary({ owner }: { owner: string }) {
  const sessionId = useFlightStore(state => state.sessionId);
  const completed = useCompleted(owner);
  const plan = readItinerary(owner);
  if (!plan || !sessionId || !completed.has(sessionId) || !plan.sessions.includes(sessionId)) return null;
  const next = nextLeg(plan, completed);
  return next < 0 ? <p className="mb-3 text-sm text-gold">Focus itinerary complete</p> : (
    <button type="button" className="mb-3 rounded-lg border border-gold/30 p-3 text-gold hover:bg-gold/10" onClick={() => prepareLeg(owner, plan, next)}>
      Board next hop · {plan.codes[next]} → {plan.codes[next + 1]} · {plan.minutes} min
    </button>
  );
}
