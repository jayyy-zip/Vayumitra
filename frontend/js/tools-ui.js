import { calculateHabitImpact, calculateRoomCADR } from './calculators.js';

const SVG_NS = 'http://www.w3.org/2000/svg';

function svgNode(tag, attrs = {}, text = null) {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
  if (text !== null) el.textContent = text;
  return el;
}

export function getTodayDateKey() {
  return new Date().toISOString().slice(0, 10);
}

export function loadDailyHabitChecklist() {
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

export function toggleDailyHabit(key, checked) {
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

export function syncProfileControlsToDOM(state) {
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

export function setCadrUnit(state, unit) {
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
  recalculateCADR(state);
}

export function recalculateCADR(state) {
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
  const svg = svgNode('svg', {
    role: 'img',
    'aria-label': `Scaled 2D room floorplan with ${diyBoxes} DIY air filter boxes`,
    width: boxW + 20,
    height: boxH + 24,
    viewBox: `0 0 ${boxW + 20} ${boxH + 24}`,
  });
  svg.appendChild(svgNode('rect', {
    x: 10,
    y: 10,
    width: boxW,
    height: boxH,
    rx: 10,
    fill: '#FFFFFF',
    stroke: '#14171A',
    'stroke-width': 2,
    'stroke-dasharray': '4,2',
  }));
  for (let i = 0; i < Math.min(diyBoxes, 6); i++) {
    const fx = 20 + (i % 3) * 34;
    const fy = 22 + Math.floor(i / 3) * 32;
    svg.appendChild(svgNode('rect', {
      x: fx,
      y: fy,
      width: 22,
      height: 22,
      rx: 5,
      fill: '#10B981',
      stroke: '#14171A',
      'stroke-width': 1.5,
    }));
    svg.appendChild(svgNode('text', {
      x: fx + 11,
      y: fy + 14,
      'text-anchor': 'middle',
      'font-size': 10,
      fill: '#14171A',
      'font-weight': 800,
    }, '🌀'));
  }
  svg.appendChild(svgNode('text', {
    x: 10 + boxW / 2,
    y: boxH + 21,
    'text-anchor': 'middle',
    'font-size': 10,
    'font-family': 'JetBrains Mono',
    fill: '#475569',
  }, `${L_m.toFixed(1)}m × ${W_m.toFixed(1)}m (${diyBoxes} DIY Box${diyBoxes > 1 ? 'es' : ''})`));

  document.getElementById('cadr-room-visual').replaceChildren(svg);
}

export function recalculateImpactLedger(state) {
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
