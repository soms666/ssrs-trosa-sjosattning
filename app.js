let ramps = [];
let selectedLocation = null;

const places = document.querySelector('#places');
const filter = document.querySelector('#filter-input');
const sort = document.querySelector('#sort-select');
const results = document.querySelector('#location-results');
const status = document.querySelector('#search-status');
const commentsConfig = window.COMMENTS_CONFIG || {};
const commentCounts = {};
let turnstileScript;

function updateCommentCount(card, count) {
  const badge = card.querySelector('.comment-badge');
  const hint = card.querySelector('.comments-hint');
  if (!badge || !hint) return;
  const label = `${count} ${count === 1 ? 'kommentar' : 'kommentarer'}`;
  badge.hidden = count === 0;
  badge.querySelector('.comment-badge-count').textContent = count;
  badge.setAttribute('aria-label', label);
  hint.textContent = count ? `${label} att läsa · Skriv en egen` : 'Läs eller skriv en kommentar';
}

async function loadCommentCounts() {
  if (!commentsConfig.apiUrl) return;
  try {
    const response = await fetch(`${commentsConfig.apiUrl}/counts`);
    if (!response.ok) return;
    const data = await response.json();
    for (const [placeId, count] of Object.entries(data.counts || {})) {
      commentCounts[placeId] = Math.max(Number(commentCounts[placeId]) || 0, Number(count) || 0);
    }
    for (const card of places.querySelectorAll('.place-card')) updateCommentCount(card, commentCounts[card.dataset.placeId] || 0);
  } catch { /* The comment form remains available if counts cannot be loaded. */ }
}

function loadTurnstile() {
  if (!turnstileScript) turnstileScript = new Promise((resolve, reject) => {
    if (window.turnstile) return resolve(window.turnstile);
    const script = document.createElement('script');
    script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
    script.async = true;
    script.onload = () => resolve(window.turnstile);
    script.onerror = () => reject(new Error('Säkerhetskontrollen kunde inte laddas.'));
    document.head.append(script);
  });
  return turnstileScript;
}

