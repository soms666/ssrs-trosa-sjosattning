export const ENOK_MMSI = 265607040;
export const ENOK_URL = `https://ais.openwaters.io/v1/vessels/${ENOK_MMSI}`;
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

// Group by screen distance so the same buttons work at any zoom.
export function groupPins(pins, project) {
  const groups = [];
  for (const pin of pins) {
    const { x, y } = project(pin.position);
    const nearby = groups.find(group => Math.hypot(group.x - x, group.y - y) < 40);
    if (nearby) nearby.pins.push(pin);
    else groups.push({ x, y, pins: [pin] });
  }
  return groups.map(group => group.pins);
}

export function reportAge(reportedAt, now = Date.now()) {
  const minutes = Math.max(0, Math.floor((now - reportedAt) / 60000));
  if (minutes < 1) return 'nyss';
  if (minutes < 60) return `för ${minutes} min sedan`;
  if (minutes < 1440) return `för ${Math.floor(minutes / 60)} tim sedan`;
  return `för ${Math.floor(minutes / 1440)} dygn sedan`;
}

export async function createBaseMap(container) {
  const gl = await import('./assets/maplibre/maplibre-gl.mjs');
  gl.setWorkerUrl(new URL('./assets/maplibre/maplibre-gl-worker.mjs', import.meta.url).href);
  const map = new gl.Map({
    container,
    style: 'https://tiles.openfreemap.org/styles/liberty',
    attributionControl: { compact: true },
    center: [17.3, 58.9],
    zoom: 8
  });
  map.addControl(new gl.NavigationControl({ showCompass: false }), 'top-right');
  return { gl, map };
}

