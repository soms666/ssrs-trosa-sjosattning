import { daylight, distanceKm, infoFields, parseCoordinates } from './places.js?v=enok-8';

const theme = document.querySelector('#theme');
const systemDark = matchMedia('(prefers-color-scheme: dark)');
function applyTheme() {
  const dark = theme.value === 'dark' || (theme.value === 'auto' && systemDark.matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  document.querySelector('meta[name="theme-color"]').content = dark ? '#14191f' : '#ffe500';
}
try { theme.value = localStorage.getItem('ssrs-theme') || 'auto'; } catch { /* Storage is optional. */ }
theme.addEventListener('change', () => {
  applyTheme();
  try { localStorage.setItem('ssrs-theme', theme.value); } catch { /* Apply for this session. */ }
});
systemDark.addEventListener('change', applyTheme);
applyTheme();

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
const listView = document.querySelector('#list-view');
const mapView = document.querySelector('#map-view');
const filters = document.querySelector('#filters');
const filterToggle = document.querySelector('#filter-toggle');
const placesStatus = document.querySelector('#places-status');
const mapSection = document.querySelector('#map-section');
const pushButton = document.querySelector('#push-button');
const pushStatus = document.querySelector('#push-status');
const manageButton = document.querySelector('#manage-button');
const trackButton = document.querySelector('#track-button');
const trackDialog = document.querySelector('#track-dialog');
let pendingTrack = false;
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
  mapController?.updateAuth();
  updateOfflineUi();
  document.querySelectorAll('.auth-only').forEach(element => { element.hidden = !authToken; });
  document.querySelectorAll('.guest-only').forEach(element => { element.hidden = !!authToken; });
  document.querySelectorAll('.manage-only').forEach(element => { element.hidden = !authToken || !managingPlaces; });
}

function closeMenu() {
  siteMenu.hidden = true;
  menuButton.setAttribute('aria-expanded', 'false');
}

const announcementDialog = document.querySelector('#announcement-dialog');
const announcementList = document.querySelector('#announcement-list');
const announcementStatus = document.querySelector('#announcement-status');
let announcementRequest;

async function openAnnouncements(selectedId) {
  closeMenu();
  if (!announcementDialog.open) announcementDialog.showModal();
  announcementRequest?.abort();
  const request = new AbortController();
  announcementRequest = request;
  announcementDialog.scrollTop = 0;
  announcementList.replaceChildren();
  announcementStatus.textContent = 'Hämtar meddelanden…';
  let timedOut = false;
  const timeout = setTimeout(() => { timedOut = true; request.abort(); }, 10000);
  try {
    const query = selectedId ? '?' + new URLSearchParams({ id: selectedId }) : '';
    const response = await fetch(`${commentsConfig.apiUrl}/announcements${query}`, {
      signal: request.signal
    });
    if (!response.ok) throw new Error();
    const { announcements } = await response.json();
    if (request.signal.aborted) return;
    let selected;
    for (const { id, title, body, createdAt } of announcements) {
      const article = document.createElement('article');
      const heading = document.createElement('h3');
      const time = document.createElement('time');
      const message = document.createElement('p');
      heading.textContent = title;
      time.dateTime = createdAt;
      time.textContent = new Date(createdAt).toLocaleString('sv-SE', {
        dateStyle: 'medium', timeStyle: 'short', timeZone: 'Europe/Stockholm'
      });
      message.textContent = body;
      article.append(heading, time, message);
      announcementList.append(article);
      if (id === selectedId) selected = article;
    }
    announcementStatus.textContent = selectedId && !selected ? 'Meddelandet finns inte i historiken.'
      : announcements.length ? '' : 'Inga driftmeddelanden ännu.';
    if (selected) {
      selected.classList.add('selected');
      selected.tabIndex = -1;
      selected.focus({ preventScroll: true });
      selected.scrollIntoView({ block: 'center', behavior: 'instant' });
    }
  } catch {
    if (announcementRequest === request && announcementDialog.open && (timedOut || !request.signal.aborted)) {
      announcementStatus.textContent = 'Kunde inte hämta meddelanden. Kontrollera anslutningen och öppna historiken igen.';
    }
  } finally {
    clearTimeout(timeout);
  }
}

