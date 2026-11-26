import { FASTAPI_BASE_URL, I18N, PRESET_CITIES } from './config.js';
import { computeDiurnalSchedule } from './calculators.js';
import { askCopilotBackend, fetchAirPlan, pingFastAPIHealth, syncProfileToBackend } from './api.js';
import { CommunityMapController, generateDefaultPinsForCity } from './map.js';
import {
  applyI18n,
  renderAirPlannerUI,
  renderIAQCoachCards,
  showToast,
  updateLiveWindowCountdown,
  updateRule10Badge,
} from './ui.js';
import {
  loadDailyHabitChecklist,
  recalculateCADR,
  recalculateImpactLedger,
  setCadrUnit,
  syncProfileControlsToDOM,
  toggleDailyHabit,
} from './tools-ui.js';

const state = {
  activeCity: { ...PRESET_CITIES.Chikhli },
  lang: 'en',
  useFastAPI: false,
  fastAPIHealthy: false,
  simulateSevereSmog: false,
  hasGroundSensorWithin15km: false,
  sourceBadgeText: 'Regional Model Estimate (No Ground Sensor Within 15 km)',
  hourlyPlan: [],
  selectedHourIndex: 0,
  cadrUnit: 'ft',
  profile: {
    user_id: null,
    floor_level: 1,
    near_main_road: true,
    cooking_fuel: 'lpg',
    has_exhaust_fan: false,
    budget_tier: 'zero_cost',
    vulnerable_members: ['child'],
  },
  pinFilter: 'all',
  communityPins: [],
  upvotedPinIds: new Set(),
  isSpeaking: false,
};

let searchDebounceTimer = null;
let countdownInterval = null;

const mapController = new CommunityMapController({
  onSelectCoords: (clickLat, clickLon) => {
    document.getElementById('map-coords-readout').textContent = `Selected: ${clickLat}, ${clickLon}`;
    document.getElementById('new-pin-lat').value = clickLat;
    document.getElementById('new-pin-lon').value = clickLon;
    showToast(`Selected (${clickLat}, ${clickLon}) for new report.`, 'info');
  },
  onUpvote: (pinId) => upvoteCommunityPin(pinId),
});

function initDialogLightDismissFallbacks() {
  if ('closedBy' in HTMLDialogElement.prototype) return;
  const outside = (e, dialog) => {
    const r = dialog.getBoundingClientRect();
    return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
  };
  for (const dialog of document.querySelectorAll('dialog[closedby="any"]')) {
    let pressedOutside = false;
    dialog.addEventListener('pointerdown', (e) => { pressedOutside = outside(e, dialog); });
    dialog.addEventListener('pointerup', (e) => { if (pressedOutside && outside(e, dialog)) dialog.close(); });
  }
}

async function loadCityAirData() {
  const { name, region, lat, lon } = state.activeCity;
  document.getElementById('active-city-display').textContent =
    `${name.toUpperCase()}${region ? `, ${region.toUpperCase()}` : ''} (${lat.toFixed(2)}°N, ${lon.toFixed(2)}°E)`;
  const cachePill = document.getElementById('offline-cache-pill');
  cachePill.classList.add('hidden');

  const result = await fetchAirPlan(state.activeCity, state.useFastAPI, state.fastAPIHealthy);
  state.hasGroundSensorWithin15km = result.hasGroundSensorWithin15km;
  state.sourceBadgeText = result.sourceBadgeText;
  if (result.cachedMinutesAgo !== null) {
    cachePill.textContent = `Offline Cache • Last synced ${result.cachedMinutesAgo}m ago`;
    cachePill.classList.remove('hidden');
  }
  updateRule10Badge(state);
  state.hourlyPlan = computeDiurnalSchedule(result.hours, state.simulateSevereSmog);
  state.selectedHourIndex = 0;
  renderAirPlannerUI(state);
}