export async function createPlacesMap(container, status, enokStatus, enokCredit, detailCard, apiUrl, getAuthToken, mapLinks, placeTools) {
  const { gl, map } = await createBaseMap(container);
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  const refresh = document.querySelector('#enok-refresh');
  const markers = [];
  let selected;
  let expiry;
  function closeDetails() {
    selected?.pin.removeAttribute('aria-pressed');
    selected = null;
    detailCard.hidden = true;
    detailCard.replaceChildren();
  }
  function dismiss() {
    const pin = selected?.pin;
    closeDetails();
    drawGroups();
    (pin && !pin.hidden ? pin : map.getCanvas()).focus({ preventScroll: true });
  }
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && !detailCard.hidden && !document.querySelector('dialog[open]')) dismiss();
  });
  function updateAuth() {
    if (!selected) return;
    selected.form.hidden = !getAuthToken();
    selected.loginHint.hidden = !!getAuthToken();
  }
  function drawGroups() {
    for (const { pin, place } of markers) {
      pin.setAttribute('aria-label', `Visa ${place.name} på kartan`);
      pin.hidden = false;
      pin.classList.remove('cluster');
      pin.textContent = '';
    }
    for (const group of groupPins(markers.filter(item => item !== selected), point => map.project(point))) {
      const first = group[0];
      first.group = group;
      if (group.length === 1) continue;
      first.pin.classList.add('cluster');
      first.pin.textContent = group.length;
      first.pin.setAttribute('aria-label', `Visa grupp med ${group.length} platser`);
      for (const item of group.slice(1)) item.pin.hidden = true;
    }
  }
  map.on('zoomend', drawGroups);
  function openGroup(group) {
    closeDetails();
    const bounds = new gl.LngLatBounds();
    for (const item of group) bounds.extend(item.position);
    if (map.getZoom() < 18 && (bounds.getWest() !== bounds.getEast() || bounds.getSouth() !== bounds.getNorth())) {
      map.fitBounds(bounds, { padding: 64, maxZoom: 18, duration: motion.matches ? 0 : 350 });
      return;
    }
    // Even identical coordinates must remain selectable.
    const options = document.createElement('div'); options.className = 'location-results';
    for (const item of group) {
      const button = document.createElement('button'); button.textContent = item.place.name;
      button.addEventListener('click', item.open);
      options.append(button);
    }
    const close = document.createElement('button'); close.textContent = 'Stäng'; close.addEventListener('click', dismiss);
    options.append(close);
    detailCard.replaceChildren(options);
    detailCard.hidden = false;
    detailCard.focus({ preventScroll: true });
  }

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
    refresh.disabled = true;
    refresh.setAttribute('aria-busy', 'true');
    enokStatus.textContent = 'Hämtar Enoks senaste AIS-position…';
    try {
      const from = new Date(Date.now() - 365 * 24 * 60 * 60_000).toISOString();
      const response = await fetch(`${ENOK_URL}/track?${new URLSearchParams({ interval: '0', limit: '1', from })}`, { cache: 'no-store', signal: AbortSignal.timeout(10_000) });
      if (!response.ok) throw new Error('AIS-tjänsten svarade inte.');
      const data = await response.json();
      if (request !== enokRequest) return;
      enokMarker?.remove();
      enokMarker = null;
      clearTimeout(expiry);
      const position = latestEnokPosition(data);
      const checked = new Date().toLocaleTimeString('sv-SE');
      if (!position) {
        enokStatus.textContent = `Ingen AIS-position för Enok hittades det senaste året. Kontrollerat ${checked}.`;
        return;
      }
      const time = new Date(position.reportedAt).toLocaleString('sv-SE', { dateStyle: 'short', timeStyle: 'short' });
      const pin = document.createElement('button');
      pin.type = 'button'; pin.textContent = 'ENOK'; pin.className = 'enok-pin';
      const popup = document.createElement('div'); popup.className = 'map-popup';
      const title = document.createElement('strong'); title.textContent = 'Rescue Enok';
      const details = document.createElement('p');
      function displayReport(stale) {
        const state = stale ? 'inaktuell, senast känd position' : 'aktuell position';
        pin.classList.toggle('stale', stale);
        pin.setAttribute('aria-label', `Rescue Enok · ${state} från ${time}`);
        details.textContent = `${state} · ${time}${Number.isFinite(position.speed) ? ` · ${position.speed.toFixed(1)} knop` : ''}`;
        enokStatus.textContent = `Rescue Enok · ${state}. Rapport ${time} (${reportAge(position.reportedAt)}). Kontrollerat ${checked}. Ny kontroll varje minut.`;
      }
      displayReport(position.stale);
      if (!position.stale) expiry = setTimeout(() => displayReport(true), position.reportedAt + 30 * 60000 + 1 - Date.now());
      const link = document.createElement('a'); link.href = 'https://openwaters.io/ais/vessels/265607040-rescue-enok'; link.target = '_blank'; link.rel = 'noopener noreferrer'; link.textContent = 'Visa hos Open Waters AIS';
      popup.append(title, details, link);
      enokMarker = new gl.Marker({ element: pin, anchor: 'bottom', offset: [0, -12] }).setLngLat(position.coordinates).setPopup(new gl.Popup({ offset: 56 }).setDOMContent(popup)).addTo(map);
      const aishub = document.createElement('a'); aishub.href = 'https://www.aishub.net/'; aishub.target = '_blank'; aishub.rel = 'noopener noreferrer'; aishub.textContent = 'AISHub';
      if (!enokCredit.querySelector('a[href="https://www.aishub.net/"]')) enokCredit.querySelector('a').after(' · ', aishub);
      if (focus && !container.closest('section').hidden) {
        closeDetails();
        drawGroups();
        map.easeTo({ center: position.coordinates, zoom: Math.max(map.getZoom(), 11), duration: motion.matches ? 0 : 400 });
        container.scrollIntoView({ block: 'nearest' });
      }
    } catch {
      if (request !== enokRequest) return;
      clearTimeout(expiry);
      enokMarker?.remove(); enokMarker = null;
      enokStatus.textContent = 'AIS-positionen kunde inte hämtas. Försök igen senare.';
    } finally {
      if (request === enokRequest) {
        refresh.disabled = false;
        refresh.removeAttribute('aria-busy');
      }
    }
  }

  setInterval(() => {
    if (!container.closest('section').hidden && !document.hidden) showEnok();
  }, 60_000);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && !container.closest('section').hidden) showEnok();
  });

  function update(places) {
    closeDetails();
    markers.forEach(item => item.marker.remove());
    markers.length = 0;
    const bounds = new gl.LngLatBounds();
    for (const place of places) {
      if (!Number.isFinite(place.latitude) || !Number.isFinite(place.longitude)) continue;
      const position = [place.longitude, place.latitude];
      const pin = document.createElement('button');
      pin.type = 'button';
      pin.className = `map-pin${place.verifiedAt ? ' verified' : ''}`;
      const popup = document.createElement('div'); popup.className = 'map-popup';
      const close = document.createElement('button'); close.type = 'button'; close.className = 'map-detail-close';
      close.textContent = '×'; close.setAttribute('aria-label', 'Stäng platskort'); close.addEventListener('click', dismiss);
      const heading = document.createElement('div'); heading.className = 'detail-heading';
      const title = document.createElement('strong'); title.textContent = place.name;
      heading.append(title, close); popup.append(heading);
      if (place.verifiedAt) { const verified = document.createElement('span'); verified.className = 'verified-badge'; verified.textContent = 'Verifierad på plats'; popup.append(verified); }
      const weather = document.createElement('p'); weather.className = 'forecast'; weather.setAttribute('role', 'status');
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
      popup.append(mapLinks(place), weather, weatherSource, ice, iceMap, loginHint, form);
      const item = { pin, position, place, form, loginHint, marker: new gl.Marker({ element: pin }).setLngLat(position).addTo(map) };
      item.open = () => {
        closeDetails();
        selected = item;
        updateAuth();
        drawGroups();
        pin.setAttribute('aria-pressed', 'true');
        popup.querySelector('.place-tools')?.remove();
        weather.before(placeTools(place));
        detailCard.replaceChildren(popup);
        detailCard.hidden = false;
        detailCard.scrollTop = 0;
        detailCard.focus({ preventScroll: true });
        container.scrollIntoView({ block: 'nearest' });
        const offset = matchMedia('(max-width: 750px)').matches ? [0, -detailCard.offsetHeight / 2] : [detailCard.offsetWidth / 2, 0];
        map.easeTo({ center: position, offset, duration: motion.matches ? 0 : 300 });
        weather.setAttribute('aria-busy', 'true');
        weather.textContent = 'SMHI-prognos: Hämtas…';
        weatherFor(place).then(forecast => {
          if (!forecast) { weather.textContent = 'SMHI-prognos saknas just nu.'; return; }
          const time = new Date(forecast.time).toLocaleString('sv-SE', { dateStyle: 'short', timeStyle: 'short' });
          const created = new Date(forecast.createdTime).toLocaleTimeString('sv-SE', { hour: '2-digit', minute: '2-digit' });
          const direction = Number.isFinite(forecast.wind_from_direction) && forecast.wind_from_direction >= 0 && forecast.wind_from_direction <= 360
            ? ` från ${['N', 'NO', 'O', 'SO', 'S', 'SV', 'V', 'NV'][Math.round(forecast.wind_from_direction / 45) % 8]}` : '';
          const gust = Number.isFinite(forecast.wind_speed_of_gust) && forecast.wind_speed_of_gust < 100 ? `, byvind ${decimal.format(forecast.wind_speed_of_gust)} m/s` : '';
          const stamp = document.createElement('small');
          stamp.textContent = `SMHI ${time} · Uppdaterad ${created}`;
          weather.replaceChildren(stamp, `${decimal.format(forecast.air_temperature)} °C · Vind ${decimal.format(forecast.wind_speed)} m/s${direction}${gust}`);
        }).catch(() => { weather.textContent = 'SMHI-prognosen kunde inte hämtas.'; }).finally(() => weather.removeAttribute('aria-busy'));
        loadIce(place, ice);
      };
      pin.addEventListener('click', () => item.group?.length > 1 && item !== selected ? openGroup(item.group) : item.open());
      markers.push(item);
      bounds.extend(position);
    }
    status.textContent = `${markers.length} av ${places.length} platser · Tryck på en nål eller grupp.`;
    if (markers.length) map.fitBounds(bounds, { padding: { top: 52, left: 44, right: 56, bottom: 76 }, maxZoom: 12, duration: 0 });
    drawGroups();
  }

  return { update, showEnok, closeDetails, updateAuth, resize: () => map.resize() };
}