function openAnnouncementLink() {
  const id = new URLSearchParams(location.hash.slice(1)).get('meddelande');
  if (id && /^[a-f0-9-]{36}$/.test(id)) openAnnouncements(id);
}

document.querySelector('#announcement-button').addEventListener('click', () => openAnnouncements());
announcementDialog.addEventListener('close', () => {
  announcementRequest?.abort();
  if (new URLSearchParams(location.hash.slice(1)).has('meddelande')) {
    const url = new URL(location.href);
    url.hash = '';
    url.searchParams.delete('notis');
    history.replaceState(null, '', url.href);
  }
  menuButton.focus();
});
window.addEventListener('hashchange', openAnnouncementLink);
openAnnouncementLink();

menuButton.addEventListener('click', () => {
  siteMenu.hidden = !siteMenu.hidden;
  menuButton.setAttribute('aria-expanded', String(!siteMenu.hidden));
});
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && !siteMenu.hidden) { closeMenu(); menuButton.focus(); }
});

async function showView(showMap, scroll = true) {
  closeMenu();
  document.querySelector('#list-section').hidden = showMap;
  mapSection.hidden = !showMap;
  listView.setAttribute('aria-pressed', String(!showMap));
  mapView.setAttribute('aria-pressed', String(showMap));
  if (scroll) {
    (showMap ? mapView : listView).focus({ preventScroll: true });
    document.querySelector('.places-section').scrollIntoView();
  }
  if (!showMap) { mapController?.closeDetails(); return; }
  try {
    mapPromise ||= import('./map.js?v=enok-8').then(module => module.createPlacesMap(
      document.querySelector('#places-map'), document.querySelector('#map-status'),
      document.querySelector('#enok-status'), document.querySelector('#enok-credit'),
      document.querySelector('#map-place-details'), commentsConfig.apiUrl, () => authToken, mapLinks, placeTools
    ));
    mapController = await mapPromise;
    if (!mapSection.hidden) { mapController.resize(); refreshMap(); await mapController.showEnok(); }
  } catch {
    mapPromise = null;
    document.querySelector('#map-status').textContent = 'Kartan kunde inte laddas. Tryck på Karta för att försöka igen.';
  }
}
document.querySelector('#map-button').addEventListener('click', () => showView(true));
listView.addEventListener('click', () => showView(false));
mapView.addEventListener('click', () => showView(true));
document.querySelector('#enok-refresh').addEventListener('click', () => mapController?.showEnok(true));
trackButton.addEventListener('click', openTrack);
document.querySelector('#track-close').addEventListener('click', () => trackDialog.close());
async function openTrack() {
  closeMenu();
  menuButton.focus({ preventScroll: true });
  if (!authToken) { pendingTrack = true; openLogin(); return; }
  const session = new AbortController();
  trackDialog.addEventListener('close', () => session.abort(), { once: true });
  trackDialog.showModal();
  const message = document.querySelector('#track-status');
  message.textContent = 'Hämtar Enoks spår…';
  async function checkSession() {
    const response = await fetch(`${commentsConfig.apiUrl}/auth/session`, {
      headers: { Authorization: `Bearer ${authToken}` }, signal: AbortSignal.any([session.signal, AbortSignal.timeout(10000)])
    });
    if (!response.ok) throw new Error('Kan inte kontrollera inloggningen.');
    const data = await response.json();
    if (session.signal.aborted) return false;
    if (data.authenticated) return true;
    trackDialog.close();
    setAuthToken('');
    pendingTrack = true;
    openLogin();
    return false;
  }
  try {
    const module = await import('./enok-view.js?v=enok-8');
    if (await checkSession()) await module.openTracker(trackDialog, session.signal, checkSession);
  } catch {
    if (!session.signal.aborted) message.textContent = 'Spårningen kunde inte öppnas. Kontrollera anslutningen och försök igen.';
  }
}
manageButton.addEventListener('click', () => {
  managingPlaces = !managingPlaces;
  closeMenu(); updateAuthUi();
  if (managingPlaces) {
    showView(false, false);
    document.querySelector('.add-place-section').scrollIntoView();
  }
});
document.addEventListener('click', event => { if (!event.target.closest('#site-menu, #menu-button')) closeMenu(); });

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
loginDialog.addEventListener('close', () => { pendingAddPlace = false; pendingTrack = false; });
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
    if (pendingTrack) openTrack();
    if (showAddPlace) document.querySelector('#add-place-form').hidden = false;
  } catch (error) { feedback.textContent = error.message || 'Inloggningen misslyckades.'; }
  finally { button.disabled = false; }
});

