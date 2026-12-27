import assert from 'node:assert/strict';
import test from 'node:test';
import { Group, PerspectiveCamera, Vector3 } from 'three';
import { returnToSpawn } from '../scripts/spawnReturn.js';
import { SPAWN_EXIT, SPAWN_GATE } from '../scripts/snow/portal.js';
import { landingRisk } from '../scripts/teleportSafety.js';
import { TntController } from '../scripts/tntController.js';
import { igniteTntState, readTntState } from '../scripts/tntState.js';

const floor = (x, y, z) => y <= 15 ? 1 : 0;
function game(read = floor) {
  const calls = [];
  const chunk = Object.assign(new Group(), {
    loaded: false, generate() { this.loaded = true; calls.push('load'); }
  });
  const world = Object.assign(new Group(), {
    getTerrainBlockId: read, chunkSize: { height: 32 }, params: { terrain: { waterOffset: 5 } },
    worldToChunkCoords: (x, y, z) => ({ chunk: { x: Math.floor(x / 32), z: Math.floor(z / 32) } }),
    update(p) { calls.push(['world', p.position.toArray()]); },
    getChunk(x, z) {
      calls.push(['chunk', x, z]);
      chunk.position.set(x * 32, 0, z * 32);
      return chunk;
    },
  });
  world.add(chunk);
  const camera = new PerspectiveCamera();
  camera.position.set(-122, 5.25, -137);
  camera.updateMatrixWorld();
  const player = {
    world, isActive: true, health: 41, height: 1.75, onLadder: true, onGround: false,
    camera, position: camera.position, velocity: new Vector3(1, -4, 2),
    knockbackVelocity: new Vector3(-4, 1, 0), selectedCoords: {}, hitCell: {},
    inventory: { stone: 18 }, activeSlot: 6, armor: { legs: 'ironLeggings' },
    onBedRespawn() { assert.fail('must not use or move the bed'); },
    clearHeldInputs() { calls.push('stop'); },
    lookAtPosition(x, y, z) { calls.push(['look', x, y, z]); },
    startPlaying() { this.isActive = true; calls.push('resume'); },
    hud: { showToast: text => calls.push(text) },
    sound: { playUiClick() {} }
  };
  const saveManager = { profileHydrated: true };
  const mpClient = {
    connected: false, hasSharedWorld: false,
    canUseOfflineTnt() { return !this.connected; },
    flushPendingBlockEdits() { calls.push('flush'); },
    syncPlayerState() { if (this.connected) calls.push(['sync', chunk.loaded, player.position.toArray()]); }
  };
  mpClient.tntController = new TntController({ world, player, mpClient, saveManager, toolEffects: {} });
  return { player, mpClient, saveManager, calls, touchControls: { cancelInput: () => calls.push('touch') },
    snowPark: { exit: () => calls.push('exit') } };
}

test('returning from a far chunk stops motion and preserves the player, including the bound bed', () => {
  const g = game(), p = g.player;
  p.lineBuild = { enabled: true, cancel() { this.enabled = false; } };
  p.teamView = { inRound: () => false, aim: true, finish(send) { this.aim = send; } };
  assert.equal(returnToSpawn(g), '');
  assert.deepEqual(p.position.toArray(), [SPAWN_EXIT.x, 17.25, SPAWN_EXIT.z]);
  assert.deepEqual(g.calls, ['touch', 'stop', ['look', SPAWN_GATE.x, 17.25, SPAWN_GATE.z],
    ['world', [32, 17.25, 32]], ['chunk', 1, 1], 'load', '已回到出生点']);
  // Inspect the matrices directly, before any rendering or lazy updates.
  assert.deepEqual(new Vector3().setFromMatrixPosition(p.camera.matrixWorld), p.position);
  assert.deepEqual(new Vector3().setFromMatrixPosition(p.world.children[0].matrixWorld).toArray(), [32, 0, 32]);
  assert.equal(p.velocity.length() + p.knockbackVelocity.length(), 0);
  assert.ok(p.onGround && !p.onLadder && !p.lineBuild.enabled && !p.teamView.aim);
  assert.equal(p.selectedCoords, null);
  assert.equal(p.hitCell, null);
  assert.equal(p.health, 41);
  assert.equal(p.activeSlot, 6);
  assert.deepEqual(p.inventory, { stone: 18 });
  assert.deepEqual(p.armor, { legs: 'ironLeggings' });
});

test('an excavated or hazardous spawn uses safe nearby ground, including across a chunk boundary', () => {
  for (const edit of [() => 0, y => y === 16 ? 19 : floor(32, y, 32), () => 3]) {
    const g = game((x, y, z) => x === 32 && z === 32 ? edit(y) : floor(x, y, z));
    assert.equal(returnToSpawn(g), '');
    assert.deepEqual(g.player.position.toArray(), [31, 17.25, 32]);
    assert.deepEqual(g.calls.find(v => v[0] === 'chunk'), ['chunk', 0, 1]);
    assert.match(g.calls.at(-1), /附近/);
  }
});

test('the pause menu only resumes on success, and no safe ground means no movement or input reset', () => {
  const g = game(() => null);
  g.player.isActive = false;
  assert.match(returnToSpawn(g), /进入游戏/);
  assert.match(returnToSpawn(g, true), /没有安全落点/);
  assert.equal(g.player.isActive, false);
  assert.deepEqual(g.player.position.toArray(), [-122, 5.25, -137]);
  assert.deepEqual(g.calls, []);
  g.player.world.getTerrainBlockId = floor;
  assert.equal(returnToSpawn(g, true), '');
  assert.equal(g.player.isActive, true);
  assert.equal(g.calls[0], 'resume');
});

test('lit TNT is avoided offline and in shared worlds, and peers receive the final safe position', () => {
  for (const online of [false, true]) {
    const g = game(), mp = g.mpClient;
    mp.connected = mp.hasSharedWorld = online;
    const tnt = igniteTntState(readTntState(), 'test:1', {x: 32, y: 16, z: 32}, 'A', Date.now());
    if (online) mp.tntController.receiveSnapshot(tnt);
    else g.player.world.offlineTnt = tnt;
    assert.equal(returnToSpawn(g), '');
    const {x, y, z} = g.player.position;
    assert.ok(Math.hypot(x - 32, z - 32) >= 4);
    assert.deepEqual(landingRisk({x, y: y - .875, z}, false, tnt.fuses).ids, []);
    if (online) {
      assert.equal(g.calls[0], 'flush');
      assert.deepEqual(g.calls.at(-2), ['sync', true, [x, y, z]]);
    }
  }
});

test('a return cannot bypass a restricted state or interrupt an unconfirmed operation', () => {
  for (const block of [
    g => g.player.isDead = true, g => g.player.bedRest = {},
    g => g.player.interactionModalOpen = true, g => g.player.snowRide = 'sled',
    g => g.player.teamView = { inRound: () => true }, g => g.player.lineBuild = { pending: true },
    g => g.mpClient.arcade = { active: true }, g => g.mpClient.meeting = { pending: {} },
    g => g.mpClient.hasSharedWorld = true, g => g.mpClient.accountGame = { transferring: true },
    g => g.saveManager.profileHydrated = false
  ]) {
    const g = game();
    block(g);
    assert.ok(returnToSpawn(g, true));
    assert.deepEqual(g.calls, []);
  }
  const g = game();
  g.player.snowRide = 'ski';
  g.snowPark.ride = { finished: true };
  assert.equal(returnToSpawn(g), '');
  assert.equal(g.calls[0], 'exit');
});
