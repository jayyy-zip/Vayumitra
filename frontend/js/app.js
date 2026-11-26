import {
  FASTAPI_BASE_URL,
  I18N,
  PRESET_CITIES,
} from './config.js';
import {
  calculateHabitImpact,
  calculateRoomCADR,
  computeDiurnalSchedule,
} from './calculators.js';
import {
  askCopilotBackend,
  fetchAirPlan,
  pingFastAPIHealth,
  syncProfileToBackend,
} from './api.js';
import { renderDiurnalSVGChart } from './chart.js';
import {
  CommunityMapController,
  escapeHtml,
  generateDefaultPinsForCity,
} from './map.js';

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

function showToast(message, type = 'info') {
  const container = document.getElementById('toast-container');
  const toast = document.createElement('div');
  const colors = {
    info: 'bg-obsidian text-cream border-slate-700',
    success: 'bg-emerald-950 text-emerald-100 border-emerald-700',
    warning: 'bg-amber-950 text-amber-100 border-amber-700',
    error: 'bg-red-950 text-red-100 border-red-700',
  };
  toast.className = `pointer-events-auto px-4 py-3 rounded-2xl border shadow-xl text-xs sm:text-sm font-medium flex items-center justify-between gap-3 ${colors[type] || colors.info}`;
  const msgSpan = document.createElement('span');
  msgSpan.textContent = message;
  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.setAttribute('aria-label', 'Dismiss notification');
  closeBtn.className = 'text-xs opacity-70 hover:opacity-100 font-bold';
  closeBtn.textContent = '✕';
  closeBtn.addEventListener('click', () => toast.remove());
  toast.append(msgSpan, closeBtn);
  container.appendChild(toast);
  setTimeout(() => {
    if (toast.parentElement) toast.remove();
  }, 4500);
}

function initDialogLightDismissFallbacks() {
  if ('closedBy' in HTMLDialogElement.prototype) return;
  const outside = (e, dialog) => {
    const r = dialog.getBoundingClientRect();
    return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
  };
  for (const dialog of document.querySelectorAll('dialog[closedby="any"]')) {
    let pressedOutside = false;
    dialog.addEventListener('pointerdown', (e) => {
      pressedOutside = outside(e, dialog);
    });
    dialog.addEventListener('pointerup', (e) => {
      if (pressedOutside && outside(e, dialog)) dialog.close();
    });
  }
}

function formatHourLabel(isoString) {
  return new Date(isoString).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: true });
}

function updateRule10Badge() {
  const badge = document.getElementById('rule10-badge');
  const text = document.getElementById('rule10-text');
  if (state.hasGroundSensorWithin15km) {
    badge.className = 'inline-flex items-center gap-1.5 px-2.5 py-2 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-900 text-[11px] font-mono';
    text.textContent = state.sourceBadgeText;
  } else {
    badge.className = 'inline-flex items-center gap-1.5 px-2.5 py-2 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-[11px] font-mono';
    text.textContent = state.lang === 'mr'
      ? 'अंदाजित प्रादेशिक डेटा (१५ किमी मध्ये सेन्सर नाही)'
      : state.lang === 'hi'
        ? 'अनुमानित क्षेत्रीय डेटा (15 किमी में सेंसर नहीं)'
        : 'Regional Model Estimate (No Ground Sensor Within 15 km)';
  }
}

function updateLiveWindowCountdown() {
  const pill = document.getElementById('window-countdown-pill');
  const textEl = document.getElementById('window-countdown-text');
  if (!state.hourlyPlan.length) return;

  const current = state.hourlyPlan[0];
  if (current.pm2_5 > 150 || current.severeLockdown) {
    pill.className = 'inline-flex items-center gap-2 px-3.5 py-2 rounded-2xl bg-crimsonDanger/20 border border-crimsonDanger/50 text-red-200 text-xs sm:text-sm font-mono font-bold';
    textEl.textContent = '🔴 KEEP DOORS SEALED • Severe smog protection active';
    return;
  }

  const nowMs = Date.now();
  const safeBlocks = [];
  let block = null;
  state.hourlyPlan.forEach((h) => {
    const startMs = new Date(h.time).getTime();
    if (h.isSafeWindow) {
      if (block && startMs - block.endMs <= 3605000) block.endMs = startMs + 3600000;
      else {
        if (block) safeBlocks.push(block);
        block = { startMs, endMs: startMs + 3600000 };
      }
    } else if (block) {
      safeBlocks.push(block);
      block = null;
    }
  });
  if (block) safeBlocks.push(block);

  const active = safeBlocks.find((b) => nowMs >= b.startMs && nowMs < b.endMs);
  if (active) {
    const minsLeft = Math.max(1, Math.round((active.endMs - nowMs) / 60000));
    const hrs = Math.floor(minsLeft / 60);
    const mins = minsLeft % 60;
    pill.className = 'inline-flex items-center gap-2 px-3.5 py-2 rounded-2xl bg-emeraldSafe/20 border border-emeraldSafe/50 text-emeraldSafe text-xs sm:text-sm font-mono font-bold';
    textEl.textContent = `🟢 OPEN WINDOWS NOW • ${hrs ? `${hrs} hr ` : ''}${mins} mins remaining before smog rises`;
    return;
  }

  const upcoming = safeBlocks.find((b) => b.startMs > nowMs);
  if (upcoming) {
    const minsUntil = Math.max(1, Math.round((upcoming.startMs - nowMs) / 60000));
    const hrs = Math.floor(minsUntil / 60);
    const mins = minsUntil % 60;
    pill.className = 'inline-flex items-center gap-2 px-3.5 py-2 rounded-2xl bg-amberWarn/20 border border-amberWarn/50 text-amber-200 text-xs sm:text-sm font-mono font-bold';
    textEl.textContent = `🟡 SAFE WINDOW OPENS IN ${hrs ? `${hrs} hr ` : ''}${mins} MINS • Get ready to air out kitchen`;
    return;
  }

  pill.className = 'inline-flex items-center gap-2 px-3.5 py-2 rounded-2xl bg-amberWarn/15 border border-amberWarn/40 text-amber-200 text-xs sm:text-sm font-mono font-bold';
  textEl.textContent = '🟡 LOW WIND DAY • Keep kitchen exhaust on while cooking';
}