async function restoreSession() {
  try {
    const stored = localStorage.getItem('ssrs-auth-token');
    if (!stored || authToken || !navigator.onLine) return;
    const response = await fetch(`${commentsConfig.apiUrl}/auth/session`, { headers: { Authorization: `Bearer ${stored}` } });
    if (!response.ok) return;
    const data = await response.json();
    if (stored !== localStorage.getItem('ssrs-auth-token')) return;
    if (data.authenticated) setAuthToken(stored);
    else localStorage.removeItem('ssrs-auth-token');
  } catch { /* Public reading works without storage or a network. */ }
}
restoreSession();

function updateCommentCount(card, count) {
  const badge = card.querySelector('.comment-badge');
  if (!badge) return;
  badge.hidden = count === 0;
  badge.textContent = count;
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
  const badge = document.createElement('span'); badge.className = 'comment-badge';
  const details = document.createElement('details'); details.className = 'comments';
  const summary = document.createElement('summary');
  const summaryIcon = document.createElement('span'); summaryIcon.className = 'comment-glyph'; summaryIcon.setAttribute('aria-hidden', 'true');
  summary.append(summaryIcon, 'Kommentarer', badge);
  const body = document.createElement('div'); body.className = 'comments-body';
  details.append(summary, body);
  card.append(details);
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

function mapLinks(ramp) {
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
  return actions;
}

const infoDialog = document.querySelector('#info-dialog');
const infoSummary = document.querySelector('#info-summary');
const infoForm = document.querySelector('#info-form');
const infoStatus = document.querySelector('#info-status');
const editInfo = infoSummary.querySelector('.auth-only');
const closeInfo = infoDialog.querySelector('.map-detail-close');
let infoPlace;

for (const [key, [title, options]] of Object.entries(infoFields)) {
  const field = document.createElement('fieldset');
  const legend = document.createElement('legend');
  legend.textContent = title;
  field.append(legend);
  for (const [value, text] of Object.entries({ ...options, '': 'Okänt' })) {
    const label = document.createElement('label');
    const radio = document.createElement('input');
    radio.type = 'radio';
    radio.name = key;
    radio.value = value;
    label.append(radio, text);
    field.append(label);
  }
  document.querySelector('#info-fields').append(field);
}

function showInfo(place, message = '') {
  infoPlace = place;
  const info = place.info || {};
  infoDialog.querySelector('h2').textContent = place.name;
  const list = infoSummary.querySelector('dl');
  list.replaceChildren();
  for (const [key, [title, options]] of Object.entries(infoFields)) {
    if (!Object.hasOwn(options, info[key])) continue;
    const term = document.createElement('dt');
    const value = document.createElement('dd');
    term.textContent = title;
    value.textContent = options[info[key]];
    list.append(term, value);
  }
  document.querySelector('#info-note').textContent = info.note || (list.childElementCount ? '' : 'Ingen platsinformation ännu.');
  document.querySelector('#info-updated').textContent = info.updatedAt
    ? 'Uppdaterad ' + new Date(info.updatedAt).toLocaleString('sv-SE', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Europe/Stockholm' })
      + (info.author ? ' av ' + info.author : '') : '';
  infoForm.hidden = true;
  infoSummary.hidden = false;
  infoStatus.textContent = message;
  if (!infoDialog.open) infoDialog.showModal();
  else closeInfo.focus();
  infoDialog.scrollTop = 0;
}

closeInfo.addEventListener('click', () => infoDialog.close());
infoSummary.querySelector('.guest-only').addEventListener('click', openLogin);
editInfo.addEventListener('click', () => {
  const info = infoPlace.info || {};
  for (const radio of infoForm.querySelectorAll('input[type=radio]')) {
    radio.checked = radio.value === (info[radio.name] || '');
  }
  infoForm.elements.note.value = info.note || '';
  infoForm.elements.author.value = '';
  infoSummary.hidden = true;
  infoForm.hidden = false;
  infoStatus.textContent = '';
  infoForm.querySelector(':checked').focus({ preventScroll: true });
  infoDialog.scrollTop = 0;
});
infoForm.querySelector('[type=button]').addEventListener('click', () => showInfo(infoPlace));
infoDialog.addEventListener('cancel', event => { if (closeInfo.disabled) event.preventDefault(); });
infoForm.addEventListener('submit', async event => {
  event.preventDefault();
  if (usingCopy || !navigator.onLine || closeInfo.disabled) return;
  if (!authToken) return openLogin();
  const info = Object.fromEntries([...new FormData(infoForm)].filter(([, value]) => value.trim()));
  closeInfo.disabled = true;
  infoForm.inert = true;
  infoStatus.textContent = 'Sparar…';
  try {
    const response = await fetch(`${commentsConfig.apiUrl}/places/${encodeURIComponent(infoPlace.id)}`, {
      method: 'PATCH', headers: authHeaders(), signal: AbortSignal.timeout(10000),
      body: JSON.stringify({ info, previousUpdate: infoPlace.info?.updatedAt })
    });
    const data = await response.json();
    if (response.status === 401) { setAuthToken(''); openLogin(); }
    if (!response.ok || !data.info) {
      infoStatus.textContent = data.error || 'Platsinformationen kunde inte sparas.';
      return;
    }
    infoPlace.info = data.info;
    saveSnapshot();
    closeInfo.disabled = false;
    showInfo(infoPlace, 'Platsinformationen har sparats.');
  } catch {
    infoStatus.textContent = 'Kunde inte bekräfta att platsinformationen sparats. Kontrollera anslutningen och försök igen.';
  } finally {
    closeInfo.disabled = false;
    infoForm.inert = false;
  }
});

function placeTools(place) {
  const row = document.createElement('div');
  row.className = 'place-tools';
  if (Number.isFinite(place.latitude) && Number.isFinite(place.longitude)) {
    const sun = document.createElement('span');
    sun.className = 'daylight';
    sun.title = 'Ungefärliga tider i dag, svensk tid';
    sun.dataset.latitude = place.latitude;
    sun.dataset.longitude = place.longitude;
    sun.textContent = daylight(place);
    row.append(sun);
  }
  if (place.id) {
    const info = document.createElement('button');
    info.type = 'button';
    info.className = 'place-info';
    info.textContent = 'Platsinfo';
    info.setAttribute('aria-label', `Platsinfo för ${place.name}`);
    info.setAttribute('aria-haspopup', 'dialog');
    info.addEventListener('click', () => showInfo(place));
    row.prepend(info);
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'share-place';
    button.textContent = 'Dela';
    button.setAttribute('aria-label', `Dela ${place.name}`);
    const feedback = document.createElement('span');
    feedback.setAttribute('role', 'status');
    button.addEventListener('click', async () => {
      const url = new URL('./', location.href);
      url.hash = 'plats=' + encodeURIComponent(place.id);
      if (navigator.share) {
        try {
          await navigator.share({ title: place.name, text: place.name, url: url.href });
          return;
        } catch (error) {
          if (error.name === 'AbortError') return;
        }
      }
      try {
        await navigator.clipboard.writeText(url.href);
        feedback.textContent = 'Länk kopierad';
        setTimeout(() => { feedback.textContent = ''; }, 2500);
      } catch {
        window.prompt('Kopiera länken till platsen', url.href);
      }
    });
    row.append(button, feedback);
  }
  return row;
}

function refreshSun() {
  for (const sun of document.querySelectorAll('.daylight')) {
    sun.textContent = daylight({ latitude: Number(sun.dataset.latitude), longitude: Number(sun.dataset.longitude) });
  }
}
document.addEventListener('visibilitychange', () => { if (!document.hidden) refreshSun(); });
setInterval(() => { if (!document.hidden) refreshSun(); }, 60000);

function clearSharedPlace() {
  if (location.hash.startsWith('#plats=')) history.replaceState(null, '', location.pathname + location.search);
  document.querySelector('#shared-status').textContent = '';
}

function openSharedPlace() {
  const target = new URLSearchParams(location.hash.slice(1));
  const id = target.get('plats');
  const view = target.get('vy');
  const message = document.querySelector('#shared-status');
  message.textContent = '';
  places.querySelector('.shared')?.classList.remove('shared');
  if (!id && view !== 'platser') return;
  if (filter.value) { filter.value = ''; render(); }
  if (!id) { showView(false); return; }
  showView(false, false);
  const card = [...places.children].find(item => item.dataset.placeId === id);
  if (!card) {
    message.textContent = 'Den delade platsen finns inte i den här listan.';
    message.scrollIntoView({ block: 'center' });
    return;
  }
  card.classList.add('shared');
  card.tabIndex = -1;
  const comments = view === 'kommentarer' ? card.querySelector('.comments') : null;
  if (comments) comments.open = true;
  const reveal = () => {
    if (!card.isConnected || !card.classList.contains('shared')) return;
    const focusTarget = comments?.querySelector('summary') || card;
    focusTarget.focus({ preventScroll: true });
    focusTarget.scrollIntoView({ block: 'center', behavior: 'instant' });
    if (view === 'info') {
      const place = ramps.find(place => place.id === id);
      if (place) showInfo(place);
    }
  };
  if (document.readyState === 'complete') reveal();
  else window.addEventListener('load', () => requestAnimationFrame(reveal), { once: true });
}
window.addEventListener('hashchange', openSharedPlace);

function render(savedId) {
  const canSort = selectedLocation && ramps.some(ramp => ramp.latitude != null);
  sort.querySelector('[value="distance"]').disabled = !canSort;
  const nearest = canSort && sort.value === 'distance';
  document.querySelector('#places-title').textContent = nearest ? `Närmast ${selectedLocation.label || selectedLocation.name}` : 'Alla sjösättningsplatser';
  document.querySelector('#distance-info').textContent = selectedLocation ? `Avstånd fågelvägen från ${selectedLocation.name}. ` : '';

  const query = filter.value.trim().toLocaleLowerCase('sv');
  const visible = ramps.filter(ramp => ramp.name.toLocaleLowerCase('sv').includes(query));
  if (!nearest) visible.sort((a, b) => a.name.localeCompare(b.name, 'sv'));
  else visible.sort((a, b) => {
    const da = a.latitude == null ? Infinity : distanceKm(selectedLocation, a);
    const db = b.latitude == null ? Infinity : distanceKm(selectedLocation, b);
    return da - db || a.name.localeCompare(b.name, 'sv');
  });
  places.replaceChildren(...visible.map((ramp, index) => {
    const card = document.createElement('article');
    card.className = 'place-card';
    if (savedId && ramp.id === savedId) card.classList.add('saved');
    const info = document.createElement('div');
    const name = document.createElement('div'); name.className = 'place-name'; name.textContent = ramp.name;
    info.append(name);
    if (ramp.verifiedAt) {
      const verified = document.createElement('span'); verified.className = 'verified-badge'; verified.textContent = 'Verifierad på plats';
      info.append(verified);
    }
    if (ramp.latitude == null || ramp.id?.startsWith('app-')) {
      const meta = document.createElement('div'); meta.className = 'place-meta';
      meta.textContent = ramp.latitude == null ? 'Kartnål ej verifierad · ingår inte i avståndssortering'
        : ramp.source === 'map' ? 'Tillagd via kartlänk' : `Tillagd via appen · GPS ±${Math.round(ramp.accuracyM)} m`;
      info.append(meta);
    }
    if (ramp.id) card.dataset.placeId = ramp.id;
    if (ramp.latitude != null) {
      const coordinates = document.createElement('div');
      coordinates.className = 'coordinates';
      coordinates.textContent = `${ramp.latitude.toFixed(6)}, ${ramp.longitude.toFixed(6)}`;
      info.append(coordinates);
    }
    card.append(info);
    if (selectedLocation && ramp.latitude != null) {
      const km = distanceKm(selectedLocation, ramp);
      const distance = document.createElement('strong'); distance.className = 'distance';
      const unit = document.createElement('small');
      unit.textContent = km < 1 ? ' m' : ' km';
      distance.append(String(Math.round(km < 1 ? km * 1000 : km)), unit);
      card.append(distance);
      if (nearest && index === 0) card.classList.add('nearest');
    }
    if (!usingCopy) {
      const actions = mapLinks(ramp);
      if (actions.childElementCount) card.append(actions);
    }
    card.append(placeTools(ramp));
    if (!usingCopy) {
      addComments(card, ramp);
      if (commentsConfig.apiUrl && ramp.id) addPlaceEditor(card, ramp);
    }
    return card;
  }));
  filterToggle.textContent = query ? 'Filter (1) & sortering' : 'Filter & sortering';
  document.querySelector('#result-count').textContent = `${visible.length} ${visible.length === 1 ? 'plats' : 'platser'} · ${nearest ? 'Närmast först' : 'A–Ö'}`;
  document.querySelector('#empty-state').hidden = !query || visible.length > 0;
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
      saveSnapshot();
      render(ramp.id);
      refreshMap();
      placesStatus.textContent = `${ramp.name} har uppdaterats.`;
    } catch (error) { feedback.textContent = error.message || 'Platsen kunde inte ändras.'; save.disabled = false; }
  });
  remove.addEventListener('click', async () => {
    if (!confirm(`Ta bort ${ramp.name} från platslistan? Kommentarerna sparas om platsen senare återkommer.`)) return;
    remove.disabled = true; feedback.textContent = 'Tar bort platsen…';
    try {
      await change('DELETE');
      ramps = ramps.filter(item => item !== ramp);
      saveSnapshot();
      render();
      refreshMap();
      document.querySelector('#add-place-status').textContent = '';
      placesStatus.textContent = `${ramp.name} har tagits bort.`;
    } catch (error) { feedback.textContent = error.message || 'Platsen kunde inte tas bort.'; remove.disabled = false; }
  });
}

