import { createSharedFlightRooms } from './sharedFlightRooms';
import type { AirportSnapshot, SharedFlight } from '../src/types/sharedFlight';
import { findAirportByIata } from '../src/data/airports';
import type { Plugin } from 'vite';

export function aviationPreview(env: Record<string, string>, hasPremium: (user: string) => Promise<boolean> = async () => false): Plugin {
  return {
    name: 'aviation-preview',
    apply: 'serve',
    configureServer(server) {
      let nextRequest = 0;
      const rotationMs = 15 * 60_000;
      const hubs = ['LHR', 'JFK', 'DXB', 'SIN', 'AMS', 'ATL', 'HND', 'FRA', 'LAX', 'SYD', 'IST', 'ORD'];
      let featured: SharedFlight | null = null;
      let activeSlot = -1;
      let attempts = 0;
      let nextAttempt = 0;
      let picking = false;
      let warmedSlot = -1;
      let rotationTimer: ReturnType<typeof setInterval> | undefined;
      const archive = new Map<string, { expiresAt: number; data: unknown }>();
      const archivePending = new Map<string, Promise<unknown>>();
      const nearbyCache = new Map<string, { expiresAt: number; data: AirportSnapshot }>();
      const inFlight = new Map<string, Promise<AirportSnapshot>>();

      function reserveRequest() {
        if (Date.now() < nextRequest) return false;
        nextRequest = Date.now() + 3000;
        return true;
      }

      const rooms = createSharedFlightRooms({
        recentSnapshot: code => nearbyCache.get(code)?.data,
        async fetchPosition(hex) {
          const key = env.FLYITALYADSB_API_KEY;
          if (!key || !reserveRequest()) return undefined;
          const response = await fetch(`https://api.flyitalyadsb.com/v2/icao/${hex}`, {
            headers: { 'X-Api-Key': key }, signal: AbortSignal.timeout(10000), redirect: 'error',
          });
          return response.ok ? response.json() : undefined;
        },
      });

      async function getNearby(code: string, lat: number, lon: number, key: string) {
        const cached = nearbyCache.get(code);
        if (cached && cached.expiresAt > Date.now()) return cached.data;
        const pending = inFlight.get(code);
        if (pending) return pending;

        const request = (async () => {
          const response = await fetch(
            `https://api.flyitalyadsb.com/v2/lat/${lat}/lon/${lon}/dist/8?fields=hex,flight,t,alt_baro,gs,seen_pos&with=route`,
            { headers: { 'X-Api-Key': key }, signal: AbortSignal.timeout(10000), redirect: 'error' }
          );
          if (!response.ok) throw new Error('Live airport observations unavailable.');
          const body = await response.json();
          if (!Array.isArray(body.ac)) throw new Error('Invalid aircraft response.');
          const flights = body.ac.flatMap((aircraft: {
            hex?: string; flight?: string; t?: string; alt_baro?: number | string;
            gs?: number; seen_pos?: number; route?: { from_iata?: string; to_iata?: string };
          }) => {
            const callsign = aircraft.flight?.trim();
            const destination = aircraft.route?.to_iata;
            if (!callsign || !aircraft.hex || !destination || destination === code ||
                aircraft.route?.from_iata !== code || aircraft.alt_baro !== 'ground' ||
                aircraft.gs == null || aircraft.gs < 4 || aircraft.gs > 35 ||
                aircraft.seen_pos == null || aircraft.seen_pos > 25) return [];
            return [{ hex: aircraft.hex, callsign, destination, aircraft: aircraft.t }];
          }).slice(0, 12);
          const data = { flights, observedAt: Date.now() };
          nearbyCache.set(code, { data, expiresAt: Date.now() + 30000 });
          return data;
        })();
        inFlight.set(code, request);
        try { return await request; } finally { inFlight.delete(code); }
      }
      function loadArchive(code: string, key: string) {
        const upstream = new URL(`https://api.flyitalyadsb.com/v2/flights/airport/${code}`);
        upstream.searchParams.set('type', 'departures');
        const pending = fetch(upstream, {
          headers: { 'X-Api-Key': key },
          signal: AbortSignal.timeout(10000),
          redirect: 'error',
        }).then(async response => {
          if (!response.ok) throw new Error('Archive unavailable.');
          const data = await response.json();
          archive.set(code, { data, expiresAt: Date.now() + 6 * 60 * 60_000 });
          return data;
        }).finally(() => archivePending.delete(code));
        archivePending.set(code, pending);
        return pending;
      }

      function warmArchive(key: string) {
        const slot = Math.floor(Date.now() / rotationMs);
        if (slot === warmedSlot) return;
        const code = hubs[slot % hubs.length];
        if ((archive.get(code)?.expiresAt ?? 0) > Date.now() || archivePending.has(code)) {
          warmedSlot = slot;
          return;
        }
        if (!reserveRequest()) return;
        warmedSlot = slot;
        void loadArchive(code, key).catch(() => undefined);
      }

      async function selectFeatured(key: string) {
        const slot = Math.floor(Date.now() / rotationMs);
        if (slot !== activeSlot) {
          activeSlot = slot;
          attempts = 0;
          nextAttempt = 0;
          featured = null;
        }
        if (featured || picking || attempts >= 8 || Date.now() < nextAttempt || !reserveRequest()) return;
        nextAttempt = Date.now() + 15_000;
        picking = true;
        const code = hubs[(slot + attempts++) % hubs.length];
        const airport = findAirportByIata(code)!;
        try {
          const data = await getNearby(code, airport.lat, airport.lon, key);
          const candidate = data.flights.find(flight => findAirportByIata(flight.destination));
          if (candidate && Math.floor(Date.now() / rotationMs) === slot) {
            featured = rooms.feature(code, candidate, (slot + 1) * rotationMs);
          }
        } catch { /* Try the next hub on the next refresh. */ }
        finally { picking = false; }
      }

      server.httpServer?.once('close', () => clearInterval(rotationTimer));
      server.middlewares.use('/__preview/aviation', async (req, res) => {
        const send = (status: number, value: unknown) => {
          res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
          res.end(JSON.stringify(value));
        };
        const fail = (status: number, error: string) => send(status, { error });

        const requestUrl = new URL(req.url ?? '/', 'http://localhost');
        const { pathname: path } = requestUrl;
        const featuredRequest = path === '/featured';
        const roomRequest = path.startsWith('/rooms/');
        if (req.method !== 'GET' && !(roomRequest && req.method === 'POST')) return fail(405, 'Method unavailable.');
        const key = env.FLYITALYADSB_API_KEY;
        const url = env.VITE_SUPABASE_URL;
        const publishableKey = env.VITE_SUPABASE_PUBLISHABLE_KEY;
        const owner = env.VITE_PRIVATE_PREVIEW_EMAIL?.trim().toLowerCase();
        const authorization = req.headers.authorization;
        if (!key || !url || !publishableKey || !owner || !authorization?.startsWith('Bearer ')) {
          return fail(404, 'Preview unavailable.');
        }

        const historyAirport = /^\/flights\/airport\/([A-Z]{3})$/.exec(path)?.[1];
        const date = requestUrl.searchParams.get('date');
        const airportCode = /^\/departures\/([A-Z]{3})$/.exec(path)?.[1];
        if (!featuredRequest && !roomRequest && !airportCode && !historyAirport && !/^\/(callsign\/[A-Z0-9]{2,12}|history\/[0-9a-f]{6}\/\d{4}-\d{2}-\d{2})$/.test(path)) {
          return fail(400, 'Enter a valid callsign or ICAO hex and UTC date.');
        }

        if (historyAirport && (!findAirportByIata(historyAirport) || (date && !/^\d{4}-\d{2}-\d{2}$/.test(date)))) {
          return fail(400, 'Enter a valid origin airport and UTC date.');
        }

        try {
          const auth = await fetch(new URL('/auth/v1/user', url), {
            headers: { apikey: publishableKey, authorization },
            signal: AbortSignal.timeout(8000),
            redirect: 'error',
          });
          if (!auth.ok) return fail(404, 'Preview unavailable.');
          const user = await auth.json();
          if (!user.email_confirmed_at || !user.id || user.app_metadata?.provider !== 'google') {
            return fail(404, 'Preview unavailable.');
          }
          const matchesOwner = user.email?.toLowerCase() === owner;
          const isOwner = matchesOwner && env.VITE_PRIVATE_PREVIEW_OWNER_ACCESS !== 'false';
          const premium = matchesOwner ? isOwner : await hasPremium(user.id).catch(() => false);
          if (roomRequest || featuredRequest) {
            if (!premium) {
              const access = await fetch(new URL('/rest/v1/rpc/preview_crew_access', url), {
                method: 'POST',
                headers: { apikey: publishableKey, authorization, 'Content-Type': 'application/json' },
                body: '{}', signal: AbortSignal.timeout(8000), redirect: 'error',
              });
              if (!access.ok || (await access.json())?.role !== 'tester') return fail(404, 'Shared flight unavailable.');
            }
            if (featuredRequest) {
              rotationTimer ??= setInterval(() => {
                void selectFeatured(key);
                warmArchive(key);
              }, 15_000);
              rotationTimer.unref();
              await selectFeatured(key);
              return send(200, { flight: featured, serverNow: Date.now() });
            }
            const { status, payload } = await rooms.handle(path, req.method, user.id, isOwner);
            return send(status, payload);
          }
          if (!premium) return fail(404, 'Preview unavailable.');
          const airport = airportCode ? findAirportByIata(airportCode) : null;
          if (airportCode && !airport) return fail(404, 'Unknown departure airport.');
          if (airport && (inFlight.has(airport.iata) || (nearbyCache.get(airport.iata)?.expiresAt ?? 0) > Date.now())) {
            return send(200, await getNearby(airport.iata, airport.lat, airport.lon, key));
          }
          const archiveKey = historyAirport && !date ? historyAirport : null;
          if (archiveKey) {
            const cached = archive.get(archiveKey);
            if (cached && cached.expiresAt > Date.now()) return send(200, cached.data);
            const pending = archivePending.get(archiveKey);
            if (pending) return send(200, await pending);
          }
          if (!reserveRequest()) return fail(429, 'Wait a few seconds and try again.');
          if (airport) return send(200, await getNearby(airport.iata, airport.lat, airport.lon, key));
          if (archiveKey) return send(200, await loadArchive(archiveKey, key));
          const upstream = new URL(`https://api.flyitalyadsb.com/v2${path}`);
          if (historyAirport) {
            upstream.searchParams.set('type', 'departures');
            if (date) upstream.searchParams.set('date', date);
          }
          const response = await fetch(upstream, {
            headers: { 'X-Api-Key': key },
            signal: AbortSignal.timeout(10000),
            redirect: 'error',
          });
          if (response.status === 404) return fail(404, 'No observation found.');
          if (response.status === 429) return fail(429, 'FlyItalyADSB rate limit reached.');
          if (response.status === 403) return fail(403, 'FlyItalyADSB rejected this lookup. Check your plan limits.');
          if (response.status === 401) return fail(502, 'FlyItalyADSB could not authenticate this server.');
          if (!response.ok) return fail(502, 'FlyItalyADSB is unavailable.');
          send(200, await response.json());
        } catch {
          fail(502, 'The aviation preview could not reach its data services.');
        }
      });
    },
  };
}