function toggleVoiceReadout() {
  if (!('speechSynthesis' in window)) {
    showToast('Voice readout is not supported in this browser.', 'warning');
    return;
  }
  if (state.isSpeaking) {
    window.speechSynthesis.cancel();
    state.isSpeaking = false;
    document.getElementById('voice-btn-label').textContent = I18N[state.lang].voiceBtn;
    return;
  }
  const directive = document.getElementById('hero-directive-title').textContent;
  const body = document.getElementById('hero-directive-body').textContent;
  const utterance = new SpeechSynthesisUtterance(`${directive}. ${body}`);
  utterance.lang = I18N[state.lang].speechLang;
  utterance.rate = 0.95;
  utterance.onend = () => {
    state.isSpeaking = false;
    document.getElementById('voice-btn-label').textContent = I18N[state.lang].voiceBtn;
  };
  window.speechSynthesis.cancel();
  state.isSpeaking = true;
  document.getElementById('voice-btn-label').textContent = I18N[state.lang].voiceStop;
  window.speechSynthesis.speak(utterance);
}

function updateProfileField(key, value) {
  state.profile[key] = value;
  syncProfileControlsToDOM(state);
  renderIAQCoachCards(state);
  recalculateCADR(state);
}

function toggleVulnerableMember(member) {
  const idx = state.profile.vulnerable_members.indexOf(member);
  if (idx >= 0) state.profile.vulnerable_members.splice(idx, 1);
  else state.profile.vulnerable_members.push(member);
  syncProfileControlsToDOM(state);
  renderIAQCoachCards(state);
}

function applyHomePreset(presetId) {
  if (presetId === 'ground_road') {
    state.profile.floor_level = 1;
    state.profile.near_main_road = true;
    state.profile.cooking_fuel = 'lpg';
  } else if (presetId === 'high_rise') {
    state.profile.floor_level = 6;
    state.profile.near_main_road = false;
    state.profile.cooking_fuel = 'lpg';
  } else if (presetId === 'village_home') {
    state.profile.floor_level = 0;
    state.profile.near_main_road = false;
    state.profile.cooking_fuel = 'mixed';
  } else if (presetId === 'kids_elders') {
    state.profile.vulnerable_members = ['child', 'elderly'];
  }
  syncProfileControlsToDOM(state);
  renderIAQCoachCards(state);
  localStorage.setItem('vayumitra_profile', JSON.stringify(state.profile));
  showToast('Applied home preset & updated IAQ Coach!', 'success');
}

async function saveAndSyncHouseholdProfile() {
  localStorage.setItem('vayumitra_profile', JSON.stringify(state.profile));
  if (state.useFastAPI && state.fastAPIHealthy) {
    try {
      const saved = await syncProfileToBackend(state.activeCity, state.profile);
      if (saved && saved.user_id) {
        state.profile.user_id = saved.user_id;
        localStorage.setItem('vayumitra_profile', JSON.stringify(state.profile));
        showToast('Household profile synced with FastAPI backend!', 'success');
        return;
      }
    } catch { /* fallback to local */ }
  }
  showToast('Household profile saved locally!', 'success');
}

async function upvoteCommunityPin(pinId) {
  if (state.upvotedPinIds.has(pinId)) { showToast('Already verified this report.', 'info'); return; }
  state.upvotedPinIds.add(pinId);
  const pin = state.communityPins.find((p) => p.id === pinId);
  if (pin) pin.upvotes += 1;
  if (state.useFastAPI && state.fastAPIHealthy) {
    try { await fetch(`${FASTAPI_BASE_URL}/api/v1/community-pins/${pinId}/upvote`, { method: 'POST' }); } catch {}
  }
  mapController.renderPins(state.communityPins, state.pinFilter, state.upvotedPinIds);
  showToast('Community report verified!', 'success');
}

function initOrUpdateCommunityMap() {
  const { lat, lon } = state.activeCity;
  mapController.initOrCenter(lat, lon);
  document.getElementById('map-coords-readout').textContent = `Center: ${lat.toFixed(4)}, ${lon.toFixed(4)}`;
  document.getElementById('new-pin-lat').value = lat.toFixed(5);
  document.getElementById('new-pin-lon').value = lon.toFixed(5);
  mapController.renderPins(state.communityPins, state.pinFilter, state.upvotedPinIds);
}