filterToggle.addEventListener('click', () => {
  filters.hidden = !filters.hidden;
  filterToggle.setAttribute('aria-expanded', String(!filters.hidden));
});
filter.addEventListener('input', () => { clearSharedPlace(); render(); });
sort.addEventListener('change', () => render());

const locationInput = document.querySelector('#location-input');
const locate = document.querySelector('#locate');
let searchTimer;
let searchRequest = 0;
function resetSearch() {
  clearTimeout(searchTimer);
  results.replaceChildren();
  status.textContent = '';
  locate.disabled = false;
  return ++searchRequest;
}

function selectLocation({ latitude, longitude, name }, label) {
  resetSearch();
  clearSharedPlace();
  locationInput.value = name || '';
  selectedLocation = { latitude, longitude, label, name: name || 'min position' };
  filter.value = '';
  filters.hidden = true;
  filterToggle.setAttribute('aria-expanded', 'false');
  sort.value = 'distance';
  render();
  showView(false);
}

async function searchLocation(submitted = false) {
  const request = resetSearch();
  const name = locationInput.value.trim();
  if (name.length < 2) { status.textContent = 'Skriv minst två tecken.'; return; }
  if (/\d|°/.test(name)) {
    const point = parseCoordinates(name);
    if (!point) {
      status.textContent = 'Ange latitud först, sedan longitud i Sverige. Exempel 58.8843, 17.5709 eller N 58° 53.058′ E 017° 34.254′.';
      return;
    }
    const label = `${point.latitude.toFixed(6)}, ${point.longitude.toFixed(6)}`;
    const choose = () => selectLocation({ ...point, name: label }, 'vald punkt');
    if (submitted) return choose();
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = `Sök nära ${label}`;
    button.addEventListener('click', choose);
    results.append(button);
    return;
  }
  if (!navigator.onLine) { status.textContent = 'Utan nät kan du söka med koordinater, GPS eller filtrera listan.'; return; }
  status.textContent = 'Söker orter…';
  try {
    const url = new URL('https://geocoding-api.open-meteo.com/v1/search');
    url.search = new URLSearchParams({ name, count: '5', language: 'sv', countryCode: 'SE' });
    const response = await fetch(url, { signal: AbortSignal.timeout(10000) });
    if (!response.ok) throw new Error();
    const data = await response.json();
    if (request !== searchRequest) return;
    const matches = (data.results || []).filter(match => Number.isFinite(match.latitude) && Number.isFinite(match.longitude));
    status.textContent = matches.length ? 'Välj rätt ort:' : 'Ingen svensk ort hittades. Prova en annan stavning.';
    for (const match of matches) {
      const button = document.createElement('button'); button.type = 'button';
      button.textContent = [match.name, match.admin1].filter(Boolean).join(', ');
      button.addEventListener('click', () => selectLocation(match));
      results.append(button);
    }
  } catch {
    if (request === searchRequest) status.textContent = 'Ortssökningen svarar inte just nu. Försök igen.';
  }
}
locationInput.addEventListener('input', () => {
  resetSearch();
  if (locationInput.value.trim().length >= 2) searchTimer = setTimeout(searchLocation, 300);
});
document.querySelector('#location-form').addEventListener('submit', event => {
  event.preventDefault();
  searchLocation(true);
});
locate.addEventListener('click', () => {
  const request = resetSearch();
  if (!navigator.geolocation) { status.textContent = 'Platsåtkomst saknas. Sök på en ort i stället.'; return; }
  locate.disabled = true;
  status.textContent = 'Hämtar din position…';
  navigator.geolocation.getCurrentPosition(({ coords }) => {
    if (request !== searchRequest) return;
    if (![coords.latitude, coords.longitude, coords.accuracy].every(Number.isFinite) || coords.accuracy > 1000) {
      locate.disabled = false;
      status.textContent = 'Positionen är för osäker. Försök igen utomhus eller sök på en ort.';
      return;
    }
    selectLocation(coords);
  }, error => {
    if (request !== searchRequest) return;
    locate.disabled = false;
    status.textContent = error.code === 1 ? 'Tillåt platsåtkomst eller sök på en ort.' : 'Positionen kunde inte hämtas. Försök igen eller sök på en ort.';
  }, { enableHighAccuracy: true, maximumAge: 0, timeout: 15000 });
});

