import assert from 'node:assert/strict';
import test from 'node:test';

import {
  canConfirmLanding,
  landingRisk,
  visibleTeammate,
} from '../scripts/teleportSafety.js';

function teammate(overrides = {}) {
  return {
    isActive: true,
    isDead: false,
    isCrouching: false,
    isInvisible: false,
    isLocatable: true,
    ...overrides,
  };
}

function landing(overrides = {}) {
  return {
    target: 'target-1',
    session: 'session-1',
    x: 10,
    y: 20,
    z: 30,
    round: 4,
    risk: { arena: true, ids: ['fuse-b', 'fuse-a'] },
    at: 1000,
    ...overrides,
  };
}

test('only visible active teammates can be located', () => {
  assert.equal(visibleTeammate(teammate()), true);
  assert.equal(visibleTeammate(teammate({ isLocatable: undefined })), true);
  assert.equal(visibleTeammate(null), false);
  assert.equal(visibleTeammate(undefined), false);
  assert.equal(visibleTeammate(teammate({ isActive: false })), false);
  assert.equal(visibleTeammate(teammate({ isActive: undefined })), false);
  assert.equal(visibleTeammate(teammate({ isDead: true })), false);
  assert.equal(visibleTeammate(teammate({ isCrouching: true })), false);
  assert.equal(visibleTeammate(teammate({ isInvisible: true })), false);
  assert.equal(visibleTeammate(teammate({ isLocatable: false })), false);
});

test('includes only fuse centers strictly closer than four blocks', () => {
  const center = { x: 10, y: 20, z: 30 };
  const risk = landingRisk(center, false, [
    { id: 'inside', x: 13.99, y: 20, z: 30 },
    { id: 'boundary', x: 14, y: 20, z: 30 },
    { id: 'other-axis-boundary', x: 10, y: 20, z: 34 },
  ]);

  assert.deepEqual(risk, { arena: false, ids: ['inside'] });
});

test('combines arena risk with sorted, unique fuse ids', () => {
  const center = { x: 0, y: 0, z: 0 };
  const risk = landingRisk(center, 1, [
    { id: 2, x: 0, y: 0, z: 0 },
    { id: '10', x: 1, y: 0, z: 0 },
    { id: 2, x: -2, y: 0, z: 0 },
    { id: '3', x: 3.99, y: 0, z: 0 },
  ]);

  assert.deepEqual(risk, {
    arena: true,
    ids: ['10', '2', '3'],
  });
});

test('confirms the same landing while risk shrinks or stays unchanged', () => {
  const before = landing();

  assert.equal(
    canConfirmLanding(
      before,
      landing({
        at: 9000,
        risk: { arena: true, ids: ['fuse-b', 'fuse-a'] },
      }),
      1000,
    ),
    true,
    'zero elapsed time is allowed',
  );
  assert.equal(
    canConfirmLanding(
      before,
      landing({ risk: { arena: false, ids: ['fuse-a'] } }),
      8999,
    ),
    true,
    'risk may shrink up to one millisecond before expiry',
  );
  assert.equal(
    canConfirmLanding(
      before,
      landing({ risk: { arena: true, ids: ['fuse-a'] } }),
      5000,
    ),
    true,
  );
});

test('rejects a confirmation valid for eight seconds or a negative elapsed time', () => {
  const before = landing();

  assert.equal(
    canConfirmLanding(before, landing(), 9000),
    false,
    'an eight-second-old confirmation is expired',
  );
  assert.equal(canConfirmLanding(before, landing(), 999), false);
});

test('rejects changed target, session, position, or round', () => {
  const before = landing();

  assert.equal(
    canConfirmLanding(before, landing({ target: 'target-2' }), 1001),
    false,
  );
  assert.equal(
    canConfirmLanding(before, landing({ session: 'session-2' }), 1001),
    false,
  );
  assert.equal(
    canConfirmLanding(before, landing({ target: '' }), 1001),
    false,
  );
  assert.equal(
    canConfirmLanding(before, landing({ session: '' }), 1001),
    false,
  );
  assert.equal(
    canConfirmLanding(before, landing({ x: 10.01 }), 1001),
    false,
  );
  assert.equal(
    canConfirmLanding(before, landing({ y: 20.01 }), 1001),
    false,
  );
  assert.equal(
    canConfirmLanding(before, landing({ z: 30.01 }), 1001),
    false,
  );
  assert.equal(
    canConfirmLanding(before, landing({ round: 5 }), 1001),
    false,
  );
});

test('rejects added, replaced, or newly enclosed risk', () => {
  const before = landing({
    risk: { arena: false, ids: ['fuse-a', 'fuse-b'] },
  });

  assert.equal(
    canConfirmLanding(
      before,
      landing({ risk: { arena: false, ids: ['fuse-a', 'fuse-b', 'fuse-c'] } }),
      1001,
    ),
    false,
  );
  assert.equal(
    canConfirmLanding(
      before,
      landing({ risk: { arena: false, ids: ['fuse-a', 'fuse-c'] } }),
      1001,
    ),
    false,
  );
  assert.equal(
    canConfirmLanding(
      before,
      landing({ risk: { arena: true, ids: ['fuse-a'] } }),
      1001,
    ),
    false,
    'entering the arena is a new risk',
  );
});
