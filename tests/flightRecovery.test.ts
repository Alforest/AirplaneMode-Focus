import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readActiveFlight, saveActiveFlight, clearActiveFlight, parseActiveFlight, flightElapsed } from '../src/lib/activeFlight';

const memory = new Map<string, string>();
Object.defineProperty(globalThis, 'localStorage', { value: {
  getItem: (key: string) => memory.get(key) ?? null,
  setItem: (key: string, value: string) => memory.set(key, value),
  removeItem: (key: string) => memory.delete(key),
} });
const { useFlightStore: store } = await import('../src/store/flightStore');
const { useAuthStore: auth } = await import('../src/store/authStore');
const { findAirportByIata } = await import('../src/data/airports');
const originalNow = Date.now;
let now = new Date('2026-11-16T12:00:00Z').getTime();
Date.now = () => now;
const info = { airline: 'CloudAir', flightNumber: 'CL100', aircraft: 'A320', seat: '12A', gate: 'A1', seatClass: 'Economy', passengerName: 'Test Traveler', terminal: '1' };
function setup() {
  memory.clear();
  now = new Date('2026-11-16T12:00:00Z').getTime();
  auth.setState({ user: null, ready: true });
  store.setState({ phase: 'boarding', departure: findAirportByIata('JFK')!, destination: findAirportByIata('BOS')!, durationMinutes: 60, flightInfo: info, sessionId: null, sessionOwner: null, savedFlight: null, startTime: null, completedAt: null, speedMultiplier: 1, challengeEligible: false });
  store.getState().startFlight();
}
function unload() {
  store.setState({ phase: 'landing', sessionOwner: null, sessionId: null, startTime: null, departure: null, destination: null, flightInfo: null, savedFlight: null });
  store.getState().loadSavedFlight('guest');
}
test('refresh recovery preserves the original route, start, and session ID', () => {
  setup();
  const started = store.getState().startTime;
  const id = store.getState().sessionId;
  now += 30 * 60000;
  unload();
  assert.equal(store.getState().savedFlight?.sessionId, id);
  store.getState().resumeSavedFlight();
  assert.equal(store.getState().startTime, started);
  assert.equal(store.getState().departure?.iata, 'JFK');
  assert.equal(store.getState().destination?.iata, 'BOS');
  assert.equal(store.getState().sessionId, id);
  assert.equal(flightElapsed(started!, 60).remaining, 30 * 60000);
});
test('restoring a private preview flight keeps it private and challenge-ineligible', () => {
  setup();
  const saved = readActiveFlight('guest')!;
  assert.equal(saveActiveFlight({ ...saved, privateSession: true, challengeEligible: true }), true);
  unload();
  store.getState().resumeSavedFlight();
  assert.equal(store.getState().privateSession, true);
  assert.equal(store.getState().challengeEligible, false);
  assert.equal(readActiveFlight('guest')?.privateSession, true);
});

test('recovering a recorded route keeps the session private even with old visibility flags', () => {
  setup();
  const saved = readActiveFlight('guest')!;
  const historicalReplay = { date: '2026-11-15', points: [
    [1, -73, 40, 0, 1],
    [2, -72, 41, 0, 1],
  ] } as const;
  localStorage.setItem('focusflight-active-flight-v1:guest', JSON.stringify({ ...saved, historicalReplay, privateSession: false, challengeEligible: true }));
  assert.deepEqual(readActiveFlight('guest')?.historicalReplay, historicalReplay);
  unload();
  store.getState().resumeSavedFlight();
  assert.equal(store.getState().privateSession, true);
  assert.equal(store.getState().challengeEligible, false);
});

