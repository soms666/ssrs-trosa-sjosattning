const ENOK_MMSI = 265607040;
const ENOK_URL = `https://ais.openwaters.io/v1/vessels/${ENOK_MMSI}`;
const ICE_LABELS = { 'ice-free': 'Isfritt', 'partial-ice': 'Delvis is', ice: 'Is vid platsen' };
const decimal = new Intl.NumberFormat('sv-SE', { minimumFractionDigits: 1, maximumFractionDigits: 1 });

export function smhiForecastUrl(place) {
  return `https://opendata-download-metfcst.smhi.se/api/category/snow1g/version/1/geotype/point/lon/${place.longitude.toFixed(6)}/lat/${place.latitude.toFixed(6)}/data.json?timeseries=4&parameters=air_temperature,wind_from_direction,wind_speed,wind_speed_of_gust`;
}

export function forecastForPlace(data, now = Date.now()) {
  const created = Date.parse(data?.createdTime);
  if (!Number.isFinite(created) || created > now + 10 * 60_000 || now - created > 3 * 60 * 60_000) return null;
  const item = (Array.isArray(data?.timeSeries) ? data.timeSeries : []).find(entry => {
    const time = Date.parse(entry.time);
    const values = entry.data;
    return Number.isFinite(time) && time >= now - 60 * 60_000 && time <= now + 3 * 60 * 60_000
      && Number.isFinite(values?.air_temperature) && Math.abs(values.air_temperature) < 100
      && Number.isFinite(values?.wind_speed) && values.wind_speed >= 0 && values.wind_speed < 100;
  });
  return item ? { time: item.time, createdTime: data.createdTime, ...item.data } : null;
}

export function latestEnokPosition(data, now = Date.now()) {
  const props = data?.properties;
  const coordinates = data?.geometry?.coordinates;
  const reportedAt = Date.parse(props?.times?.[0]);
  if (data?.id !== ENOK_MMSI || props?.mmsi !== ENOK_MMSI || !data?.attribution?.aishub || data?.geometry?.type !== 'Point'
    || !Array.isArray(coordinates) || coordinates.length !== 2
    || !Number.isFinite(coordinates[0]) || !Number.isFinite(coordinates[1])
    || Math.abs(coordinates[0]) > 180 || Math.abs(coordinates[1]) > 90
    || !Number.isFinite(reportedAt) || reportedAt > now + 60_000) return null;
  return { coordinates, reportedAt, speed: props.sog?.[0], stale: now - reportedAt > 30 * 60_000 };
}

