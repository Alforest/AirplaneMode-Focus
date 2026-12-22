import { trackPremium } from '../../lib/premiumAnalytics';
import { useEffect, useRef, useState } from 'react';
import TrackerPage from '../tracker/TrackerPage';
import Cabin from './Cabin';
import { findAirportByIata } from '../../data/airports';
import { useAuthStore } from '../../store/authStore';
import { useHistoryStore } from '../../store/historyStore';
import type { SharedFlight } from '../../types/sharedFlight';
import { haversineKm } from '../../utils/flightCalculations';
import { AviationRequestError, aviationRequest, readRoomLink, roomLink, setRoomLink } from './aviationClient';

function SharedTrackerView({ room, close, alert, board, boarding, localNow }: {
  room: SharedFlight; close: () => void; alert: string; board: () => void; boarding: boolean; localNow: number;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [copyStatus, setCopyStatus] = useState('');
  const [showLink, setShowLink] = useState(false);
  useEffect(() => { dialog.current?.showModal(); }, []);

  const departure = findAirportByIata(room.departure);
  const destination = findAirportByIata(room.destination);
  const waiting = localNow < room.startsAt;
  const ended = localNow >= room.endsAt;
  const remainingSeconds = Math.ceil(Math.max(0, (waiting ? room.startsAt : room.endsAt) - localNow) / 1000);
  const progress = Math.max(0, Math.min(1, (localNow - room.startsAt) / (room.endsAt - room.startsAt)));
  const status = ended ? 'Session complete' : waiting ? 'Boarding' : 'In flight';

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(roomLink(room.id));
      setCopyStatus('Boarding link copied.');
    } catch {
      setShowLink(true);
      setCopyStatus('Copy the boarding link below.');
    }
  }

  return (
    <dialog ref={dialog} onCancel={event => { event.preventDefault(); close(); }}
      className="fixed inset-0 m-0 h-dvh max-h-none w-screen max-w-none overflow-y-auto bg-navy p-0 text-muted-white backdrop:bg-navy"
      aria-label={`Shared flight ${room.callsign}`}>
      {departure && destination ? <TrackerPage shared={{
        departure, destination, callsign: room.callsign, airline: 'Shared live flight', aircraft: room.aircraft,
        position: room.boarded ? room.position : undefined,
        timer: { progress, remainingSeconds, status },
        close,
        cabin: room.boarded && !ended ? <Cabin surface="shared_tracker" /> : null,
        actions: <div className="space-y-2 border-t border-gold/10 pt-3 text-sm">
          <p className="font-mono text-xs text-muted-white/65">{room.passengerCount} boarded · {room.durationMinutes} min group focus</p>
          {waiting && (room.boarded
            ? <button type="button" className="min-h-11 w-full rounded-xl border border-gold/35 bg-gold/10 px-3 text-gold hover:bg-gold/20" onClick={() => void copyLink()}>Copy boarding link</button>
            : <button type="button" disabled={boarding} className="min-h-11 w-full rounded-xl border border-gold/35 bg-gold/10 px-3 text-gold hover:bg-gold/20 disabled:opacity-50" onClick={board}>{boarding ? 'Boarding…' : 'Board shared flight'}</button>)}
          {!waiting && !room.boarded && <p>Boarding has closed.</p>}
          {room.boarded && !room.position && !ended && <p>Waiting for an aircraft signal.</p>}
          {room.boarded && room.position && <p className="text-xs text-muted-white/65">Last signal {Math.max(0, Math.floor((localNow - room.position.observedAt) / 1000))}s ago</p>}
          {copyStatus && <p role="status">{copyStatus}</p>}
          {showLink && <input className="w-full rounded bg-navy px-2 py-1" aria-label="Boarding link" readOnly value={roomLink(room.id)} onFocus={event => event.target.select()} />}
          {alert && <p role="status">{alert}</p>}
          <a className="block text-xs text-muted-white/65 underline hover:text-gold" href="https://flyitalyadsb.com/" target="_blank" rel="noreferrer">Aircraft data by FlyItalyADSB</a>
        </div>,
      }} /> : <div className="p-6"><button type="button" className="text-gold" onClick={close}>← Back</button><p>Route details unavailable.</p></div>}
    </dialog>
  );
}

