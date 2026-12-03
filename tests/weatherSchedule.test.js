import assert from 'node:assert/strict';
import test from 'node:test';
import { LIGHTNING_RADIUS, pickLightningSpot, WeatherSchedule } from '../scripts/weatherSchedule.js';

const spot = () => ({ x: 32, z: -7 });

test('weather presets start immediately and each storm starts with a fresh full warning', () => {
  const rain = new WeatherSchedule({ initialPhase: 'rain' });
  rain.advance(1, spot);
  assert.equal(rain.snapshot().phase, 'rain');
  assert.equal(rain.snapshot().warning, null);

  for (let attempt = 0; attempt < 2; attempt++) {
    const storm = new WeatherSchedule({ initialPhase: 'storm' });
    assert.equal(storm.snapshot().phase, 'storm');
    assert.equal(storm.advance(1, spot).impact, null);
    const warning = storm.snapshot().warning;
    assert.equal(warning.impactInMs, 3_000);
    assert.equal(storm.advance(2_999, spot).impact, null);
    assert.deepEqual(storm.advance(1, spot).impact, { id: warning.id, ...spot() });
  }
});

test('first session opens with 45 seconds of clear weather, then rain and a warned strike', () => {
  const weather = new WeatherSchedule({ random: () => 0.9 });
  assert.deepEqual(weather.snapshot(), { phase: 'clear', phaseRemainingMs: 45_000, warning: null });
  weather.advance(44_999, spot);
  assert.equal(weather.snapshot().phase, 'clear');
  weather.advance(1, spot);
  assert.equal(weather.snapshot().phase, 'rain');

  weather.advance(30_000, spot);
  assert.equal(weather.snapshot().phase, 'storm');
  weather.advance(2_000, spot);
  assert.deepEqual(weather.snapshot().warning, { id: 1, ...spot(), impactInMs: 3_000 });
  assert.equal(weather.advance(2_999, spot).impact, null);
  assert.deepEqual(weather.advance(1, spot).impact, { id: 1, ...spot() });
  assert.equal(weather.snapshot().warning, null);
  assert.equal(weather.advance(1, spot).impact, null);
});

test('a storm warns for at most three strikes and later rain can clear or become a storm', () => {
  const samples = [0, 0.9, 0, 0.1];
  const weather = new WeatherSchedule({ random: () => samples.shift() });
  weather.advance(77_000, spot);
  for (let id = 1; id <= 3; id++) {
    assert.equal(weather.snapshot().warning?.id, id);
    assert.equal(weather.advance(3_000, spot).impact?.id, id);
    weather.advance(id < 3 ? 7_000 : 5_000, spot);
  }
  assert.deepEqual(weather.snapshot(), { phase: 'clear', phaseRemainingMs: 90_000, warning: null });
  weather.advance(120_000, spot);
  assert.equal(weather.snapshot().phase, 'clear');
  weather.advance(120_000, spot);
  assert.equal(weather.snapshot().phase, 'storm');
});

test('elapsed time beyond the end of a storm does not replay a pending strike', () => {
  const weather = new WeatherSchedule();
  weather.advance(77_000, spot);
  assert.ok(weather.snapshot().warning);
  assert.equal(weather.advance(28_000, spot).impact, null);
  assert.equal(weather.snapshot().phase, 'clear');
});

test('rounding the randomly chosen strike keeps the stationary target inside the warning circle', () => {
  const position = { x: 2.49, z: -7.51 };
  for (let i = 0; i < 360; i++) {
    const values = [i / 360, 0.999];
    const { x, z } = pickLightningSpot(position, () => values.shift());
    assert.ok(Number.isInteger(x) && Number.isInteger(z));
    assert.ok(Math.hypot(x - position.x, z - position.z) < LIGHTNING_RADIUS);
  }
});
