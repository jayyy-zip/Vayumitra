/* global L */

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

function buildPopupNode(meta, pin) {
  const wrap = document.createElement('div');
  wrap.style.fontFamily = 'Inter,sans-serif';
  wrap.style.minWidth = '190px';

  const label = document.createElement('div');
  label.style.fontSize = '10px';
  label.style.fontWeight = '700';
  label.style.color = meta.color;
  label.textContent = meta.label;

  const title = document.createElement('div');
  title.style.fontSize = '13px';
  title.style.fontWeight = '800';
  title.style.margin = '2px 0';
  title.textContent = pin.title;

  const desc = document.createElement('div');
  desc.style.fontSize = '12px';
  desc.style.color = '#475569';
  desc.textContent = pin.description || '';

  wrap.append(label, title, desc);
  return wrap;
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
        this.onSelectCoords(Number(e.latlng.lat.toFixed(5)), Number(e.latlng.lng.toFixed(5)));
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
      const dotNode = document.createElement('div');
      dotNode.style.cssText = `background:${meta.color};width:22px;height:22px;border-radius:50%;border:3px solid #14171A;box-shadow:0 3px 8px rgba(0,0,0,0.35);`;

      const icon = L.divIcon({
        className: 'custom-vayu-pin',
        html: dotNode.outerHTML,
        iconSize: [22, 22],
        iconAnchor: [11, 11],
      });
      const marker = L.marker([pin.latitude, pin.longitude], { icon }).addTo(this.markersLayer);
      marker.bindPopup(buildPopupNode(meta, pin));

      const hasUpvoted = upvotedPinIds.has(pin.id);
      const card = document.createElement('article');
      card.className = 'editorial-card rounded-2xl p-4 space-y-2';

      const topRow = document.createElement('div');
      topRow.className = 'flex items-center justify-between gap-2';
      const badge = document.createElement('span');
      badge.className = `px-2 py-0.5 rounded-md font-mono text-[10px] font-bold ${meta.badge}`;
      badge.textContent = `${meta.emoji} ${meta.label}`;
      const coords = document.createElement('span');
      coords.className = 'font-mono text-[11px] text-slate-600';
      coords.textContent = `${pin.latitude.toFixed(3)}, ${pin.longitude.toFixed(3)}`;
      topRow.append(badge, coords);

      const titleBtn = document.createElement('button');
      titleBtn.type = 'button';
      titleBtn.className = 'text-left text-sm font-extrabold text-obsidian hover:underline';
      titleBtn.textContent = pin.title;
      titleBtn.addEventListener('click', () => this.focusPin(pin.latitude, pin.longitude));

      const desc = document.createElement('p');
      desc.className = 'text-xs text-slate-600 leading-relaxed';
      desc.textContent = pin.description || '';

      const actions = document.createElement('div');
      actions.className = 'pt-1 flex items-center justify-between';
      const upvoteBtn = document.createElement('button');
      upvoteBtn.type = 'button';
      upvoteBtn.className = `min-h-[36px] px-3 py-1.5 rounded-xl text-xs font-mono font-bold transition ${
        hasUpvoted ? 'bg-emeraldSafe text-obsidian' : 'bg-[#F8F7F4] hover:bg-slate-200 text-obsidian border border-[#DCD8CE]'
      }`;
      upvoteBtn.textContent = `▲ ${hasUpvoted ? 'Verified' : 'Upvote'} (${pin.upvotes})`;
      upvoteBtn.addEventListener('click', () => this.onUpvote(pin.id));

      const zoomBtn = document.createElement('button');
      zoomBtn.type = 'button';
      zoomBtn.className = 'min-h-[36px] text-xs font-semibold text-slate-700 hover:text-obsidian';
      zoomBtn.textContent = 'Zoom on Map →';
      zoomBtn.addEventListener('click', () => this.focusPin(pin.latitude, pin.longitude));

      actions.append(upvoteBtn, zoomBtn);
      card.append(topRow, titleBtn, desc, actions);
      listEl.appendChild(card);
    });
  }
}
