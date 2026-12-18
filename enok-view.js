import { createBaseMap, reportAge } from './map.js?v=enok-8';
import { analyseTrips, describeTrack, fetchTrack, minute, near, stale, week } from './enok.js?v=enok-8';

const date = new Intl.DateTimeFormat('sv-SE', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const clock = new Intl.DateTimeFormat('sv-SE', { timeStyle: 'medium' });
const number = new Intl.NumberFormat('sv-SE', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const coord = p => [p.longitude, p.latitude];
const inputTime = t => new Date(t - new Date(t).getTimezoneOffset() * minute).toISOString().slice(0, 16);
const duration = ms => (ms >= 3600000 ? Math.floor(ms / 3600000) + ' h ' : '') + Math.floor(ms / minute % 60) + ' min';
const homeKey = 'ssrs-enok-homes:' + new URL('./', location.href).pathname;

function readHomes() {
  try {
    const saved = JSON.parse(localStorage.getItem(homeKey) || '[]');
    return saved.filter(h => typeof h?.name === 'string' && Number.isFinite(h.latitude) && Math.abs(h.latitude) <= 90
      && Number.isFinite(h.longitude) && Math.abs(h.longitude) <= 180);
  } catch { return []; }
}

function routeMap(gl, map, warn) {
  const marker = document.createElement('span');
  marker.className = 'track-marker';
  const pin = new gl.Marker({ element: marker, rotationAlignment: 'map' });
  const homePin = new gl.Marker({ color: '#146d58', scale: 0.8 });
  let data = { type: 'FeatureCollection', features: [] };
  map.once('load', () => {
    warn.textContent = '';
    map.addSource('track', { type: 'geojson', data });
    for (const [id, color, width, dashed] of [
      ['border', '#17232c', 7, false], ['route', '#ffe500', 4, false], ['gap', '#394b60', 4, true]
    ]) {
      map.addLayer({ id, source: 'track', type: 'line', filter: ['==', ['get', 'dashed'], dashed],
        paint: { 'line-width': width, 'line-color': color, ...(dashed ? { 'line-dasharray': [2, 2] } : {}) } });
    }
    map.addLayer({ id: 'samples', source: 'track', type: 'circle', filter: ['==', ['geometry-type'], 'Point'],
      paint: { 'circle-color': ['get', 'color'], 'circle-radius': ['get', 'size'], 'circle-stroke-width': 1.5, 'circle-stroke-color': '#fff' } });
  });
  map.on('error', () => { if (!map.getSource('track')) warn.textContent = 'Kartan kunde inte laddas.'; });
  return {
    draw(points, segments, ended) {
      homePin.remove();
      const features = segments.map(({ index, dashed }) => ({
        type: 'Feature', properties: { dashed },
        geometry: { type: 'LineString', coordinates: [coord(points[index - 1]), coord(points[index])] }
      }));
      points.forEach((point, i) => {
        const finish = ended && i === points.length - 1;
        features.push({ type: 'Feature', geometry: { type: 'Point', coordinates: coord(point) },
          properties: { color: finish ? '#c72e35' : !i ? '#13804b' : '#17232c', size: !i || finish ? 6 : 2.5 } });
      });
      data = { type: 'FeatureCollection', features };
      map.getSource('track')?.setData(data);
      pin.remove();
    },
    fit(points) {
      homePin.remove();
      if (!points.length) return;
      const bounds = new gl.LngLatBounds();
      for (const point of points) bounds.extend(coord(point));
      map.fitBounds(bounds, { padding: { left: 44, right: 56, top: 42, bottom: 86 }, maxZoom: 14, duration: 0 });
    },
    home(point) {
      this.fit([point]);
      homePin.setLngLat(coord(point)).addTo(map);
    },
    position(p, mode, follow) {
      marker.classList.toggle('history', mode === 'history');
      marker.classList.toggle('stale', mode === 'stale');
      marker.classList.toggle('directed', p.course !== null);
      pin.setRotation(p.course ?? 0).setLngLat(coord(p));
      if (!marker.isConnected) pin.addTo(map);
      if (follow) {
        homePin.remove();
        map.jumpTo({ center: coord(p), zoom: Math.max(map.getZoom(), 12) });
      }
    }
  };
}

export async function openTracker(dialog, signal, checkSession) {
  const el = key => dialog.querySelector('#track-' + key);
  const on = (target, event, fn) => target.addEventListener(event, fn, { signal });
  const range = el('range'), dates = el('dates'), seek = el('seek'), play = el('play'), chart = el('chart');
  const homes = readHomes();
  let live = { points: [] }, customTrack;
  let view = [], analysis = analyseTrips([]), stats;
  let follow = false, cursor = -1, timer, replay = false, request;
  const current = () => range.value === 'custom' ? customTrack : live;
  range.value = 'auto';
  dates.elements.from.value = inputTime(Date.now() - 24 * 60 * minute);
  dates.elements.to.value = inputTime(Date.now());
  el('fit').disabled = el('follow').disabled = true;
  el('home-form').hidden = true;
  const { gl, map } = await createBaseMap(el('map'));
  if (signal.aborted) { map.remove(); return; }
  const route = routeMap(gl, map, el('map-error'));

  function setFollow(value) {
    follow = value;
    el('follow').setAttribute('aria-pressed', String(value));
  }
  map.on('dragstart', () => setFollow(false));
  on(el('fit'), 'click', () => { setFollow(false); route.fit(view); });
  on(el('follow'), 'click', () => {
    setFollow(!follow);
    if (view.length) position(cursor);
  });

  function stop() {
    clearInterval(timer);
    timer = null;
    play.textContent = 'Spela upp';
  }

  function drawChart() {
    const ctx = chart.getContext('2d');
    ctx.clearRect(0, 0, chart.width, chart.height);
    const x = p => (p.time - view[0].time) / (view.at(-1).time - view[0].time) * (chart.width - 6) + 3;
    const y = p => chart.height - 6 - p.speed / (stats.max || 1) * (chart.height - 14);
    ctx.strokeStyle = ctx.fillStyle = '#0087ad';
    ctx.lineWidth = 3;
    ctx.beginPath();
    for (const { index } of stats.segments) {
      const a = view[index - 1], b = view[index];
      if (a.speed === null || b.speed === null) continue;
      ctx.moveTo(x(a), y(a));
      ctx.lineTo(x(b), y(b));
    }
    ctx.stroke();
    for (const p of view) if (p.speed !== null) ctx.fillRect(x(p) - 3, y(p) - 3, 6, 6);
  }

  function position(index) {
    cursor = index;
    const point = view[index];
    const old = stale(point);
    const history = replay || historical();
    el('now').hidden = !history;
    el('state').textContent = history ? 'Historik' : old ? 'Inaktuell' : analysis.atHome ? 'Hemma' :
      analysis.returning ? 'Vid hemmaplats' : analysis.active ? 'Ute' : 'Senast känd';
    el('state').classList.toggle('out', !history && !old && !!analysis.active);
    el('speed').textContent = point.speed === null ? '–' : number.format(point.speed) + ' kn';
    el('course').textContent = point.course === null ? '–' : Math.round(point.course) % 360 + '°';
    el('time').textContent = (history ? 'Historik' : 'Rapport') + ' · ' + date.format(point.time) +
      (history ? '' : ' · ' + reportAge(point.time));
    seek.value = point.time;
    seek.setAttribute('aria-valuetext', date.format(point.time));
    route.position(point, history ? 'history' : old ? 'stale' : 'current', follow);
  }

  function jump(time) {
    const i = view.findIndex(p => p.time >= time);
    const closest = i > 0 && time - view[i - 1].time < view[i].time - time ? i - 1 : i;
    replay = true;
    position(closest < 0 ? view.length - 1 : closest);
  }
  on(seek, 'input', () => { stop(); jump(seek.valueAsNumber); });
  on(seek, 'keydown', event => {
    const delta = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1 }[event.key];
    if (!delta) return;
    event.preventDefault();
    stop();
    replay = true;
    position(Math.max(0, Math.min(cursor + delta, view.length - 1)));
  });
  on(chart, 'click', event => { stop(); jump(+seek.min + event.offsetX / chart.clientWidth * (seek.max - seek.min)); });
  on(play, 'click', () => {
    if (timer) { stop(); return; }
    replay = true;
    position(cursor === view.length - 1 ? 0 : cursor);
    play.textContent = 'Pausa';
    let last = performance.now(), elapsed = 0;
    timer = setInterval(() => {
      const now = performance.now();
      elapsed += (now - last) * Number(el('rate').value);
      last = now;
      // Only step to reported fixes. Skip radio silence rather than inventing a route.
      while (cursor < view.length - 1) {
        const dt = view[cursor + 1].time - view[cursor].time;
        const wait = dt > 10 * minute ? 1000 : dt;
        if (elapsed < wait) break;
        elapsed -= wait;
        position(cursor + 1);
      }
      if (cursor === view.length - 1) stop();
    }, 100);
  });

  function showHomes() {
    const list = el('saved');
    list.replaceChildren();
    el('home-hint').textContent = homes.length ? 'Sparade platser används för avgång och återkomst.' :
      analysis.home ? 'Automatiskt förslag från ' + date.format(analysis.home.time) + '. Bekräfta om platsen stämmer.' :
        'Ingen säker hemmaplats. Välj en rapport på tidslinjen och spara positionen om den stämmer.';
    for (const home of [...homes, ...analysis.stops.filter(s => !homes.some(h => near(h, s)))]) {
      const row = document.createElement('div');
      row.className = 'track-row';
      const zoom = document.createElement('button');
      zoom.textContent = home.name || 'Förslag ' + date.format(home.time);
      zoom.onclick = () => {
        setFollow(false);
        route.home(home);
        el('map').scrollIntoView({ block: 'center' });
      };
      const action = document.createElement('button');
      action.textContent = home.name ? 'Ta bort' : 'Bekräfta';
      action.onclick = () => {
        if (home.name) {
          if (confirm('Ta bort hemmaplatsen ' + home.name + '?')) saveHomes(homes.filter(h => h !== home));
        } else {
          const label = prompt('Namn på hemmaplatsen');
          if (label?.trim()) saveHome(home, label.trim());
        }
      };
      row.append(zoom, action);
      list.append(row);
    }
  }

  function saveHome(point, name) {
    if (!name || name.length > 40 || homes.some(h => h.name === name || near(h, point))) {
      el('home-status').textContent = 'Ange ett nytt namn med högst 40 tecken och välj en plats minst 100 m från tidigare platser.';
      return;
    }
    saveHomes([...homes, { name, latitude: point.latitude, longitude: point.longitude }]);
  }
  function saveHomes(next) {
    try { localStorage.setItem(homeKey, JSON.stringify(next)); }
    catch { el('home-status').textContent = 'Webbläsaren kunde inte spara hemmaplatsen.'; return; }
    homes.splice(0, homes.length, ...next);
    el('home-form').reset();
    el('home-status').textContent = 'Hemmaplatserna har uppdaterats på enheten.';
    range.value = 'auto';
    changeRange();
  }
  on(el('home-form'), 'submit', event => {
    event.preventDefault();
    const point = view[cursor];
    if (!point) return;
    const label = el('home-form').elements.label.value.trim();
    if (confirm('Spara Enoks rapporterade position ' + date.format(point.time) + ' som hemmaplats?')) saveHome(point, label);
  });

  function historical() { return range.value === 'custom' || range.value.startsWith('trip-'); }

  function rebuild(fit) {
    const { points } = live;
    analysis = analyseTrips(points, homes);
    const options = el('trips');
    options.replaceChildren();
    for (const trip of analysis.trips.slice().reverse()) {
      if (trip.end === null) continue;
      options.append(new Option(date.format(points[trip.departed].time) + ' · ' +
        duration(points[trip.end].time - points[trip.departed].time), 'trip-' + trip.start));
    }
    showHomes();
    render(fit);
  }
  function render(fit) {
    stop();
    replay = false;
    const { points } = live;
    const latest = points.at(-1);
    const trip = historical() ? analysis.trips.find(t => range.value === 'trip-' + t.start) : analysis.active;
    const auto = range.value === 'auto';
    dates.hidden = range.value !== 'custom';
    el('last').hidden = !auto || !el('trips').children.length;
    el('refresh').hidden = range.value.startsWith('trip-');
    let summary;
    if (trip && (auto || historical())) {
      view = points.slice(trip.start, trip.end === null ? undefined : trip.end + 1);
      const start = points[trip.departed].time;
      summary = 'Första rapport ute ' + date.format(start) + ' · ' + duration(view.at(-1).time - start) +
        (trip.end === null ? ' till senaste rapport' : ' · Åter ' + date.format(view.at(-1).time));
    } else if (auto && analysis.atHome) {
      view = [latest];
      summary = 'Vid ' + (analysis.home.name || 'föreslagen hemmaplats');
    } else if (range.value === 'custom') {
      view = customTrack?.points || [];
      summary = view.length ? date.format(view[0].time) + ' – ' + date.format(view.at(-1).time) : '';
    } else {
      view = auto ? points.slice() : points.filter(p => p.time >= Date.now() - Number(range.value) * minute);
      summary = auto ? 'Avgången är okänd. Visar tillgängliga rapporter från senaste veckan.' : range.selectedOptions[0].textContent;
    }
    el('summary').textContent = (view.length ? summary : 'Inga rapporter i perioden.') + (current()?.truncated ? ' Spåret är ofullständigt.' : '');
    stats = describeTrack(view);
    route.draw(view, stats.segments, trip?.end != null);
    el('data').hidden = !view.length;
    el('home-form').hidden = !view.length;
    el('fit').disabled = el('follow').disabled = !view.length;
    el('replay').hidden = view.length < 2;
    if (!view.length) {
      el('state').classList.remove('out');
      el('state').textContent = 'Ingen rapport';
      return;
    }
    el('distance').textContent = stats.segments.length ? '≈ ' + number.format(stats.nm) + ' NM' : '–';
    if (view.length > 1) {
      seek.min = view[0].time;
      seek.max = view.at(-1).time;
      el('stats').textContent = view.length + ' rapporter' + (stats.max === null ? '' : ' · Max ' + number.format(stats.max) + ' kn') +
        (stats.gaps ? ' · ' + stats.gaps + ' avbrott' : '') + '. Streckat visar osäkra sträckor. Långa luckor hoppas över.';
      drawChart();
    }
    if (fit) { setFollow(false); route.fit(view); }
    position(view.length - 1);
  }

  function showCheck() {
    const checked = current()?.checked;
    if (!checked) { el('check').textContent = ''; return; }
    el('check').textContent = 'Kontrollerat ' + clock.format(checked) +
      (historical() || replay ? ' · Visar historik.' : ' · Ny kontroll varje minut.');
    if (view.length && !historical() && !replay) position(cursor);
  }
  async function load(fit, first = false) {
    const custom = range.value === 'custom';
    const to = custom ? Math.min(Date.now(), Date.parse(dates.elements.to.value) + minute - 1) : Date.now();
    const from = custom ? Date.parse(dates.elements.from.value) : to - week;
    if (!(to > from && to - from < week + minute)) {
      el('status').textContent = 'Välj ett intervall på högst sju dygn med start i dåtid.';
      return;
    }
    stop();
    request?.abort();
    request = new AbortController();
    const abort = AbortSignal.any([signal, request.signal, AbortSignal.timeout(20000)]);
    el('refresh').disabled = true;
    el('status').textContent = 'Hämtar AIS-rapporter…';
    try {
      if (!first && !await checkSession()) return;
      if (abort.aborted) return;
      const result = await fetchTrack(from, to, abort);
      if (abort.aborted) return;
      result.checked = Date.now();
      el('status').textContent = '';
      if (custom) {
        customTrack = result;
        render(true);
      } else {
        live = result;
        if (!replay || fit) rebuild(fit || !view.length);
      }
    } catch (error) {
      if (signal.aborted || abort.reason?.name === 'AbortError') return;
      el('status').textContent = navigator.onLine ? 'Kunde inte uppdatera. ' +
        (error.name === 'Error' ? error.message : 'Kontrollera nätet och försök igen.') : 'AIS kräver nätanslutning.';
    } finally {
      if (!signal.aborted && abort.reason?.name !== 'AbortError') {
        el('refresh').disabled = false;
        showCheck();
      }
    }
  }

  function changeRange() {
    request?.abort();
    el('refresh').disabled = false;
    el('status').textContent = '';
    customTrack = null;
    if (range.value === 'auto') rebuild(true);
    else render(true);
    showCheck();
    if (range.value === 'custom') {
      el('check').textContent = '';
      el('summary').textContent = 'Välj upp till sju dygn. Tider visas i enhetens tidszon.';
    } else if (!historical() && (!live.checked || Date.now() - live.checked > minute)) load(true);
  }
  on(range, 'change', changeRange);
  on(el('last'), 'click', () => { range.value = el('trips').firstElementChild.value; changeRange(); });
  on(el('now'), 'click', () => { range.value = 'auto'; changeRange(); });
  on(el('refresh'), 'click', () => load(true));
  on(dates, 'submit', event => { event.preventDefault(); load(true); });

  function refresh() {
    if (!document.hidden && !historical() && !replay && !el('refresh').disabled) load(false);
  }
  on(document, 'visibilitychange', () => { if (document.hidden) stop(); else refresh(); });
  on(window, 'online', refresh);
  const poll = setInterval(refresh, minute);
  const age = setInterval(showCheck, 15000);
  signal.addEventListener('abort', () => {
    stop();
    clearInterval(poll);
    clearInterval(age);
    map.remove();
    el('trips').replaceChildren();
    el('saved').replaceChildren();
    for (const key of ['state','check','map-error','status','summary','home-status','home-hint','stats','speed','course','time','distance']) el(key).textContent = '';
    el('state').classList.remove('out');
    el('refresh').hidden = false;
    el('homes').open = false;
    el('home-form').reset();
    dates.hidden = el('last').hidden = el('home-form').hidden = el('data').hidden = true;
    setFollow(false);
  });
  await load(true, true);
}