function inspectHour(idx) {
  if (!state.hourlyPlan[idx]) return;
  state.selectedHourIndex = idx;
  const item = state.hourlyPlan[idx];
  const simple = state.lang !== 'en';
  document.getElementById('inspected-hour-time').textContent = formatHourLabel(item.time);
  document.getElementById('inspected-hour-day').textContent = new Date(item.time).getDate() === new Date().getDate() ? 'Today' : 'Tomorrow';
  document.getElementById('inspected-pm25').textContent = `${item.pm2_5} µg/m³`;
  document.getElementById('inspected-wind').textContent = `${item.wind_speed_10m} km/h`;
  document.getElementById('inspected-pm10').textContent = `${item.pm10} µg/m³`;
  document.getElementById('inspected-no2').textContent = `${item.nitrogen_dioxide} µg/m³`;

  const badge = document.getElementById('inspected-hour-badge');
  const actionText = document.getElementById('inspected-action-text');
  if (item.status === 'safe') {
    badge.className = 'px-2.5 py-1 rounded-full text-xs font-bold bg-emeraldSafe/20 text-emerald-900';
    badge.textContent = simple ? '✅ खिडकी उघडा (Safe)' : '✅ Safe Cross-Ventilation';
    actionText.textContent = 'Open opposite windows for 30-45 minutes to flush indoor CO₂ and kitchen fumes.';
  } else if (item.status === 'sealed') {
    badge.className = 'px-2.5 py-1 rounded-full text-xs font-bold bg-crimsonDanger/20 text-red-900';
    badge.textContent = simple ? '🔒 बंद ठेवा (Sealed)' : '🔒 Keep Windows Sealed';
    actionText.textContent = 'Keep windows shut, place a damp cloth under door gaps, and wear a fitted N95/FFP2 mask outdoors.';
  } else {
    badge.className = 'px-2.5 py-1 rounded-full text-xs font-bold bg-amberWarn/25 text-amber-900';
    badge.textContent = simple ? '⚠️ मध्यम हवा' : '⚠️ Moderate Caution';
    actionText.textContent = 'Keep road-facing windows closed; use kitchen exhaust while cooking and choose quiet lanes for walks.';
  }
  renderDiurnalSVGChart(
    document.getElementById('diurnal-svg-container'),
    state.hourlyPlan,
    state.selectedHourIndex,
    inspectHour,
  );
}

