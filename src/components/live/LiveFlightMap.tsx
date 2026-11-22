import { useEffect, useMemo, useRef, useState } from 'react';
import mapboxgl from 'mapbox-gl';
import type { FeatureCollection, LineString, Point } from 'geojson';
import { findAirportByIata } from '../../data/airports';
import { bearingDeg, greatCircleArc, haversineKm } from '../../utils/flightCalculations';
import { arcFraction, getTimeline } from '../../utils/flightPhases';
import { supabase } from '../../lib/supabase';
import 'mapbox-gl/dist/mapbox-gl.css';
import './liveFlightMap.css';

type Snapshot = {
  id: string;
  departure: string;
  destination: string;
  duration_ms: number;
  remaining_ms: number;
  lease_ms: number;
};

function makeFlight(row: Snapshot, receivedAt: number) {
  const departure = findAirportByIata(row.departure);
  const destination = findAirportByIata(row.destination);
  if (!departure || !destination) return [];
  return [{
    id: row.id, departure, destination, duration: row.duration_ms,
    endsAt: receivedAt + row.remaining_ms,
    expiresAt: receivedAt + row.lease_ms,
    arc: greatCircleArc(departure.lat, departure.lon, destination.lat, destination.lon),
    distance: haversineKm(departure.lat, departure.lon, destination.lat, destination.lon),
    timeline: getTimeline(row.duration_ms / 60000),
  }];
}

type Flight = ReturnType<typeof makeFlight>[number];
type FeedStatus = 'connecting' | 'live' | 'reconnecting' | 'unavailable';
const token = import.meta.env.VITE_MAPBOX_ACCESS_TOKEN;
const empty: FeatureCollection = { type: 'FeatureCollection', features: [] };

function active(flight: Flight, now: number) {
  return now < Math.min(flight.endsAt, flight.expiresAt);
}

function position(flight: Flight, now: number) {
  const progress = Math.min(1, Math.max(0, 1 - (flight.endsAt - now) / flight.duration));
  const last = flight.arc.length - 1;
  const index = arcFraction(progress, flight.timeline, flight.distance) * last;
  const start = Math.min(last - 1, Math.floor(index));
  const [lng, lat] = flight.arc[start];
  const [nextLng, nextLat] = flight.arc[start + 1];
  return {
    coordinates: [lng + (nextLng - lng) * (index - start), lat + (nextLat - lat) * (index - start)] as [number, number],
    heading: bearingDeg(lat, lng, nextLat, nextLng),
  };
}

function registerPlane(map: mapboxgl.Map) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 48;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.fillStyle = '#ffd66f';
  ctx.fill(new Path2D('M24 3 Q27 3 27 10 L27 19 L43 30 L43 34 L27 28 L27 37 L33 42 L33 45 L24 42 L15 45 L15 42 L21 37 L21 28 L5 34 L5 30 L21 19 L21 10 Q21 3 24 3 Z'));
  map.addImage('study-plane', ctx.getImageData(0, 0, 48, 48), { pixelRatio: 2 });
}