export async function createPlacesMap(container, status, enokStatus, enokCredit, detailCard, apiUrl, getAuthToken) {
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
  const weatherCache = new Map();

  function weatherFor(place) {
    const key = `${place.latitude},${place.longitude}`;
    const cached = weatherCache.get(key);
    if (cached && cached.until > Date.now()) return cached.promise;
    const url = smhiForecastUrl(place);
    const promise = fetch(url, { signal: AbortSignal.timeout(10_000) }).then(response => {
      if (!response.ok) throw new Error('SMHI svarade inte.');
      return response.json();
    }).then(data => forecastForPlace(data));
    weatherCache.set(key, { promise, until: Date.now() + 15 * 60_000 });
    promise.catch(() => weatherCache.delete(key));
    return promise;
  }

  function showIceReport(element, report) {
    if (!report) { element.textContent = 'Isläge: Ingen lokal rapport finns.'; return; }
    const time = new Date(report.createdAt);
    const old = !Number.isFinite(time.getTime()) || Date.now() - time.getTime() > 24 * 60 * 60_000;
    const date = Number.isFinite(time.getTime()) ? time.toLocaleString('sv-SE', { dateStyle: 'short', timeStyle: 'short' }) : 'okänd tid';
    element.textContent = `Isläge, ${old ? 'äldre rapport' : 'användarrapport'}: ${ICE_LABELS[report.condition] || 'Okänt'} · ${date} · ${report.name}${report.note ? ` · ${report.note}` : ''}.`;
  }

  async function loadIce(place, element) {
    element.textContent = 'Isläge: Hämtar senaste rapport…';
    try {
      const response = await fetch(`${apiUrl}/ice?${new URLSearchParams({ place: place.id })}`, { signal: AbortSignal.timeout(10_000) });
      if (!response.ok) throw new Error();
      showIceReport(element, (await response.json()).report);
    } catch { element.textContent = 'Isläge: Rapporten kunde inte hämtas.'; }
  }

  async function showEnok(focus = false) {
    const request = ++enokRequest;
    enokStatus.textContent = 'Hämtar Enoks senaste AIS-position…';
    try {
      const from = new Date(Date.now() - 365 * 24 * 60 * 60_000).toISOString();
      const response = await fetch(`${ENOK_URL}/track?${new URLSearchParams({ interval: '0', limit: '1', from })}`, { cache: 'no-store', signal: AbortSignal.timeout(10_000) });
      if (!response.ok) throw new Error('AIS-tjänsten svarade inte.');
      const data = await response.json();
      if (request !== enokRequest) return;
      enokMarker?.remove();
      enokMarker = null;
      const position = latestEnokPosition(data);
      const checked = new Date().toLocaleTimeString('sv-SE');
      if (!position) {
        enokStatus.textContent = `Ingen AIS-position för Enok hittades det senaste året. Kontrollerat ${checked}.`;
        return;
      }
      const time = new Date(position.reportedAt).toLocaleString('sv-SE', { dateStyle: 'short', timeStyle: 'short' });
      const pin = document.createElement('button');
      pin.type = 'button'; pin.className = `enok-pin${position.stale ? ' stale' : ''}`; pin.textContent = 'ENOK'; pin.setAttribute('aria-label', `Rescue Enoks ${position.stale ? 'inaktuella' : 'aktuella'} AIS-position från ${time}`);
      const popup = document.createElement('div'); popup.className = 'map-popup';
      const title = document.createElement('strong'); title.textContent = 'Rescue Enok';
      const details = document.createElement('span'); details.textContent = `Senast kända AIS-position ${time}${Number.isFinite(position.speed) ? ` · ${position.speed.toFixed(1)} knop` : ''}${position.stale ? ' · Inaktuell position' : ''}`;
      const link = document.createElement('a'); link.href = 'https://openwaters.io/ais/vessels/265607040-rescue-enok'; link.target = '_blank'; link.rel = 'noopener noreferrer'; link.textContent = 'Visa hos Open Waters AIS';
      popup.append(title, details, link);
      enokMarker = new gl.Marker({ element: pin }).setLngLat(position.coordinates).setPopup(new gl.Popup({ offset: 16 }).setDOMContent(popup)).addTo(map);
      enokStatus.textContent = `Rescue Enok · ${position.stale ? 'inaktuell, senast känd position' : 'aktuell position'} ${time}. Kontrollerat ${checked}; ny kontroll varje minut medan kartan är öppen.`;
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
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && !container.closest('section').hidden) showEnok();
  });

  function update(places) {
    markers.forEach(marker => marker.remove());
    markers = [];
    detailCard.hidden = true;
    detailCard.replaceChildren();
    const bounds = new gl.LngLatBounds();
    for (const place of places) {
      if (!Number.isFinite(place.latitude) || !Number.isFinite(place.longitude)) continue;
      const position = [place.longitude, place.latitude];
      const pin = document.createElement('button');
      pin.type = 'button';
      pin.className = `map-pin${place.verifiedAt ? ' verified' : ''}`;
      pin.setAttribute('aria-label', `Visa ${place.name} på kartan`);
      const popup = document.createElement('div'); popup.className = 'map-popup';
      const close = document.createElement('button'); close.type = 'button'; close.className = 'map-detail-close'; close.textContent = 'Stäng platskort'; close.addEventListener('click', () => { detailCard.hidden = true; detailCard.replaceChildren(); });
      const title = document.createElement('strong'); title.textContent = place.name; popup.append(title);
      if (place.verifiedAt) { const verified = document.createElement('span'); verified.textContent = 'Verifierad på plats'; popup.append(verified); }
      const google = document.createElement('a'); google.textContent = 'Google Maps'; google.href = place.mapUrl || place.googleUrl || `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${place.latitude},${place.longitude}`)}`; google.target = '_blank'; google.rel = 'noopener noreferrer';
      const apple = document.createElement('a'); apple.textContent = 'Apple Kartor'; apple.href = `https://maps.apple.com/?${new URLSearchParams({ daddr: `${place.latitude},${place.longitude}`, dirflg: 'd' })}`; apple.target = '_blank'; apple.rel = 'noopener noreferrer';
      const weather = document.createElement('p'); weather.textContent = 'SMHI-prognos: Hämtas…';
      const weatherSource = document.createElement('a'); weatherSource.href = 'https://www.smhi.se/data/sok-oppna-data-i-utforskaren/meteorologisk-prognos-api'; weatherSource.target = '_blank'; weatherSource.rel = 'noopener noreferrer'; weatherSource.textContent = 'Källa: SMHI:s punktprognos, avrundade värden';
      const ice = document.createElement('p'); ice.textContent = 'Isläge: Hämtas…';
      const iceMap = document.createElement('a'); iceMap.href = 'https://www.smhi.se/vader/vader-till-havs/is-till-havs'; iceMap.target = '_blank'; iceMap.rel = 'noopener noreferrer'; iceMap.textContent = 'SMHI:s iskarta (kust, Mälaren, Vänern)';
      const loginHint = document.createElement('p'); loginHint.textContent = 'Logga in via menyn för att rapportera isläge.';
      const form = document.createElement('form'); form.className = 'ice-report-form'; form.hidden = true;
      form.innerHTML = '<label>Rapportera isläge<select name="condition" required><option value="">Välj isläge</option><option value="ice-free">Isfritt vid platsen</option><option value="partial-ice">Delvis is</option><option value="ice">Is vid platsen</option></select></label><label>Ditt namn<input name="name" minlength="2" maxlength="60" required autocomplete="name"></label><label>Beskrivning (valfri)<textarea name="note" maxlength="300" rows="2"></textarea></label><button type="submit">Spara israpport</button>';
      const feedback = document.createElement('p'); feedback.setAttribute('role', 'status'); form.append(feedback);
      form.addEventListener('submit', async event => {
        event.preventDefault();
        const token = getAuthToken();
        if (!token) { feedback.textContent = 'Logga in och försök igen.'; return; }
        const button = form.querySelector('button'); button.disabled = true;
        feedback.textContent = 'Sparar israpport…';
        try {
          const response = await fetch(`${apiUrl}/ice`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: JSON.stringify({ place: place.id, ...Object.fromEntries(new FormData(form)) }) });
          const data = await response.json();
          if (!response.ok) throw new Error(data.error || 'Kunde inte spara israpporten.');
          showIceReport(ice, data.report);
          form.reset(); feedback.textContent = 'Israpporten är sparad.';
        } catch (error) { feedback.textContent = error.message || 'Kunde inte spara israpporten.'; }
        finally { button.disabled = false; }
      });
      popup.prepend(close);
      popup.append(google, apple, weather, weatherSource, ice, iceMap, loginHint, form);
      pin.addEventListener('click', () => {
        detailCard.replaceChildren(popup);
        detailCard.hidden = false;
        detailCard.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        detailCard.focus({ preventScroll: true });
        form.hidden = !getAuthToken(); loginHint.hidden = !!getAuthToken();
        weather.textContent = 'SMHI-prognos: Hämtas…';
        weatherFor(place).then(forecast => {
          if (!forecast) { weather.textContent = 'SMHI-prognos saknas just nu.'; return; }
          const time = new Date(forecast.time).toLocaleString('sv-SE', { dateStyle: 'short', timeStyle: 'short' });
          const created = new Date(forecast.createdTime).toLocaleTimeString('sv-SE', { hour: '2-digit', minute: '2-digit' });
          const direction = Number.isFinite(forecast.wind_from_direction) && forecast.wind_from_direction >= 0 && forecast.wind_from_direction <= 360
            ? ` från ${['N', 'NO', 'O', 'SO', 'S', 'SV', 'V', 'NV'][Math.round(forecast.wind_from_direction / 45) % 8]}` : '';
          const gust = Number.isFinite(forecast.wind_speed_of_gust) && forecast.wind_speed_of_gust < 100 ? `, byvind ${decimal.format(forecast.wind_speed_of_gust)} m/s` : '';
          weather.textContent = `SMHI-prognos ${time} (uppdaterad ${created}): ${decimal.format(forecast.air_temperature)} °C, vind ${decimal.format(forecast.wind_speed)} m/s${direction}${gust}.`;
        }).catch(() => { weather.textContent = 'SMHI-prognosen kunde inte hämtas.'; });
        loadIce(place, ice);
      });
      markers.push(new gl.Marker({ element: pin }).setLngLat(position).addTo(map));
      bounds.extend(position);
    }
    status.textContent = `${markers.length} av ${places.length} platser visas på kartan${markers.length < places.length ? '. Platser utan koordinater visas inte.' : '.'}`;
    if (markers.length) map.fitBounds(bounds, { padding: 45, maxZoom: 12, duration: 0 });
  }

  return { update, showEnok, resize: () => map.resize() };
}