document.querySelector('#add-place-button').addEventListener('click', () => {
  if (!authToken) { pendingAddPlace = true; openLogin(); return; }
  const form = document.querySelector('#add-place-form');
  form.hidden = false;
  form.scrollIntoView({ block: 'center' });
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
    saveSnapshot();
    filter.value = '';
    showView(false, false);
    render(data.place.id);
    refreshMap();
    form.reset(); form.hidden = true; capturedPosition = null;
    mapLinkStatus.replaceChildren();
    document.querySelector('#position-status').textContent = 'Positionen har inte hämtats.';
    feedback.textContent = location.hostname.includes('auth-preview') ? `${data.place.name} är sparad i förhandsversionen.` : `${data.place.name} är sparad och visas nu för alla.`;
    [...places.querySelectorAll('.place-card')].find(card => card.dataset.placeId === data.place.id)?.scrollIntoView({ block: 'center' });
  } catch (error) { feedback.textContent = error.message || 'Platsen kunde inte sparas.'; }
  finally { save.disabled = !capturedPosition; }
});

const snapshotKey = 'ssrs-places-v1:' + new URL('./', location.href).pathname;
const offlineReady = document.querySelector('#offline-ready');
let downloadedAt;
let usingCopy = false;
let shellReady = false;
let copySaved = false;
let loading = false;

