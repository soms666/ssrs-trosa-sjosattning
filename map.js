const ENOK_MMSI = 265607040;
const ENOK_URL = `https://ais.openwaters.io/v1/vessels/${ENOK_MMSI}`;

export function currentEnokPosition(data, now = Date.now()) {
  const props = data?.properties;
  const coordinates = data?.geometry?.coordinates;
  const reportedAt = Date.parse(props?.seen);
  if (props?.mmsi !== ENOK_MMSI || props?.msg_type !== 'PositionReport' || props?.source !== 'aishub'
    || !Array.isArray(coordinates) || coordinates.length !== 2
    || !Number.isFinite(coordinates[0]) || !Number.isFinite(coordinates[1])
    || Math.abs(coordinates[0]) > 180 || Math.abs(coordinates[1]) > 90
    || !Number.isFinite(reportedAt) || reportedAt > now + 60_000 || now - reportedAt > 30 * 60_000) return null;
  return { coordinates, reportedAt, speed: props.sog };
}

export async function createPlacesMap(container, status, enokStatus, enokCredit) {
  const gl = await import('./assets/maplibre/maplibre-gl.mjs');
  gl.setWorkerUrl(new URL('./assets/maplibre/maplibre-gl-worker.mjs', import.meta.url).href);
  const map = new gl.Map({
    container,
    style: 'https://tiles.openfreemap.org/styles/liberty',
    center: [17.3, 58.9],
    zoom: 8
  });
  map.addControl(new gl.NavigationControl({ showCompass: false }), 'top-right');
  let markers = [];
  let enokMarker;
  let enokRequest = 0;

  async function showEnok(focus = false) {
    const request = ++enokRequest;
    enokStatus.textContent = 'Hämtar Enoks senaste AIS-position…';
    try {
      const response = await fetch(ENOK_URL, { cache: 'no-store', signal: AbortSignal.timeout(10_000) });
      if (!response.ok) throw new Error('AIS-tjänsten svarade inte.');
      const data = await response.json();
      if (request !== enokRequest) return;
      enokMarker?.remove();
      enokMarker = null;
      const position = currentEnokPosition(data);
      const reported = data?.properties?.seen ? new Date(data.properties.seen) : null;
      const time = reported && Number.isFinite(reported.getTime()) ? reported.toLocaleString('sv-SE', { dateStyle: 'short', timeStyle: 'short' }) : 'okänd tid';
      if (!position) {
        enokStatus.textContent = `Ingen aktuell positionsrapport för Enok. Senaste AIS-meddelande: ${time}.`;
        return;
      }
      const pin = document.createElement('button');
      pin.type = 'button'; pin.className = 'enok-pin'; pin.textContent = 'ENOK'; pin.setAttribute('aria-label', 'Rescue Enoks senaste AIS-position');
      const popup = document.createElement('div'); popup.className = 'map-popup';
      const title = document.createElement('strong'); title.textContent = 'Rescue Enok';
      const details = document.createElement('span'); details.textContent = `AIS-rapport ${time}${Number.isFinite(position.speed) ? ` · ${position.speed.toFixed(1)} knop` : ''}`;
      const link = document.createElement('a'); link.href = 'https://openwaters.io/ais/vessels/265607040-rescue-enok'; link.target = '_blank'; link.rel = 'noopener noreferrer'; link.textContent = 'Visa hos Open Waters AIS';
      popup.append(title, details, link);
      enokMarker = new gl.Marker({ element: pin }).setLngLat(position.coordinates).setPopup(new gl.Popup({ offset: 16 }).setDOMContent(popup)).addTo(map);
      enokStatus.textContent = `Rescue Enok · senaste positionsrapport ${time}. Uppdateras varje minut medan kartan är öppen.`;
      const aishub = document.createElement('a'); aishub.href = 'https://www.aishub.net/'; aishub.target = '_blank'; aishub.rel = 'noopener noreferrer'; aishub.textContent = 'AISHub';
      if (!enokCredit.querySelector('a[href="https://www.aishub.net/"]')) enokCredit.querySelector('a').after(' · ', aishub);
      if (focus) map.flyTo({ center: position.coordinates, zoom: Math.max(map.getZoom(), 11) });
    } catch {
      if (request !== enokRequest) return;
      enokMarker?.remove(); enokMarker = null;
      enokStatus.textContent = 'AIS-positionen kunde inte hämtas. Försök igen senare.';
    }
  }

  setInterval(() => {
    if (!container.closest('section').hidden && !document.hidden) showEnok();
  }, 60_000);

  function update(places) {
    markers.forEach(marker => marker.remove());
    markers = [];
    const bounds = new gl.LngLatBounds();
    for (const place of places) {
      if (!Number.isFinite(place.latitude) || !Number.isFinite(place.longitude)) continue;
      const position = [place.longitude, place.latitude];
      const pin = document.createElement('button');
      pin.type = 'button';
      pin.className = `map-pin${place.verifiedAt ? ' verified' : ''}`;
      pin.setAttribute('aria-label', `Visa ${place.name} på kartan`);
      const popup = document.createElement('div'); popup.className = 'map-popup';
      const title = document.createElement('strong'); title.textContent = place.name; popup.append(title);
      if (place.verifiedAt) { const verified = document.createElement('span'); verified.textContent = 'Verifierad på plats'; popup.append(verified); }
      const google = document.createElement('a'); google.textContent = 'Google Maps'; google.href = place.mapUrl || place.googleUrl || `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${place.latitude},${place.longitude}`)}`; google.target = '_blank'; google.rel = 'noopener noreferrer';
      const apple = document.createElement('a'); apple.textContent = 'Apple Kartor'; apple.href = `https://maps.apple.com/?${new URLSearchParams({ daddr: `${place.latitude},${place.longitude}`, dirflg: 'd' })}`; apple.target = '_blank'; apple.rel = 'noopener noreferrer';
      popup.append(google, apple);
      markers.push(new gl.Marker({ element: pin }).setLngLat(position).setPopup(new gl.Popup({ offset: 16 }).setDOMContent(popup)).addTo(map));
      bounds.extend(position);
    }
    status.textContent = `${markers.length} av ${places.length} platser visas på kartan${markers.length < places.length ? '. Platser utan koordinater visas inte.' : '.'}`;
    if (markers.length) map.fitBounds(bounds, { padding: 45, maxZoom: 12, duration: 0 });
  }

  return { update, showEnok, resize: () => map.resize() };
}