function renderAirPlannerUI() {
  if (!state.hourlyPlan.length) return;
  const current = state.hourlyPlan[0];
  const lang = state.lang;

  document.getElementById('metric-pm25').textContent = current.pm2_5;
  document.getElementById('metric-pm10').textContent = current.pm10;
  document.getElementById('metric-no2').textContent = current.nitrogen_dioxide;
  document.getElementById('metric-wind').textContent = current.wind_speed_10m;
  document.getElementById('data-timestamp').textContent =
    `Updated: ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;

  const catBadge = document.getElementById('aqi-category-badge');
  catBadge.className = `px-3 py-1 rounded-full text-xs font-extrabold uppercase tracking-wide ${current.category.badgeBg}`;
  catBadge.textContent = lang === 'en' ? current.category.label : `${current.category.label} (${current.category[lang]})`;

  const safeHours = state.hourlyPlan.filter((h) => h.isSafeWindow);
  const survivalBadge = document.getElementById('survival-mode-badge');
  const heroTitle = document.getElementById('hero-directive-title');
  const heroBody = document.getElementById('hero-directive-body');
  const safeSummary = document.getElementById('safe-window-summary');

  let waMessage = '';
  if (current.pm2_5 > 150 || current.severeLockdown) {
    survivalBadge.classList.remove('hidden');
    heroTitle.textContent = lang === 'mr'
      ? 'धोकादायक धुरके! दारे-खिडक्या बंद ठेवा आणि बाहेर N95 मास्क वापरा.'
      : lang === 'hi'
        ? 'खतरनाक स्मॉग! दरवाज़े-खिड़कियां बंद रखें और बाहर N95 मास्क पहनें।'
        : 'Hazardous Smog Alert: Keep Windows Sealed & Protect Lungs First.';
    heroBody.textContent = lang === 'mr'
      ? 'PM2.5 १५० µg/m³ पेक्षा जास्त आहे. दरवाज्यांच्या फटीत ओला कपडा ठेवा आणि लहान मुले व ज्येष्ठांना घरात ठेवा.'
      : lang === 'hi'
        ? 'PM2.5 150 µg/m³ से अधिक है। दरवाजों की दरार में गीला कपड़ा रखें और बच्चों व बुजुर्गों को अंदर रखें।'
        : 'PM2.5 exceeds 150 µg/m³. Seal door gaps with damp towels, wear N95/FFP2 masks outdoors, and pause outdoor exercise.';
    safeSummary.textContent = 'KEEP SEALED (PM2.5 > 150)';
    waMessage = `🌬️ VayuMitra Alert (${state.activeCity.name}): Hazardous smog (PM2.5: ${current.pm2_5} µg/m³). Keep all windows sealed today and wear an N95 mask outdoors.`;
  } else {
    survivalBadge.classList.add('hidden');
    if (safeHours.length > 0) {
      const firstSafe = formatHourLabel(safeHours[0].time);
      const lastSafe = formatHourLabel(safeHours[safeHours.length - 1].time);
      heroTitle.textContent = lang === 'mr'
        ? `आज ${firstSafe} ते ${lastSafe} दरम्यान खिडक्या उघडून घर हवेशीर करा.`
        : lang === 'hi'
          ? `आज ${firstSafe} से ${lastSafe} के बीच खिड़कियां खोलकर घर में ताजी हवा लें।`
          : `Open Windows for Cross-Ventilation Between ${firstSafe} & ${lastSafe}.`;
      heroBody.textContent = lang === 'mr'
        ? 'या वेळेत वारा वेगवान आहे आणि धूलिकण सर्वात कमी आहेत. स्वयंपाकाचा धूर बाहेर काढण्यासाठी ही सर्वोत्तम वेळ आहे.'
        : lang === 'hi'
          ? 'इस समय हवा तेज है और धूलकण सबसे कम हैं। रसोई का धुआं बाहर निकालने का यह सबसे अच्छा समय है।'
          : `Wind dispersion peaks (${safeHours[0].wind_speed_10m}+ km/h) while PM2.5 drops to ${safeHours[0].pm2_5} µg/m³. Air out cooking fumes now, then close before evening rush.`;
      safeSummary.textContent = `${firstSafe} – ${lastSafe} (${safeHours.length} hrs)`;
      waMessage = `🌬️ VayuMitra Alert (${state.activeCity.name}): Today's air is ${current.category.label} (PM2.5: ${current.pm2_5} µg/m³). Best time to open windows is ${firstSafe} – ${lastSafe}.`;
    } else {
      heroTitle.textContent = lang === 'mr'
        ? 'आज वारा मंद आहे — स्वयंपाक करताना एक्झॉस्ट फॅन नक्की चालवा.'
        : lang === 'hi'
          ? 'आज हवा धीमी है — खाना बनाते समय एग्ज़ॉस्ट फैन जरूर चलाएं।'
          : 'Low Wind Dispersion Today — Keep Windows Partially Closed & Run Exhaust.';
      heroBody.textContent = 'Wind speed stays below 8 km/h across most hours. Rely on kitchen exhaust + lid-on cooking and wet-mop floors.';
      safeSummary.textContent = 'Low Wind Day (15m midday airing only)';
      waMessage = `🌬️ VayuMitra Alert (${state.activeCity.name}): Low wind today (PM2.5: ${current.pm2_5} µg/m³). Keep windows mostly closed and run kitchen exhaust while cooking.`;
    }
  }

  document.getElementById('btn-whatsapp-share').href = `https://wa.me/?text=${encodeURIComponent(waMessage)}`;
  updateLiveWindowCountdown();
  inspectHour(state.selectedHourIndex);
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
  updateRule10Badge();
  state.hourlyPlan = computeDiurnalSchedule(result.hours, state.simulateSevereSmog);
  state.selectedHourIndex = 0;
  renderAirPlannerUI();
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

function getTodayDateKey() {
  return new Date().toISOString().slice(0, 10);
}

function loadDailyHabitChecklist() {
  const todayKey = getTodayDateKey();
  const saved = JSON.parse(localStorage.getItem('vayumitra_habits_state') || '{"streak":0,"lastCompletedDate":null,"checks":{}}');
  const todayChecks = saved.checks[todayKey] || { window: false, mop: false, exhaust: false };
  document.getElementById('chk-window').checked = Boolean(todayChecks.window);
  document.getElementById('chk-mop').checked = Boolean(todayChecks.mop);
  document.getElementById('chk-exhaust').checked = Boolean(todayChecks.exhaust);
  document.getElementById('habit-streak-badge').textContent = `🔥 ${saved.streak || 0} Day Streak`;
  const allDone = todayChecks.window && todayChecks.mop && todayChecks.exhaust;
  document.getElementById('checklist-complete-banner').classList.toggle('hidden', !allDone);
}

