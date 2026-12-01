import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findAirportByIata } from '../src/data/airports';
import { planFocusHops } from '../src/components/premium/planFocusHops';
import { CRUISING_SPEED_KMH, haversineKm } from '../src/utils/flightCalculations';

for (const minutes of [30, 60] as const) {
  test(`connects Newark to Los Angeles in ${minutes}-minute focus hops`, () => {
    const departure = findAirportByIata('EWR')!;
    const destination = findAirportByIata('LAX')!;
    const route = planFocusHops(departure, destination, minutes);
    assert.equal(route[0], departure);
    assert.equal(route.at(-1), destination);
    assert.equal(new Set(route).size, route.length);
    for (let index = 1; index < route.length; index++) {
      const from = route[index - 1];
      const to = route[index];
      assert.ok(haversineKm(from.lat, from.lon, to.lat, to.lon) <= CRUISING_SPEED_KMH * minutes / 60);
    }
  });
}

test('reports no itinerary when a geographic gap is too large', () => {
  assert.deepEqual(planFocusHops(findAirportByIata('LAX')!, findAirportByIata('HNL')!, 60), []);
});