export default function LiveFlightMap() {
  const container = useRef<HTMLDivElement>(null);
  const mapRef = useRef<mapboxgl.Map | null>(null);
  const [mapStatus, setMapStatus] = useState<'loading' | 'ready' | 'unavailable'>(token ? 'loading' : 'unavailable');
  const [status, setStatus] = useState<FeedStatus>(supabase ? 'connecting' : 'unavailable');
  const [flights, setFlights] = useState<Flight[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [now, setNow] = useState(Date.now);

  useEffect(() => {
    const client = supabase;
    if (!client) return;
    const controller = new AbortController();
    let next: number;
    async function refresh() {
      if (!client) return;
      const { data, error } = await client.rpc('list_study_flights')
        .abortSignal(AbortSignal.any([controller.signal, AbortSignal.timeout(8000)]));
      if (controller.signal.aborted) return;
      if (error) {
        setStatus('reconnecting');
      } else {
        const receivedAt = Date.now();
        setFlights((data as Snapshot[]).flatMap(row => makeFlight(row, receivedAt)));
        setNow(receivedAt);
        setStatus('live');
      }
      next = window.setTimeout(refresh, 5000);
    }
    void refresh();
    return () => { controller.abort(); window.clearTimeout(next); };
  }, []);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!token || !container.current) return;
    let map: mapboxgl.Map;
    try {
      map = new mapboxgl.Map({
        container: container.current, accessToken: token, style: 'mapbox://styles/mapbox/dark-v11',
        center: [5, 22], zoom: 1.25, minZoom: 0.75, projection: 'mercator',
        dragRotate: false, pitchWithRotate: false,
      });
    } catch {
      setMapStatus('unavailable');
      return;
    }
    mapRef.current = map;
    map.addControl(new mapboxgl.NavigationControl({ showCompass: false }), 'top-right');
    map.on('load', () => {
      registerPlane(map);
      map.addSource('study-routes', { type: 'geojson', data: empty });
      map.addSource('study-planes', { type: 'geojson', data: empty });
      map.addLayer({
        id: 'study-routes', source: 'study-routes', type: 'line',
        paint: {
          'line-color': '#f0c040',
          'line-opacity': ['case', ['get', 'selected'], 0.9, 0.23],
          'line-width': ['case', ['get', 'selected'], 2, 1],
        },
      });
      map.addLayer({
        id: 'study-plane-glow', source: 'study-planes', type: 'circle',
        paint: {
          'circle-color': '#f0c040', 'circle-opacity': 0.23, 'circle-blur': 0.65,
          'circle-radius': ['case', ['get', 'selected'], 19, 13],
        },
      });
      map.addLayer({
        id: 'study-planes', source: 'study-planes', type: 'symbol',
        layout: {
          'icon-image': 'study-plane', 'icon-size': ['case', ['get', 'selected'], 1, 0.8],
          'icon-rotate': ['get', 'heading'], 'icon-rotation-alignment': 'map', 'icon-allow-overlap': true,
        },
      });
      map.on('click', 'study-planes', event => {
        const id = event.features?.[0]?.properties?.id;
        if (typeof id === 'string') setSelectedId(id);
      });
      map.on('mouseenter', 'study-planes', () => { map.getCanvas().style.cursor = 'pointer'; });
      map.on('mouseleave', 'study-planes', () => { map.getCanvas().style.cursor = ''; });
      setMapStatus('ready');
    });
    const timeout = window.setTimeout(() => {
      setMapStatus(current => current === 'ready' ? current : 'unavailable');
    }, 12000);
    return () => {
      window.clearTimeout(timeout);
      mapRef.current = null;
      map.remove();
    };
  }, []);

  const visible = useMemo(() => flights.filter(flight => active(flight, now)), [flights, now]);
  const selected = visible.find(flight => flight.id === selectedId);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || mapStatus !== 'ready') return;
    const routes = map.getSource<mapboxgl.GeoJSONSource>('study-routes');
    const planes = map.getSource<mapboxgl.GeoJSONSource>('study-planes');
    if (!routes || !planes) return;
    let routeCount = -1;
    function draw() {
      const instant = Date.now();
      const airborne = flights.filter(flight => active(flight, instant));
      if (airborne.length !== routeCount) {
        const routeData: FeatureCollection<LineString> = {
          type: 'FeatureCollection',
          features: airborne.map(flight => ({
            type: 'Feature', properties: { selected: flight.id === selectedId },
            geometry: { type: 'LineString', coordinates: flight.arc },
          })),
        };
        routes?.setData(routeData);
        routeCount = airborne.length;
      }
      const planeData: FeatureCollection<Point> = {
        type: 'FeatureCollection',
        features: airborne.map(flight => {
          const { coordinates, heading } = position(flight, instant);
          return {
            type: 'Feature', properties: { id: flight.id, heading, selected: flight.id === selectedId },
            geometry: { type: 'Point', coordinates },
          };
        }),
      };
      planes?.setData(planeData);
    }
    draw();
    if (!flights.length) return;
    const timer = window.setInterval(draw, 250);
    return () => window.clearInterval(timer);
  }, [flights, selectedId, mapStatus]);

  const statusLabel = {
    connecting: 'Connecting', live: 'Live', reconnecting: 'Reconnecting', unavailable: 'Feed unavailable',
  }[status];

  return (
    <main className="live-page">
      <header className="live-header">
        <a href="../" className="live-brand">✈ <span>FocusFlight</span></a>
        <a href="../" className="live-back">← Back to terminal</a>
      </header>
      <div className="live-content">
        <div className="live-intro">
          <div>
            <p className="live-kicker">FOCUSFLIGHT AIRSPACE</p>
            <h1>Live Study Map</h1>
            <p>See where the FocusFlight community is studying right now.</p>
          </div>
          <span className="live-badge" data-live={status === 'live'} role="status">{statusLabel}</span>
        </div>
        <div className="live-layout">
          <section className="live-map" aria-label="World map of active study flights">
            <div className="live-map-canvas" ref={container} />
            <div className="live-map-legend"><span /> Active study flight</div>
            {mapStatus !== 'ready' && <p className="live-map-message">
              {mapStatus === 'loading' ? 'Loading world map…' : 'World map unavailable'}
            </p>}
          </section>
          <aside className="live-board" aria-label="Active study flights">
            <div className="live-board-heading"><h2>In the air</h2><span>{status === 'live' || visible.length ? visible.length : '—'}</span></div>
            {visible.length ? <ul className="live-list">
              {visible.map(flight => (
                <li key={flight.id}>
                  <button type="button" aria-pressed={selected?.id === flight.id} onClick={() => {
                    setSelectedId(flight.id);
                    if (mapStatus === 'ready') mapRef.current?.easeTo({
                      center: position(flight, Date.now()).coordinates,
                      zoom: Math.max(3.3, mapRef.current.getZoom()),
                    });
                  }}>
                    <span className="live-route">{flight.departure.iata} <span>→</span> {flight.destination.iata}</span>
                    <span className="live-cities">{flight.departure.city} → {flight.destination.city}</span>
                    <span className="live-eta">{Math.ceil((flight.endsAt - now) / 60000)} min left</span>
                  </button>
                </li>
              ))}
            </ul> : <div className="live-empty">
              <div className="live-empty-icon" aria-hidden="true">✈</div>
              <h3>{status === 'live' ? 'Clear skies' : statusLabel}</h3>
              <p>{status === 'live'
                ? 'New study flights appear here shortly after takeoff.'
                : status === 'unavailable' ? 'Live flight data is unavailable.' : 'Waiting for an update from the flight feed.'}</p>
            </div>}
          </aside>
        </div>
        <p className="live-footer">Routes and positions are simulated from anonymous study sessions.</p>
      </div>
    </main>
  );
}
