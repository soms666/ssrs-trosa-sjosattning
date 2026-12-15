export async function createPlacesMap(container, status) {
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

  return { update, resize: () => map.resize() };
}
