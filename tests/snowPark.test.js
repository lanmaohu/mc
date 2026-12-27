import test from 'node:test';
import assert from 'node:assert/strict';
import { naturalBlockId } from '../scripts/server/combatTerrain.js';
import { createTerrainParams, VoxelTerrain } from '../scripts/voxelTerrain.js';
import { CASTLE_SPAWN } from '../scripts/castleBuilder.js';
import {
  SPAWN_GATE, SPAWN_EXIT, PARK_GATE, PARK_EXIT, findSnowLanding, nearSnowGate
} from '../scripts/snow/portal.js';
import { RIDES, startRide, advanceRide } from '../scripts/snow/rides.js';
import {
  PARK, GATES, BOOSTS, SLED_WIDTH, SKI_LEFT, SKI_RIGHT, ICE, POWDER,
  FINISH, START, inPark, sledCenter, protectedSnowCell
} from '../scripts/snow/layout.js';

const block = (x, y, z) => naturalBlockId(x + PARK.x, y, z + PARK.z);

const portalWorld = (getTerrainBlockId = naturalBlockId) => ({
  chunkSize: { height: 32 }, params: createTerrainParams(), getTerrainBlockId
});

test('both snow portals are in reach on arrival, on a solid floor with headroom', () => {
  const world = portalWorld();
  for (const [gate, exit] of [[SPAWN_GATE, SPAWN_EXIT], [PARK_GATE, PARK_EXIT]]) {
    assert.deepEqual(findSnowLanding(world, gate, 2), gate);
    assert.deepEqual(findSnowLanding(world, exit), exit);
    const player = { position: { ...exit, y: exit.y + 1.75 }, height: 1.75 };
    assert.ok(nearSnowGate(player, gate));
    assert.ok(!nearSnowGate(player, null));
    assert.ok(naturalBlockId(exit.x, Math.floor(exit.y), exit.z));
    for (const dy of [1, 2]) assert.equal(naturalBlockId(exit.x, Math.floor(exit.y) + dy, exit.z), 0);
    player.position.y -= 6;
    assert.ok(!nearSnowGate(player, gate));
    player.position.y += 6;
    player.position.x += 18;
    assert.ok(!nearSnowGate(player, gate));
  }
  assert.ok(inPark(PARK_EXIT.x, PARK_EXIT.z));
  assert.ok(protectedSnowCell(PARK_GATE.x, 7, PARK_GATE.z));
  assert.deepEqual({ x: SPAWN_EXIT.x, z: SPAWN_EXIT.z }, CASTLE_SPAWN);
});

test('snow return respects saved builds, falls back beside hazards and refuses blocked landings', () => {
  const { x, z } = SPAWN_EXIT;
  for (const column of [
    y => y <= 8 ? 3 : 0, // deep excavation
    y => y === 16 ? 19 : y <= 15 ? 1 : 0, // TNT
    y => y === 15 ? 13 : 0, // cactus
    y => y <= 30 ? 3 : 0, // no headroom
    () => null // unknown column
  ]) {
    const world = portalWorld((bx, by, bz) => bx === x && bz === z ? column(by) : naturalBlockId(bx, by, bz));
    const spot = findSnowLanding(world, SPAWN_EXIT);
    assert.ok(spot);
    assert.equal(Math.hypot(spot.x - x, spot.z - z), 1);
    assert.equal(spot.y, 15.5);
  }
  assert.equal(findSnowLanding(portalWorld(() => 3), SPAWN_EXIT), null);
  assert.equal(findSnowLanding(portalWorld(() => 0), SPAWN_EXIT), null);
  const carpet = portalWorld((x, y, z) => y === 16 ? 33 : naturalBlockId(x, y, z));
  assert.equal(findSnowLanding(carpet, SPAWN_EXIT).y, 15.7);
});

test('walkable northern bridge, frozen lake and castle share the existing world', () => {
  const distance = CASTLE_SPAWN.z - (PARK.z + 70);
  assert.ok(distance >= 175 && distance <= 250);
  assert.equal(inPark(CASTLE_SPAWN.x, CASTLE_SPAWN.z), false);
  assert.equal(block(0, 7, 51), ICE);
  assert.equal(block(0, 7, 69), POWDER);
  assert.ok(block(0, 21, 1));
  assert.equal(block(0, 9, 9), 0);
  assert.ok(protectedSnowCell(PARK.x, 7, PARK.z + 51));
  assert.ok(!protectedSnowCell(PARK.x, 6, PARK.z + 51));
  let last = 4;
  for (let z = 90; z >= 52; z--) {
    let ground = 10;
    while (!block(0, ground, z) && ground > 0) ground--;
    assert.ok(Math.abs(last - ground) <= 1, 'unwalkable change at ' + z);
    assert.equal(block(0, ground + 1, z), 0);
    assert.equal(block(0, ground + 2, z), 0);
    last = ground;
  }
});