test('saving and returning does not abandon or replace the flight', () => {
  setup();
  const id = store.getState().sessionId;
  store.getState().suspendFlight();
  assert.equal(store.getState().phase, 'landing');
  assert.equal(readActiveFlight('guest')?.sessionId, id);
  store.getState().resumeSavedFlight();
  assert.equal(store.getState().phase, 'tracker');
  assert.equal(store.getState().sessionId, id);
});
test('flight completed while away keeps its actual scheduled completion time', () => {
  setup();
  const started = store.getState().startTime!;
  now += 2 * 60 * 60000;
  unload(); store.getState().resumeSavedFlight(); store.getState().landFlight();
  assert.equal(store.getState().completedAt, started + 60 * 60000);
  assert.equal(readActiveFlight('guest')?.phase, 'landed');
  const id = store.getState().sessionId;
  store.getState().landFlight();
  assert.equal(store.getState().sessionId, id);
  unload(); store.getState().resumeSavedFlight();
  assert.equal(store.getState().phase, 'landed');
});
test('ending a flight clears recovery; discarded records cannot resume', () => {
  setup(); store.getState().reset();
  assert.equal(readActiveFlight('guest'), null);
  unload(); assert.equal(store.getState().savedFlight, null);
  setup(); store.getState().suspendFlight(); store.getState().discardSavedFlight();
  assert.equal(readActiveFlight('guest'), null);
});
test('a different account cannot restore the guest flight', () => {
  setup();
  const guest = readActiveFlight('guest')!;
  assert.equal(parseActiveFlight(guest, 'other-account'), null);
  store.getState().loadSavedFlight('other-account');
  assert.equal(store.getState().phase, 'landing');
  assert.equal(store.getState().savedFlight, null);
  assert.equal(readActiveFlight('guest')?.sessionId, guest.sessionId);
});
test('corrupt or invalid recovery records fail closed', () => {
  setup(); const valid = readActiveFlight('guest')!;
  assert.equal(parseActiveFlight({ ...valid, durationMinutes: -1 }, 'guest'), null);
  assert.equal(parseActiveFlight({ ...valid, departure: { ...valid.departure, iata: '<b>' } }, 'guest'), null);
  assert.equal(parseActiveFlight({ ...valid, speedMultiplier: 0 }, 'guest'), null);
  memory.set('focusflight-active-flight-v1:guest', '{bad json');
  assert.equal(readActiveFlight('guest'), null);
});
test('stale tab cannot erase or overwrite a newer session', () => {
  setup(); const older = readActiveFlight('guest')!;
  const newer = { ...older, startTime: older.startTime + 1000, sessionId: crypto.randomUUID() };
  assert.equal(saveActiveFlight(newer), true);
  clearActiveFlight('guest', older.sessionId);
  assert.equal(saveActiveFlight(older), false);
  assert.equal(readActiveFlight('guest')?.sessionId, newer.sessionId);
});
test('clock setbacks clamp progress to zero instead of producing negative time', () => {
  assert.deepEqual(flightElapsed(1000, 1, 1, 0), { elapsed: 0, remaining: 60000, progress: 0 });
});
test('speed changes keep virtual elapsed time continuous and remain ineligible for challenge recovery', () => {
  setup(); now += 10 * 60000;
  store.getState().setSpeedMultiplier(10);
  assert.equal(flightElapsed(store.getState().startTime!, 60, 10).elapsed, 10 * 60000);
  assert.equal(readActiveFlight('guest')?.challengeEligible, false);
  store.getState().setSpeedMultiplier(1);
  assert.equal(readActiveFlight('guest')?.challengeEligible, false);
});
function elapsedNow() {
  const s = store.getState();
  return flightElapsed(s.startTime!, s.durationMinutes, s.speedMultiplier, now, s.pausedAt, s.pausedMs);
}

test('pause freezes elapsed time and prevents landing even after the full duration passes', () => {
  setup(); now += 10 * 60000;
  store.getState().pauseFlight();
  const frozen = elapsedNow();
  now += 24 * 60 * 60000;
  assert.deepEqual(elapsedNow(), frozen);
  assert.equal(frozen.elapsed, 10 * 60000);
  store.getState().landFlight();
  assert.equal(store.getState().phase, 'tracker');
  assert.equal(store.getState().completedAt, null);
});

test('resuming excludes all paused wall time and continues from the same point', () => {
  setup(); const start = store.getState().startTime;
  now += 10 * 60000; store.getState().pauseFlight();
  now += 30 * 60000; store.getState().resumeFlight();
  assert.equal(elapsedNow().elapsed, 10 * 60000);
  assert.equal(store.getState().startTime, start);
  now += 5 * 60000;
  assert.equal(elapsedNow().elapsed, 15 * 60000);
  assert.equal(store.getState().pausedMs, 30 * 60000);
});

test('repeated pauses accumulate without double-counting duplicate button actions', () => {
  setup(); now += 5 * 60000; store.getState().pauseFlight();
  const pausedAt = store.getState().pausedAt;
  now += 10 * 60000; store.getState().pauseFlight();
  assert.equal(store.getState().pausedAt, pausedAt);
  store.getState().resumeFlight(); store.getState().resumeFlight();
  now += 5 * 60000; store.getState().pauseFlight();
  now += 20 * 60000; store.getState().resumeFlight();
  assert.equal(store.getState().pausedMs, 30 * 60000);
  assert.equal(elapsedNow().elapsed, 10 * 60000);
});

