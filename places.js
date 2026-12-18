// Shared by the editor and Worker. Missing keys mean "Okänt".
const trailer = { yes: 'Ja', limited: 'Begränsad', no: 'Nej' };
const yesNo = { yes: 'Ja', no: 'Nej' };
export const infoFields = {
  turning: ['Vändplats med släp', trailer],
  parking: ['Parkering med släp', trailer],
  gate: ['Vägbom', yesNo],
  surface: ['Underlag vid sjösättning', { concrete: 'Betong', gravel: 'Grus', sand: 'Sand', grass: 'Gräs', rock: 'Berg', other: 'Annat' }],
  slope: ['Lutning', { flat: 'Flack', moderate: 'Måttlig', steep: 'Brant' }],
  access: ['Infart', { wide: 'Bred', normal: 'Normal', narrow: 'Smal' }],
  fourWheelDrive: ['Fyrhjulsdrift behövs', { ...yesNo, weather: 'Vid dåligt väglag' }],
  lighting: ['Belysning', yesNo]
};

// WGS84, north then east. A comma can be either a decimal or a separator.
export function parseCoordinates(text) {
  const input = text.trim().replace(/(\d['′°]?)\s*N\s*[,;]?\s*(?=\d)/i, '$1 ').replace(/\s*[EÖ]$/i, '');
  const number = value => Number(value.replace(',', '.'));
  const dd = /^N?\s*(\d{2}(?:[.,]\d+)?)°?(?:\s*[,;]\s*|\s+|\s*[EÖ]\s*)0?(\d{2}(?:[.,]\d+)?)°?$/i.exec(input);
  let latitude, longitude;
  if (dd) {
    latitude = number(dd[1]);
    longitude = number(dd[2]);
  } else {
    const dm = /^N?\s*(\d{2})[°\s]+(\d{1,2}(?:[.,]\d+)?)['′]?(?:\s*[,;]\s*|\s+|\s*[EÖ]\s*)0?(\d{2})[°\s]+(\d{1,2}(?:[.,]\d+)?)['′]?$/i.exec(input);
    if (!dm || number(dm[2]) >= 60 || number(dm[4]) >= 60) return null;
    latitude = number(dm[1]) + number(dm[2]) / 60;
    longitude = number(dm[3]) + number(dm[4]) / 60;
  }
  if (latitude < 55 || latitude > 70 || longitude < 10 || longitude > 25) return null;
  return { latitude, longitude };
}

const timeZone = 'Europe/Stockholm';
const day = new Intl.DateTimeFormat('sv-SE', { timeZone });
const clock = new Intl.DateTimeFormat('sv-SE', { timeZone, hour: '2-digit', minute: '2-digit' });

// NOAA solar equations, approximate apparent horizon. https://gml.noaa.gov/grad/solcalc/solareqns.PDF
export function daylight({ latitude, longitude }, now = Date.now()) {
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return '';
  const midnight = Date.parse(day.format(now) + 'T00:00:00Z');
  const year = new Date(midnight).getUTCFullYear();
  const start = Date.UTC(year, 0, 1);
  const gamma = 2 * Math.PI * (midnight - start) / (Date.UTC(year + 1, 0, 1) - start);
  const { cos, sin, acos, PI } = Math;
  const rad = PI / 180;
  const equation = 229.18 * (0.000075 + 0.001868 * cos(gamma) - 0.032077 * sin(gamma)
    - 0.014615 * cos(2 * gamma) - 0.040849 * sin(2 * gamma));
  const declination = 0.006918 - 0.399912 * cos(gamma) + 0.070257 * sin(gamma)
    - 0.006758 * cos(2 * gamma) + 0.000907 * sin(2 * gamma)
    - 0.002697 * cos(3 * gamma) + 0.00148 * sin(3 * gamma);
  const lat = latitude * rad;
  const angle = (cos(90.833 * rad) - sin(lat) * sin(declination)) / (cos(lat) * cos(declination));
  if (angle < -1) return 'Midnattssol';
  if (angle > 1) return 'Polarnatt';
  const noon = 720 - 4 * longitude - equation;
  const halfDay = 4 * acos(angle) / rad;
  const time = minutes => clock.format(midnight + Math.round(minutes) * 60000);
  return `Sol upp ${time(noon - halfDay)} · ned ${time(noon + halfDay)}`;
}

export const distanceKm = (a, b) => {
  const radians = value => value * Math.PI / 180;
  const dLat = radians(b.latitude - a.latitude);
  const dLon = radians(b.longitude - a.longitude);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(radians(a.latitude)) * Math.cos(radians(b.latitude)) * Math.sin(dLon / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
};
