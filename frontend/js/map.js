/* global L */

export function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function generateDefaultPinsForCity(city) {
  const { name, lat, lon } = city;
  const in24h = new Date(Date.now() + 21 * 3600000).toISOString();
  return [
    {
      id: `${name}-shelter-1`,
      pin_type: 'clean_air_shelter',
      title: `${name} Public Reading Hall & Library`,
      description: 'Filtered AC reading hall open 9 AM - 8 PM for elders & students.',
      latitude: Number((lat + 0.0065).toFixed(5)),
      longitude: Number((lon + 0.0055).toFixed(5)),
      upvotes: 14,
      expires_at: null,
    },
    {
      id: `${name}-hotspot-1`,
      pin_type: 'smoke_hotspot',
      title: `Open Waste Burning near ${name} Bypass`,
      description: 'Smoldering leaves & waste roadside. Close windows within 400m downwind.',
      latitude: Number((lat - 0.0058).toFixed(5)),
      longitude: Number((lon + 0.0072).toFixed(5)),
      upvotes: 9,
      expires_at: in24h,
    },
    {
      id: `${name}-carpool-1`,
      pin_type: 'carpool_route',
      title: `Morning School & Station Carpool (${name})`,
      description: 'Daily 8:15 AM departure, 2 empty seats.',
      latitude: Number((lat + 0.0032).toFixed(5)),
      longitude: Number((lon - 0.0068).toFixed(5)),
      upvotes: 7,
      expires_at: null,
    },
  ];
}

export class CommunityMapController {
  constructor({ onSelectCoords, onUpvote }) {
    this.map = null;
    this.markersLayer = null;
    this.onSelectCoords = onSelectCoords;
    this.onUpvote = onUpvote;
  }

  initOrCenter(lat, lon) {
    if (!this.map) {
      this.map = L.map('community-map').setView([lat, lon], 14);
      L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
        maxZoom: 19,
        attribution: '&copy; OpenStreetMap contributors',
      }).addTo(this.map);
      this.markersLayer = L.layerGroup().addTo(this.map);
      this.map.on('click', (e) => {
        const clickLat = Number(e.latlng.lat.toFixed(5));
        const clickLon = Number(e.latlng.lng.toFixed(5));
        this.onSelectCoords(clickLat, clickLon);
      });
    } else {
      this.map.setView([lat, lon], 14);
    }
  }

  invalidateSize() {
    if (this.map) this.map.invalidateSize();
  }

  focusPin(lat, lon) {
    if (this.map) this.map.setView([lat, lon], 16);
  }

  renderPins(pins, pinFilter, upvotedPinIds) {
    if (!this.markersLayer) return;
    this.markersLayer.clearLayers();
    const filtered = pinFilter === 'all' ? pins : pins.filter((p) => p.pin_type === pinFilter);
    const listEl = document.getElementById('community-pins-list');
    listEl.replaceChildren();

    const typeMeta = {
      clean_air_shelter: { label: 'CLEAN AIR SHELTER', color: '#10B981', badge: 'bg-emeraldSafe/15 text-emerald-900', emoji: '🟢' },
      smoke_hotspot: { label: 'SMOKE HOTSPOT • 24H LIVE', color: '#EF4444', badge: 'bg-crimsonDanger/15 text-red-900', emoji: '🔴' },
      carpool_route: { label: 'CARPOOL ROUTE', color: '#F59E0B', badge: 'bg-amberWarn/20 text-amber-900', emoji: '🟡' },
    };

    filtered.forEach((pin) => {
      const meta = typeMeta[pin.pin_type] || typeMeta.clean_air_shelter;
      const icon = L.divIcon({
        className: 'custom-vayu-pin',
        html: `<div style="background:${meta.color};width:22px;height:22px;border-radius:50%;border:3px solid #14171A;box-shadow:0 3px 8px rgba(0,0,0,0.35);"></div>`,
        iconSize: [22, 22],
        iconAnchor: [11, 11],
      });
      const marker = L.marker([pin.latitude, pin.longitude], { icon }).addTo(this.markersLayer);
      marker.bindPopup(`
        <div style="font-family:Inter,sans-serif;min-width:190px;">
          <div style="font-size:10px;font-weight:700;color:${meta.color};">${meta.label}</div>
          <div style="font-size:13px;font-weight:800;margin:2px 0;">${escapeHtml(pin.title)}</div>
          <div style="font-size:12px;color:#475569;margin-bottom:6px;">${escapeHtml(pin.description || '')}</div>
        </div>`);

      const hasUpvoted = upvotedPinIds.has(pin.id);
      const card = document.createElement('div');
      card.className = 'editorial-card rounded-2xl p-4 space-y-2';
      card.innerHTML = `
        <div class="flex items-center justify-between gap-2">
          <span class="px-2 py-0.5 rounded-md font-mono text-[10px] font-bold ${meta.badge}">${meta.emoji} ${meta.label}</span>
          <span class="font-mono text-[11px] text-slate-400">${pin.latitude.toFixed(3)}, ${pin.longitude.toFixed(3)}</span>
        </div>
        <h4 class="text-sm font-extrabold text-obsidian cursor-pointer hover:underline">${escapeHtml(pin.title)}</h4>
        <p class="text-xs text-slate-600 leading-relaxed">${escapeHtml(pin.description || '')}</p>
        <div class="pt-1 flex items-center justify-between">
          <button type="button" class="upvote-btn min-h-[36px] px-3 py-1.5 rounded-xl text-xs font-mono font-bold transition ${hasUpvoted ? 'bg-emeraldSafe text-obsidian' : 'bg-[#F8F7F4] hover:bg-slate-200 text-obsidian border border-[#DCD8CE]'}">▲ ${hasUpvoted ? 'Verified' : 'Upvote'} (${pin.upvotes})</button>
          <button type="button" class="zoom-btn min-h-[36px] text-xs font-semibold text-slate-600 hover:text-obsidian">Zoom on Map →</button>
        </div>`;
      card.querySelector('h4').onclick = () => this.focusPin(pin.latitude, pin.longitude);
      card.querySelector('.zoom-btn').onclick = () => this.focusPin(pin.latitude, pin.longitude);
      card.querySelector('.upvote-btn').onclick = () => this.onUpvote(pin.id);
      listEl.appendChild(card);
    });
  }
}
