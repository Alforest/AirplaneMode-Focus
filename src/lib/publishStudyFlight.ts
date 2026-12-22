import { privatePremiumFlights } from './privatePreview';
import { useFlightStore } from '../store/flightStore';
import { flightElapsed } from './activeFlight';
import { supabase } from './supabase';

export function startStudyFlightPublishing() {
  const client = supabase;
  if (!client || privatePremiumFlights) return;

  let published: { session: string; key: string } | undefined;
  let pending = false;
  let running = false;

  async function sync() {
    pending = true;
    if (running || !client) return;
    running = true;
    try {
      while (pending) {
        pending = false;
        const state = useFlightStore.getState();
        const { phase, sessionId, departure, destination, flightInfo, startTime, durationMinutes, pausedAt, pausedMs, speedMultiplier } = state;
        const active = !state.privateSession && phase === 'tracker' && pausedAt === null && speedMultiplier === 1;
        if (published && (!active || published.session !== sessionId)) {
          // Serialize removal after any in-flight publish so it cannot resurrect a plane.
          await client.rpc('remove_study_flight', { p_key: published.key }).abortSignal(AbortSignal.timeout(8000));
          published = undefined;
          pending = true;
          continue;
        }
        if (!active || !sessionId || !departure || !destination || startTime === null) continue;
        const { remaining } = flightElapsed(startTime, durationMinutes, speedMultiplier, Date.now(), pausedAt, pausedMs);
        if (remaining <= 0) continue;
        published ??= { session: sessionId, key: crypto.randomUUID() };
        await client.rpc('publish_study_flight', {
          p_key: published.key,
          p_departure: departure.iata,
          p_destination: destination.iata,
          p_duration_ms: durationMinutes * 60000,
          p_remaining_ms: Math.ceil(remaining),
          p_aircraft: flightInfo?.aircraft || null,
        }).abortSignal(AbortSignal.timeout(8000));
      }
    } finally {
      running = false;
    }
  }

  const update = () => { void sync().catch(() => undefined); };
  useFlightStore.subscribe((state, previous) => {
    if (state.phase !== previous.phase || state.sessionId !== previous.sessionId ||
        state.pausedAt !== previous.pausedAt || state.speedMultiplier !== previous.speedMultiplier) update();
  });
  window.setInterval(update, 20000);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') update();
  });
}
