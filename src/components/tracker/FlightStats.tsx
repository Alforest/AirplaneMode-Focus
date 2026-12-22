import { usePreviewOwner } from '../premium/PrivatePreview';
import { replayRemainingDistances, replaySegment } from '../../utils/recordedReplay';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useFlightProgress } from '../../hooks/useFlightProgress';
import { useFlightStore } from '../../store/flightStore';
import { haversineKm } from '../../utils/flightCalculations';
import { getTimeline, getSimulatedStats } from '../../utils/flightPhases';

const StatItem: React.FC<{ label: string; value: string; unit: string }> = ({ label, value, unit }) => (
  <div className="text-center">
    <div className="font-mono text-muted-white/30 text-xs uppercase tracking-widest mb-1">{label}</div>
    <div className="flex items-baseline gap-1 justify-center">
      <span className="font-mono text-muted-white text-lg font-bold tabular-nums">
        {value}
      </span>
      <span className="font-mono text-muted-white/40 text-xs">{unit}</span>
    </div>
  </div>
);

const FlightStats: React.FC = () => {
  const { departure, destination, durationMinutes } = useFlightStore();
  const { progress } = useFlightProgress();
  const previewOwner = usePreviewOwner();
  const replay = useFlightStore(state => (import.meta.env.DEV || import.meta.env.VITE_PREMIUM_HOSTED === 'true') && previewOwner === state.sessionOwner && previewOwner
    ? state.historicalReplay : null);
  const recordedDistances = useMemo(() => replay ? replayRemainingDistances(replay) : null, [replay]);

  const totalDistKm =
    departure && destination
      ? haversineKm(departure.lat, departure.lon, destination.lat, destination.lon)
      : 0;

  const timeline = getTimeline(durationMinutes);
  function stats(at: number) {
    if (!replay || !recordedDistances) return getSimulatedStats(at, timeline, totalDistKm);
    const { low, fraction } = replaySegment(replay, at);
    const from = replay.points[low];
    const to = replay.points[low + 1];
    const interpolate = (a: number, b: number) => Math.round(a + (b - a) * fraction);
    return {
      altitudeFt: from[3] === null || to[3] === null ? null : interpolate(from[3], to[3]),
      speedMph: from[4] === null || to[4] === null ? null : Math.round((from[4] + (to[4] - from[4]) * fraction) * 1.15078),
      distRemainingKm: interpolate(recordedDistances[low], recordedDistances[low + 1]),
    };
  }

  // Throttle display to once per second to prevent flashing
  const progressRef = useRef(progress);
  progressRef.current = progress;
  const [displayedStats, setDisplayedStats] = useState(() =>
    stats(progress)
  );

  useEffect(() => {
    const update = () => setDisplayedStats(stats(progressRef.current));
    update();
    const interval = setInterval(update, 1000);
    return () => clearInterval(interval);
  }, [totalDistKm, durationMinutes, replay, recordedDistances]);

  return <FlightStatsDisplay {...displayedStats} />;
};

export function FlightStatsDisplay({ altitudeFt, speedMph, distRemainingKm }: {
  altitudeFt: number | null; speedMph: number | null; distRemainingKm: number | null;
}) {
  return (
    <div className="glass-card rounded-2xl px-4 py-4 grid grid-cols-3 gap-2 divide-x divide-gold/10">
      <StatItem label="Altitude" value={altitudeFt?.toLocaleString() ?? '—'} unit="ft" />
      <StatItem label="Speed"    value={speedMph?.toLocaleString() ?? '—'}    unit="mph" />
      <StatItem label="Remaining" value={distRemainingKm?.toLocaleString() ?? '—'} unit="km" />
    </div>
  );
};

export default FlightStats;