function addComments(card, ramp) {
  if (!commentsConfig.apiUrl || !commentsConfig.turnstileSiteKey || !ramp.googleUrl) return;
  const placeId = new URL(ramp.googleUrl).pathname.split('/').filter(Boolean).at(-1);
  card.dataset.placeId = placeId;
  const badge = document.createElement('button'); badge.type = 'button'; badge.className = 'comment-badge'; badge.title = `Läs kommentarer om ${ramp.name}`;
  const badgeIcon = document.createElement('span'); badgeIcon.className = 'comment-glyph'; badgeIcon.setAttribute('aria-hidden', 'true');
  const badgeCount = document.createElement('span'); badgeCount.className = 'comment-badge-count';
  badge.append(badgeIcon, badgeCount);
  card.querySelector('.place-name').append(badge);
  const details = document.createElement('details'); details.className = 'comments';
  const summary = document.createElement('summary');
  const summaryIcon = document.createElement('span'); summaryIcon.className = 'comment-glyph'; summaryIcon.setAttribute('aria-hidden', 'true');
  const summaryText = document.createElement('span'); summaryText.className = 'comments-toggle-text';
  const summaryTitle = document.createElement('strong'); summaryTitle.textContent = 'Kommentarer';
  const summaryHint = document.createElement('small'); summaryHint.className = 'comments-hint';
  summaryText.append(summaryTitle, summaryHint); summary.append(summaryIcon, summaryText);
  const body = document.createElement('div'); body.className = 'comments-body';
  details.append(summary, body);
  card.append(details);
  badge.addEventListener('click', () => { details.open = true; summary.scrollIntoView({ behavior: 'smooth', block: 'center' }); });
  updateCommentCount(card, commentCounts[placeId] || 0);
  details.addEventListener('toggle', async () => {
    if (!details.open || details.dataset.loaded) return;
    details.dataset.loaded = 'true';
    body.replaceChildren();
    const message = document.createElement('p'); message.className = 'comments-message'; message.setAttribute('role', 'status');
    message.textContent = 'Hämtar kommentarer…';
    const list = document.createElement('div'); list.className = 'comments-list';
    body.append(message, list);
    const showComment = comment => {
      const item = document.createElement('article'); item.className = 'comment';
      const head = document.createElement('div'); head.className = 'comment-head';
      const author = document.createElement('strong'); author.textContent = comment.name;
      const time = document.createElement('time'); time.dateTime = comment.createdAt;
      time.textContent = new Intl.DateTimeFormat('sv-SE', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(comment.createdAt));
      const text = document.createElement('p'); text.textContent = comment.comment;
      head.append(author, time); item.append(head, text); list.prepend(item);
    };
    try {
      const response = await fetch(`${commentsConfig.apiUrl}/comments?place=${encodeURIComponent(placeId)}`);
      if (!response.ok) throw new Error();
      const data = await response.json();
      for (const comment of data.comments.reverse()) showComment(comment);
      message.textContent = data.comments.length ? '' : 'Inga kommentarer ännu.';
      if (!(placeId in commentCounts)) {
        commentCounts[placeId] = data.comments.length;
        updateCommentCount(card, commentCounts[placeId]);
      }
    } catch { message.textContent = 'Kommentarerna kunde inte hämtas just nu. Stäng och öppna igen för att försöka på nytt.'; delete details.dataset.loaded; return; }
    const form = document.createElement('form'); form.className = 'comment-form';
    const heading = document.createElement('h3'); heading.textContent = 'Skriv en kommentar';
    const nameLabel = document.createElement('label'); nameLabel.textContent = 'Ditt namn';
    const name = document.createElement('input'); name.name = 'name'; name.required = true; name.minLength = 2; name.maxLength = 60; name.autocomplete = 'name';
    const commentLabel = document.createElement('label'); commentLabel.textContent = 'Information om platsen';
    const comment = document.createElement('textarea'); comment.name = 'comment'; comment.required = true; comment.minLength = 5; comment.maxLength = 1000; comment.rows = 4;
    nameLabel.append(name); commentLabel.append(comment);
    const challenge = document.createElement('div'); challenge.className = 'comment-challenge';
    const submit = document.createElement('button'); submit.type = 'submit'; submit.textContent = 'Publicera kommentar';
    const feedback = document.createElement('p'); feedback.className = 'comments-message'; feedback.setAttribute('role', 'status');
    form.append(heading, nameLabel, commentLabel, challenge, submit, feedback); body.append(form);
    let widgetId;
    try { widgetId = (await loadTurnstile()).render(challenge, { sitekey: commentsConfig.turnstileSiteKey }); }
    catch { feedback.textContent = 'Säkerhetskontrollen kunde inte laddas. Försök igen senare.'; submit.disabled = true; }
    form.addEventListener('submit', async event => {
      event.preventDefault();
      const token = window.turnstile?.getResponse(widgetId);
      if (!token) { feedback.textContent = 'Slutför säkerhetskontrollen först.'; return; }
      submit.disabled = true; feedback.textContent = 'Sparar kommentaren…';
      try {
        const response = await fetch(`${commentsConfig.apiUrl}/comments`, {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ place: placeId, name: name.value.trim(), comment: comment.value.trim(), token })
        });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || 'Kommentaren kunde inte sparas.');
        showComment(data.comment); message.textContent = '';
        commentCounts[placeId] = (Number(commentCounts[placeId]) || 0) + 1;
        updateCommentCount(card, commentCounts[placeId]);
        comment.value = ''; feedback.textContent = 'Kommentaren är publicerad.';
      } catch (error) { feedback.textContent = error.message || 'Kommentaren kunde inte sparas.'; }
      finally { window.turnstile?.reset(widgetId); submit.disabled = false; }
    });
  });
}