test('paused recovery survives a refresh and stays paused until explicitly resumed', () => {
  setup(); now += 10 * 60000; store.getState().pauseFlight();
  const id = store.getState().sessionId;
  const pausedAt = store.getState().pausedAt;
  now += 2 * 60 * 60000;
  unload(); store.getState().resumeSavedFlight();
  assert.equal(store.getState().sessionId, id);
  assert.equal(store.getState().pausedAt, pausedAt);
  assert.equal(elapsedNow().elapsed, 10 * 60000);
  store.getState().resumeFlight(); now += 5 * 60000;
  assert.equal(elapsedNow().elapsed, 15 * 60000);
});

test('saving a paused flight for later does not make its countdown run', () => {
  setup(); now += 10 * 60000; store.getState().pauseFlight();
  store.getState().suspendFlight();
  assert.equal(store.getState().phase, 'landing');
  assert.notEqual(store.getState().savedFlight?.pausedAt, null);
  now += 60 * 60000;
  store.getState().resumeSavedFlight();
  assert.equal(elapsedNow().remaining, 50 * 60000);
  assert.notEqual(store.getState().pausedAt, null);
});

test('arrival date includes pauses but focus duration remains the original session length', () => {
  setup(); const start = store.getState().startTime!;
  now += 10 * 60000; store.getState().pauseFlight();
  now += 30 * 60000; store.getState().resumeFlight();
  now += 90 * 60000;
  unload(); store.getState().resumeSavedFlight(); store.getState().landFlight();
  assert.equal(store.getState().completedAt, start + 90 * 60000);
  assert.equal(store.getState().durationMinutes, 60);
  assert.equal(store.getState().pausedAt, null);
  assert.equal(readActiveFlight('guest')?.phase, 'landed');
});

test('ending or replacing a paused flight clears pause state and recovery', () => {
  setup(); now += 60000; store.getState().pauseFlight(); store.getState().reset();
  assert.equal(store.getState().pausedAt, null);
  assert.equal(store.getState().pausedMs, 0);
  assert.equal(readActiveFlight('guest'), null);
  setup();
  assert.equal(store.getState().pausedAt, null);
  assert.equal(store.getState().pausedMs, 0);
});

test('switching accounts cannot carry pause state to another owner', () => {
  setup(); now += 60000; store.getState().pauseFlight();
  store.getState().loadSavedFlight('other-owner');
  assert.equal(store.getState().phase, 'landing');
  assert.equal(store.getState().pausedAt, null);
  assert.equal(store.getState().pausedMs, 0);
  assert.notEqual(readActiveFlight('guest')?.pausedAt, null);
});

test('old recovery records load with an unpaused clock', () => {
  setup(); const saved = readActiveFlight('guest')!;
  const { pausedAt, pausedMs, ...legacy } = saved;
  const parsed = parseActiveFlight(legacy, 'guest')!;
  assert.equal(parsed.pausedAt, null);
  assert.equal(parsed.pausedMs, 0);
});

test('invalid pause recovery fields are rejected', () => {
  setup(); const valid = readActiveFlight('guest')!;
  assert.equal(parseActiveFlight({ ...valid, pausedAt: 'bad' }, 'guest'), null);
  assert.equal(parseActiveFlight({ ...valid, pausedAt: valid.startTime - 1 }, 'guest'), null);
  assert.equal(parseActiveFlight({ ...valid, pausedMs: -1 }, 'guest'), null);
  assert.equal(parseActiveFlight({ ...valid, pausedMs: Infinity }, 'guest'), null);
  assert.equal(parseActiveFlight({ ...valid, phase: 'landed', completedAt: now, pausedAt: now }, 'guest'), null);
});

test('speed changes during pause keep elapsed time frozen and continuous on resume', () => {
  setup(); now += 10 * 60000; store.getState().pauseFlight();
  now += 10 * 60000; store.getState().setSpeedMultiplier(10);
  assert.equal(elapsedNow().elapsed, 10 * 60000);
  assert.equal(readActiveFlight('guest')?.challengeEligible, false);
  store.getState().resumeFlight(); now += 60000;
  assert.equal(elapsedNow().elapsed, 20 * 60000);
});

test('pausing at completion lands normally instead of trapping a finished flight', () => {
  setup(); now += 60 * 60000; store.getState().pauseFlight();
  assert.equal(store.getState().phase, 'landed');
  assert.equal(store.getState().pausedAt, null);
});

test.after(() => { Date.now = originalNow; });
