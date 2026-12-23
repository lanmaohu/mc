import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { after, before, test } from 'node:test';
import { Scene, Texture, TextureLoader, Vector3 } from 'three';
import { createServer as createViteServer } from 'vite';
import { CROUCH_SPEED_MULTIPLIER, crouchGapStep, inspectCrouchGap } from '../scripts/crouchRules.js';

const footY = 5.5;
const height = 1.75;
let vite;
let Physics;
let RemotePlayer;
const originalDocument = globalThis.document;

before(async () => {
  vite = await createViteServer({
    configFile: false,
    server: { middlewareMode: true, hmr: { server: new EventEmitter() }, watch: null }
  });
  const load = TextureLoader.prototype.load;
  TextureLoader.prototype.load = () => new Texture();
  try {
    ({ Physics } = await vite.ssrLoadModule('/scripts/physics.js'));
    ({ RemotePlayer } = await vite.ssrLoadModule('/scripts/multiplayer/remotePlayer.js'));
  } finally {
    TextureLoader.prototype.load = load;
  }
  globalThis.document = {
    createElement: () => ({ getContext: () => ({
      clearRect() {}, fillRect() {}, strokeRect() {}, fillText() {}
    }) })
  };
});

after(async () => {
  if (originalDocument === undefined) delete globalThis.document;
  else globalThis.document = originalDocument;
  await vite?.close();
});

function setup({ width = 1, depth = 1, obstructFarBank = false, outrun = false } = {}) {
  const blockIds = new Map();
  const world = {
    getBlock(x, y, z) {
      const floor = x >= 1 && x <= width ? 5 - depth : 5;
      return { id: blockIds.get(`${x},${y},${z}`) ?? (y <= floor && (!outrun || x <= width) ? 3 : 0) };
    }
  };
  if (obstructFarBank) blockIds.set(`${width + 1},7,0`, 3);
  const physics = new Physics(new Scene());
  // Use the collision controller with a tighter test cylinder so ordinary floor contact cannot span the gap on its own.
  const player = {
    position: new Vector3(0, footY + height, 0),
    height,
    radius: 0.32,
    onGround: true,
    isCrouching: true,
    isActive: true,
    velocity: new Vector3(),
    knockbackVelocity: new Vector3(),
    input: new Vector3(5, 0, 0),
    get worldVelocity() { return this.velocity.clone(); },
    applyWorldDeltaVelocity(delta) { this.velocity.add(delta); },
    applyInputs(dt) {
      const speed = this.isCrouching ? CROUCH_SPEED_MULTIPLIER : 1;
      this.velocity.x = this.input.x * speed;
      this.velocity.z = this.input.z * speed;
      this.position.addScaledVector(this.velocity, dt);
    }
  };
  return { player, blockIds, step: (count = 1) => {
    for (let i = 0; i < count; i++) physics.update(physics.stepSize, player, world);
  }};
}

test('the aligned gap classifier accepts cardinal motion and one level of depth', () => {
  const from = { x: 0, z: -4.49 };
  const next = { x: 0, z: -4.51 };
  const crossing = crouchGapStep(from, next, null);
  assert.deepEqual(crossing, { axis: 'z', direction: -1, start: -4, lane: 0 });
  const top = (x, y, z) => {
    assert.equal(x, 0);
    return y <= (z === -5 ? 4 : 5) ? y + .5 : null;
  };
  assert.equal(inspectCrouchGap(crossing, top, footY), footY);
  assert.equal(inspectCrouchGap(crossing, (x, y, z) => (z === -5 ? null : top(x, y, z)), footY), null);
  assert.equal(crouchGapStep(from, { x: .02, z: next.z }, null), null);
  assert.equal(crouchGapStep(next, next, crossing), null);
  assert.equal(crouchGapStep(next, { x: 0, z: -5.504 }, crossing), null);
});

test('physics crosses a single shallow gap and lands at the original height', () => {
  const { player, step } = setup();
  for (let i = 0; i < 360; i++) {
    step();
    assert.ok(Math.abs(player.position.y - (footY + height)) < .004);
  }
  assert.ok(player.position.x > 2);
  assert.ok(player.onGround);
  assert.ok(Math.abs(player.velocity.y) < .01);
});

test('wide, deep, obstructed, and unsupported approaches retain gravity or collision', () => {
  for (const parameters of [{ width: 2 }, { depth: 2 }, { obstructFarBank: true }, { outrun: true }]) {
    const { player, step } = setup(parameters);
    step(172);
    assert.ok(player.position.y <= footY + height - .08, JSON.stringify(parameters));
  }
});

test('release, stopping, a hit and an edited bank cancel the active support', () => {
  for (const interrupt of [
    ({ player }) => { player.isCrouching = false; player.input.set(0, 0, 0); },
    ({ player }) => { player.input.set(0, 0, 0); },
    ({ player }) => { player.knockbackVelocity.x = 0.55; },
    ({ blockIds }) => { blockIds.set('2,5,0', 0); }
  ]) {
    const simulation = setup();
    simulation.step(161);
    assert.ok(simulation.player.position.x > .9 && simulation.player.position.x < 1);
    assert.ok(simulation.player.onGround);
    interrupt(simulation);
    simulation.step(36);
    assert.ok(simulation.player.position.y < footY + height - .08);
  }
});

test('invisibility conceals equipment and markers independently of crouch, including during swings', () => {
  const remote = new RemotePlayer({ id: 'guest', name: 'guest', x: 1, y: 7, z: 0, isInvisible: true });
  try {
    assert.equal(remote.visible, false);
    remote.applyNetworkState({ slot: 9, swingSeq: 1, isCrouching: false });
    remote.update(0.1);
    assert.equal(remote.visible, false);
    remote.applyNetworkState({ isInvisible: false, isCrouching: true });
    assert.equal(remote.visible, false);
    remote.applyNetworkState({ isCrouching: false });
    assert.equal(remote.visible, true);
  } finally {
    remote.dispose();
  }
});

test('crouched remote poses hide body, nameplate and beacon through the group but still interpolate', () => {
  const remote = new RemotePlayer({
    id: 'guest', name: 'guest', x: 0, y: 7.25, z: 0, isCrouching: true
  });
  try {
    assert.equal(remote.visible, false);
    assert.equal(remote.isCrouching, true);
    assert.ok(remote.children.some(child => child.type === 'Sprite'));
    assert.ok(remote.bodyGroup.children.length > 0);
    remote.applyNetworkState({ x: 4, y: 7.25, z: 0, isCrouching: true });
    remote.update(1);
    assert.ok(remote.targetPosition.x >= 3.99);
    assert.equal(remote.visible, false);
    remote.applyNetworkState({ x: 4, y: 7.25, z: 0, isCrouching: false });
    assert.equal(remote.visible, true);
    remote.applyNetworkState({ isCrouching: true });
    remote.applyNetworkState({ isCrouching: true, isDead: true });
    assert.equal(remote.visible, true);
    assert.equal(remote.bodyGroup.visible, false);
    remote.applyNetworkState({ isDead: false });
    assert.equal(remote.visible, true);
    assert.equal(remote.bodyGroup.visible, true);
  } finally {
    remote.dispose();
  }
});
