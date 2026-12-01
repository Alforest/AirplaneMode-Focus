import { test } from 'node:test';
import assert from 'node:assert/strict';
import { passportStats } from '../src/components/premium/passportStats';
import type { CompletedFlight } from '../src/types/history';

const jfk = { iata: 'JFK', city: 'New York', country: 'United States', lat: 40.64, lon: -73.78 };
const lhr = { iata: 'LHR', city: 'London', country: 'United Kingdom', lat: 51.47, lon: -0.46 };
const hnd = { iata: 'HND', city: 'Tokyo', country: 'Japan', lat: 35.55, lon: 139.78 };

function flight(id: string, day: number, departure: typeof jfk, destination: typeof jfk, durationMinutes: number, distanceKm: number): CompletedFlight {
  return { id, date: new Date(2026, 10, day, 12).toISOString(), departure, destination, durationMinutes, distanceKm, flightNumber: id, airline: 'Test' };
}

test('passport counts both ends of routes and ranks activity in local calendar weeks', () => {
  const stats = passportStats([
    flight('FF1', 16, jfk, lhr, 40, 5500),
    flight('FF2', 17, jfk, lhr, 50, 5500),
    flight('FF3', 24, lhr, hnd, 70, 9500),
  ], new Date(2026, 10, 25, 12));

  assert.equal(stats.airports, 3);
  assert.equal(stats.countries, 3);
  assert.equal(stats.distanceKm, 20500);
  assert.equal(stats.averageMinutes, 53);
  assert.equal(stats.bestWeek, 90);
  assert.equal(stats.farthest?.destination.iata, 'HND');
  assert.deepEqual(stats.topRoute, ['JFK → LHR', 2]);
  assert.equal(stats.topDay.label, 'Tue');
  assert.equal(stats.days[1].count, 2);
  assert.deepEqual(stats.weeks.slice(-2).map(week => week.minutes), [90, 70]);
});
