let ramps = [];
let selectedLocation = null;

const places = document.querySelector('#places');
const filter = document.querySelector('#filter-input');
const sort = document.querySelector('#sort-select');
const results = document.querySelector('#location-results');
const status = document.querySelector('#search-status');
const commentsConfig = window.COMMENTS_CONFIG || {};
document.querySelector('#preview-banner').hidden = !location.hostname.includes('auth-preview');
const commentCounts = {};
const authButton = document.querySelector('#auth-button');
const menuButton = document.querySelector('#menu-button');
const siteMenu = document.querySelector('#site-menu');
const mapButton = document.querySelector('#map-button');
const enokButton = document.querySelector('#enok-button');
const mapSection = document.querySelector('#map-section');
const pushButton = document.querySelector('#push-button');
const pushStatus = document.querySelector('#push-status');
const manageButton = document.querySelector('#manage-button');
const loginDialog = document.querySelector('#login-dialog');
const loginForm = document.querySelector('#login-form');
let authToken = '';
let managingPlaces = false;
let pendingAddPlace = false;
let capturedPosition = null;
let positionRequest = 0;
let mapController;
let mapPromise;

function refreshMap() {
  if (mapController && !mapSection.hidden) mapController.update(ramps);
}

function setAuthToken(token) {
  authToken = token;
  if (!token) { managingPlaces = false; document.querySelector('#add-place-form').hidden = true; }
  try {
    if (token) localStorage.setItem('ssrs-auth-token', token);
    else localStorage.removeItem('ssrs-auth-token');
  } catch { /* The current tab still works when storage is disabled. */ }
  updateAuthUi();
}

function updateAuthUi() {
  authButton.textContent = authToken ? 'Logga ut' : 'Logga in';
  manageButton.textContent = managingPlaces ? 'Stäng hantering' : 'Hantera platser';
  document.querySelector('.places-section .section-number').textContent = managingPlaces ? '03 / PLATSER' : '02 / PLATSER';
  document.querySelectorAll('.auth-only').forEach(element => { element.hidden = !authToken; });
  document.querySelectorAll('.guest-only').forEach(element => { element.hidden = !!authToken; });
  document.querySelectorAll('.manage-only').forEach(element => { element.hidden = !authToken || !managingPlaces; });
  for (const card of places.querySelectorAll('.place-card')) updateCommentCount(card, commentCounts[card.dataset.placeId] || 0);
}

function closeMenu() {
  siteMenu.hidden = true;
  menuButton.setAttribute('aria-expanded', 'false');
}

menuButton.addEventListener('click', () => {
  siteMenu.hidden = !siteMenu.hidden;
  menuButton.setAttribute('aria-expanded', String(!siteMenu.hidden));
});
async function openMap(focusEnok = false) {
  mapSection.hidden = false;
  mapButton.textContent = 'Dölj karta';
  mapButton.setAttribute('aria-expanded', 'true');
  closeMenu();
  mapSection.scrollIntoView({ behavior: 'smooth', block: 'start' });
  try {
    mapPromise ||= import('./map.js?v=weather-2').then(module => module.createPlacesMap(document.querySelector('#places-map'), document.querySelector('#map-status'), document.querySelector('#enok-status'), document.querySelector('#enok-credit'), document.querySelector('#map-place-details'), commentsConfig.apiUrl, () => authToken));
    mapController = await mapPromise;
    if (!mapSection.hidden) { mapController.resize(); refreshMap(); await mapController.showEnok(focusEnok); }
  } catch {
    mapPromise = null;
    document.querySelector('#map-status').textContent = 'Kartan kunde inte laddas. Stäng och öppna den igen.';
  }
}
mapButton.addEventListener('click', () => {
  if (mapSection.hidden) return openMap();
  mapSection.hidden = true;
  mapButton.textContent = 'Visa karta';
  mapButton.setAttribute('aria-expanded', 'false');
  closeMenu();
});
enokButton.addEventListener('click', () => openMap(true));
document.querySelector('#enok-refresh').addEventListener('click', () => mapController?.showEnok(true));
manageButton.addEventListener('click', () => {
  managingPlaces = !managingPlaces;
  closeMenu(); updateAuthUi();
  if (managingPlaces) document.querySelector('.add-place-section').scrollIntoView({ behavior: 'smooth', block: 'start' });
});
document.addEventListener('click', event => { if (!event.target.closest('.topbar')) closeMenu(); });