function toggleDailyHabit(key, checked) {
  const todayKey = getTodayDateKey();
  const saved = JSON.parse(localStorage.getItem('vayumitra_habits_state') || '{"streak":0,"lastCompletedDate":null,"checks":{}}');
  if (!saved.checks[todayKey]) saved.checks[todayKey] = { window: false, mop: false, exhaust: false };
  saved.checks[todayKey][key] = checked;
  const allDone = saved.checks[todayKey].window && saved.checks[todayKey].mop && saved.checks[todayKey].exhaust;
  if (allDone && saved.lastCompletedDate !== todayKey) {
    saved.streak = (saved.streak || 0) + 1;
    saved.lastCompletedDate = todayKey;
  }
  localStorage.setItem('vayumitra_habits_state', JSON.stringify(saved));
  document.getElementById('habit-streak-badge').textContent = `🔥 ${saved.streak || 0} Day Streak`;
  document.getElementById('checklist-complete-banner').classList.toggle('hidden', !allDone);
}

function syncProfileControlsToDOM() {
  const floorInput = document.getElementById('profile-floor');
  floorInput.value = state.profile.floor_level;
  floorInput.setAttribute('aria-valuenow', String(state.profile.floor_level));
  document.getElementById('profile-road').checked = state.profile.near_main_road;
  document.getElementById('profile-exhaust').checked = state.profile.has_exhaust_fan;
  document.getElementById('profile-floor-val').textContent =
    state.profile.floor_level === 0 ? 'Ground Floor (0)' : state.profile.floor_level === 1 ? '1st Floor' : `${state.profile.floor_level}th Floor`;
  document.querySelectorAll('.budget-btn').forEach((btn) => {
    const active = btn.dataset.budget === state.profile.budget_tier;
    btn.className = active
      ? 'budget-btn min-h-[44px] p-3 rounded-2xl border-2 text-left transition border-obsidian bg-obsidian text-cream'
      : 'budget-btn min-h-[44px] p-3 rounded-2xl border-2 text-left transition border-[#DCD8CE] bg-white text-obsidian hover:bg-slate-50';
  });
  document.querySelectorAll('.fuel-btn').forEach((btn) => {
    const active = btn.dataset.fuel === state.profile.cooking_fuel;
    btn.className = active
      ? 'fuel-btn min-h-[44px] py-2 px-3 rounded-xl border text-xs font-bold transition bg-obsidian text-cream border-obsidian'
      : 'fuel-btn min-h-[44px] py-2 px-3 rounded-xl border text-xs font-bold transition bg-white text-obsidian border-[#DCD8CE]';
  });
  document.querySelectorAll('.vuln-chip').forEach((chip) => {
    const active = state.profile.vulnerable_members.includes(chip.dataset.vuln);
    chip.className = active
      ? 'vuln-chip min-h-[44px] px-3 py-1.5 rounded-xl border text-xs font-bold transition bg-obsidian border-obsidian text-cream'
      : 'vuln-chip min-h-[44px] px-3 py-1.5 rounded-xl border text-xs font-semibold transition bg-white border-[#DCD8CE] text-obsidian';
  });
}

