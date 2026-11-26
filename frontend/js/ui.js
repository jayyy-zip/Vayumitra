import { I18N } from './config.js';
import { renderDiurnalSVGChart } from './chart.js';

export function showToast(message, type = 'info') {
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

export function formatHourLabel(isoString) {
  return new Date(isoString).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: true });
}

export function updateRule10Badge(state) {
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

export function updateLiveWindowCountdown(state) {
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

export function inspectHour(state, idx) {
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
    (nextIdx) => inspectHour(state, nextIdx),
  );
}

export function renderAirPlannerUI(state) {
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
  updateLiveWindowCountdown(state);
  inspectHour(state, state.selectedHourIndex);
}

export function renderIAQCoachCards(state) {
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

  const cardNodes = cards.map((c) => {
    const article = document.createElement('article');
    article.className = 'editorial-card rounded-2xl p-5 space-y-2.5';

    const top = document.createElement('div');
    top.className = 'flex flex-wrap items-center justify-between gap-2';
    const tag = document.createElement('span');
    tag.className = `px-2.5 py-1 rounded-lg font-mono text-[11px] font-bold ${c.tagColor}`;
    tag.textContent = c.tierTag;
    const impact = document.createElement('span');
    impact.className = 'font-mono text-xs font-bold text-emerald-700';
    impact.textContent = c.impact;
    top.append(tag, impact);

    const heading = document.createElement('h4');
    heading.className = 'text-base sm:text-lg font-extrabold text-obsidian';
    heading.textContent = c.title;

    const body = document.createElement('p');
    body.className = 'text-xs sm:text-sm text-slate-600 leading-relaxed';
    body.textContent = c.body;

    article.append(top, heading, body);
    return article;
  });

  container.replaceChildren(...cardNodes);
}

export function applyI18n(state) {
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
  updateRule10Badge(state);
}