function filterCommunityPins(filterType) {
  state.pinFilter = filterType;
  document.querySelectorAll('.pin-filter-btn').forEach((btn) => {
    const active = btn.dataset.pinfilter === filterType;
    btn.className = active
      ? 'pin-filter-btn min-h-[44px] px-3.5 py-2 rounded-xl text-xs font-bold bg-obsidian text-cream transition'
      : 'pin-filter-btn min-h-[44px] px-3.5 py-2 rounded-xl text-xs font-bold bg-white border border-[#DCD8CE] text-obsidian hover:bg-slate-50 transition';
  });
  mapController.renderPins(state.communityPins, state.pinFilter, state.upvotedPinIds);
}

async function submitNewCommunityPin(e) {
  e.preventDefault();
  const pinType = document.getElementById('new-pin-type').value;
  const title = document.getElementById('new-pin-title').value.trim();
  const description = document.getElementById('new-pin-desc').value.trim();
  const latitude = parseFloat(document.getElementById('new-pin-lat').value);
  const longitude = parseFloat(document.getElementById('new-pin-lon').value);
  const newPin = {
    id: `pin-${Date.now()}`,
    pin_type: pinType,
    title,
    description,
    latitude,
    longitude,
    upvotes: 1,
    expires_at: pinType === 'smoke_hotspot' ? new Date(Date.now() + 24 * 3600000).toISOString() : null,
  };
  if (state.useFastAPI && state.fastAPIHealthy) {
    try {
      const res = await fetch(`${FASTAPI_BASE_URL}/api/v1/community-pins`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pin_type: pinType, title, description, latitude, longitude }),
      });
      if (res.ok) { const created = await res.json(); if (created.id) newPin.id = created.id; }
    } catch {}
  }
  state.communityPins.unshift(newPin);
  document.getElementById('pin-modal').close('submitted');
  e.target.reset();
  document.getElementById('new-pin-lat').value = state.activeCity.lat.toFixed(5);
  document.getElementById('new-pin-lon').value = state.activeCity.lon.toFixed(5);
  mapController.renderPins(state.communityPins, state.pinFilter, state.upvotedPinIds);
  mapController.focusPin(latitude, longitude);
  showToast('Community pin added to map!', 'success');
}

function appendCopilotMessage(text, isUser = false) {
  const box = document.getElementById('copilot-messages');
  const div = document.createElement('div');
  div.className = isUser
    ? 'ml-8 p-3 rounded-2xl bg-obsidian text-cream font-medium'
    : 'mr-4 p-3.5 rounded-2xl bg-white border border-[#E2DFD7] text-obsidian leading-relaxed';
  div.textContent = text;
  box.appendChild(div);
  box.scrollTop = box.scrollHeight;
}

async function askCopilotQuestion(question) {
  appendCopilotMessage(question, true);
  const pm25 = state.hourlyPlan[0]?.pm2_5 ?? null;
  const windowSummary = document.getElementById('safe-window-summary').textContent;
  if (state.fastAPIHealthy) {
    try {
      const data = await askCopilotBackend({
        question,
        language: state.lang,
        city_name: state.activeCity.name,
        current_pm2_5: pm25,
        safe_window_summary: windowSummary,
        household_profile: {
          location_name: state.activeCity.name,
          latitude: state.activeCity.lat,
          longitude: state.activeCity.lon,
          floor_level: state.profile.floor_level,
          near_main_road: state.profile.near_main_road,
          cooking_fuel: state.profile.cooking_fuel,
          has_exhaust_fan: state.profile.has_exhaust_fan,
          budget_tier: state.profile.budget_tier,
          vulnerable_members: state.profile.vulnerable_members,
        },
      });
      if (data && data.answer) { appendCopilotMessage(data.answer, false); return; }
    } catch {}
  }
  const msg = pm25 !== null && pm25 > 150
    ? `Survival Priority (${state.activeCity.name}, PM2.5: ${pm25} µg/m³): Keep windows sealed and wear an N95 mask outdoors.`
    : `For ${state.activeCity.name} (PM2.5: ${pm25 ?? '--'} µg/m³), use window ${windowSummary}, wet-mop indoors (-40% to -60% dust), and cover pots while cooking.`;
  appendCopilotMessage(msg, false);
}