function renderIAQCoachCards() {
  const p = state.profile;
  const simple = state.lang !== 'en';
  const container = document.getElementById('iaq-recommendations-list');
  const tierBadge = document.getElementById('iaq-active-tier-badge');
  const tierLabels = {
    zero_cost: 'TIER 0: ₹0 ZERO-COST HABITS',
    diy_low_cost: 'TIER 1: ₹1,500–₹3,500 DIY LOW-COST',
    appliance_ready: 'TIER 2: APPLIANCE & HEPA OPTIMIZED',
  };
  tierBadge.textContent = tierLabels[p.budget_tier];

  const cards = [{
    tierTag: '₹0 ZERO-COST • HIGH IMPACT',
    tagColor: 'bg-emeraldSafe/15 text-emerald-900',
    title: simple ? 'कोरडा झाडू ऐवजी ओला फडका वापरा (Wet Mopping)' : 'Switch from Dry Broom Sweeping to Wet Mopping',
    impact: '-40% to -60% dust resuspension',
    body: p.floor_level <= 2 || p.near_main_road
      ? `Because you live on Floor ${p.floor_level}${p.near_main_road ? ' near a main road' : ''}, coarse dust settles indoors daily. Damp mopping traps settled dust instead of kicking it into lung height.`
      : 'Dry sweeping resuspends settled fine particles back into breathing zones. Damp mopping cuts indoor dust spikes by 40%–60%.',
  }];

  if (p.cooking_fuel !== 'induction') {
    cards.push({
      tierTag: '₹0 KITCHEN PROTOCOL',
      tagColor: 'bg-amberWarn/20 text-amber-900',
      title: p.has_exhaust_fan ? (simple ? 'फोडणी देताना एक्झॉस्ट फॅन + झाकण ठेवा' : 'Run Kitchen Exhaust + Cook with Lids On') : 'No Exhaust Fan: Open Kitchen Window & Cover Pots',
      impact: '-50% to -65% cooking PM2.5',
      body: p.has_exhaust_fan
        ? 'Run your exhaust fan 2 minutes before lighting the stove and keep pot lids on.'
        : 'Open only the kitchen window during frying/tadka while keeping bedroom doors shut.',
    });
  }

  if (p.vulnerable_members.length > 0) {
    cards.push({
      tierTag: 'FAMILY PROTECTION • NON-MEDICAL',
      tagColor: 'bg-crimsonDanger/15 text-red-900',
      title: simple ? 'लहान मुले व ज्येष्ठांसाठी "स्वच्छ खोली" तयार करा' : 'Create a Dedicated "Clean Air Room" for Vulnerable Members',
      impact: 'Lowers overnight PM2.5 dose',
      body: 'Choose one bedroom with tight windows. Keep its door closed during peak smog (6 PM – 10 AM) and place a damp towel along the bottom gap.',
    });
  }

  if (p.budget_tier === 'diy_low_cost' || p.budget_tier === 'appliance_ready') {
    cards.push({
      tierTag: 'TIER 1 DIY • ~₹2,200 TOTAL COST',
      tagColor: 'bg-obsidian text-cream',
      title: simple ? 'घरगुती Corsi-Rosenthal एअर फिल्टर बॉक्स बनवा' : 'Build a DIY Corsi-Rosenthal Box Air Filter (~250 CFM)',
      impact: 'Matches ₹15,000 purifiers at 1/6th cost',
      body: simple
        ? '१ साधा १८-इंच बॉक्स फॅन + ४ MERV-13 फिल्टर शीट्स + चिकटपट्टी वापरून घरगुती फिल्टर बॉक्स बनवा.'
        : 'Tape 4 MERV-13 pleated filters into a cube with a cardboard base and mount an 18-inch box fan blowing upward on top (~₹2,200 total).',
    });
  }

  if (p.budget_tier === 'appliance_ready') {
    cards.push({
      tierTag: 'TIER 2 APPLIANCE • CADR SIZED',
      tagColor: 'bg-slate-800 text-white',
      title: 'Run True-HEPA Purifier Sized to Room CADR',
      impact: '80%+ indoor PM2.5 drop in 30 mins',
      body: 'Avoid ozone-generating ionizer modes. Match your purifier CADR (m³/h) in Tab 3 and vacuum the pre-filter every 14 days.',
    });
  }

  container.innerHTML = cards.map((c) => `
    <div class="editorial-card rounded-2xl p-5 space-y-2.5">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <span class="px-2.5 py-1 rounded-lg font-mono text-[11px] font-bold ${c.tagColor}">${c.tierTag}</span>
        <span class="font-mono text-xs font-bold text-emerald-700">${c.impact}</span>
      </div>
      <h4 class="text-base sm:text-lg font-extrabold text-obsidian">${escapeHtml(c.title)}</h4>
      <p class="text-xs sm:text-sm text-slate-600 leading-relaxed">${escapeHtml(c.body)}</p>
    </div>`).join('');
}

function updateProfileField(key, value) {
  state.profile[key] = value;
  syncProfileControlsToDOM();
  renderIAQCoachCards();
  recalculateCADR();
}

