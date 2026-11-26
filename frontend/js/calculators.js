import { EMISSION_FACTORS_G_PER_KM, FUEL_COST_INR_PER_KM } from './config.js';

export function categorizePM25(pm25) {
  if (pm25 <= 30) return { label: 'Good', mr: 'चांगली हवा', hi: 'अच्छी हवा', badgeBg: 'bg-emeraldSafe text-obsidian' };
  if (pm25 <= 60) return { label: 'Satisfactory', mr: 'समाधानकारक', hi: 'संतोषजनक', badgeBg: 'bg-emeraldSafe text-obsidian' };
  if (pm25 <= 90) return { label: 'Moderate', mr: 'मध्यम धूर', hi: 'मध्यम प्रदूषण', badgeBg: 'bg-amberWarn text-obsidian' };
  if (pm25 <= 120) return { label: 'Poor', mr: 'खराब हवा', hi: 'खराब हवा', badgeBg: 'bg-crimsonDanger text-white' };
  if (pm25 <= 150) return { label: 'Very Poor', mr: 'अतिशय खराब', hi: 'बहुत खराब', badgeBg: 'bg-crimsonDanger text-white' };
  return { label: 'Severe', mr: 'गंभीर धुरके', hi: 'गंभीर स्मॉग', badgeBg: 'bg-red-700 text-white' };
}

export function computePercentile(arr, q) {
  if (!arr.length) return 0;
  const sorted = [...arr].sort((a, b) => a - b);
  const pos = (sorted.length - 1) * q;
  const base = Math.floor(pos);
  const rest = pos - base;
  return sorted[base + 1] !== undefined
    ? sorted[base] + rest * (sorted[base + 1] - sorted[base])
    : sorted[base];
}

export function computeDiurnalSchedule(rawHours, simulateSevereSmog = false) {
  const hours = rawHours.map((h) => {
    if (!simulateSevereSmog) return { ...h };
    const hourNum = new Date(h.time).getHours();
    const morningPeak = Math.exp(-Math.pow(hourNum - 8, 2) / 10) * 145;
    const nightPeak = Math.exp(-Math.pow(hourNum - 22, 2) / 12) * 165;
    const simPm25 = Math.round(168 + morningPeak + nightPeak);
    return {
      ...h,
      pm2_5: simPm25,
      pm10: Math.round(simPm25 * 1.55),
      nitrogen_dioxide: Math.round(48 + morningPeak * 0.3),
      wind_speed_10m: Number((3.2 + (hourNum >= 13 && hourNum <= 16 ? 3.5 : 0)).toFixed(1)),
    };
  });

  const minPm25 = Math.min(...hours.map((h) => h.pm2_5));
  const p25Pm25 = computePercentile(hours.map((h) => h.pm2_5), 0.25);
  const severeLockdown = minPm25 > 150;

  return hours.map((h) => {
    const isSafeWindow = !severeLockdown && h.pm2_5 <= p25Pm25 && h.wind_speed_10m >= 8.0;
    const category = categorizePM25(h.pm2_5);
    let status = 'moderate';
    if (isSafeWindow) status = 'safe';
    else if (h.pm2_5 > 90 || severeLockdown) status = 'sealed';
    return { ...h, category, isSafeWindow, status, severeLockdown };
  });
}

export function calculateRoomCADR(lengthM, widthM, heightM, targetAch) {
  const cadrM3h = Math.round(lengthM * widthM * heightM * targetAch);
  const cadrCfm = Math.round(cadrM3h / 1.699);
  const diyBoxes = Math.max(1, Math.ceil(cadrCfm / 250));
  return { cadrM3h, cadrCfm, diyBoxes };
}

export function calculateHabitImpact({ currentMode, newMode, distKm, daysPerWeek, cookOn, mopOn, sealOn }) {
  const oldEf = EMISSION_FACTORS_G_PER_KM[currentMode] ?? 170;
  const newEf = EMISSION_FACTORS_G_PER_KM[newMode] ?? 22;
  const oldCost = FUEL_COST_INR_PER_KM[currentMode] ?? 8.5;
  const newCost = FUEL_COST_INR_PER_KM[newMode] ?? 2.2;
  const roundTripKm = distKm * 2;
  const weeklyKg = Math.max(0, (oldEf - newEf) * roundTripKm * daysPerWeek) / 1000;
  const weeklyInrSaved = Math.max(0, Math.round((oldCost - newCost) * roundTripKm * daysPerWeek));

  let rem = 1.0;
  if (cookOn) rem *= (1 - 0.55 * 0.40);
  if (mopOn) rem *= (1 - 0.50 * 0.30);
  if (sealOn) rem *= (1 - 0.40 * 0.30);
  const dropPct = Math.round((1 - rem) * 100);
  const eqCigs = Math.max(1, Math.round((dropPct / 50) * 18));

  return {
    weeklyKg,
    annualKg: Math.round(weeklyKg * 52),
    weeklyInrSaved,
    dropPct,
    eqCigs,
  };
}
