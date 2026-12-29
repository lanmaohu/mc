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
const canvasDrawings = new WeakMap();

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
    createElement: () => {
      const drawing = { rects: [], texts: [] };
      const context = {
        clearRect() {},
        fillRect(...rect) { drawing.rects.push(rect); },
        strokeRect() {},
        fillText(text) { drawing.texts.push(text); }
      };
      const canvas = { getContext: () => context };
      canvasDrawings.set(canvas, drawing);
      return canvas;
    }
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

function visibleObjects(root) {
  const objects = new Set();
  root.traverseVisible(object => objects.add(object));
  return objects;
}

function remoteParts(remote) {
  const armor = [];
  remote.bodyGroup.traverse(object => {
    if (object.name.startsWith('armor-')) armor.push(object);
  });
  const weapon = remote.handMount.children[0] ?? null;
  return {
    body: remote.bodyGroup,
    armor,
    weapon,
    nameplate: remote.children.find(child => child.isSprite) ?? null,
    beacon: remote.children.find(child => child.isMesh) ?? null
  };
}

function assertRemoteVisibility(remote, expected) {
  const { body, armor, weapon, nameplate, beacon } = remoteParts(remote);
  const visible = visibleObjects(remote);
  assert.equal(remote.isLocatable, expected.nameplate, 'HUD and teleport eligibility');

  assert.ok(body, 'the simulated remote should have a body group');
  assert.ok(armor.length > 0, 'the simulated remote should be wearing armor');
  assert.ok(weapon, 'the simulated remote should be holding equipment');
  assert.ok(nameplate, 'the simulated remote should have a nameplate Sprite');
  assert.ok(beacon, 'the simulated remote should have a beacon mesh');

  assert.equal(visible.has(body), expected.model || expected.armor || expected.weapon, 'body group through parent visibility');
  for (const piece of armor) {
    assert.equal(visible.has(piece), expected.armor, `${piece.name} through parent visibility`);
  }
  assert.equal(visible.has(weapon), expected.weapon, 'held equipment through parent visibility');
  assert.equal(visible.has(nameplate), expected.nameplate, 'nameplate through parent visibility');
  assert.equal(visible.has(beacon), expected.beacon, 'beacon through parent visibility');

  const modelMeshes = [];
  const heldMeshes = new Set();
  weapon.traverse(object => heldMeshes.add(object));
  body.traverse(object => {
    if (object.isMesh && !object.name.startsWith('armor-') && !heldMeshes.has(object)) {
      modelMeshes.push(object);
    }
  });
  if (expected.model) {
    assert.ok(modelMeshes.some(mesh => visible.has(mesh)), 'at least one character mesh remains visible with the model');
  } else {
    assert.equal(modelMeshes.some(mesh => visible.has(mesh)), false, 'no character mesh leaks through hidden parents');
  }
}

function assertNameAndHealthDrawing(remote, displayName) {
  const nameplate = remoteParts(remote).nameplate;
  const drawing = canvasDrawings.get(nameplate.material.map.image);
  assert.ok(drawing, 'the nameplate Sprite should use a drawn canvas');
  assert.ok(drawing.texts.some(text => text.includes(displayName)), 'the canvas should draw the player name');
  assert.ok(drawing.rects.length >= 3, 'the canvas should draw the health bar');
}

const standing = { model: true, armor: true, weapon: true, nameplate: true, beacon: true };
const crouched = { ...standing, nameplate: false, beacon: false };
const hidden = { model: false, armor: true, weapon: false, nameplate: false, beacon: false };
const fullArmor = {
  head: 'diamond',
  chest: 'diamond',
  legs: 'iron',
  feet: 'diamond'
};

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

test('remote crouching keeps the model and equipment visible while hiding only the nameplate and beacon', () => {
  const remote = new RemotePlayer({
    id: 'guest', name: 'guest', x: 0, y: 7.25, z: 0,
    armorAppearance: fullArmor, slot: 9
  });
  const far = new Vector3(20, 5.5, 0);
  try {
    remote.update(0.1, far);
    assertRemoteVisibility(remote, standing);
    assertNameAndHealthDrawing(remote, 'guest');
    remote.applyNetworkState({guardian:true});
    remote.update(0.1,far);
    assertNameAndHealthDrawing(remote, '南门守护者');
    const {nameplate}=remoteParts(remote);
    nameplate.visible=false;
    assert.equal(visibleObjects(remote).has(nameplate),false);
    assert.equal(remote.children.filter(child=>child.isSprite && child.visible).length,0);
    nameplate.visible=true;
    assert.equal(visibleObjects(remote).has(nameplate),true);
    assertNameAndHealthDrawing(remote,'南门守护者');
    remote.applyNetworkState({isInvisible:true});
    assertRemoteVisibility(remote,hidden);
    remote.applyNetworkState({isInvisible:false});
    remote.update(0.1,far);
    assertRemoteVisibility(remote,standing);

    remote.update(0.1, new Vector3(5, 5.5, 0));
    assertRemoteVisibility(remote, { ...standing, beacon: false });
    remote.update(0.1, far);
    assertRemoteVisibility(remote, standing);

    remote.applyNetworkState({ isCrouching: true });
    assertRemoteVisibility(remote, crouched);
    remote.applyNetworkState({ x: 4, y: 7.25, z: 0 });
    remote.update(0.1, far);
    assert.ok(remote.position.x > 0 && remote.position.x < 4, 'still interpolating while crouched');
    assertRemoteVisibility(remote, crouched);

    remote.applyNetworkState({ isCrouching: false });
    remote.update(0.1, far);
    assertRemoteVisibility(remote, standing);
  } finally {
    remote.dispose();
  }
});