function updateOfflineUi() {
  const limited = usingCopy || !navigator.onLine;
  const banner = document.querySelector('#offline-banner');
  const stamp = downloadedAt ? new Date(downloadedAt).toLocaleString('sv-SE', { dateStyle: 'short', timeStyle: 'short' }) : '';
  offlineReady.textContent = shellReady && copySaved ? `Offlinekopia sparad\n${stamp}` : 'Offlinekopia saknas eller förbereds.';
  document.body.classList.toggle('limited', limited);
  banner.hidden = !limited;
  banner.textContent = (stamp ? `Sparad lista från ${stamp}. Uppgifterna kan ha ändrats. ` : 'Ingen sparad lista. ')
    + 'Karta, ortssökning och kommentarer kräver nät.';
  const tag = document.querySelector('#offline-tag');
  tag.hidden = !limited;
  tag.textContent = navigator.onLine ? 'Nätfel' : 'Offline';
  if (stamp) tag.append('\n', stamp);
  for (const button of [mapView, document.querySelector('#map-button'), manageButton, trackButton]) button.disabled = limited;
  infoForm.querySelector('[type=submit]').disabled = limited;
  authButton.disabled = limited && !authToken;
  if (limited && !mapSection.hidden) showView(false, false);
}

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('./sw.js').then(() => navigator.serviceWorker.ready).then(() => {
    shellReady = true;
    updateOfflineUi();
  }).catch(() => { offlineReady.textContent = 'Offline-läge är inte tillgängligt i den här webbläsaren.'; });
}

