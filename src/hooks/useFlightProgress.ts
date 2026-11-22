import { flightElapsed } from '../lib/activeFlight';
import { useEffect, useRef, useState } from 'react';
import { useFlightStore } from '../store/flightStore';
import { getTimeline, getFlightStatus } from '../utils/flightPhases';

interface FlightProgress {
  progress: number;       // 0–1
  elapsed: number;        // ms elapsed
  remaining: number;      // ms remaining
  elapsedSeconds: number;
  remainingSeconds: number;
  status: string;         // Boarding / Taxiing / Ascending / …
}

export function useFlightProgress(): FlightProgress {
  const { startTime, durationMinutes, landFlight, phase, speedMultiplier, pausedAt, pausedMs } = useFlightStore();
  const [, setProgress] = useState(0);
  const rafRef = useRef<number>(0);
  const hasLanded = useRef(false);

  useEffect(() => {
    if (phase !== 'tracker' || startTime === null || pausedAt !== null) return;

    hasLanded.current = false;

    const tick = () => {
      const state = useFlightStore.getState();
      if (state.pausedAt !== null) return;
      const { progress: p } = flightElapsed(startTime, durationMinutes, state.speedMultiplier, Date.now(), null, state.pausedMs);
      setProgress(p);

      if (p >= 1 && !hasLanded.current) {
        hasLanded.current = true;
        landFlight();
        return;
      }

      rafRef.current = requestAnimationFrame(tick);
    };

    rafRef.current = requestAnimationFrame(tick);

    return () => {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
    };
  }, [startTime, durationMinutes, phase, landFlight, pausedAt, pausedMs]);

  const totalMs = durationMinutes * 60 * 1000;
  const { elapsed, progress } = startTime ? flightElapsed(startTime, durationMinutes, speedMultiplier, Date.now(), pausedAt, pausedMs) : { elapsed: 0, progress: 0 };
  const remaining = Math.max(totalMs - elapsed, 0);

  return {
    progress,
    elapsed,
    remaining,
    elapsedSeconds: Math.floor(elapsed / 1000),
    remainingSeconds: Math.floor(remaining / 1000),
    status: pausedAt !== null ? 'Paused' : getFlightStatus(progress, getTimeline(durationMinutes)),
  };
}
