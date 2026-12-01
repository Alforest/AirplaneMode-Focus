import assert from 'node:assert/strict';
import { test } from 'node:test';
import { aviationPreview } from '../scripts/aviationPreview';

test('private rooms require an authenticated owner or approved tester and reuse the upstream request budget', async t => {
  let testerApproved = false;
  let upstreamCalls = 0;
  t.mock.method(globalThis, 'fetch', async (input: URL | string, init?: RequestInit) => {
    const url = new URL(input);
    if (url.hostname === 'auth.example') {
      if (url.pathname === '/rest/v1/rpc/preview_crew_access') {
        return Response.json(testerApproved ? { role: 'tester' } : null);
      }
      const bearer = new Headers(init?.headers).get('authorization');
      const user = bearer === 'Bearer owner'
        ? { id: 'owner', email: 'owner@example.com' }
        : bearer === 'Bearer tester' ? { id: 'tester', email: 'tester@example.com' } : null;
      return user ? Response.json({ ...user, email_confirmed_at: 'now', app_metadata: { provider: 'google' } }) : new Response(null, { status: 401 });
    }
    assert.equal(url.hostname, 'api.flyitalyadsb.com');
    upstreamCalls++;
    if (url.pathname.startsWith('/v2/lat/')) {
      return Response.json({ ac: [{
        hex: 'a1b2c3', flight: 'UAL123', route: { from_iata: 'EWR', to_iata: 'LAX' }, gs: 8, alt_baro: 'ground', seen_pos: 1,
      }] });
    }
    return Response.json({ hex: 'a1b2c3' });
  });

  const plugin = aviationPreview({
    VITE_SUPABASE_URL: 'https://auth.example',
    VITE_SUPABASE_PUBLISHABLE_KEY: 'public-key',
    VITE_PRIVATE_PREVIEW_EMAIL: 'owner@example.com',
    FLYITALYADSB_API_KEY: 'test-only',
  });
  let handler!: (req: unknown, res: unknown) => Promise<void>;
  (plugin.configureServer as Function)({
    middlewares: { use(_prefix: string, fn: typeof handler) { handler = fn; } },
  });
  async function request(url: string, bearer?: string, method = 'GET') {
    let status = 0;
    let body: { id?: string; passengerCount?: number; boarded?: boolean } | undefined;
    await handler({ url, headers: { authorization: bearer ? `Bearer ${bearer}` : undefined }, method }, {
      writeHead(code: number) { status = code; },
      end(text: string) { body = JSON.parse(text); },
    });
    return { status, body };
  }

  assert.equal((await request('/departures/EWR')).status, 404);
  assert.equal((await request('/departures/EWR', 'tester')).status, 404);
  assert.equal(upstreamCalls, 0);
  assert.equal((await request('/departures/EWR', 'owner')).status, 200);
  assert.equal((await request('/departures/EWR', 'owner')).status, 200);
  assert.equal(upstreamCalls, 1);
  assert.equal((await request('/callsign/UAL123', 'owner')).status, 429);
  assert.equal(upstreamCalls, 1);

  const room = await request('/rooms/EWR/a1b2c3/25', 'owner', 'POST');
  assert.equal(room.status, 200);
  assert.ok(room.body?.id);
  const link = `/rooms/${room.body.id}`;
  assert.equal((await request(link)).status, 404);
  assert.equal((await request(link, 'tester')).status, 404);

  testerApproved = true;
  assert.equal((await request('/rooms/EWR/a1b2c3/25', 'tester', 'POST')).status, 404);
  assert.equal((await request(link, 'tester')).body?.boarded, false);
  const joined = await request(`${link}/board`, 'tester', 'POST');
  assert.equal(joined.body?.boarded, true);
  assert.equal(joined.body?.passengerCount, 2);
  assert.equal((await request(link, 'tester')).status, 200);
  assert.equal(upstreamCalls, 1);
});

test('the same featured room is shared for a quarter-hour and archive requests are cached per airport', async t => {
  let now = 0;
  t.mock.method(Date, 'now', () => now);
  let liveCalls = 0;
  let archiveCalls = 0;
  t.mock.method(globalThis, 'fetch', async (input: URL | string, init?: RequestInit) => {
    const url = new URL(input);
    if (url.hostname === 'auth.example') {
      if (url.pathname.includes('/rpc/')) return Response.json({ role: 'tester' });
      const name = new Headers(init?.headers).get('authorization')?.split(' ')[1];
      return Response.json({ id: name, email: `${name}@example.com`, email_confirmed_at: 'now', app_metadata: { provider: 'google' } });
    }
    if (url.pathname.startsWith('/v2/flights/airport/')) {
      archiveCalls++;
      return Response.json({ flights: [{ callsign: 'ARCHIVE' }] });
    }
    liveCalls++;
    const from = liveCalls === 1 ? 'LHR' : 'JFK';
    return Response.json({ ac: [{ hex: 'a1b2c3', flight: 'TEST123', route: { from_iata: from, to_iata: 'LAX' }, gs: 8, alt_baro: 'ground', seen_pos: 1 }] });
  });
  const plugin = aviationPreview({
    VITE_SUPABASE_URL: 'https://auth.example',
    VITE_SUPABASE_PUBLISHABLE_KEY: 'public-key',
    VITE_PRIVATE_PREVIEW_EMAIL: 'owner@example.com',
    FLYITALYADSB_API_KEY: 'test-only',
  });
  let handler!: (request: unknown, response: unknown) => Promise<void>;
  (plugin.configureServer as Function)({ middlewares: { use(_prefix: string, fn: typeof handler) { handler = fn; } } });
  async function get(url: string, bearer = 'owner') {
    let status = 0;
    let result: { flight?: { id: string; departure: string; startsAt: number; boarded: boolean }; flights?: unknown[] } = {};
    await handler({ url, headers: { authorization: `Bearer ${bearer}` }, method: 'GET' }, {
      writeHead(code: number) { status = code; },
      end(text: string) { result = JSON.parse(text); },
    });
    assert.equal(status, 200);
    return result;
  }

  const first = (await get('/featured')).flight!;
  assert.equal(first.departure, 'LHR');
  assert.equal(first.startsAt, 15 * 60_000);
  assert.equal(first.boarded, false);
  assert.equal((await get('/featured', 'tester')).flight?.id, first.id);
  assert.equal(liveCalls, 1);

  now += 3200;
  assert.deepEqual((await get('/flights/airport/EWR')).flights, [{ callsign: 'ARCHIVE' }]);
  assert.deepEqual((await get('/flights/airport/EWR')).flights, [{ callsign: 'ARCHIVE' }]);
  assert.equal(archiveCalls, 1);

  now = 15 * 60_000;
  const second = (await get('/featured')).flight!;
  assert.equal(second.departure, 'JFK');
  assert.notEqual(second.id, first.id);
  assert.equal(second.startsAt, 30 * 60_000);
  assert.equal(liveCalls, 2);
});