export default function SharedFlightRoom() {
  const userId = useAuthStore(state => state.user?.id);
  const [roomId, setRoomId] = useState(readRoomLink);
  const [room, setRoom] = useState<SharedFlight>();
  const [alert, setAlert] = useState('');
  const [boarding, setBoarding] = useState(false);
  const [localNow, setLocalNow] = useState(Date.now);
  const serverOffset = useRef(0);

  useEffect(() => {
    const update = () => setRoomId(readRoomLink());
    window.addEventListener('focusflight-preview-room', update);
    return () => window.removeEventListener('focusflight-preview-room', update);
  }, []);

  useEffect(() => {
    if (!roomId) return;
    try { sessionStorage.setItem('focusflight-preview-room', roomId); } catch { /* The current URL is still available. */ }
  }, [roomId]);

  useEffect(() => {
    setRoom(undefined);
    setAlert('');
    if (!userId || !roomId) return;
    const abort = new AbortController();
    let pending = false;

    async function refresh() {
      if (pending || document.hidden || abort.signal.aborted) return;
      pending = true;
      try {
        const next = await aviationRequest<SharedFlight>(`rooms/${roomId}`, { signal: abort.signal });
        if (abort.signal.aborted) return;
        serverOffset.current = next.serverNow - Date.now();
        setLocalNow(next.serverNow);
        setRoom(next);
        setAlert('');
        if (next.boarded && next.serverNow >= next.endsAt) {
          const history = useHistoryStore.getState();
          const departure = findAirportByIata(next.departure);
          const destination = findAirportByIata(next.destination);
          if (history.owner !== userId || !departure || !destination) return;
          window.clearInterval(refreshTimer);
          window.clearInterval(clock);
          history.addFlight({
            id: next.id,
            departure,
            destination,
            durationMinutes: next.durationMinutes,
            distanceKm: Math.round(haversineKm(departure.lat, departure.lon, destination.lat, destination.lon)),
            date: new Date(next.endsAt).toISOString(),
            flightNumber: next.callsign,
            airline: 'Shared live flight',
          });
        }
      } catch (cause) {
        if (abort.signal.aborted) return;
        if (cause instanceof AviationRequestError && [401, 403, 404].includes(cause.status)) setRoom(undefined);
        setAlert(cause instanceof Error ? cause.message : 'Shared flight unavailable.');
      } finally {
        pending = false;
      }
    }
    void refresh();
    const refreshTimer = window.setInterval(refresh, 5000);
    const clock = window.setInterval(() => setLocalNow(Date.now() + serverOffset.current), 500);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      abort.abort();
      window.clearInterval(refreshTimer);
      window.clearInterval(clock);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [roomId, userId]);

  async function board() {
    if (!roomId || boarding) return;
    setBoarding(true);
    try {
      const boardedRoom = await aviationRequest<SharedFlight>(`rooms/${roomId}/board`, { method: 'POST' });
      setRoom(boardedRoom);
      if (boardedRoom.boarded) trackPremium('premium_feature_used', { feature: 'live', surface: 'shared_tracker' });
      setAlert('');
    } catch (cause) {
      setAlert(cause instanceof Error ? cause.message : 'Unable to board.');
    } finally {
      setBoarding(false);
    }
  }

  function close() {
    setRoom(undefined);
    setRoomLink(null);
  }

  if (!roomId || !userId) return null;
  if (!room) {
    if (!alert) return null;
    return <p role="status" className="mx-auto flex max-w-4xl justify-between gap-3 px-4 py-2 text-sm">{alert}<button type="button" className="text-gold underline" onClick={close}>Dismiss</button></p>;
  }
  return <SharedTrackerView key={room.id} room={room} close={close} alert={alert} board={() => void board()} boarding={boarding} localNow={localNow} />;
}