test('chunk regeneration is deterministic, matching the server and leaving spawn unmodified', () => {
  const params = createTerrainParams();
  const size = { width: 32, height: 32 };
  const region = { x: 32, y: 0, z: -224 };
  const a = new VoxelTerrain(size, params, region).generate();
  const b = new VoxelTerrain(size, params, region).generate();
  for (let x = 0; x < size.width; x++) {
    for (let z = 0; z < size.width; z++) {
      for (let y = 0; y < size.height; y++) {
        assert.equal(a[x][y][z].id, b[x][y][z].id);
        assert.equal(a[x][y][z].id, naturalBlockId(x + region.x, y, z + region.z));
      }
    }
  }
  const spawn = new VoxelTerrain(size, params, { ...CASTLE_SPAWN, y: 0 }).generate();
  assert.equal(spawn.flat(2).some(cell => cell.id >= ICE && cell.id <= POWDER), false);
});

test('all eight runs finish smoothly with clear headroom even at 10 fps', () => {
  for (const id of Object.keys(RIDES)) {
    const r = startRide(id);
    let maxAir = 0;
    for (let i = 0; i < 300 && !r.finished; i++) {
      const p = r.progress;
      advanceRide(r, {}, 0.1);
      assert.ok(r.progress >= p && r.progress <= 1);
      assert.ok(Number.isFinite(r.yaw) && Number.isFinite(r.pitch));
      assert.ok(inPark(r.x + PARK.x, r.z + PARK.z));
      for (const dy of [0.3, 1.3]) {
        assert.equal(block(Math.round(r.x), Math.round(r.y + dy), Math.round(r.z)), 0,
          id + ' hit a block at ' + r.z);
      }
      maxAir = Math.max(maxAir, r.air);
    }
    assert.ok(r.finished && r.speed === 0 && r.progress === 1, id);
    assert.ok(r.bestSpeed > 10 && r.z < 65);
    if (id === 'red' || id === 'jump') assert.ok(maxAir > 2, id);
    const fast = startRide(id);
    while (!fast.finished && fast.time < 30) advanceRide(fast, {}, 1 / 60);
    assert.ok(Math.abs(fast.time - r.time) < 0.02, id);
  }
});

test('the spiral clears other lanes where they cross and its own lower loop', () => {
  const spiral = RIDES.gold.path.getSpacedPoints(400);
  for (const { path } of Object.values(RIDES).filter(ride => ride.path)) {
    const other = path.getSpacedPoints(400);
    spiral.forEach((p, i) => {
      other.forEach((q, j) => {
        if (path === RIDES.gold.path && Math.abs(i - j) < 20) return;
        if (Math.hypot(p.x - q.x, p.z - q.z) < 2.8) assert.ok(Math.abs(p.y - q.y) > 3.2);
      });
    });
  }
});

test('skiing supports pushing, carving, stopping, a single jump per press and landing', () => {
  const ski = startRide('bunny');
  const idle = startRide('bunny');
  advanceRide(ski, { push: 1 }, 1.5);
  advanceRide(idle, {}, 1.5);
  assert.ok(ski.speed > idle.speed);
  advanceRide(ski, { turn: 1 }, 0.35);
  assert.ok(ski.x < idle.x && ski.lean > 0);
  advanceRide(ski, { jump: true }, 0.28);
  assert.ok(ski.air > 0.8);
  advanceRide(ski, { jump: true }, 1.2);
  assert.equal(ski.air, 0);
  advanceRide(ski, { push: -1 }, 1.6);
  assert.equal(ski.speed, 0);
  assert.ok(ski.x >= SKI_LEFT && ski.x <= SKI_RIGHT);
  advanceRide(ski, {}, 1);
  assert.ok(ski.speed > 0);
});

test('skis can pass a flag, miss it or hit a tree and lose speed', () => {
  const gate = GATES[0];
  const pass = startRide('slalom');
  Object.assign(pass, { x: gate.x, z: gate.z - 0.2, speed: 14 });
  const miss = { ...pass, x: gate.x + 4 };
  advanceRide(pass, {}, 0.1);
  advanceRide(miss, {}, 0.1);
  assert.equal(pass.count, 1);
  assert.equal(miss.count, 0);
  Object.assign(miss, { x: -39, z: -42.5 });
  advanceRide(miss, {}, 0.1);
  assert.ok(miss.speed < 8);
});

test('sled retains more lateral momentum in drift, boosts once, and stays inside both walls', () => {
  const drift = startRide('sled');
  drift.speed = 10;
  drift.lateral = 7;
  const grip = { ...drift };
  advanceRide(drift, { jump: true }, 0.2);
  advanceRide(grip, {}, 0.2);
  assert.ok(drift.lateral > grip.lateral && drift.x > grip.x);
  Object.assign(grip, { x: BOOSTS[0].x, z: BOOSTS[0].z - 0.1, lateral: 0 });
  const before = grip.speed;
  advanceRide(grip, {}, 0.2);
  assert.ok(grip.speed > before + 4 && grip.count === 1);
  for (const side of [-1, 1]) {
    const ride = startRide('sled');
    assert.equal(ride.z, START);
    for (let i = 0; i < 400 && !ride.finished; i++) {
      advanceRide(ride, { turn: side, push: 1 }, 0.1);
      assert.ok(Math.abs(ride.x - sledCenter(ride.z)) < SLED_WIDTH);
    }
    assert.ok(ride.finished && ride.z > FINISH);
  }
});