const pushSupported = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
if (!pushSupported) {
  pushButton.disabled = true;
  pushStatus.textContent = 'På iPhone: lägg först till appen på hemskärmen. Notiser kräver en kompatibel webbläsare.';
}
else navigator.serviceWorker.getRegistration().then(async registration => {
  if (registration && await registration.pushManager.getSubscription()) {
    pushButton.textContent = 'Stäng av notiser';
    pushStatus.textContent = 'Notiser är aktiverade. Kontrollera Fokus om de inte visas.';
  }
}).catch(() => {});

pushButton.addEventListener('click', async () => {
  if (!pushSupported) return;
  const permission = pushButton.textContent === 'Aktivera notiser' && Notification.permission === 'default'
    ? Notification.requestPermission() : Promise.resolve(Notification.permission);
  pushButton.disabled = true;
  pushStatus.textContent = '';
  try {
    let registration = await navigator.serviceWorker.getRegistration();
    let subscription = registration && await registration.pushManager.getSubscription();
    if (subscription) {
      const response = await fetch(`${commentsConfig.apiUrl}/push/subscriptions`, {
        method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ endpoint: subscription.endpoint })
      });
      if (!response.ok) throw new Error('Kunde inte stänga av notiser. Försök igen.');
      await subscription.unsubscribe();
      pushButton.textContent = 'Aktivera notiser';
      pushStatus.textContent = 'Notiser är avstängda på den här enheten.';
      return;
    }
    if (await permission !== 'granted') throw new Error('Tillåt notiser i telefonens inställningar för att slå på dem.');
    registration ||= await navigator.serviceWorker.register('sw.js');
    registration = await navigator.serviceWorker.ready;
    const keyResponse = await fetch(`${commentsConfig.apiUrl}/push/key`);
    if (!keyResponse.ok) throw new Error('Notiser är inte tillgängliga just nu.');
    const { publicKey } = await keyResponse.json();
    const bytes = atob(publicKey.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - publicKey.length % 4) % 4));
    subscription = await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: Uint8Array.from(bytes, char => char.charCodeAt(0)) });
    const response = await fetch(`${commentsConfig.apiUrl}/push/subscriptions`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(subscription)
    });
    if (!response.ok) {
      await subscription.unsubscribe();
      throw new Error('Kunde inte spara notiser. Försök igen.');
    }
    pushButton.textContent = 'Stäng av notiser';
    pushStatus.textContent = 'Notiser är aktiverade för nya kommentarer, platser och verifieringar. Fokus kan tysta dem.';
  } catch (error) { pushStatus.textContent = error.message || 'Kunde inte ändra notiser.'; }
  finally { pushButton.disabled = false; }
});

function openLogin() {
  document.querySelector('#login-status').textContent = '';
  loginDialog.showModal();
  document.querySelector('#login-password').focus();
}