const distanceKm = (a, b) => {
  const radians = value => value * Math.PI / 180;
  const dLat = radians(b.latitude - a.latitude);
  const dLon = radians(b.longitude - a.longitude);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(radians(a.latitude)) * Math.cos(radians(b.latitude)) * Math.sin(dLon / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
};

function render() {
  const query = filter.value.trim().toLocaleLowerCase('sv');
  const visible = ramps.filter(ramp => ramp.name.toLocaleLowerCase('sv').includes(query));
  if (sort.value === 'name') visible.sort((a, b) => a.name.localeCompare(b.name, 'sv'));
  if (sort.value === 'distance' && selectedLocation) visible.sort((a, b) => {
    const da = a.latitude == null ? Infinity : distanceKm(selectedLocation, a);
    const db = b.latitude == null ? Infinity : distanceKm(selectedLocation, b);
    return da - db || a.name.localeCompare(b.name, 'sv');
  });
  places.replaceChildren(...visible.map((ramp, index) => {
    const card = document.createElement('article');
    card.className = 'place-card';
    const icon = document.createElement('span'); icon.className = 'place-icon'; icon.setAttribute('aria-hidden', 'true'); icon.textContent = '≈';
    const info = document.createElement('div');
    const name = document.createElement('div'); name.className = 'place-name'; name.textContent = ramp.name;
    const meta = document.createElement('div'); meta.className = 'place-meta';
    meta.textContent = ramp.latitude == null ? 'Kartnål ej verifierad · ingår inte i avståndssortering' : selectedLocation ? `${Math.round(distanceKm(selectedLocation, ramp))} km fågelvägen · ${sort.value === 'distance' && index === 0 ? 'Närmast i listan' : 'Sjösättningsplats'}` : 'Sjösättningsplats';
    info.append(name, meta);
    const actions = document.createElement('div'); actions.className = 'place-actions';
    if (ramp.googleUrl) {
      const google = document.createElement('a'); google.className = 'map-link google'; google.href = ramp.googleUrl; google.target = '_blank'; google.rel = 'noopener noreferrer'; google.textContent = 'Google Maps';
      actions.append(google);
    }
    if (ramp.googleUrl || ramp.latitude != null) {
      const apple = document.createElement('a'); apple.className = 'map-link';
      const params = new URLSearchParams(ramp.latitude != null ? { daddr: `${ramp.latitude},${ramp.longitude}`, dirflg: 'd' } : { q: ramp.name });
      apple.href = `https://maps.apple.com/?${params}`; apple.target = '_blank'; apple.rel = 'noopener noreferrer';
      apple.textContent = ramp.latitude != null ? 'Apple Kartor' : 'Sök i Apple Kartor';
      actions.append(apple);
    }
    card.append(icon, info);
    if (actions.childElementCount) card.append(actions);
    addComments(card, ramp);
    return card;
  }));
  document.querySelector('#result-count').textContent = `${visible.length} platser`;
  document.querySelector('#empty-state').hidden = visible.length > 0;
}

filter.addEventListener('input', render);
sort.addEventListener('change', render);
document.querySelector('#location-form').addEventListener('submit', async event => {
  event.preventDefault();
  const name = document.querySelector('#location-input').value.trim();
  if (name.length < 2) return;
  results.replaceChildren(); status.textContent = 'Söker orter…';
  try {
    const url = new URL('https://geocoding-api.open-meteo.com/v1/search');
    url.search = new URLSearchParams({ name, count: '5', language: 'sv', countryCode: 'SE' });
    const response = await fetch(url);
    if (!response.ok) throw new Error('Ortssökningen svarar inte just nu.');
    const data = await response.json();
    const matches = data.results || [];
    status.textContent = matches.length ? 'Välj rätt ort:' : 'Ingen svensk ort hittades. Prova en annan stavning.';
    for (const match of matches) {
      const button = document.createElement('button'); button.type = 'button';
      button.textContent = [match.name, match.admin1].filter(Boolean).join(', ');
      button.addEventListener('click', () => {
        selectedLocation = { latitude: match.latitude, longitude: match.longitude };
        const ready = ramps.some(ramp => ramp.latitude != null);
        sort.querySelector('[value="distance"]').disabled = !ready;
        sort.value = ready ? 'distance' : 'name';
        document.querySelector('#selected-location').hidden = false;
        document.querySelector('#selected-location').textContent = ready ? `Vald ort: ${button.textContent}. Avstånd visas fågelvägen; du kan välja sortering i listan.` : `Vald ort: ${button.textContent}. Avståndssortering aktiveras när kartnålarnas koordinater har hämtats.`;
        results.replaceChildren(); status.textContent = ''; render();
        document.querySelector('#places-title').scrollIntoView({ behavior: 'smooth' });
      });
      results.append(button);
    }
  } catch (error) { status.textContent = error.message || 'Ortssökningen misslyckades.'; }
});

fetch(`ramps.json?v=${Math.floor(Date.now() / 60000)}`).then(response => { if (!response.ok) throw new Error(); return response.json(); }).then(data => {
  ramps = data; render(); loadCommentCounts();
}).catch(() => { places.textContent = 'Platslistan kunde inte laddas.'; });
