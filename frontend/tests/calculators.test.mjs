import test from 'node:test';
import assert from 'node:assert/strict';

import {
  calculateHabitImpact,
  calculateRoomCADR,
  categorizePM25,
  computeDiurnalSchedule,
  computePercentile,
} from '../js/calculators.js';

test('categorizePM25 maps thresholds accurately', () => {
  assert.equal(categorizePM25(20).label, 'Good');
  assert.equal(categorizePM25(55).label, 'Satisfactory');
  assert.equal(categorizePM25(85).label, 'Moderate');
  assert.equal(categorizePM25(115).label, 'Poor');
  assert.equal(categorizePM25(140).label, 'Very Poor');
  assert.equal(categorizePM25(200).label, 'Severe');
});

test('computePercentile returns interpolated quartiles', () => {
  assert.equal(computePercentile([10, 20, 30, 40], 0.25), 17.5);
  assert.equal(computePercentile([], 0.25), 0);
});

test('computeDiurnalSchedule enforces severe smog lockdown above 150', () => {
  const hours = Array.from({ length: 24 }, (_, h) => ({
    time: `2026-11-27T${String(h).padStart(2, '0')}:00:00Z`,
    pm2_5: 170 + h,
    pm10: 250,
    nitrogen_dioxide: 40,
    wind_speed_10m: 14,
  }));
  const plan = computeDiurnalSchedule(hours, false);
  assert.equal(plan.every((h) => h.severeLockdown && !h.isSafeWindow && h.status === 'sealed'), true);
});

test('calculateRoomCADR matches blueprint formula', () => {
  const res = calculateRoomCADR(4, 5, 3, 5);
  assert.equal(res.cadrM3h, 300);
  assert.equal(res.cadrCfm, Math.round(300 / 1.699));
  assert.equal(res.diyBoxes, 1);
});

test('calculateHabitImpact computes CO2 and indoor PM reductions', () => {
  const impact = calculateHabitImpact({
    currentMode: 'car',
    newMode: 'metro_bus',
    distKm: 10,
    daysPerWeek: 3,
    cookOn: true,
    mopOn: true,
    sealOn: false,
  });
  assert.ok(Math.abs(impact.weeklyKg - 8.88) < 0.01);
  assert.ok(impact.weeklyInrSaved > 0);
  assert.ok(impact.dropPct > 0);
});
