import { distanceKm } from './places.js?v=enok-8';
import { ENOK_MMSI, ENOK_URL } from './map.js?v=enok-8';

export const minute = 60_000;
export const week = 7 * 24 * 60 * minute;
export const stale = point => !point || Date.now() - point.time > 30 * minute;
export const stationary = point => point.speed === null || point.speed <= 1;
export const near = (a, b) => distanceKm(a, b) <= 0.1;

export function parseTrack(data, from, to) {
  const props = data?.properties;
  if (data?.id !== ENOK_MMSI || props?.mmsi !== ENOK_MMSI) throw new Error('AIS-svaret gäller inte Enok.');
  if (data.geometry === null) return [];
  const sources = Object.keys(data.attribution || {});
  if (!sources.length || sources.some(key => !['aishub', 'aisstream'].includes(key))) throw new Error('Okänd AIS-källa.');
  const coords = data.geometry?.type === 'Point' ? [data.geometry.coordinates]
    : data.geometry?.type === 'LineString' ? data.geometry.coordinates : null;
  if (!Array.isArray(coords) || !Array.isArray(props.times) || coords.length !== props.times.length) {
    throw new Error('Ofullständigt AIS-svar.');
  }
  const points = [];
  for (const [i, pair] of coords.entries()) {
    if (!Array.isArray(pair) || pair.length !== 2) continue;
    const [longitude, latitude] = pair;
    const time = Date.parse(props.times[i]);
    if (!Number.isFinite(longitude) || Math.abs(longitude) > 180 || !Number.isFinite(latitude) || Math.abs(latitude) > 90 ||
        !Number.isFinite(time) || time < from || time > to) continue;
    const speed = props.sog?.[i], course = props.cog?.[i];
    points.push({ longitude, latitude, time,
      speed: Number.isFinite(speed) && speed >= 0 && speed < 102.3 ? speed : null,
      course: Number.isFinite(course) && course >= 0 && course < 360 ? course : null });
  }
  return points.sort((a, b) => a.time - b.time).filter((p, i, all) => !i || p.time !== all[i - 1].time);
}

export async function fetchTrack(from, to, signal) {
  let points = [];
  // Work backwards from the newest reports. Bound requests even for a very busy week.
  for (let page = 0; page < 3; page++) {
    const params = new URLSearchParams({ from: new Date(from).toISOString(), to: new Date(to).toISOString(), interval: '0', limit: '1000' });
    const response = await fetch(ENOK_URL + '/track?' + params, { signal, cache: 'no-store', credentials: 'omit' });
    if (!response.ok) throw new Error(response.status === 429 ? 'För många AIS-anrop. Försök igen om en minut.' : 'AIS-tjänsten svarade inte.');
    const data = await response.json();
    const batch = parseTrack(data, from, to);
    points = batch.concat(points);
    if (!data.properties.truncated) return { points, truncated: false };
    if (!batch.length || batch[0].time <= from) break;
    to = batch[0].time - 1;
  }
  return { points, truncated: true };
}

// A long silence is not evidence that the vessel stayed in one spot.
export function findStops(points) {
  const stops = [];
  let start = -1;
  for (const [i, point] of points.entries()) {
    if (!stationary(point)) { start = -1; continue; }
    if (start < 0 || !near(points[start], point) || point.time - points[i - 1].time > 180 * minute) start = i;
    if (i - start >= 4 && point.time - points[start].time >= 720 * minute && !stops.some(stop => near(stop, point))) {
      stops.push({ ...points[start], index: start });
    }
  }
  return stops;
}

export function analyseTrips(points, savedHomes = []) {
  const stops = findStops(points);
  // An extended stop away must not silently end an active trip.
  const homes = savedHomes.length ? savedHomes : stops.slice(0, 1);
  const trips = [];
  let home, lastHome = -1, outside = -1, arrival = -1, active;
  for (const [i, point] of points.entries()) {
    const inside = homes.find(h => near(h, point));
    if (!active) {
      if (inside) { home = inside; lastHome = i; outside = -1; continue; }
      if (!home || distanceKm(home, point) < 0.15) { outside = -1; continue; }
      if (outside === -1) { outside = i; continue; }
      active = { start: lastHome, departed: outside, end: null, home };
      trips.push(active);
    }
    if (!inside || !stationary(point)) { arrival = -1; continue; }
    if (arrival < 0 || !near(inside, points[arrival]) || point.time - points[i - 1].time > 60 * minute) arrival = i;
    if (point.time - points[arrival].time >= 5 * minute) {
      active.end = arrival;
      active = null;
      home = inside;
      lastHome = i;
      arrival = outside = -1;
    }
  }
  return { trips, active, stops, home, atHome: !!home && !active && lastHome === points.length - 1, returning: arrival >= 0 };
}

export function describeTrack(points) {
  const segments = [];
  let gaps = 0, km = 0, max = null;
  for (const [i, point] of points.entries()) {
    if (point.speed !== null) max = Math.max(max ?? 0, point.speed);
    if (!i) continue;
    const prev = points[i - 1];
    const elapsed = point.time - prev.time;
    const distance = distanceKm(prev, point);
    if (elapsed > 10 * minute || distance / 1.852 > 80 * elapsed / (60 * minute)) { gaps++; continue; }
    if (stationary(point) && stationary(prev) && distance < 0.03) continue;
    km += distance;
    segments.push({ index: i, dashed: elapsed > 3 * minute });
  }
  return { segments, gaps, nm: km / 1.852, max };
}
