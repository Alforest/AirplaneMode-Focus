import { haversineKm } from './flightCalculations';

export type ReplaySample = [timeSeconds: number, lon: number, lat: number, altitudeFt: number | null, speedKt: number | null];
export type RecordedReplay = { date: string; points: ReplaySample[] };

export function isRecordedReplay(value: unknown): value is RecordedReplay {
  const item = value as RecordedReplay | null;
  return !!item && /^\d{4}-\d{2}-\d{2}$/.test(item.date) &&
    Array.isArray(item.points) && item.points.length >= 2 && item.points.length <= 1600 &&
    item.points.every((point, index, points) => Array.isArray(point) && point.length === 5 &&
      Number.isFinite(point[0]) && (index === 0 || point[0] > points[index - 1][0]) &&
      Number.isFinite(point[1]) && Math.abs(point[1]) <= 180 &&
      Number.isFinite(point[2]) && Math.abs(point[2]) <= 90 &&
      (point[3] === null || Number.isFinite(point[3])) &&
      (point[4] === null || (Number.isFinite(point[4]) && point[4] >= 0)));
}

export function makeRecordedReplay(traces: unknown[], date: string, start: number, end: number): RecordedReplay | null {
  const samples = new Map<number, ReplaySample>();
  for (const input of traces) {
    const trace = input as { timestamp?: number; trace?: unknown[] } | null;
    if (!trace || typeof trace.timestamp !== 'number' || !Number.isFinite(trace.timestamp) || !Array.isArray(trace.trace)) continue;
    for (const row of trace.trace) {
      if (!Array.isArray(row)) continue;
      const [offset, lat, lon, altitude, speed] = row;
      const time = trace.timestamp + offset;
      if (!Number.isFinite(offset) || time < start || time > end ||
          !Number.isFinite(lat) || Math.abs(lat) > 90 || !Number.isFinite(lon) || Math.abs(lon) > 180) continue;
      samples.set(time, [
        time, lon, lat, altitude === 'ground' ? 0 : Number.isFinite(altitude) ? altitude : null,
        Number.isFinite(speed) && speed >= 0 ? speed : null,
      ]);
    }
  }
  const sorted = [...samples.values()].sort((a, b) => a[0] - b[0]);
  const step = Math.max(1, Math.ceil((sorted.length - 1) / 1599));
  const points = sorted.filter((_, index) => index % step === 0 || index === sorted.length - 1);
  const replay = { date, points };
  return isRecordedReplay(replay) ? replay : null;
}

export function replaySegment(replay: RecordedReplay, progress: number) {
  const { points } = replay;
  const time = points[0][0] + (points[points.length - 1][0] - points[0][0]) * Math.min(1, Math.max(0, progress));
  let low = 0;
  let high = points.length - 1;
  while (high - low > 1) {
    const middle = Math.floor((low + high) / 2);
    if (points[middle][0] <= time) low = middle;
    else high = middle;
  }
  return { low, fraction: (time - points[low][0]) / (points[high][0] - points[low][0]) };
}

export function replayRemainingDistances(replay: RecordedReplay) {
  const { points } = replay;
  const remaining = new Array<number>(points.length).fill(0);
  for (let index = points.length - 2; index >= 0; index--) {
    const [, lon, lat] = points[index];
    const [, nextLon, nextLat] = points[index + 1];
    remaining[index] = remaining[index + 1] + haversineKm(lat, lon, nextLat, nextLon);
  }
  return remaining;
}