function selectPresetCity(cityKey) {
  const city = PRESET_CITIES[cityKey];
  if (!city) return;
  state.activeCity = { ...city };
  state.communityPins = generateDefaultPinsForCity(state.activeCity);
  document.querySelectorAll('.city-pill').forEach((pill) => {
    const active = pill.dataset.city === cityKey;
    pill.className = active
      ? 'city-pill min-h-[44px] px-3 py-1.5 rounded-xl text-xs font-semibold transition shrink-0 bg-obsidian text-cream'
      : 'city-pill min-h-[44px] px-3 py-1.5 rounded-xl text-xs font-semibold transition shrink-0 bg-white border border-[#DCD8CE] text-obsidian hover:bg-slate-100';
  });
  loadCityAirData();
  if (mapController.map) initOrUpdateCommunityMap();
}

function chooseSearchedLocation(name, region, lat, lon) {
  document.getElementById('city-search-results').classList.add('hidden');
  document.getElementById('city-search-input').value = name;
  document.querySelectorAll('.city-pill').forEach((p) => {
    p.className = 'city-pill min-h-[44px] px-3 py-1.5 rounded-xl text-xs font-semibold transition shrink-0 bg-white border border-[#DCD8CE] text-obsidian hover:bg-slate-100';
  });
  state.activeCity = { name, region, lat, lon };
  state.communityPins = generateDefaultPinsForCity(state.activeCity);
  loadCityAirData();
  if (mapController.map) initOrUpdateCommunityMap();
  showToast(`Switched location to ${name}${region ? `, ${region}` : ''}`, 'success');
}

