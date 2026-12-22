import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createRecordingCache } from '../scripts/recordingCache';

test('a track survives preview server restarts and cached reads use no upstream quota', async t => {
  const env = { VITE_SUPABASE_URL: 'https://db.example', SUPABASE_PREMIUM_CACHE_SECRET_KEY: 'sb_secret_fixture' };
  const rows = new Map();
  const track = { timestamp: 1796083200, trace: [[0, 40, -74, 1000, 120, 65]] };
  let aviationCalls = 0;
  let budgetCalls = 0;
  t.mock.method(globalThis, 'fetch', async (input: URL | string, options?: RequestInit) => {
    const url = new URL(input);
    if (url.hostname === 'api.flyitalyadsb.com') {
      aviationCalls++;
      return Response.json(track);
    }
    assert.equal(new Headers(options?.headers).get('apikey'), env.SUPABASE_PREMIUM_CACHE_SECRET_KEY);
    const body = JSON.parse(options?.body as string);
    if (url.pathname.endsWith('/read_premium_recording_cache')) return Response.json(rows.get(body.p_key) ?? null);
    assert.ok(url.pathname.endsWith('/write_premium_recording_cache'));
    rows.set(body.p_key, { payload: body.p_payload, expires_at: new Date(Date.now() + 7000).toISOString() });
    return new Response(null, { status: 204 });
  });
  const url = new URL('https://api.flyitalyadsb.com/v2/history/abc123/2026-11-30');
  const cacheKey = 'track:abc123:2026-11-30';
  const initial = createRecordingCache(env, () => { budgetCalls++; return true; });
  const firstRequests = await Promise.all([
    initial.load(cacheKey, url, 'api-key', 7000),
    initial.load(cacheKey, url, 'api-key', 7000),
  ]);
  assert.deepEqual(firstRequests, [track, track]);
  const restarted = createRecordingCache(env, () => { budgetCalls++; return false; });
  assert.deepEqual(await restarted.load(cacheKey, url, 'api-key', 7000), track);
  assert.equal(aviationCalls, 1);
  assert.equal(budgetCalls, 1);
});