function toggleVulnerableMember(member) {
  const idx = state.profile.vulnerable_members.indexOf(member);
  if (idx >= 0) state.profile.vulnerable_members.splice(idx, 1);
  else state.profile.vulnerable_members.push(member);
  syncProfileControlsToDOM();
  renderIAQCoachCards();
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
  syncProfileControlsToDOM();
  renderIAQCoachCards();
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

function setCadrUnit(unit) {
  if (state.cadrUnit === unit) return;
  const lenEl = document.getElementById('cadr-len');
  const widEl = document.getElementById('cadr-wid');
  const hgtEl = document.getElementById('cadr-hgt');
  if (unit === 'm') {
    lenEl.min = 2; lenEl.max = 15; lenEl.step = 0.5;
    widEl.min = 2; widEl.max = 15; widEl.step = 0.5;
    hgtEl.min = 2.2; hgtEl.max = 6; hgtEl.step = 0.1;
    lenEl.value = (parseFloat(lenEl.value) * 0.3048).toFixed(1);
    widEl.value = (parseFloat(widEl.value) * 0.3048).toFixed(1);
    hgtEl.value = (parseFloat(hgtEl.value) * 0.3048).toFixed(1);
  } else {
    lenEl.min = 6; lenEl.max = 40; lenEl.step = 1;
    widEl.min = 6; widEl.max = 40; widEl.step = 1;
    hgtEl.min = 7; hgtEl.max = 18; hgtEl.step = 0.5;
    lenEl.value = Math.round(parseFloat(lenEl.value) / 0.3048);
    widEl.value = Math.round(parseFloat(widEl.value) / 0.3048);
    hgtEl.value = (parseFloat(hgtEl.value) / 0.3048).toFixed(1);
  }
  state.cadrUnit = unit;
  document.getElementById('unit-ft-btn').className = unit === 'ft'
    ? 'min-h-[36px] px-2.5 py-1 rounded-lg text-xs font-mono font-bold bg-obsidian text-cream transition'
    : 'min-h-[36px] px-2.5 py-1 rounded-lg text-xs font-mono font-bold text-slate-600 transition';
  document.getElementById('unit-m-btn').className = unit === 'm'
    ? 'min-h-[36px] px-2.5 py-1 rounded-lg text-xs font-mono font-bold bg-obsidian text-cream transition'
    : 'min-h-[36px] px-2.5 py-1 rounded-lg text-xs font-mono font-bold text-slate-600 transition';
  recalculateCADR();
}

function recalculateCADR() {
  const lenEl = document.getElementById('cadr-len');
  const widEl = document.getElementById('cadr-wid');
  const hgtEl = document.getElementById('cadr-hgt');
  const achEl = document.getElementById('cadr-ach');

  const rawL = parseFloat(lenEl.value);
  const rawW = parseFloat(widEl.value);
  const rawH = parseFloat(hgtEl.value);
  const ach = parseInt(achEl.value, 10);

  lenEl.setAttribute('aria-valuenow', String(rawL));
  widEl.setAttribute('aria-valuenow', String(rawW));
  hgtEl.setAttribute('aria-valuenow', String(rawH));
  achEl.setAttribute('aria-valuenow', String(ach));

  const L_m = state.cadrUnit === 'ft' ? rawL * 0.3048 : rawL;
  const W_m = state.cadrUnit === 'ft' ? rawW * 0.3048 : rawW;
  const H_m = state.cadrUnit === 'ft' ? rawH * 0.3048 : rawH;

  document.getElementById('cadr-len-label').textContent = state.cadrUnit === 'ft' ? `${rawL} ft (${L_m.toFixed(2)} m)` : `${L_m.toFixed(1)} m`;
  document.getElementById('cadr-wid-label').textContent = state.cadrUnit === 'ft' ? `${rawW} ft (${W_m.toFixed(2)} m)` : `${W_m.toFixed(1)} m`;
  document.getElementById('cadr-hgt-label').textContent = state.cadrUnit === 'ft' ? `${rawH} ft (${H_m.toFixed(2)} m)` : `${H_m.toFixed(1)} m`;
  document.getElementById('cadr-ach-label').textContent = `${ach} ACH ${ach >= 5 ? '(Severe Smog)' : '(Maintenance)'}`;

  const { cadrM3h, cadrCfm, diyBoxes } = calculateRoomCADR(L_m, W_m, H_m, ach);

  document.getElementById('cadr-out-m3h').textContent = cadrM3h;
  document.getElementById('cadr-out-cfm').textContent = cadrCfm;
  document.getElementById('cadr-formula-text').textContent = `${L_m.toFixed(2)}m × ${W_m.toFixed(2)}m × ${H_m.toFixed(2)}m × ${ach} ACH = ${cadrM3h} m³/h`;
  document.getElementById('cadr-practical-advice').textContent = state.profile.budget_tier === 'appliance_ready'
    ? `Choose a True-HEPA purifier rated ≥ ${cadrM3h} m³/h CADR (or ${diyBoxes} DIY Corsi-Rosenthal box${diyBoxes > 1 ? 'es' : ''}).`
    : `${diyBoxes} DIY Corsi-Rosenthal Box${diyBoxes > 1 ? 'es' : ''} (~250 CFM each) clean this room ${ach}×/hr at ~₹${(diyBoxes * 2200).toLocaleString('en-IN')}.`;

  const maxDim = Math.max(L_m, W_m, 1);
  const boxW = Math.round((L_m / maxDim) * 180) + 40;
  const boxH = Math.round((W_m / maxDim) * 100) + 36;
  let fansSvg = '';
  for (let i = 0; i < Math.min(diyBoxes, 6); i++) {
    const fx = 20 + (i % 3) * 34;
    const fy = 22 + Math.floor(i / 3) * 32;
    fansSvg += `<rect x="${fx}" y="${fy}" width="22" height="22" rx="5" fill="#10B981" stroke="#14171A" stroke-width="1.5" />
      <text x="${fx + 11}" y="${fy + 14}" text-anchor="middle" font-size="10" fill="#14171A" font-weight="800">🌀</text>`;
  }
  document.getElementById('cadr-room-visual').innerHTML = `
    <svg role="img" aria-label="Scaled 2D room floorplan with ${diyBoxes} DIY air filter boxes" width="${boxW + 20}" height="${boxH + 24}" viewBox="0 0 ${boxW + 20} ${boxH + 24}">
      <rect x="10" y="10" width="${boxW}" height="${boxH}" rx="10" fill="#FFFFFF" stroke="#14171A" stroke-width="2" stroke-dasharray="4,2" />
      ${fansSvg}
      <text x="${10 + boxW / 2}" y="${boxH + 21}" text-anchor="middle" font-size="10" font-family="JetBrains Mono" fill="#475569">${L_m.toFixed(1)}m × ${W_m.toFixed(1)}m (${diyBoxes} DIY Box${diyBoxes > 1 ? 'es' : ''})</text>
    </svg>`;
}

function recalculateImpactLedger() {
  const currentMode = document.getElementById('sim-current-mode').value;
  const newMode = document.getElementById('sim-new-mode').value;
  const distEl = document.getElementById('sim-dist');
  const daysEl = document.getElementById('sim-days');
  const distKm = parseFloat(distEl.value);
  const daysPerWeek = parseInt(daysEl.value, 10);

  distEl.setAttribute('aria-valuenow', String(distKm));
  daysEl.setAttribute('aria-valuenow', String(daysPerWeek));
  document.getElementById('sim-dist-label').textContent = `${distKm} km`;
  document.getElementById('sim-days-label').textContent = `${daysPerWeek} day${daysPerWeek > 1 ? 's' : ''}/wk`;

  const impact = calculateHabitImpact({
    currentMode,
    newMode,
    distKm,
    daysPerWeek,
    cookOn: document.getElementById('sim-habit-cooking').checked,
    mopOn: document.getElementById('sim-habit-mopping').checked,
    sealOn: document.getElementById('sim-habit-sealing').checked,
  });

  document.getElementById('ledger-weekly-co2').textContent = `${impact.weeklyKg.toFixed(1)} kg`;
  document.getElementById('ledger-annual-co2').textContent = `${impact.annualKg} kg`;
  document.getElementById('ledger-indoor-drop').textContent = `-${impact.dropPct}%`;
  document.getElementById('ledger-metaphor-bar').textContent =
    `Saves ~₹${impact.weeklyInrSaved}/week in fuel & avoids indoor smoke equal to ~${impact.eqCigs} cigarettes/month.`;

  const rule06Box = document.getElementById('rule06-warning-box');
  const currentPm25 = state.hourlyPlan[0]?.pm2_5 ?? 40;
  if (newMode === 'arterial_walk_cycle' || (newMode === 'green_walk_cycle' && currentPm25 > 120)) {
    rule06Box.classList.remove('hidden');
    document.getElementById('rule06-warning-text').textContent = newMode === 'arterial_walk_cycle'
      ? 'Brisk walking/cycling increases minute ventilation by 2.2×. Along arterial roads, inhaled PM2.5 spikes despite 0 tailpipe CO₂. Switch to a quiet green/residential lane.'
      : `Ambient PM2.5 is high (${currentPm25} µg/m³). Wear a fitted N95 mask outdoors.`;
  } else {
    rule06Box.classList.add('hidden');
  }
}

async function upvoteCommunityPin(pinId) {
  if (state.upvotedPinIds.has(pinId)) {
    showToast('Already verified this report.', 'info');
    return;
  }
  state.upvotedPinIds.add(pinId);
  const pin = state.communityPins.find((p) => p.id === pinId);
  if (pin) pin.upvotes += 1;
  if (state.useFastAPI && state.fastAPIHealthy) {
    try {
      await fetch(`${FASTAPI_BASE_URL}/api/v1/community-pins/${pinId}/upvote`, { method: 'POST' });
    } catch { /* ignore offline pin */ }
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
      if (res.ok) {
        const created = await res.json();
        if (created.id) newPin.id = created.id;
      }
    } catch { /* fallback to client state */ }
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
      if (data && data.answer) {
        appendCopilotMessage(data.answer, false);
        return;
      }
    } catch { /* fallback below */ }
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
  if (!query || query.trim().length < 2) {
    dropdown.classList.add('hidden');
    return;
  }
  searchDebounceTimer = setTimeout(async () => {
    try {
      const url = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(query.trim())}&count=5&language=en&format=json`;
      const res = await fetch(url);
      const data = await res.json();
      dropdown.replaceChildren();
      if (!data.results || !data.results.length) {
        const empty = document.createElement('div');
        empty.className = 'px-3 py-2 text-xs text-slate-500';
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
        right.className = 'text-slate-500 font-mono text-[11px]';
        right.textContent = r.admin1 || r.country || '';
        btn.append(left, right);
        btn.addEventListener('click', () => chooseSearchedLocation(r.name, r.admin1 || r.country || '', r.latitude, r.longitude));
        dropdown.appendChild(btn);
      });
      dropdown.classList.remove('hidden');
    } catch {
      dropdown.classList.add('hidden');
    }
  }, 300);
}

function useMyGPS() {
  if (!navigator.geolocation) {
    showToast('GPS is not supported in this browser.', 'error');
    return;
  }
  navigator.geolocation.getCurrentPosition(
    (pos) => chooseSearchedLocation(
      'My GPS Location',
      'Live Coordinates',
      Number(pos.coords.latitude.toFixed(4)),
      Number(pos.coords.longitude.toFixed(4)),
    ),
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

function applyI18n() {
  const t = I18N[state.lang];
  document.getElementById('lang-toggle-label').textContent = t.langLabel;
  document.getElementById('brand-subtitle').textContent = t.subtitle;
  document.getElementById('btn-gps-label').textContent = t.gps;
  document.getElementById('tab-label-air').textContent = t.tabAir;
  document.getElementById('tab-label-iaq').textContent = t.tabIaq;
  document.getElementById('tab-label-tools').textContent = t.tabTools;
  document.getElementById('tab-label-map').textContent = t.tabMap;
  document.getElementById('voice-btn-label').textContent = state.isSpeaking ? t.voiceStop : t.voiceBtn;
  document.getElementById('whatsapp-btn-label').textContent = t.waBtn;
  document.getElementById('checklist-title').textContent = t.checklistTitle;
  document.getElementById('checklist-subtitle').textContent = t.checklistSub;
  document.getElementById('chk-label-window').textContent = t.chkWindow;
  document.getElementById('chk-label-mop').textContent = t.chkMop;
  document.getElementById('chk-label-exhaust').textContent = t.chkExhaust;
  document.getElementById('checklist-complete-text').textContent = t.chkComplete;
  updateRule10Badge();
}

function switchTab(tabId) {
  document.querySelectorAll('.tab-section').forEach((sec) => {
    sec.hidden = sec.id !== `section-${tabId}`;
  });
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
    applyI18n();
    renderAirPlannerUI();
    renderIAQCoachCards();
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

  document.querySelectorAll('.city-pill[data-city]').forEach((btn) => {
    btn.addEventListener('click', () => selectPresetCity(btn.dataset.city));
  });
  document.querySelectorAll('.btn-gps-trigger').forEach((btn) => {
    btn.addEventListener('click', useMyGPS);
  });
  document.getElementById('city-search-input').addEventListener('input', (e) => {
    handleCitySearchInput(e.target.value);
  });
  document.querySelectorAll('[role="tab"][data-tab]').forEach((btn) => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  });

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

  document.querySelectorAll('[data-preset]').forEach((btn) => {
    btn.addEventListener('click', () => applyHomePreset(btn.dataset.preset));
  });
  document.querySelectorAll('.budget-btn[data-budget]').forEach((btn) => {
    btn.addEventListener('click', () => updateProfileField('budget_tier', btn.dataset.budget));
  });
  document.querySelectorAll('.fuel-btn[data-fuel]').forEach((btn) => {
    btn.addEventListener('click', () => updateProfileField('cooking_fuel', btn.dataset.fuel));
  });
  document.querySelectorAll('.vuln-chip[data-vuln]').forEach((btn) => {
    btn.addEventListener('click', () => toggleVulnerableMember(btn.dataset.vuln));
  });
  document.getElementById('profile-floor').addEventListener('input', (e) => {
    updateProfileField('floor_level', parseInt(e.target.value, 10));
  });
  document.getElementById('profile-road').addEventListener('change', (e) => {
    updateProfileField('near_main_road', e.target.checked);
  });
  document.getElementById('profile-exhaust').addEventListener('change', (e) => {
    updateProfileField('has_exhaust_fan', e.target.checked);
  });
  document.getElementById('btn-save-profile').addEventListener('click', saveAndSyncHouseholdProfile);

  document.getElementById('unit-ft-btn').addEventListener('click', () => setCadrUnit('ft'));
  document.getElementById('unit-m-btn').addEventListener('click', () => setCadrUnit('m'));
  ['cadr-len', 'cadr-wid', 'cadr-hgt', 'cadr-ach'].forEach((id) => {
    document.getElementById(id).addEventListener('input', recalculateCADR);
  });

  ['sim-current-mode', 'sim-new-mode', 'sim-habit-cooking', 'sim-habit-mopping', 'sim-habit-sealing'].forEach((id) => {
    document.getElementById(id).addEventListener('change', recalculateImpactLedger);
  });
  ['sim-dist', 'sim-days'].forEach((id) => {
    document.getElementById(id).addEventListener('input', recalculateImpactLedger);
  });

  document.getElementById('btn-open-pin-modal').addEventListener('click', () => {
    const dlg = document.getElementById('pin-modal');
    dlg.returnValue = '';
    dlg.showModal();
  });
  document.getElementById('btn-cancel-pin-modal').addEventListener('click', () => {
    document.getElementById('pin-modal').close('cancel');
  });
  document.getElementById('new-pin-form').addEventListener('submit', submitNewCommunityPin);
  document.querySelectorAll('.pin-filter-btn[data-pinfilter]').forEach((btn) => {
    btn.addEventListener('click', () => filterCommunityPins(btn.dataset.pinfilter));
  });

  document.getElementById('btn-open-copilot').addEventListener('click', () => {
    const dlg = document.getElementById('copilot-drawer');
    dlg.returnValue = '';
    dlg.showModal();
  });
  document.querySelectorAll('.copilot-chip[data-question]').forEach((btn) => {
    btn.addEventListener('click', () => askCopilotQuestion(btn.dataset.question));
  });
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
  } catch { /* ignore storage errors */ }
  syncProfileControlsToDOM();
  loadDailyHabitChecklist();
  applyI18n();
  state.communityPins = generateDefaultPinsForCity(state.activeCity);
  renderIAQCoachCards();
  recalculateCADR();
  recalculateImpactLedger();

  await probeFastAPI(true);
  await loadCityAirData();
  if (countdownInterval) clearInterval(countdownInterval);
  countdownInterval = setInterval(updateLiveWindowCountdown, 30000);

  if (!localStorage.getItem('vayumitra_onboarded')) {
    const dlg = document.getElementById('welcome-wizard-dialog');
    dlg.returnValue = '';
    dlg.showModal();
  }
});
