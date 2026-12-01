import { useEffect, useMemo, useRef, useState } from 'react';
import mapboxgl from 'mapbox-gl';
import type { Feature, Polygon } from 'geojson';
import { useFlightStore } from '../../store/flightStore';
import { CRUISING_SPEED_KMH } from '../../utils/flightCalculations';
import type { BoardFlight } from '../../utils/departureBoard';
import type { Airport } from '../../data/airports';

const token = import.meta.env.VITE_MAPBOX_ACCESS_TOKEN;

function rangeRing(airport: Airport, minutes: number): Feature<Polygon> {
  const radians = Math.PI / 180;
  const lat = airport.lat * radians;
  const distance = Math.min(Math.PI, minutes / 60 * CRUISING_SPEED_KMH / 6371);
  const coordinates = Array.from({ length: 121 }, (_, index) => {
    const bearing = index * 3 * radians;
    const nextLat = Math.asin(Math.sin(lat) * Math.cos(distance) + Math.cos(lat) * Math.sin(distance) * Math.cos(bearing));
    const deltaLon = Math.atan2(Math.sin(bearing) * Math.sin(distance) * Math.cos(lat), Math.cos(distance) - Math.sin(lat) * Math.sin(nextLat));
    return [airport.lon + deltaLon / radians, nextLat / radians];
  });
  coordinates[coordinates.length - 1] = coordinates[0];
  return { type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [coordinates] } };
}

export default function RouteMap({ flights }: { flights: BoardFlight[] }) {
  const departure = useFlightStore(state => state.departure);
  const selectFlight = useFlightStore(state => state.selectFlight);
  const [minutes, setMinutes] = useState(120);
  const [mapError, setMapError] = useState(false);
  const [loadedMap, setLoadedMap] = useState<mapboxgl.Map | null>(null);
  const container = useRef<HTMLDivElement>(null);
  const reachable = useMemo(() => flights.filter(flight => flight.durationMinutes <= minutes), [flights, minutes]);

  useEffect(() => {
    if (!departure || !container.current || !token || token === 'pk.your_token_here') return;
    let map: mapboxgl.Map;
    setMapError(false);
    try {
      map = new mapboxgl.Map({
        accessToken: token,
        container: container.current,
        style: 'mapbox://styles/mapbox/dark-v11',
        center: [departure.lon, departure.lat],
        zoom: 2,
      });
    } catch {
      setMapError(true);
      return;
    }
    const ready = () => { map.resize(); setLoadedMap(map); };
    map.on('load', ready);
    const originLabel = document.createElement('div');
    originLabel.className = 'rounded-md border border-gold/50 bg-[#0a111f] px-2 py-1 font-mono text-xs font-bold text-gold shadow-lg';
    originLabel.textContent = departure.iata;
    const origin = new mapboxgl.Marker({ element: originLabel }).setLngLat([departure.lon, departure.lat]).addTo(map);
    return () => {
      map.off('load', ready);
      origin.remove();
      setLoadedMap(current => current === map ? null : current);
      map.remove();
    };
  }, [departure]);

  useEffect(() => {
    if (!loadedMap || !departure) return;
    const ring = rangeRing(departure, Math.max(0, minutes - 20));
    const bounds = new mapboxgl.LngLatBounds();
    for (const [longitude, latitude] of ring.geometry.coordinates[0]) {
      bounds.extend([longitude, Math.max(-85, Math.min(85, latitude))]);
    }
    loadedMap.fitBounds(bounds, { padding: 28, maxZoom: 5, duration: 350 });
    const existing = loadedMap.getSource<mapboxgl.GeoJSONSource>('focus-radius');
    if (existing) existing.setData(ring);
    else {
      loadedMap.addSource('focus-radius', { type: 'geojson', data: ring });
      loadedMap.addLayer({ id: 'focus-radius-fill', type: 'fill', source: 'focus-radius', paint: { 'fill-color': '#f0c040', 'fill-opacity': 0.14 } });
      loadedMap.addLayer({ id: 'focus-radius-edge', type: 'line', source: 'focus-radius', paint: { 'line-color': '#f0c040', 'line-width': 1.5 } });
    }

    const markers = reachable.map(flight => {
      const airport = flight.destination;
      const marker = document.createElement('button');
      marker.type = 'button';
      marker.className = 'rounded-md border border-gold/35 bg-[#0a111f] px-1.5 py-1 font-mono text-xs font-semibold text-gold shadow-sm hover:border-gold hover:bg-gold hover:text-navy focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold';
      marker.textContent = airport.iata;
      marker.title = `${airport.city} · ${flight.durationMinutes} min`;
      marker.setAttribute('aria-label', `Select ${marker.title}`);
      marker.addEventListener('click', () => selectFlight(departure, flight));
      return new mapboxgl.Marker({ element: marker }).setLngLat([airport.lon, airport.lat]).addTo(loadedMap);
    });
    return () => markers.forEach(marker => marker.remove());
  }, [loadedMap, departure, minutes, reachable, selectFlight]);

  if (!departure) return null;
  return (
    <section aria-label="Explore destinations by focus time" className="space-y-4 rounded-2xl border border-gold/15 bg-[#0a111f] p-4 sm:p-6">
        <label className="flex flex-wrap items-center justify-between gap-3 text-sm">
          <span>Focus range <strong className="ml-2 font-mono text-gold">{minutes} min</strong></span>
          <input type="range" className="accent-gold" min={30} max={660} step={5} value={minutes} onChange={event => setMinutes(Number(event.target.value))} />
        </label>
        {token && token !== 'pk.your_token_here' && <div ref={container} className={mapError ? 'hidden' : 'h-80 overflow-hidden rounded-lg bg-navy'} />}
        {mapError && <p role="status" className="text-sm">The map is unavailable. Choose a destination below.</p>}
        <div className="flex max-h-28 flex-wrap gap-2 overflow-auto">
          {reachable.map(flight => <button key={flight.destination.iata} type="button" className="rounded border border-gold/20 px-2 py-1 text-xs hover:border-gold" onClick={() => selectFlight(departure, flight)}>{flight.destination.iata} · {flight.durationMinutes} min</button>)}
          {!reachable.length && <p className="text-sm">No routes fit this focus time.</p>}
        </div>
    </section>
  );
}
