import { FASTAPI_BASE_URL } from './config.js';

export function buildOfflineFallbackHours() {
  const base = new Date();
  base.setMinutes(0, 0, 0);
  const arr = [];
  for (let i = 0; i < 24; i++) {
    const d = new Date(base.getTime() + i * 3600000);
    const h = d.getHours();
    const morningRush = Math.exp(-Math.pow(h - 8, 2) / 8) * 38;
    const eveningRush = Math.exp(-Math.pow(h - 20, 2) / 10) * 46;
    const pm25 = Number((32 + morningRush + eveningRush).toFixed(1));
    const wind = Number((h >= 12 && h <= 17 ? 12.4 : 6.2).toFixed(1));
    arr.push({
      time: d.toISOString(),
      pm2_5: pm25,
      pm10: Number((pm25 * 1.65).toFixed(1)),
      nitrogen_dioxide: Number((16 + morningRush * 0.4).toFixed(1)),
      wind_speed_10m: wind,
    });
  }
  return arr;
}

export function cacheForecast(cityKey, hours) {
  try {
    localStorage.setItem(`vayumitra_cache_${cityKey}`, JSON.stringify({ cached_at: Date.now(), hours }));
  } catch { /* ignore storage quota */ }
}

export function readCachedForecast(cityKey) {
  try {
    const raw = localStorage.getItem(`vayumitra_cache_${cityKey}`);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export async function pingFastAPIHealth() {
  try {
    const res = await fetch(`${FASTAPI_BASE_URL}/health`, { method: 'GET' });
    return res.ok;
  } catch {
    return false;
  }
}

export async function fetchAirPlan(city, useFastAPI, fastAPIHealthy) {
  const { name, lat, lon } = city;
  if (useFastAPI && fastAPIHealthy) {
    try {
      const resp = await fetch(`${FASTAPI_BASE_URL}/api/v1/air-plan?lat=${lat}&lon=${lon}`);
      if (resp.ok) {
        const apiData = await resp.json();
        if (apiData && Array.isArray(apiData.hourly_forecast) && apiData.hourly_forecast.length > 0) {
          const mapped = apiData.hourly_forecast.slice(0, 24).map((pt) => ({
            time: pt.timestamp_utc,
            pm2_5: Number(pt.pm2_5),
            pm10: Number(pt.pm10),
            nitrogen_dioxide: Number(pt.nitrogen_dioxide),
            wind_speed_10m: Number(pt.wind_speed_10m),
          }));
          cacheForecast(name, mapped);
          return {
            hours: mapped,
            hasGroundSensorWithin15km: !apiData.using_regional_fallback,
            sourceBadgeText: apiData.source_badge || 'Regional Model Estimate (No Ground Sensor Within 15 km)',
            cachedMinutesAgo: null,
          };
        }
      }
    } catch { /* fall through to Open-Meteo */ }
  }

  try {
    const aqUrl = `https://air-quality-api.open-meteo.com/v1/air-quality?latitude=${lat}&longitude=${lon}&hourly=pm10,pm2_5,nitrogen_dioxide&timezone=auto&forecast_days=2`;
    const wxUrl = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&hourly=wind_speed_10m,temperature_2m&timezone=auto&forecast_days=2`;
    const [aqRes, wxRes] = await Promise.all([fetch(aqUrl), fetch(wxUrl)]);
    if (!aqRes.ok || !wxRes.ok) throw new Error('Open-Meteo unavailable');

    const aqJson = await aqRes.json();
    const wxJson = await wxRes.json();
    const now = new Date();
    const times = aqJson.hourly.time;
    let startIdx = times.findIndex(
      (t) => new Date(t) >= new Date(now.getFullYear(), now.getMonth(), now.getDate(), now.getHours()),
    );
    if (startIdx < 0) startIdx = 0;

    const next24 = [];
    for (let i = startIdx; i < Math.min(startIdx + 24, times.length); i++) {
      next24.push({
        time: times[i],
        pm2_5: Number((aqJson.hourly.pm2_5[i] ?? 42).toFixed(1)),
        pm10: Number((aqJson.hourly.pm10[i] ?? 74).toFixed(1)),
        nitrogen_dioxide: Number((aqJson.hourly.nitrogen_dioxide[i] ?? 18).toFixed(1)),
        wind_speed_10m: Number((wxJson.hourly.wind_speed_10m[i] ?? 9.5).toFixed(1)),
      });
    }
    cacheForecast(name, next24);
    return {
      hours: next24,
      hasGroundSensorWithin15km: false,
      sourceBadgeText: 'Regional Model Estimate (No Ground Sensor Within 15 km)',
      cachedMinutesAgo: null,
    };
  } catch {
    const cached = readCachedForecast(name);
    if (cached && Array.isArray(cached.hours)) {
      const minsAgo = Math.max(1, Math.round((Date.now() - cached.cached_at) / 60000));
      return {
        hours: cached.hours,
        hasGroundSensorWithin15km: false,
        sourceBadgeText: 'Regional Model Estimate (No Ground Sensor Within 15 km)',
        cachedMinutesAgo: minsAgo,
      };
    }
    return {
      hours: buildOfflineFallbackHours(),
      hasGroundSensorWithin15km: false,
      sourceBadgeText: 'Regional Model Estimate (No Ground Sensor Within 15 km)',
      cachedMinutesAgo: null,
    };
  }
}

export async function syncProfileToBackend(city, profile) {
  const payload = {
    location_name: city.name,
    latitude: city.lat,
    longitude: city.lon,
    floor_level: profile.floor_level,
    near_main_road: profile.near_main_road,
    cooking_fuel: profile.cooking_fuel,
    has_exhaust_fan: profile.has_exhaust_fan,
    budget_tier: profile.budget_tier,
    vulnerable_members: profile.vulnerable_members,
  };
  const method = profile.user_id ? 'PATCH' : 'POST';
  const url = profile.user_id
    ? `${FASTAPI_BASE_URL}/api/v1/profiles/${profile.user_id}`
    : `${FASTAPI_BASE_URL}/api/v1/profiles`;
  const res = await fetch(url, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return res.ok ? res.json() : null;
}

export async function askCopilotBackend(payload) {
  const res = await fetch(`${FASTAPI_BASE_URL}/api/v1/copilot/ask`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return res.ok ? res.json() : null;
}
