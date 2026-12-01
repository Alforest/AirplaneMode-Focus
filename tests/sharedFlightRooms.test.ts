import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createSharedFlightRooms } from '../scripts/sharedFlightRooms';
import type { SharedFlight } from '../src/types/sharedFlight';

const OBSERVED = { hex: 'a1b2c3', callsign: 'UAL300', destination: 'LAX' };
const START = new Date('2026-11-24T16:30:00Z').getTime();
const GEO = { hex: OBSERVED.hex, flight: 'UAL300 ', lat: 40.69, lon: -74.17, seen_pos: 1, gs: 10 };
const CREATE = '/rooms/EWR/a1b2c3/25';
function fixture(fetchPosition = async () => GEO) {
  let time = START;
  const { handle } = createSharedFlightRooms({
    recentSnapshot: code => code === 'EWR' ? { observedAt: START, flights: [OBSERVED] } : undefined,
    fetchPosition,
    now: () => time,
  });
  return { handle, advance: (ms: number) => { time += ms; } };
}

test('room creation requires the owner and a recent matching observation', async () => {
  const { handle, advance } = fixture();
  assert.equal((await handle(CREATE, 'POST', 'tester', false)).status, 404);
  assert.equal((await handle('/rooms/EWR/aabbcc/25', 'POST', 'owner', true)).status, 409);
  advance(46_000);
  assert.equal((await handle(CREATE, 'POST', 'owner', true)).status, 409);
});

test('all boarded guests receive the same deadlines and a stable count', async () => {
  const { handle, advance } = fixture();
  const created = await handle(CREATE, 'POST', 'owner', true);
  const ownerRoom = created.payload as SharedFlight;
  assert.equal(ownerRoom.boarded, true);
  assert.equal(ownerRoom.startsAt, START + 60_000);
  assert.equal(ownerRoom.endsAt, START + 26 * 60_000);
  const link = `/rooms/${ownerRoom.id}`;
  assert.equal(((await handle(link, 'GET', 'tester', false)).payload as SharedFlight).boarded, false);
  const boarded = (await handle(`${link}/board`, 'POST', 'tester', false)).payload as SharedFlight;
  assert.equal(boarded.passengerCount, 2);
  assert.equal(boarded.startsAt, ownerRoom.startsAt);
  assert.equal(boarded.endsAt, ownerRoom.endsAt);

  advance(60_000);
  assert.equal((await handle(`${link}/board`, 'POST', 'late-tester', false)).status, 409);
  assert.equal(((await handle(`${link}/board`, 'POST', 'tester', false)).payload as SharedFlight).passengerCount, 2);
  assert.equal(((await handle(CREATE, 'POST', 'owner', true)).payload as SharedFlight).id, ownerRoom.id);
});

test('simultaneous polls share one observation and a changed callsign keeps the last valid point', async () => {
  let calls = 0;
  const { handle, advance } = fixture(async () => ({ ...GEO, flight: ++calls === 1 ? GEO.flight : 'UAL301' }));
  const { id } = (await handle(CREATE, 'POST', 'owner', true)).payload as SharedFlight;
  const path = `/rooms/${id}`;
  await handle(`${path}/board`, 'POST', 'tester', false);
  const result = await Promise.all([
    handle(path, 'GET', 'owner', true),
    handle(path, 'GET', 'tester', false),
  ]);
  assert.equal(calls, 1);
  const position = (result[0].payload as SharedFlight).position;
  assert.equal(position?.observedAt, START - 1000);
  assert.deepEqual((result[1].payload as SharedFlight).position, position);

  advance(15_000);
  assert.deepEqual(((await handle(path, 'GET', 'owner', true)).payload as SharedFlight).position, position);
  assert.equal(calls, 2);
  advance(26 * 60_000);
  await handle(path, 'GET', 'owner', true);
  assert.equal(calls, 2);
});