function authHeaders() {
  return { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` };
}

authButton.addEventListener('click', () => {
  closeMenu();
  if (authToken) setAuthToken('');
  else openLogin();
});
document.querySelector('#login-cancel').addEventListener('click', () => loginDialog.close());
loginDialog.addEventListener('close', () => { pendingAddPlace = false; });
loginForm.addEventListener('submit', async event => {
  event.preventDefault();
  const button = loginForm.querySelector('button[type=submit]');
  const feedback = document.querySelector('#login-status');
  button.disabled = true;
  feedback.textContent = 'Loggar in…';
  try {
    const response = await fetch(`${commentsConfig.apiUrl}/auth/login`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: document.querySelector('#login-password').value })
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'Inloggningen misslyckades.');
    setAuthToken(data.token);
    document.querySelector('#login-password').value = '';
    const showAddPlace = pendingAddPlace;
    loginDialog.close();
    if (showAddPlace) document.querySelector('#add-place-form').hidden = false;
  } catch (error) { feedback.textContent = error.message || 'Inloggningen misslyckades.'; }
  finally { button.disabled = false; }
});

try {
  const stored = localStorage.getItem('ssrs-auth-token');
  if (stored) fetch(`${commentsConfig.apiUrl}/auth/session`, { headers: { Authorization: `Bearer ${stored}` } })
    .then(response => response.json())
    .then(data => { if (data.authenticated) setAuthToken(stored); else localStorage.removeItem('ssrs-auth-token'); })
    .catch(() => { /* Keep public reading available if auth is offline. */ });
} catch { /* Storage is optional. */ }

function updateCommentCount(card, count) {
  const badge = card.querySelector('.comment-badge');
  const hint = card.querySelector('.comments-hint');
  if (!badge || !hint) return;
  const label = `${count} ${count === 1 ? 'kommentar' : 'kommentarer'}`;
  badge.hidden = count === 0;
  badge.querySelector('.comment-badge-count').textContent = count;
  badge.setAttribute('aria-label', label);
  hint.textContent = count ? `${label} att läsa · ${authToken ? 'Skriv en egen' : 'Logga in för att skriva'}` : authToken ? 'Läs eller skriv en kommentar' : 'Läs kommentarer · logga in för att skriva';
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

function addComments(card, ramp) {
  if (!commentsConfig.apiUrl || (!ramp.id && !ramp.googleUrl)) return;
  const placeId = ramp.id || new URL(ramp.googleUrl).pathname.split('/').filter(Boolean).at(-1);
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
    const guestLogin = document.createElement('button'); guestLogin.type = 'button'; guestLogin.className = 'guest-only guest-login-button'; guestLogin.textContent = 'Logga in för att skriva en kommentar';
    guestLogin.addEventListener('click', openLogin);
    const form = document.createElement('form'); form.className = 'comment-form auth-only';
    const heading = document.createElement('h3'); heading.textContent = 'Skriv en kommentar';
    const nameLabel = document.createElement('label'); nameLabel.textContent = 'Ditt namn';
    const name = document.createElement('input'); name.name = 'name'; name.required = true; name.minLength = 2; name.maxLength = 60; name.autocomplete = 'name';
    const commentLabel = document.createElement('label'); commentLabel.textContent = 'Information om platsen';
    const comment = document.createElement('textarea'); comment.name = 'comment'; comment.required = true; comment.minLength = 5; comment.maxLength = 1000; comment.rows = 4;
    nameLabel.append(name); commentLabel.append(comment);
    const submit = document.createElement('button'); submit.type = 'submit'; submit.textContent = 'Publicera kommentar';
    const feedback = document.createElement('p'); feedback.className = 'comments-message'; feedback.setAttribute('role', 'status');
    form.append(heading, nameLabel, commentLabel, submit, feedback); body.append(guestLogin, form);
    updateAuthUi();
    form.addEventListener('submit', async event => {
      event.preventDefault();
      if (!authToken) { openLogin(); return; }
      submit.disabled = true; feedback.textContent = 'Sparar kommentaren…';
      try {
        const response = await fetch(`${commentsConfig.apiUrl}/comments`, {
          method: 'POST', headers: authHeaders(),
          body: JSON.stringify({ place: placeId, name: name.value.trim(), comment: comment.value.trim() })
        });
        const data = await response.json();
        if (response.status === 401) { setAuthToken(''); openLogin(); }
        if (!response.ok) throw new Error(data.error || 'Kommentaren kunde inte sparas.');
        showComment(data.comment); message.textContent = '';
        commentCounts[placeId] = (Number(commentCounts[placeId]) || 0) + 1;
        updateCommentCount(card, commentCounts[placeId]);
        comment.value = ''; feedback.textContent = 'Kommentaren är publicerad.';
      } catch (error) { feedback.textContent = error.message || 'Kommentaren kunde inte sparas.'; }
      finally { submit.disabled = false; }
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
    if (ramp.verifiedAt) {
      const verified = document.createElement('span'); verified.className = 'verified-badge'; verified.textContent = 'Verifierad på plats';
      name.append(verified);
    }
    const meta = document.createElement('div'); meta.className = 'place-meta';
    const type = ramp.id?.startsWith('app-') ? ramp.source === 'map' ? 'Tillagd via kartlänk' : `Tillagd via appen · GPS ±${Math.round(ramp.accuracyM)} m` : 'Sjösättningsplats';
    meta.textContent = ramp.latitude == null ? 'Kartnål ej verifierad · ingår inte i avståndssortering' : selectedLocation ? `${Math.round(distanceKm(selectedLocation, ramp))} km fågelvägen · ${sort.value === 'distance' && index === 0 ? 'Närmast i listan' : type}` : type;
    info.append(name, meta);
    const actions = document.createElement('div'); actions.className = 'place-actions';
    const googleUrl = ramp.mapUrl || ramp.googleUrl || (ramp.id ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${ramp.latitude},${ramp.longitude}`)}` : '');
    if (googleUrl) {
      const google = document.createElement('a'); google.className = 'map-link google'; google.href = googleUrl; google.target = '_blank'; google.rel = 'noopener noreferrer'; google.textContent = 'Google Maps';
      actions.append(google);
    }
    if (googleUrl || ramp.latitude != null) {
      const apple = document.createElement('a'); apple.className = 'map-link';
      const params = new URLSearchParams(ramp.latitude != null ? { daddr: `${ramp.latitude},${ramp.longitude}`, dirflg: 'd' } : { q: ramp.name });
      apple.href = `https://maps.apple.com/?${params}`; apple.target = '_blank'; apple.rel = 'noopener noreferrer';
      apple.textContent = ramp.latitude != null ? 'Apple Kartor' : 'Sök i Apple Kartor';
      actions.append(apple);
    }
    card.append(icon, info);
    if (actions.childElementCount) card.append(actions);
    addComments(card, ramp);
    if (commentsConfig.apiUrl && ramp.id) addPlaceEditor(card, ramp);
    return card;
  }));
  document.querySelector('#result-count').textContent = `${visible.length} ${visible.length === 1 ? 'plats' : 'platser'}`;
  document.querySelector('#empty-state').hidden = visible.length > 0;
}

