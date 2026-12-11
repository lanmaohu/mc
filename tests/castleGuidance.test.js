import assert from 'node:assert/strict';
import test from 'node:test';
import { CastleGuidance } from '../scripts/castleGuidance.js';

const castle = { generated: true, x: 100, z: 200, baseY: 20 };
const near = { castle, position: { x: 100, y: 99, z: 200 }, profileKey: 'HYF', now: 0 };

test('castle follows the same live stages for owner and teammate', () => {
  const host = new CastleGuidance();
  const guest = new CastleGuidance();
  const expectPhases = (state, phases) => {
    assert.deepEqual([
      host.update({ ...near, castle: state }).phase,
      guest.update({ ...near, castle: state, profileKey: 'HB' }).phase
    ], phases);
  };
  expectPhases(castle, ['king', 'king']);
  expectPhases({ ...castle, kingDead: true, keyDrop: { x: 100, y: 20, z: 200 } }, ['dropped', 'dropped']);
  expectPhases({ ...castle, kingDead: true, keyHolder: 'HYF' }, ['self', 'teammate']);
  const opened = { ...castle, kingDead: true, chestOpened: true };
  expectPhases(opened, ['opened', 'opened']);
  assert.equal(host.update({ ...near, castle: opened, now: 4999 }).phase, 'opened');
  assert.equal(host.update({ ...near, castle: opened, now: 5000 }), null);
  assert.equal(host.update({ ...near, castle: opened, now: 7000 }), null);
});

test('castle uses 8/10 block hysteresis while only the key holder can read the state far away', () => {
  const guidance = new CastleGuidance();
  const at = (distance, snapshot = castle) => guidance.update({
    ...near, castle: snapshot, position: { x: 100 + distance, z: 200 }
  });
  assert.equal(at(9), null);
  assert.equal(at(8).phase, 'king');
  assert.equal(at(10).phase, 'king');
  assert.equal(at(11), null);
  assert.equal(at(9), null);
  assert.equal(at(40, { ...castle, kingDead: true, keyHolder: 'HYF' }).phase, 'self');
  assert.equal(at(9, { ...castle, kingDead: true, keyHolder: 'HB' }), null);
  assert.equal(at(8, { ...castle, kingDead: true, keyHolder: 'HB' }).phase, 'teammate');
});

test('joining or reconnecting restores current stages without replaying completed openings', () => {
  const guidance = new CastleGuidance();
  const dropped = { ...castle, kingDead: true, keyDrop: { x: 100, y: 20, z: 200 } };
  const held = { ...castle, kingDead: true, keyHolder: 'HB' };
  const opened = { ...castle, kingDead: true, chestOpened: true };
  for (const [snapshot, phase] of [[castle, 'king'], [dropped, 'dropped'], [held, 'teammate']]) {
    guidance.reset();
    assert.equal(guidance.update({ ...near, ready: false }), null);
    assert.equal(guidance.update({ ...near, castle: snapshot }).phase, phase);
  }
  assert.equal(guidance.update({ ...near, castle: opened }).phase, 'opened');
  assert.equal(guidance.update({ ...near, castle: opened, ready: false }), null);
  assert.equal(guidance.update({ ...near, castle: opened, now: 1000 }), null);
  assert.equal(new CastleGuidance().update({ ...near, castle: opened }), null);
});

test('players outside the castle do not see a stale opening when they arrive later', () => {
  const guidance = new CastleGuidance();
  guidance.update(near);
  const opened = { ...castle, kingDead: true, chestOpened: true };
  assert.equal(guidance.update({ ...near, castle: opened, position: { x: 120, z: 200 } }), null);
  assert.equal(guidance.update({ ...near, castle: opened, now: 100 }), null);
});
