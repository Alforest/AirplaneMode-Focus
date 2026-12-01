import type { CompletedFlight } from '../../types/history';
import { greatCircleArc } from '../../utils/flightCalculations';
import { personalTime } from '../../utils/personalStats';
import { passportHighlights, type passportStats } from './passportStats';
import land from './passportLand.json';

export const passportSize = { width: 1080, height: 1120 };

function drawRouteMap(ctx: CanvasRenderingContext2D, flights: CompletedFlight[]) {
  const left = 58, top = 224, width = 964, height = 435;
  const project = (lon: number, lat: number) => [left + (lon + 180) / 360 * width, top + (90 - lat) / 162 * height] as const;

  ctx.save();
  ctx.beginPath();
  ctx.roundRect(left, top, width, height, 18);
  ctx.clip();
  ctx.fillStyle = '#0b1726';
  ctx.fillRect(left, top, width, height);

  ctx.strokeStyle = '#29404f';
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let lon = -150; lon <= 150; lon += 30) {
    ctx.moveTo(...project(lon, 90));
    ctx.lineTo(...project(lon, -72));
  }
  for (let lat = -60; lat <= 60; lat += 30) {
    ctx.moveTo(...project(-180, lat));
    ctx.lineTo(...project(180, lat));
  }
  ctx.stroke();

  ctx.fillStyle = '#24384a';
  ctx.strokeStyle = '#527081';
  for (const polygon of land.polygons) {
    ctx.beginPath();
    for (const ring of polygon) {
      ring.forEach(([lon, lat], index) => {
        if (index === 0) ctx.moveTo(...project(lon, lat));
        else ctx.lineTo(...project(lon, lat));
      });
      ctx.closePath();
    }
    ctx.fill('evenodd');
    ctx.stroke();
  }

  const routes = new Map<string, CompletedFlight>();
  const airports = new Map<string, CompletedFlight['destination']>();
  for (const flight of flights) {
    routes.set([flight.departure.iata, flight.destination.iata].sort().join('-'), flight);
    for (const airport of [flight.departure, flight.destination]) airports.set(airport.iata, airport);
  }

  ctx.lineCap = 'round';
  ctx.strokeStyle = routes.size > 100 ? '#f1c96e66' : '#f1c96eaa';
  ctx.lineWidth = routes.size > 100 ? 1.1 : 1.8;
  for (const { departure, destination } of routes.values()) {
    const arc = greatCircleArc(departure.lat, departure.lon, destination.lat, destination.lon);
    // The arc helper unwraps longitude. Copy the line across the map seam
    // so a Pacific crossing appears on both edges instead of spanning the map.
    ctx.beginPath();
    for (const shift of [-360, 0, 360]) {
      arc.forEach(([lon, lat], index) => {
        if (index === 0) ctx.moveTo(...project(lon + shift, lat));
        else ctx.lineTo(...project(lon + shift, lat));
      });
    }
    ctx.stroke();
  }

  ctx.fillStyle = '#ffdf91';
  ctx.strokeStyle = '#0b1726';
  ctx.lineWidth = 1.2;
  for (const airport of airports.values()) {
    const [x, y] = project(airport.lon, airport.lat);
    ctx.beginPath();
    ctx.arc(x, y, airports.size > 90 ? 2 : 3.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  }
  ctx.restore();
  ctx.strokeStyle = '#526050';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.roundRect(left, top, width, height, 18);
  ctx.stroke();
}

export function drawPassport(canvas: HTMLCanvasElement, flights: CompletedFlight[], stats: ReturnType<typeof passportStats>, nickname?: string) {
  const { width, height } = passportSize;
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const background = ctx.createLinearGradient(0, 0, width, height);
  background.addColorStop(0, '#121e30');
  background.addColorStop(1, '#080e19');
  ctx.fillStyle = background;
  ctx.fillRect(0, 0, width, height);
  ctx.strokeStyle = '#f0c04055';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.roundRect(24, 24, width - 48, height - 48, 28);
  ctx.stroke();

  ctx.fillStyle = '#f0c040';
  ctx.font = '600 22px monospace';
  ctx.fillText('FOCUSFLIGHT', 58, 82);
  ctx.textAlign = 'right';
  ctx.fillText('TRAVEL RECORD', 1022, 82);
  ctx.textAlign = 'left';
  ctx.font = '64px Georgia, serif';
  ctx.fillStyle = '#f7f0df';
  ctx.fillText('Traveler passport', 58, 158);
  ctx.fillStyle = '#b6c3d6';
  ctx.font = '24px system-ui, sans-serif';
  ctx.fillText(nickname ? `${nickname}  ·  All-time flight log` : 'All-time flight log', 60, 195, 960);

  drawRouteMap(ctx, flights);

  const totals = [
    ['FLIGHTS', stats.flightCount.toLocaleString()],
    ['FOCUS TIME', personalTime(stats.totalMinutes)],
    ['DISTANCE', `${stats.distanceKm.toLocaleString()} km`],
    ['AIRPORTS', stats.airports.toLocaleString()],
  ];
  totals.forEach(([label, value], index) => {
    const x = 60 + index * 245;
    ctx.fillStyle = '#b6c3d6';
    ctx.font = '19px monospace';
    ctx.fillText(label, x, 707);
    ctx.fillStyle = '#f8d581';
    ctx.font = 'bold 39px system-ui, sans-serif';
    ctx.fillText(value, x, 759, 226);
  });
  ctx.strokeStyle = '#f0c04035';
  ctx.beginPath();
  ctx.moveTo(60, 789);
  ctx.lineTo(1020, 789);
  ctx.stroke();

  passportHighlights(stats).forEach(([label, value], index) => {
    const x = 60 + index % 3 * 327;
    const y = 829 + Math.floor(index / 3) * 87;
    ctx.fillStyle = '#b6c3d6';
    ctx.font = '20px system-ui, sans-serif';
    ctx.fillText(label, x, y);
    ctx.fillStyle = '#f7f0df';
    ctx.font = '600 31px system-ui, sans-serif';
    ctx.fillText(value, x, y + 39, 301);
  });

  ctx.fillStyle = '#b6c3d6';
  ctx.font = '18px monospace';
  ctx.fillText(`${stats.countries} countries and territories · Route lines connect logged airports`, 60, 1053);
  ctx.textAlign = 'right';
  ctx.fillText('Map: Natural Earth', 1020, 1081);
}