test('invisibility keeps armor and bow visible in both stances and resumes the latest pose when it ends', () => {
  const remote = new RemotePlayer({
    id: 'guest', name: 'guest', x: 0, y: 7.25, z: 0,
    armorAppearance: fullArmor, slot: 9
  });
  const far = new Vector3(20, 5.5, 0);
  try {
    remote.applyNetworkState({ isInvisible: true, isCrouching: false });
    remote.update(0.1, far);
    assertRemoteVisibility(remote, hidden);

    remote.applyNetworkState({ isCrouching: true });
    remote.update(0.1, far);
    assertRemoteVisibility(remote, hidden);

    remote.applyNetworkState({ slot: 10, swingSeq: 1, armorAppearance: { ...fullArmor, chest: 'iron' } });
    remote.update(0.1, far);
    assertRemoteVisibility(remote, { ...hidden, weapon: true });
    remote.applyNetworkState({ isInvisible: false });
    remote.update(0.1, far);
    assertRemoteVisibility(remote, crouched);

    remote.applyNetworkState({ isInvisible: true, isCrouching: true });
    remote.update(0.1, far);
    assertRemoteVisibility(remote, { ...hidden, weapon: true });
    remote.applyNetworkState({ isInvisible: false, isCrouching: false });
    remote.update(0.1, far);
    assertRemoteVisibility(remote, standing);
  } finally {
    remote.dispose();
  }
});

for (const role of ['steve', 'wukong', 'bajie', 'shaseng', 'tangseng']) {
  test(role + ' keeps armor and weapon visible on rapid crouch changes and resets on a fresh snapshot', () => {
    const pose = { id: 'guest', name: 'guest', role, slot: 9, x: 0, y: 7.25, z: 0 };
    const remote = new RemotePlayer(pose);
    try {
      for (const metal of ['iron', 'diamond']) {
        const armorAppearance = { head: metal, chest: metal, legs: metal, feet: metal };
        remote.applyNetworkState({ isCrouching: true, armorAppearance });
        assertRemoteVisibility(remote, crouched);
        remote.applyNetworkState({ isCrouching: false });
        assertRemoteVisibility(remote, standing);
        remote.applyNetworkState({ isCrouching: true, isInvisible: true });
        assertRemoteVisibility(remote, { ...hidden, weapon: role !== 'steve' });
        remote.applyNetworkState({ slot: 0 });
        assertRemoteVisibility(remote, hidden);
        remote.applyNetworkState({ slot: 1, heldItemKey: 'stone' });
        assertRemoteVisibility(remote, { ...hidden, weapon: true });
        remote.applyNetworkState({ slot: 3, heldItemKey: 'poisonPotion' });
        assertRemoteVisibility(remote, { ...hidden, weapon: true });
        remote.applyNetworkState({ armorAppearance: {}, slot: 0 });
        assert.equal([...visibleObjects(remote)].filter(obj => obj.isMesh || obj.isSprite).length, 0);
        remote.applyNetworkState({ ...pose, armorAppearance }, true);
        assertRemoteVisibility(remote, standing);
      }
    } finally {
      remote.dispose();
    }
  });
}

test('crouched swings and live equipment replacement retain effective model visibility', () => {
  const remote = new RemotePlayer({
    id: 'guest', name: 'guest', x: 0, y: 7.25, z: 0,
    armorAppearance: fullArmor, slot: 9, isCrouching: true
  });
  const far = new Vector3(20, 5.5, 0);
  try {
    remote.update(0.1, far);
    assertRemoteVisibility(remote, crouched);
    const originalWeapon = remoteParts(remote).weapon;
    const originalHelmet = remote.bodyGroup.getObjectByName('armor-helmet');
    const originalHelmetGeometry = originalHelmet.geometry;

    remote.applyNetworkState({ swingSeq: 1 });
    remote.update(0.1, far);
    assert.ok(Math.abs(remote.rightArmPivot.rotation.x + 0.25) > 0.2, 'the new swing should animate the arm');
    assertRemoteVisibility(remote, crouched);

    remote.applyNetworkState({
      armorAppearance: { head: 'iron', chest: 'diamond', legs: 'diamond', feet: 'iron' }
    });
    remote.update(0.05, far);
    const replacedHelmet = remote.bodyGroup.getObjectByName('armor-helmet');
    assert.notEqual(replacedHelmet.geometry, originalHelmetGeometry, 'the armor update should replace the helmet mesh data');
    assertRemoteVisibility(remote, crouched);

    remote.applyNetworkState({ slot: 1, heldItemKey: 'stone', swingSeq: 2 });
    remote.update(0.05, far);
    assert.notEqual(remoteParts(remote).weapon, originalWeapon, 'the held item should be replaced');
    assertRemoteVisibility(remote, crouched);

    remote.applyNetworkState({ slot: 9, heldItemKey: null, weaponTier: 1, swingSeq: 3 });
    remote.update(0.05, far);
    assertRemoteVisibility(remote, crouched);
  } finally {
    remote.dispose();
  }
});

