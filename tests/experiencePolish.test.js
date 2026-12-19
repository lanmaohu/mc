import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { computeNormalizedMoveInput } from '../scripts/moveInput.js';
import { computeCompassMarkers, normalizeAngle } from '../scripts/compassMath.js';
import { findTeammateTeleportSpot } from '../scripts/teleportHelper.js';
import { WEAPON_TIERS, readWeaponTier } from '../scripts/weaponTiers.js';
import { SoundFX } from '../scripts/sound.js';

test('WASD input retains opposite held key and normalizes diagonal speed', () => {
  assert.deepEqual(computeNormalizedMoveInput({ w: true, s: false, a: false, d: false }, 5), { x: 0, z: 5 });
  assert.deepEqual(computeNormalizedMoveInput({ w: false, s: false, a: false, d: true }, 5), { x: 5, z: 0 });
  const diag = computeNormalizedMoveInput({ w: true, d: true }, 5);
  assert.ok(Math.abs(Math.hypot(diag.x, diag.z) - 5) < 1e-9, 'diagonal magnitude equals maxSpeed');
  assert.deepEqual(computeNormalizedMoveInput({ a: true, d: true }, 5), { x: 0, z: 0 });
});

test('voxelMob keeps bedGoal strictly in ground patrol and removes undeclared flight vars', () => {
  const src = readFileSync(new URL('../scripts/mobs/voxelMob.js', import.meta.url), 'utf8');
  const flightStart = src.indexOf('#updateFlight(');
  const flightEnd = src.indexOf('#returnToThrone(');
  assert.ok(flightStart > 0 && flightEnd > flightStart);
  const flightBody = src.slice(flightStart, flightEnd);
  assert.equal(flightBody.includes('moveDirX'), false, 'flight must not reference undeclared moveDirX');
  assert.equal(flightBody.includes('moveDirZ'), false, 'flight must not reference undeclared moveDirZ');
  assert.equal(flightBody.includes('moveSpeed'), false, 'flight must not reference undeclared moveSpeed');
  assert.equal(flightBody.includes('this.bedGoal'), false, 'flight must not handle ground bedGoal');

  const groundBody = src.slice(flightEnd);
  assert.ok(groundBody.includes('const destination = this.bedGoal ?? this.patrolTarget;'));
});

test('saveManager ensureSafePosition aligns block lookup to voxel center (+0.5)', () => {
  const src = readFileSync(new URL('../scripts/saveManager.js', import.meta.url), 'utf8');
  assert.ok(src.includes('Math.floor(this.player.position.x + 0.5)'));
  assert.ok(src.includes('Math.floor(this.player.position.z + 0.5)'));
  assert.ok(src.includes('离线重置将清空本地世界'));
  assert.equal(src.includes("localStorage.setItem('minecraft_data', worldJson);"), false);
});

test('findTeammateTeleportSpot prefers indoor same-floor spot over roof surface', () => {
  // Roof at y=10, solid floor at y=2, open room at y=3..5
  const getBlockId = (_x, y) => {
    if (y === 2 || y === 10) return 3;
    return 0;
  };
  const spot = findTeammateTeleportSpot(getBlockId, { x: 10, y: 3, z: 10 }, 0, () => 10.5);
  assert.ok(spot);
  assert.equal(spot.sameFloor, true);
  assert.equal(spot.y, 2.5);

  const fallback = findTeammateTeleportSpot(() => 3, { x: 10, y: 3, z: 10 }, 0, () => 10.5);
  assert.ok(fallback);
  assert.equal(fallback.sameFloor, false);
  assert.equal(fallback.y, 10.5);
});

test('weapon tiers 0 and 1 carry base knockback while preserving damage and tiers 2-3', () => {
  assert.equal(WEAPON_TIERS[0].damage, 30);
  assert.equal(WEAPON_TIERS[0].knockback, 3.5);
  assert.equal(WEAPON_TIERS[1].damage, 52);
  assert.equal(WEAPON_TIERS[1].knockback, 4.5);
  assert.equal(WEAPON_TIERS[2].knockback, 18);
  assert.equal(WEAPON_TIERS[2].lift, 6);
  assert.equal(WEAPON_TIERS[3].fireDuration, 4);
  assert.equal(WEAPON_TIERS[3].fireDamage, 5);
  assert.equal(readWeaponTier({ weaponTier: 3, weaponAwakened: true }), 3);
  assert.equal(readWeaponTier({ weaponAwakened: true }), 1);
  assert.equal(readWeaponTier({}), 0);
});

test('SoundFX persists mute and volume safely via localStorage', (t) => {
  const store = new Map();
  const prevStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v))
    }
  });
  t.after(() => {
    if (prevStorage) Object.defineProperty(globalThis, 'localStorage', prevStorage);
    else delete globalThis.localStorage;
  });

  const s1 = new SoundFX();
  s1.volume = 0.42;
  s1.muted = true;
  assert.equal(s1.volume, 0.42);
  assert.equal(s1.muted, true);

  const s2 = new SoundFX();
  assert.equal(s2.volume, 0.42);
  assert.equal(s2.muted, true);
  s2.volume = 2;
  assert.equal(s2.volume, 1);
});

test('computeCompassMarkers reports centered North and relative castle/teammate offsets', () => {
  assert.ok(Math.abs(normalizeAngle(Math.PI * 3) - Math.PI) < 1e-9);
  const markers = computeCompassMarkers(
    { x: 0, z: 0 },
    0, // facing -Z (North)
    [
      { id: 'north-castle', label: '🏰', x: 0, z: -40, kind: 'castle' },
      { id: 'east-tm', label: '★HB', x: 20, z: 0, kind: 'teammate' }
    ]
  );
  const north = markers.find((m) => m.id === 'n');
  const castle = markers.find((m) => m.id === 'north-castle');
  const eastTm = markers.find((m) => m.id === 'east-tm');
  assert.ok(Math.abs(north.offset) < 1e-6 && north.visible);
  assert.ok(Math.abs(castle.offset) < 1e-6 && castle.distance === 40);
  assert.ok(eastTm.offset > 0.8 && eastTm.distance === 20);
});