function handleCitySearchInput(query) {
  clearTimeout(searchDebounceTimer);
  const dropdown = document.getElementById('city-search-results');
  if (!query || query.trim().length < 2) { dropdown.classList.add('hidden'); return; }
  searchDebounceTimer = setTimeout(async () => {
    try {
      const url = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(query.trim())}&count=5&language=en&format=json`;
      const res = await fetch(url);
      const data = await res.json();
      dropdown.replaceChildren();
      if (!data.results || !data.results.length) {
        const empty = document.createElement('div');
        empty.className = 'px-3 py-2 text-xs text-slate-600';
        empty.textContent = 'No matching locations found';
        dropdown.appendChild(empty);
        dropdown.classList.remove('hidden');
        return;
      }
      data.results.forEach((r) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'w-full min-h-[44px] text-left px-3 py-2 text-xs hover:bg-slate-100 border-b border-slate-100 last:border-none flex items-center justify-between';
        const left = document.createElement('span');
        left.className = 'font-bold text-obsidian';
        left.textContent = r.name;
        const right = document.createElement('span');
        right.className = 'text-slate-600 font-mono text-[11px]';
        right.textContent = r.admin1 || r.country || '';
        btn.append(left, right);
        btn.addEventListener('click', () => chooseSearchedLocation(r.name, r.admin1 || r.country || '', r.latitude, r.longitude));
        dropdown.appendChild(btn);
      });
      dropdown.classList.remove('hidden');
    } catch { dropdown.classList.add('hidden'); }
  }, 300);
}

function useMyGPS() {
  if (!navigator.geolocation) { showToast('GPS is not supported in this browser.', 'error'); return; }
  navigator.geolocation.getCurrentPosition(
    (pos) => chooseSearchedLocation('My GPS Location', 'Live Coordinates', Number(pos.coords.latitude.toFixed(4)), Number(pos.coords.longitude.toFixed(4))),
    () => showToast('Location permission denied. Choose a city pill above.', 'warning'),
    { timeout: 8000 },
  );
}

async function probeFastAPI(silent = false) {
  const dot = document.getElementById('fastapi-dot');
  const label = document.getElementById('fastapi-status-text');
  const ok = await pingFastAPIHealth();
  if (ok) {
    state.useFastAPI = true;
    state.fastAPIHealthy = true;
    dot.className = 'w-2.5 h-2.5 rounded-full bg-emeraldSafe dot-pulse';
    label.textContent = 'Backend Connected';
    if (!silent) showToast('Connected to VayuMitra FastAPI backend!', 'success');
    return true;
  }
  state.useFastAPI = false;
  state.fastAPIHealthy = false;
  dot.className = 'w-2.5 h-2.5 rounded-full bg-amberWarn';
  label.textContent = 'Open-Meteo Direct';
  if (!silent) showToast('Backend offline — using direct Open-Meteo fallback.', 'warning');
  return false;
}

function switchTab(tabId) {
  document.querySelectorAll('.tab-section').forEach((sec) => { sec.hidden = sec.id !== `section-${tabId}`; });
  document.querySelectorAll('[role="tab"]').forEach((btn) => {
    const active = btn.dataset.tab === tabId;
    btn.setAttribute('aria-selected', active ? 'true' : 'false');
    btn.className = active
      ? 'nav-tab flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs sm:text-sm font-bold transition bg-obsidian text-cream'
      : 'nav-tab flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs sm:text-sm font-bold transition text-slate-700 hover:bg-slate-100';
    if (active) btn.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  });
  if (tabId === 'community-hub') {
    initOrUpdateCommunityMap();
    setTimeout(() => mapController.invalidateSize(), 120);
  }
}

function bindEvents() {
  document.getElementById('btn-open-wizard').addEventListener('click', () => {
    const dlg = document.getElementById('welcome-wizard-dialog');
    dlg.returnValue = '';
    dlg.showModal();
  });
  document.getElementById('btn-finish-wizard').addEventListener('click', () => {
    localStorage.setItem('vayumitra_onboarded', '1');
    localStorage.setItem('vayumitra_profile', JSON.stringify(state.profile));
    document.getElementById('welcome-wizard-dialog').close('done');
  });
  document.getElementById('btn-lang-toggle').addEventListener('click', () => {
    const order = ['en', 'mr', 'hi'];
    state.lang = order[(order.indexOf(state.lang) + 1) % order.length];
    applyI18n(state);
    renderAirPlannerUI(state);
    renderIAQCoachCards(state);
  });
  document.getElementById('btn-fastapi-toggle').addEventListener('click', async () => {
    if (state.useFastAPI) {
      state.useFastAPI = false;
      document.getElementById('fastapi-dot').className = 'w-2.5 h-2.5 rounded-full bg-emeraldSafe dot-pulse';
      document.getElementById('fastapi-status-text').textContent = 'Open-Meteo Direct';
      loadCityAirData();
      return;
    }
    await probeFastAPI(false);
    loadCityAirData();
  });
  document.querySelectorAll('.city-pill[data-city]').forEach((btn) => btn.addEventListener('click', () => selectPresetCity(btn.dataset.city)));
  document.querySelectorAll('.btn-gps-trigger').forEach((btn) => btn.addEventListener('click', useMyGPS));
  document.getElementById('city-search-input').addEventListener('input', (e) => handleCitySearchInput(e.target.value));
  document.querySelectorAll('[role="tab"][data-tab]').forEach((btn) => btn.addEventListener('click', () => switchTab(btn.dataset.tab)));
  document.getElementById('btn-simulate-smog').addEventListener('click', () => {
    state.simulateSevereSmog = !state.simulateSevereSmog;
    const btn = document.getElementById('btn-simulate-smog');
    btn.className = state.simulateSevereSmog
      ? 'min-h-[44px] px-3 py-1.5 rounded-xl bg-crimsonDanger text-white font-bold text-xs shrink-0 transition'
      : 'min-h-[44px] px-3 py-1.5 rounded-xl bg-white border border-slate-300 hover:border-crimsonDanger text-xs font-semibold text-obsidian shrink-0 transition';
    btn.textContent = state.simulateSevereSmog ? '🔴 Exit Severe Smog Test' : '🧪 Test Severe Smog Mode';
    loadCityAirData();
  });
  document.getElementById('btn-voice-readout').addEventListener('click', toggleVoiceReadout);
  document.getElementById('btn-customize-home').addEventListener('click', () => switchTab('iaq-coach'));
  document.getElementById('chk-window').addEventListener('change', (e) => toggleDailyHabit('window', e.target.checked));
  document.getElementById('chk-mop').addEventListener('change', (e) => toggleDailyHabit('mop', e.target.checked));
  document.getElementById('chk-exhaust').addEventListener('change', (e) => toggleDailyHabit('exhaust', e.target.checked));
  document.querySelectorAll('[data-preset]').forEach((btn) => btn.addEventListener('click', () => applyHomePreset(btn.dataset.preset)));
  document.querySelectorAll('.budget-btn[data-budget]').forEach((btn) => btn.addEventListener('click', () => updateProfileField('budget_tier', btn.dataset.budget)));
  document.querySelectorAll('.fuel-btn[data-fuel]').forEach((btn) => btn.addEventListener('click', () => updateProfileField('cooking_fuel', btn.dataset.fuel)));
  document.querySelectorAll('.vuln-chip[data-vuln]').forEach((btn) => btn.addEventListener('click', () => toggleVulnerableMember(btn.dataset.vuln)));
  document.getElementById('profile-floor').addEventListener('input', (e) => updateProfileField('floor_level', parseInt(e.target.value, 10)));
  document.getElementById('profile-road').addEventListener('change', (e) => updateProfileField('near_main_road', e.target.checked));
  document.getElementById('profile-exhaust').addEventListener('change', (e) => updateProfileField('has_exhaust_fan', e.target.checked));
  document.getElementById('btn-save-profile').addEventListener('click', saveAndSyncHouseholdProfile);
  document.getElementById('unit-ft-btn').addEventListener('click', () => setCadrUnit(state, 'ft'));
  document.getElementById('unit-m-btn').addEventListener('click', () => setCadrUnit(state, 'm'));
  ['cadr-len', 'cadr-wid', 'cadr-hgt', 'cadr-ach'].forEach((id) => document.getElementById(id).addEventListener('input', () => recalculateCADR(state)));
  ['sim-current-mode', 'sim-new-mode', 'sim-habit-cooking', 'sim-habit-mopping', 'sim-habit-sealing'].forEach((id) => document.getElementById(id).addEventListener('change', () => recalculateImpactLedger(state)));
  ['sim-dist', 'sim-days'].forEach((id) => document.getElementById(id).addEventListener('input', () => recalculateImpactLedger(state)));
  document.getElementById('btn-open-pin-modal').addEventListener('click', () => {
    const dlg = document.getElementById('pin-modal');
    dlg.returnValue = '';
    dlg.showModal();
  });
  document.getElementById('btn-cancel-pin-modal').addEventListener('click', () => document.getElementById('pin-modal').close('cancel'));
  document.getElementById('new-pin-form').addEventListener('submit', submitNewCommunityPin);
  document.querySelectorAll('.pin-filter-btn[data-pinfilter]').forEach((btn) => btn.addEventListener('click', () => filterCommunityPins(btn.dataset.pinfilter)));
  document.getElementById('btn-open-copilot').addEventListener('click', () => {
    const dlg = document.getElementById('copilot-drawer');
    dlg.returnValue = '';
    dlg.showModal();
  });
  document.querySelectorAll('.copilot-chip[data-question]').forEach((btn) => btn.addEventListener('click', () => askCopilotQuestion(btn.dataset.question)));
  document.getElementById('copilot-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const input = document.getElementById('copilot-input');
    const q = input.value.trim();
    if (!q) return;
    input.value = '';
    askCopilotQuestion(q);
  });
}

window.addEventListener('DOMContentLoaded', async () => {
  initDialogLightDismissFallbacks();
  bindEvents();
  try {
    const saved = localStorage.getItem('vayumitra_profile');
    if (saved) state.profile = { ...state.profile, ...JSON.parse(saved) };
  } catch {}
  syncProfileControlsToDOM(state);
  loadDailyHabitChecklist();
  applyI18n(state);
  state.communityPins = generateDefaultPinsForCity(state.activeCity);
  renderIAQCoachCards(state);
  recalculateCADR(state);
  recalculateImpactLedger(state);

  await probeFastAPI(true);
  await loadCityAirData();
  if (countdownInterval) clearInterval(countdownInterval);
  countdownInterval = setInterval(() => updateLiveWindowCountdown(state), 30000);

  if (!localStorage.getItem('vayumitra_onboarded')) {
    const dlg = document.getElementById('welcome-wizard-dialog');
    dlg.returnValue = '';
    dlg.showModal();
  }
});
