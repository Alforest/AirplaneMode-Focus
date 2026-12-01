import { randomUUID } from 'node:crypto';
import type { AirportObservation, AirportSnapshot, SharedFlight, SharedFlightPosition } from '../src/types/sharedFlight';

type Room = Omit<SharedFlight, 'boarded' | 'serverNow' | 'passengerCount'> & {
  passengers: Set<string>;
  checkAfter: number;
  positionPending?: Promise<void>;
};

type ObservationResponse = {
  hex?: string;
  flight?: string;
  lat?: number;
  lon?: number;
  alt_baro?: number | 'ground';
  gs?: number;
  track?: number;
  seen_pos?: number;
};

type RoomReply = { status: number; payload: SharedFlight | { error: string } };
const failure = (status: number, error: string): RoomReply => ({ status, payload: { error } });
const CREATION = /^\/rooms\/([A-Z]{3})\/([0-9a-f]{6})\/(15|25|30|45|60|90|120)$/;
const ROOM = /^\/rooms\/([a-f0-9-]{36})(\/board)?$/;
const REJOIN_WINDOW_MS = 24 * 60 * 60 * 1000;
const BOARDING_WINDOW_MS = 60 * 1000;
const POSITION_INTERVAL_MS = 15 * 1000;

export function createSharedFlightRooms(options: {
  recentSnapshot: (code: string) => AirportSnapshot | undefined;
  fetchPosition: (hex: string) => Promise<ObservationResponse | undefined>;
  now?: () => number;
}) {
  const rooms = new Map<string, Room>();
  const now = options.now ?? Date.now;

  function snapshot(room: Room, passengerId: string): RoomReply {
    const { passengers, checkAfter: _check, positionPending: _pending, ...data } = room;
    return { status: 200, payload: { ...data, serverNow: now(), passengerCount: passengers.size, boarded: passengers.has(passengerId) } };
  }

  async function track(room: Room) {
    if (room.positionPending) await room.positionPending;
    if (room.checkAfter > now() || room.endsAt <= now()) return;
    room.checkAfter = now() + POSITION_INTERVAL_MS;
    room.positionPending = (async () => {
      const aircraft = await options.fetchPosition(room.hex);
      if (!aircraft || aircraft.hex !== room.hex || aircraft.flight?.trim() !== room.callsign ||
          typeof aircraft.lat !== 'number' || !Number.isFinite(aircraft.lat) || Math.abs(aircraft.lat) > 90 ||
          typeof aircraft.lon !== 'number' || !Number.isFinite(aircraft.lon) || Math.abs(aircraft.lon) > 180 ||
          typeof aircraft.seen_pos !== 'number' || !Number.isFinite(aircraft.seen_pos) ||
          aircraft.seen_pos < 0 || aircraft.seen_pos > 90) return;
      const observedAt = Math.round(now() - aircraft.seen_pos * 1000);
      if (room.position && room.position.observedAt >= observedAt) return;
      room.position = {
        latitude: aircraft.lat,
        longitude: aircraft.lon,
        observedAt,
        altitude: aircraft.alt_baro,
        speed: aircraft.gs,
        heading: aircraft.track,
      };
    })().catch(() => undefined);
    await room.positionPending;
    room.positionPending = undefined;
  }

  async function handle(path: string, method: string | undefined, userId: string, owner: boolean): Promise<RoomReply> {
    const time = now();
    for (const [id, room] of rooms) if (room.endsAt + REJOIN_WINDOW_MS <= time) rooms.delete(id);

    const creation = CREATION.exec(path);
    if (creation && method === 'POST') {
      if (!owner) return failure(404, 'Shared flight unavailable.');
      const [, departure, hex, minutes] = creation;
      const active = [...rooms.values()].find(room => room.hex === hex && room.departure === departure && room.endsAt > time);
      if (active) return snapshot(active, userId);
      const observed = options.recentSnapshot(departure);
      const aircraft: AirportObservation | undefined = observed?.flights.find(flight => flight.hex === hex);
      if (!aircraft || !observed || time - observed.observedAt > 45_000) {
        return failure(409, 'This observation expired. Refresh the departures panel and choose an aircraft again.');
      }
      const durationMinutes = Number(minutes);
      const startsAt = time + BOARDING_WINDOW_MS;
      const room: Room = {
        ...aircraft,
        id: randomUUID(),
        departure,
        startsAt,
        endsAt: startsAt + durationMinutes * 60_000,
        durationMinutes,
        passengers: new Set([userId]),
        checkAfter: 0,
      };
      rooms.set(room.id, room);
      return snapshot(room, userId);
    }

    const target = ROOM.exec(path);
    const room = target && rooms.get(target[1]);
    if (!room) return failure(404, 'Shared flight unavailable.');
    if (target[2]) {
      if (method !== 'POST') return failure(405, 'Use POST to board.');
      if (room.passengers.has(userId)) return snapshot(room, userId);
      if (time >= room.startsAt) return failure(409, 'Boarding has closed.');
      room.passengers.add(userId);
      return snapshot(room, userId);
    }
    if (method !== 'GET') return failure(405, 'Use GET to read a shared flight.');
    if (room.passengers.has(userId)) await track(room);
    return snapshot(room, userId);
  }

  function feature(departure: string, aircraft: AirportObservation, startsAt: number): SharedFlight {
    const durationMinutes = 25;
    const room: Room = {
      ...aircraft, id: randomUUID(), departure, startsAt,
      endsAt: startsAt + durationMinutes * 60_000, durationMinutes,
      passengers: new Set(), checkAfter: 0,
    };
    rooms.set(room.id, room);
    const { passengers, checkAfter, ...flight } = room;
    return { ...flight, passengerCount: passengers.size, boarded: false, serverNow: now() };
  }

  return { handle, feature };
}