// Store the merged public list only. A raw PDF list would restore deleted or moved places.
function saveSnapshot() {
  if (!downloadedAt || usingCopy) return;
  try {
    localStorage.setItem(snapshotKey, JSON.stringify({ downloadedAt, ramps },
      ['downloadedAt', 'ramps', 'id', 'name', 'latitude', 'longitude', 'source', 'accuracyM', 'verifiedAt',
        'info', ...Object.keys(infoFields), 'note', 'author', 'updatedAt']));
    copySaved = true;
  } catch {
    copySaved = false;
    try { localStorage.removeItem(snapshotKey); } catch { /* Storage is disabled. */ }
  }
  updateOfflineUi();
}

function restoreSnapshot() {
  try {
    const saved = JSON.parse(localStorage.getItem(snapshotKey));
    if (!saved || !Number.isFinite(saved.downloadedAt) || !Array.isArray(saved.ramps)) return;
    if (!saved.ramps.every(item => typeof item.name === 'string' && (item.id == null || typeof item.id === 'string')
      && ((item.latitude === null && item.longitude === null) ||
        (Number.isFinite(item.latitude) && Number.isFinite(item.longitude) && item.latitude >= 55 && item.latitude <= 70 && item.longitude >= 10 && item.longitude <= 25)))) return;
    ramps = saved.ramps;
    downloadedAt = saved.downloadedAt;
    copySaved = true;
  } catch { /* No usable local copy. */ }
}

