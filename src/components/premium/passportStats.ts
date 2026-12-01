import type { CompletedFlight } from '../../types/history';
import { personalStats, personalTime } from '../../utils/personalStats';

export function passportStats(flights: CompletedFlight[], now = new Date()) {
  const totals = personalStats(flights, now);
  const airports = new Set<string>();
  const countries = new Set<string>();
  const routes = new Map<string, number>();
  const allWeeks = new Map<number, number>();
  const days = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map(label => ({ label, count: 0, minutes: 0 }));
  const today = new Date(now);
  today.setHours(0, 0, 0, 0);
  const monday = new Date(today);
  monday.setDate(monday.getDate() - (monday.getDay() + 6) % 7);
  let farthest: CompletedFlight | undefined;

  for (const flight of flights) {
    for (const airport of [flight.departure, flight.destination]) {
      airports.add(airport.iata);
      if (airport.country) countries.add(airport.country);
    }
    const route = `${flight.departure.iata} → ${flight.destination.iata}`;
    routes.set(route, (routes.get(route) ?? 0) + 1);
    if (!farthest || flight.distanceKm > farthest.distanceKm) farthest = flight;

    const date = new Date(flight.date);
    if (Number.isNaN(date.getTime()) || date > now) continue;
    const dayIndex = (date.getDay() + 6) % 7;
    days[dayIndex].count++;
    days[dayIndex].minutes += flight.durationMinutes;
    date.setHours(0, 0, 0, 0);
    date.setDate(date.getDate() - dayIndex);
    const week = date.getTime();
    allWeeks.set(week, (allWeeks.get(week) ?? 0) + flight.durationMinutes);
  }

  const weeks = Array.from({ length: 8 }, (_, index) => {
    const start = new Date(monday);
    start.setDate(start.getDate() - (7 - index) * 7);
    return { start, minutes: allWeeks.get(start.getTime()) ?? 0 };
  });
  const topRoute = [...routes].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0];
  const topDay = days.reduce((best, day) => day.minutes > best.minutes ? day : best, days[0]);
  const bestWeek = Math.max(0, ...allWeeks.values());
  return {
    ...totals, distanceKm: totals.totalKm, airports: airports.size, countries: countries.size,
    averageMinutes: flights.length ? Math.round(totals.totalMinutes / flights.length) : 0,
    farthest, topRoute, topDay, bestWeek, days, weeks,
  };
}

export function passportHighlights(stats: ReturnType<typeof passportStats>) {
  return [
    ['Average session', stats.flightCount ? personalTime(stats.averageMinutes) : '—'],
    ['Longest session', stats.flightCount ? personalTime(stats.longestMinutes) : '—'],
    ['Best focus week', stats.bestWeek ? personalTime(stats.bestWeek) : '—'],
    ['Top focus day', stats.topDay.minutes ? stats.topDay.label : '—'],
    ['Most-flown route', stats.topRoute ? `${stats.topRoute[0]} · ${stats.topRoute[1]}×` : '—'],
    ['Farthest flight', stats.farthest ? `${stats.farthest.departure.iata} → ${stats.farthest.destination.iata} · ${Math.round(stats.farthest.distanceKm).toLocaleString()} km` : '—'],
  ];
}
