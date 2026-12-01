import { airports, type Airport } from '../../data/airports';
import { CRUISING_SPEED_KMH, haversineKm } from '../../utils/flightCalculations';

const distance = (from: Airport, to: Airport) => haversineKm(from.lat, from.lon, to.lat, to.lon);

/** Find a geographically plausible chain for fixed-length focus sessions. */
export function planFocusHops(from: Airport, to: Airport, minutes: 30 | 60): Airport[] {
  if (from.iata === to.iata) return [];
  const range = CRUISING_SPEED_KMH * minutes / 60;
  const direct = distance(from, to);
  const corridor = direct + Math.max(range, direct * 0.25);
  const candidates = airports.flatMap(airport => {
    const remaining = distance(airport, to);
    return remaining + distance(from, airport) <= corridor ? [{ airport, remaining }] : [];
  });
  type Node = { airport: Airport; remaining: number; cost: number; route: Airport[] };
  const queue: Node[] = [{ airport: from, remaining: direct, cost: 0, route: [from] }];
  const lowestCost = new Map([[from.iata, 0]]);
  while (queue.length) {
    queue.sort((a, b) => (b.cost + b.remaining / range) - (a.cost + a.remaining / range));
    const node = queue.pop()!;
    if (node.cost !== lowestCost.get(node.airport.iata)) continue;
    if (node.airport.iata === to.iata) return node.route;
    if (node.route.length > 16) continue;
    for (const { airport, remaining } of candidates) {
      if (airport.iata === node.airport.iata) continue;
      const estimate = node.cost + 1 + (airport.size === 'medium' && airport.iata !== to.iata ? 0.12 : 0);
      if (estimate >= (lowestCost.get(airport.iata) ?? Infinity) || distance(node.airport, airport) > range) continue;
      lowestCost.set(airport.iata, estimate);
      queue.push({ airport, remaining, cost: estimate, route: [...node.route, airport] });
    }
  }
  return [];
}