window.addEventListener('offline', updateOfflineUi);
window.addEventListener('online', () => {
  updateOfflineUi();
  restoreSession();
  if (usingCopy || !downloadedAt) loadPlaces();
});

const retry = document.querySelector('#retry');
retry.addEventListener('click', loadPlaces);
async function loadPlaces() {
  if (loading) return;
  loading = true;
  retry.hidden = true;
  placesStatus.textContent = 'Hämtar platser…';
  try {
    if (!navigator.onLine) throw new Error();
    const source = await fetch(`ramps.json?v=${Math.floor(Date.now() / 60000)}`, { signal: AbortSignal.timeout(10000) });
    if (!source.ok) throw new Error();
    const data = await source.json();
    const response = await fetch(`${commentsConfig.apiUrl}/places`, { signal: AbortSignal.timeout(10000) });
    if (!response.ok) throw new Error();
    const added = await response.json();
    if (!Array.isArray(added.places) || !Array.isArray(added.overrides)) throw new Error();
    const overrides = new Map(added.overrides.map(row => [row.id, row]));
    const base = data.map(ramp => ({ ...ramp, id: ramp.googleUrl ? new URL(ramp.googleUrl).pathname.split('/').filter(Boolean).at(-1) : null }))
      .filter(ramp => !overrides.get(ramp.id)?.deletedAt).map(ramp => {
      const override = overrides.get(ramp.id);
      if (!override) return ramp;
      const changedPosition = override.latitude != null && override.longitude != null;
      return { ...ramp, name: override.name || ramp.name, verifiedAt: override.verifiedAt, info: override.info,
        latitude: changedPosition ? override.latitude : ramp.latitude,
        longitude: changedPosition ? override.longitude : ramp.longitude,
        ...(changedPosition ? { mapUrl: `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${override.latitude},${override.longitude}`)}` } : {}) };
    });
    ramps = base.concat(added.places);
    if (infoDialog.open) {
      const current = ramps.find(place => place.id === infoPlace.id);
      if (current) showInfo(current);
      else infoDialog.close();
    }
    usingCopy = false;
    downloadedAt = Date.now();
    saveSnapshot();
    placesStatus.textContent = '';
    loadCommentCounts();
  } catch {
    usingCopy = true;
    if (!downloadedAt) restoreSnapshot();
    placesStatus.textContent = downloadedAt ? 'Visar sparade platser. Uppgifterna kan ha ändrats.' : 'Platslistan kunde inte hämtas och ingen sparad kopia finns.';
    retry.hidden = !navigator.onLine;
  } finally { loading = false; }
  updateOfflineUi();
  render();
  refreshMap();
  if (downloadedAt) openSharedPlace();
}
loadPlaces();