test('death hides the body and equipment, keeps the death marker, and restores the latest pose', () => {
  const remote = new RemotePlayer({
    id: 'guest', name: 'guest', x: 0, y: 7.25, z: 0,
    armorAppearance: fullArmor, slot: 9, isCrouching: true
  });
  const far = new Vector3(20, 5.5, 0);
  try {
    remote.update(0.1, far);
    assertRemoteVisibility(remote, crouched);

    remote.applyNetworkState({ isDead: true, isCrouching: true });
    remote.update(0.1, far);
    assertRemoteVisibility(remote, {
      model: false, armor: false, weapon: false, nameplate: true, beacon: true
    });

    remote.applyNetworkState({ isDead: false, isCrouching: true });
    remote.update(0.1, far);
    assertRemoteVisibility(remote, crouched);

    remote.applyNetworkState({ isDead: false, isCrouching: false });
    remote.update(0.1, far);
    assertRemoteVisibility(remote, standing);
  } finally {
    remote.dispose();
  }
});

test('remote ski and seated poses preserve the player’s armor and restore held items on exit', () => {
  const remote = new RemotePlayer({
    id: 'skier', name: 'Skier', x: 32, y: 15, z: -200, slot: 9, armorAppearance: fullArmor
  });
  try {
    const weapon = remote.handMount.children[0];
    for (const snowRide of ['ski', 'sled', 'slide']) {
      remote.applyNetworkState({ snowRide, pitch: -0.3 });
      remote.update(0.05);
      assert.equal(remote.snowGear.name, snowRide);
      assert.equal(remote.handMount.visible, false);
      assert.ok(remote.bodyGroup.getObjectByName('armor-helmet'));
      assert.equal(remote.leftLegPivot.rotation.x < -1, snowRide !== 'ski');
      remote.applyNetworkState({ isInvisible: true });
      assert.ok(!visibleObjects(remote).has(remote.snowGear));
      remote.applyNetworkState({ isInvisible: false });
    }
    remote.applyNetworkState({ snowRide: 'sled', sledSeat: 'front', sledOffer: '12' });
    remote.update(0.05);
    assert.equal(remote.snowGear.name, 'tandem');
    assert.equal(remote.sledOffer, '12');
    remote.applyNetworkState({ snowRide: 'sled', sledSeat: 'rear' });
    remote.update(0.05);
    assert.equal(remote.snowGear, null);
    assert.equal(remote.sledOffer, null);
    assert.ok(remote.leftLegPivot.rotation.x < -1);
    remote.applyNetworkState({ snowRide: null });
    remote.update(0.05);
    assert.equal(remote.snowGear, null);
    assert.equal(remote.bodyGroup.rotation.x, 0);
    assert.equal(remote.bodyGroup.position.y, 0);
    assert.equal(remote.handMount.visible, true);
    assert.equal(remote.handMount.children[0], weapon);
  } finally {
    remote.dispose();
  }
});

test('changing role to Tang Seng replaces the held weapon without losing equipped armor', () => {
  const remote = new RemotePlayer({ id: 'guest', name: 'ST', role: 'shaseng', slot: 9,
    weaponTier: 2, armorAppearance: fullArmor, x: 0, y: 7.25, z: 0 });
  try {
    assert.equal(remoteParts(remote).weapon.name, '月牙铲');
    remote.applyNetworkState({ name: 'ST', role: 'tangseng' });
    assert.equal(remote.headGroup.name, 'tangseng');
    assert.equal(remoteParts(remote).weapon.name, '九环锡杖');
    assert.equal(remote.weaponTier, 2);
    assert.equal(remoteParts(remote).armor.filter(m => m.visible).length, 8);
    remote.applyNetworkState({ name: 'ST', role: 'shaseng' });
    assert.equal(remoteParts(remote).weapon.name, '月牙铲');
    assert.equal(remote.bodyGroup.getObjectByName('tangseng'), undefined);
  } finally {
    remote.dispose();
  }
});
