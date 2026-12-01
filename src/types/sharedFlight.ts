export type AirportObservation = {
  hex: string;
  callsign: string;
  destination: string;
  aircraft?: string;
};

export type AirportSnapshot = { flights: AirportObservation[]; observedAt: number };

export type SharedFlightPosition = {
  latitude: number;
  longitude: number;
  observedAt: number;
  altitude?: number | 'ground';
  speed?: number;
  heading?: number;
};

export type SharedFlight = AirportObservation & {
  id: string;
  departure: string;
  startsAt: number;
  endsAt: number;
  durationMinutes: number;
  serverNow: number;
  passengerCount: number;
  boarded: boolean;
  position?: SharedFlightPosition;
};