function addPlaceEditor(card, ramp) {
  const details = document.createElement('details'); details.className = 'place-editor manage-only'; details.hidden = !authToken || !managingPlaces;
  const summary = document.createElement('summary'); summary.textContent = 'Verifiera, ändra eller ta bort plats';
  const form = document.createElement('form');
  const label = document.createElement('label'); label.textContent = 'Platsens namn';
  const name = document.createElement('input'); name.value = ramp.name; name.required = true; name.minLength = 2; name.maxLength = 100;
  label.append(name);
  const verificationLabel = document.createElement('label'); verificationLabel.className = 'verification-label';
  const verified = document.createElement('input'); verified.type = 'checkbox'; verified.checked = !!ramp.verifiedAt;
  verificationLabel.append(verified, ' Jag har använt platsen och verifierar den');
  const position = document.createElement('p'); position.textContent = ramp.latitude == null ? 'Ingen verifierad kartnål.' : `Nuvarande kartnål: ${ramp.latitude.toFixed(6)}, ${ramp.longitude.toFixed(6)}`;
  const gps = document.createElement('button'); gps.type = 'button'; gps.textContent = 'Byt till min GPS-position';
  let newPosition = null;
  gps.addEventListener('click', () => {
    if (!navigator.geolocation) { position.textContent = 'Telefonen kan inte lämna en GPS-position.'; return; }
    gps.disabled = true; position.textContent = 'Hämtar aktuell position…';
    navigator.geolocation.getCurrentPosition(result => {
      const { latitude, longitude, accuracy } = result.coords;
      if (latitude < 55 || latitude > 70 || longitude < 10 || longitude > 25 || accuracy > 1000) {
        position.textContent = 'Positionen är utanför Sverige eller för osäker. Försök igen utomhus.';
      } else {
        newPosition = { latitude, longitude, accuracy };
        position.textContent = `Ny position: ${latitude.toFixed(6)}, ${longitude.toFixed(6)} · noggrannhet ±${Math.round(accuracy)} m. Kontrollera att du står på rätt plats.`;
      }
      gps.disabled = false;
    }, error => {
      position.textContent = error.code === 1 ? 'Tillåt platsåtkomst i telefonen och försök igen.' : 'Positionen kunde inte hämtas. Försök igen utomhus.';
      gps.disabled = false;
    }, { enableHighAccuracy: true, maximumAge: 0, timeout: 15000 });
  });
  const save = document.createElement('button'); save.type = 'submit'; save.className = 'primary-button'; save.textContent = 'Spara ändringar';
  const remove = document.createElement('button'); remove.type = 'button'; remove.className = 'remove-place'; remove.textContent = 'Ta bort plats';
  const feedback = document.createElement('p'); feedback.setAttribute('role', 'status');
  const buttons = document.createElement('div'); buttons.className = 'editor-buttons'; buttons.append(save, remove);
  form.append(label, verificationLabel, position, gps, buttons, feedback); details.append(summary, form); card.append(details);
  async function change(method, body) {
    const response = await fetch(`${commentsConfig.apiUrl}/places/${encodeURIComponent(ramp.id)}`, {
      method, headers: method === 'DELETE' ? { Authorization: `Bearer ${authToken}` } : authHeaders(),
      ...(body ? { body: JSON.stringify(body) } : {})
    });
    const data = await response.json();
    if (response.status === 401) { setAuthToken(''); openLogin(); }
    if (!response.ok) throw new Error(data.error || 'Platsen kunde inte ändras.');
    return data;
  }
  form.addEventListener('submit', async event => {
    event.preventDefault(); save.disabled = true; feedback.textContent = 'Sparar ändringar…';
    try {
      const { place } = await change('PATCH', { name: name.value.trim(), verified: verified.checked, ...newPosition });
      ramp.name = name.value.trim();
      ramp.verifiedAt = place.verifiedAt;
      if (newPosition) {
        ramp.latitude = newPosition.latitude; ramp.longitude = newPosition.longitude; ramp.accuracyM = newPosition.accuracy;
        if (ramp.id?.startsWith('app-')) ramp.source = 'gps';
        ramp.mapUrl = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${ramp.latitude},${ramp.longitude}`)}`;
      }
      render();
      refreshMap();
      document.querySelector('#places-status').textContent = `${ramp.name} har uppdaterats.`;
    } catch (error) { feedback.textContent = error.message || 'Platsen kunde inte ändras.'; save.disabled = false; }
  });
  remove.addEventListener('click', async () => {
    if (!confirm(`Ta bort ${ramp.name} från platslistan? Kommentarerna sparas om platsen senare återkommer.`)) return;
    remove.disabled = true; feedback.textContent = 'Tar bort platsen…';
    try {
      await change('DELETE');
      ramps = ramps.filter(item => item !== ramp);
      render();
      refreshMap();
      document.querySelector('#add-place-status').textContent = '';
      document.querySelector('#places-status').textContent = `${ramp.name} har tagits bort.`;
    } catch (error) { feedback.textContent = error.message || 'Platsen kunde inte tas bort.'; remove.disabled = false; }
  });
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

document.querySelector('#add-place-button').addEventListener('click', () => {
  if (!authToken) { pendingAddPlace = true; openLogin(); return; }
  const form = document.querySelector('#add-place-form');
  form.hidden = false;
  form.scrollIntoView({ behavior: 'smooth', block: 'center' });
  document.querySelector('#new-place-name').focus();
});

const mapLinkInput = document.querySelector('#map-link-input');
const mapLinkStatus = document.querySelector('#map-link-status');
mapLinkInput.addEventListener('input', () => {
  positionRequest++;
  mapLinkStatus.replaceChildren();
  if (capturedPosition) {
    capturedPosition = null;
    document.querySelector('#save-place').disabled = true;
    document.querySelector('#position-status').textContent = 'Kartlänken har ändrats. Hämta kartnålen igen.';
  }
});
document.querySelector('#resolve-map-link').addEventListener('click', async event => {
  const button = event.currentTarget;
  const url = mapLinkInput.value.trim();
  const request = ++positionRequest;
  capturedPosition = null;
  document.querySelector('#save-place').disabled = true;
  mapLinkStatus.textContent = 'Hämtar kartnålen…';
  button.disabled = true;
  try {
    const response = await fetch(`${commentsConfig.apiUrl}/map-link`, { method: 'POST', headers: authHeaders(), body: JSON.stringify({ url }) });
    const data = await response.json();
    if (response.status === 401) { setAuthToken(''); openLogin(); }
    if (!response.ok) throw new Error(data.error || 'Kartlänken kunde inte läsas.');
    if (request !== positionRequest || mapLinkInput.value.trim() !== url) return;
    capturedPosition = { ...data.pin, accuracy: 0, source: 'map' };
    document.querySelector('#position-status').textContent = `Kartnål: ${data.pin.latitude.toFixed(6)}, ${data.pin.longitude.toFixed(6)}. Kontrollera att platsen stämmer innan du sparar.`;
    const link = document.createElement('a'); link.href = url; link.target = '_blank'; link.rel = 'noopener noreferrer'; link.textContent = 'Öppna länken och kontrollera nålen';
    mapLinkStatus.replaceChildren(link);
    document.querySelector('#save-place').disabled = false;
  } catch (error) { if (request === positionRequest) mapLinkStatus.textContent = error.message || 'Kartlänken kunde inte läsas.'; }
  finally { button.disabled = false; }
});

document.querySelector('#capture-position').addEventListener('click', () => {
  const positionStatus = document.querySelector('#position-status');
  const request = ++positionRequest;
  capturedPosition = null;
  mapLinkInput.value = '';
  mapLinkStatus.replaceChildren();
  document.querySelector('#save-place').disabled = true;
  if (!navigator.geolocation) { positionStatus.textContent = 'Telefonen kan inte lämna en GPS-position.'; return; }
  positionStatus.textContent = 'Hämtar aktuell position…';
  navigator.geolocation.getCurrentPosition(position => {
    if (request !== positionRequest) return;
    const { latitude, longitude, accuracy } = position.coords;
    if (latitude < 55 || latitude > 70 || longitude < 10 || longitude > 25 || accuracy > 1000) {
      positionStatus.textContent = 'Positionen är utanför Sverige eller för osäker. Försök igen utomhus.';
      return;
    }
    capturedPosition = { latitude, longitude, accuracy };
    positionStatus.textContent = `Position: ${latitude.toFixed(6)}, ${longitude.toFixed(6)} · noggrannhet ±${Math.round(accuracy)} m. Kontrollera att du står på rätt plats.`;
    document.querySelector('#save-place').disabled = false;
  }, error => {
    if (request !== positionRequest) return;
    positionStatus.textContent = error.code === 1 ? 'Tillåt platsåtkomst i telefonen och försök igen.' : 'Positionen kunde inte hämtas. Försök igen utomhus.';
  }, { enableHighAccuracy: true, maximumAge: 0, timeout: 15000 });
});

document.querySelector('#add-place-form').addEventListener('submit', async event => {
  event.preventDefault();
  if (!authToken) { openLogin(); return; }
  if (!capturedPosition) return;
  const form = event.currentTarget;
  const save = document.querySelector('#save-place');
  const feedback = document.querySelector('#add-place-status');
  save.disabled = true;
  feedback.textContent = 'Sparar platsen…';
  try {
    const response = await fetch(`${commentsConfig.apiUrl}/places`, {
      method: 'POST', headers: authHeaders(),
      body: JSON.stringify({ name: document.querySelector('#new-place-name').value.trim(), ...capturedPosition })
    });
    const data = await response.json();
    if (response.status === 401) { setAuthToken(''); openLogin(); }
    if (!response.ok) throw new Error(data.error || 'Platsen kunde inte sparas.');
    ramps.push(data.place);
    filter.value = '';
    render();
    refreshMap();
    form.reset(); form.hidden = true; capturedPosition = null;
    mapLinkStatus.replaceChildren();
    document.querySelector('#position-status').textContent = 'Positionen har inte hämtats.';
    feedback.textContent = location.hostname.includes('auth-preview') ? `${data.place.name} är sparad i förhandsversionen.` : `${data.place.name} är sparad och visas nu för alla.`;
    [...places.querySelectorAll('.place-card')].find(card => card.dataset.placeId === data.place.id)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  } catch (error) { feedback.textContent = error.message || 'Platsen kunde inte sparas.'; }
  finally { save.disabled = !capturedPosition; }
});

fetch(`ramps.json?v=${Math.floor(Date.now() / 60000)}`).then(response => { if (!response.ok) throw new Error(); return response.json(); }).then(async data => {
  try {
    const response = await fetch(`${commentsConfig.apiUrl}/places`);
    if (!response.ok) throw new Error();
    const added = await response.json();
    const overrides = new Map((added.overrides || []).map(row => [row.id, row]));
    ramps = data.map(ramp => ({ ...ramp, id: ramp.googleUrl ? new URL(ramp.googleUrl).pathname.split('/').filter(Boolean).at(-1) : null }))
      .filter(ramp => !overrides.get(ramp.id)?.deletedAt).map(ramp => {
      const override = overrides.get(ramp.id);
      if (!override) return ramp;
      const changedPosition = override.latitude != null && override.longitude != null;
      return { ...ramp, name: override.name || ramp.name, verifiedAt: override.verifiedAt,
        latitude: changedPosition ? override.latitude : ramp.latitude,
        longitude: changedPosition ? override.longitude : ramp.longitude,
        ...(changedPosition ? { mapUrl: `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${override.latitude},${override.longitude}`)}` } : {}) };
    });
    ramps.push(...added.places);
    render();
    refreshMap();
  } catch { document.querySelector('#places-status').textContent = 'Platslistan kunde inte hämtas just nu. Försök igen senare.'; }
  loadCommentCounts();
}).catch(() => { places.textContent = 'Platslistan kunde inte laddas.'; });
