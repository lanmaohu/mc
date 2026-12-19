import assert from 'node:assert/strict';
import test from 'node:test';
import { Texture, TextureLoader } from 'three';

const loadTexture = TextureLoader.prototype.load;
TextureLoader.prototype.load = () => new Texture();
let blocks;
let createIndoorSpawnSearch;
let canSpawnInNightTerrain;
try {
  ({ blocks } = await import('../scripts/blocks.js'));
  ({ createIndoorSpawnSearch, canSpawnInNightTerrain } = await import('../scripts/mobs/indoorSpawn.js'));
} finally {
  TextureLoader.prototype.load = loadTexture;
}

const empty = () => blocks.empty.id;
const stone = () => blocks.stone.id;
const CENTER = { x: -6, y: 5.5, z: 0 };
const SMALL_MOB = { radius: 0.3, height: 1 };

function makeWorld({ height = 32, defaultValue = empty } = {}) {
  const values = new Map();
  const world = {
    chunkSize: { height },
    reads: 0,
    floorQueries: [],
    set(x, y, z, id) {
      values.set(`${x},${y},${z}`, id);
    },
    get(x, y, z) {
      return values.get(`${x},${y},${z}`);
    },
    getTerrainBlockId(x, y, z) {
      world.reads++;
      if (y === 5) world.floorQueries.push(`${x},${z}`);
      if (!Number.isSafeInteger(x) || !Number.isSafeInteger(y) || !Number.isSafeInteger(z)) return null;
      if (y < 0 || y >= height) return null;
      const key = `${x},${y},${z}`;
      if (values.has(key)) return values.get(key);
      return typeof defaultValue === 'function' ? defaultValue(x, y, z) : defaultValue;
    }
  };
  return world;
}

function fillBox(world, x1, x2, y1, y2, z1, z2, id) {
  for (let x = x1; x <= x2; x++) {
    for (let y = y1; y <= y2; y++) {
      for (let z = z1; z <= z2; z++) world.set(x, y, z, id);
    }
  }
}

function makeRoom(world, cx = 0, cz = 0, floorY = 5, halfWidth = 1, halfDepth = 1, innerHeight = 2) {
  const minX = cx - halfWidth;
  const maxX = cx + halfWidth;
  const minZ = cz - halfDepth;
  const maxZ = cz + halfDepth;
  const roofY = floorY + innerHeight + 1;

  fillBox(world, minX, maxX, floorY, floorY, minZ, maxZ, stone());
  fillBox(world, minX, maxX, roofY, roofY, minZ, maxZ, stone());
  fillBox(world, minX, minX, floorY + 1, roofY - 1, minZ, maxZ, stone());
  fillBox(world, maxX, maxX, floorY + 1, roofY - 1, minZ, maxZ, stone());
  fillBox(world, minX + 1, maxX - 1, floorY + 1, roofY - 1, minZ, minZ, stone());
  fillBox(world, minX + 1, maxX - 1, floorY + 1, roofY - 1, maxZ, maxZ, stone());
  fillBox(world, minX + 1, maxX - 1, floorY + 1, roofY - 1, minZ + 1, maxZ - 1, empty());
  return { minX, maxX, minZ, maxZ, floorY, roofY };
}

function offsetRandom(xOffset, zOffset = 0, feetOffset = 0) {
  const values = [
    (xOffset + 22 + 0.5) / 45,
    (zOffset + 22 + 0.5) / 45,
    (feetOffset + 8 + 0.5) / 17
  ];
  let index = 0;
  return () => values[Math.min(index++, values.length - 1)];
}

function horizontalLcg(seed = 1) {
  let state = seed >>> 0;
  let call = 0;
  return () => {
    if (call++ % 3 === 2) return 0.5;
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

function makeSearch(world, overrides = {}) {
  return createIndoorSpawnSearch({
    world,
    center: CENTER,
    ...SMALL_MOB,
    isCandidate: () => true,
    hasLivingMob: () => false,
    random: offsetRandom(6),
    ...overrides
  });
}

function runToEnd(task, maxReads = 8192, limit = 2000) {
  let result;
  for (let index = 0; index < limit; index++) {
    result = task.advance(maxReads);
    if (result.status !== 'pending') return result;
  }
  assert.fail(`search remained pending after ${limit} advances`);
}

test('sealed houses, caves and rooms crossing chunk boundaries are accepted with reusable results', () => {
  const setup = makeWorld();
  makeRoom(setup, 0, 0);
  const house = runToEnd(makeSearch(setup));
  assert.equal(house.status, 'found');
  assert.deepEqual(house.position, { x: 0, y: 5.5, z: 0 });
  assert.equal(house.containsCell(0, 6, 0), true);
  assert.equal(house.containsCell(0, 5, 0), false);
  assert.equal(house.containsCell(0.5, 6, 0), false);
  assert.equal(makeSearch(setup).advance(0).status, 'pending');
  const reusableTask = makeSearch(setup);
  const reusableResult = runToEnd(reusableTask);
  assert.equal(reusableTask.advance(1), reusableResult);

  const cave = makeWorld({ defaultValue: stone });
  fillBox(cave, -1, 1, 6, 7, -1, 1, empty());
  const sealedCave = runToEnd(makeSearch(cave));
  assert.equal(sealedCave.status, 'found');
  assert.equal(sealedCave.containsCell(1, 7, 1), true);

  const crossChunk = makeWorld();
  makeRoom(crossChunk, 32, 32);
  const crossing = runToEnd(makeSearch(crossChunk, {
    center: { x: 26, y: 5.5, z: 32 }
  }));
  assert.equal(crossing.status, 'found');
  assert.deepEqual(crossing.position, { x: 32, y: 5.5, z: 32 });
});

test('open ground, roof-only structures and wall openings never count as enclosed', () => {
  const open = makeWorld();
  fillBox(open, -24, 24, 5, 5, -24, 24, stone());
  assert.equal(runToEnd(makeSearch(open, { random: horizontalLcg(7) })).status, 'none');

  const roofOnly = makeWorld();
  makeRoom(roofOnly);
  for (let x = -1; x <= 1; x++) {
    for (let y = 6; y <= 7; y++) {
      roofOnly.set(x, y, -1, empty());
      roofOnly.set(x, y, 1, empty());
      roofOnly.set(-1, y, x, empty());
      roofOnly.set(1, y, x, empty());
    }
  }
  assert.equal(runToEnd(makeSearch(roofOnly)).status, 'none');

  const hole = makeWorld();
  const room = makeRoom(hole);
  hole.set(room.maxX, 6, 0, empty());
  assert.equal(runToEnd(makeSearch(hole)).status, 'none');

  const bend = makeWorld();
  const bendRoom = makeRoom(bend);
  bend.set(bendRoom.maxX, 6, 0, empty());
  fillBox(bend, bendRoom.maxX, bendRoom.maxX + 4, 6, 6, 0, 0, empty());
  bend.set(bendRoom.maxX + 4, 7, 0, empty());
  assert.equal(runToEnd(makeSearch(bend)).status, 'none');

  const shaft = makeWorld();
  const shaftRoom = makeRoom(shaft);
  shaft.set(0, shaftRoom.roofY, 0, empty());
  assert.equal(runToEnd(makeSearch(shaft)).status, 'none');
});

test('a door seals a room only when closed and a torch never seals an opening', () => {
  const world = makeWorld();
  const room = makeRoom(world);
  world.set(room.maxX, 6, 0, blocks.doorClosed.id);
  assert.equal(runToEnd(makeSearch(world)).status, 'found');

  world.set(room.maxX, 6, 0, blocks.doorOpen.id);
  assert.equal(runToEnd(makeSearch(world)).status, 'none');

  world.set(room.maxX, 6, 0, blocks.torch.id);
  assert.equal(runToEnd(makeSearch(world)).status, 'none');

  world.set(room.maxX, 6, 0, blocks.doorClosed.id);
  world.set(0, 7, 0, blocks.torch.id);
  assert.equal(runToEnd(makeSearch(world)).status, 'none');
  world.set(0, 7, 0, empty());
  assert.equal(runToEnd(makeSearch(world)).status, 'found');

  world.set(room.maxX, 6, 0, empty());
  assert.equal(runToEnd(makeSearch(world)).status, 'none');
  world.set(room.maxX, 6, 0, stone());
  assert.equal(runToEnd(makeSearch(world)).status, 'found');
});

test('one torch anywhere in a connected room prevents spawning until the last is removed', () => {
  const world = makeWorld();
  makeRoom(world, 32, 0, 5, 5, 3, 3);
  const search = () => runToEnd(makeSearch(world, { center: { ...CENTER, x: 24 } }), 3).status;
  // The sampled position is x=30, across the chunk boundary from the wall torch.
  assert.equal(search(), 'found');
  world.set(36, 8, 2, blocks.torch.id);
  assert.equal(search(), 'none');
  world.set(30, 6, 0, blocks.torch.id);
  world.set(36, 8, 2, empty());
  assert.equal(search(), 'none');
  world.set(30, 6, 0, empty());
  assert.equal(search(), 'found');
});

test('solid walls and closed doors isolate torches, while open internal doors share protection', () => {
  const world = makeWorld();
  makeRoom(world, 0, 0, 5, 2, 2);
  makeRoom(world, 4, 0, 5, 2, 2);
  const search = () => runToEnd(makeSearch(world)).status;
  world.set(4, 7, 0, blocks.torch.id);
  world.set(-3, 6, 0, blocks.torch.id);
  assert.equal(search(), 'found');
  world.set(2, 6, 0, blocks.doorOpen.id);
  assert.equal(search(), 'none');
  world.set(2, 6, 0, blocks.doorClosed.id);
  assert.equal(search(), 'found');
});

test('a lit room does not prevent finding a separate unlit room in the same column', () => {
  const world = makeWorld();
  makeRoom(world);
  makeRoom(world, 0, 0, 11);
  world.set(0, 6, 0, blocks.torch.id);
  const result = runToEnd(makeSearch(world));
  assert.equal(result.status, 'found');
  assert.equal(result.position.y, 11.5);
});

test('night spawn checks distinguish a roofed outdoor spot from an unverified large room', () => {
  const world = makeWorld();
  const point = { x: 0, y: 5.5, z: 0 };
  makeRoom(world, 0, 0, 5, 6, 6, 5);
  world.set(5, 6, 5, blocks.torch.id);
  assert.equal(canSpawnInNightTerrain(world, point), false);
  assert.equal(runToEnd(makeSearch(world)).status, 'none');

  const open = makeWorld();
  makeRoom(open);
  open.set(1, 6, 0, blocks.doorOpen.id);
  open.set(0, 7, 0, blocks.torch.id);
  assert.equal(canSpawnInNightTerrain(open, point), true);
});

test('a later search observes current terrain and can reject a removed roof', () => {
  const world = makeWorld();
  const room = makeRoom(world);
  assert.equal(runToEnd(makeSearch(world)).status, 'found');

  world.set(0, room.roofY, 0, empty());
  assert.equal(runToEnd(makeSearch(world)).status, 'none');

  world.set(0, room.roofY, 0, stone());
  assert.equal(runToEnd(makeSearch(world)).status, 'found');
  world.set(room.maxX, 6, 0, blocks.doorOpen.id);
  assert.equal(runToEnd(makeSearch(world)).status, 'none');
  world.set(room.maxX, 6, 0, blocks.doorClosed.id);
  assert.equal(runToEnd(makeSearch(world)).status, 'found');
});

test('unknown terrain, height boundaries and the 512-cell limit fail conservatively', () => {
  const unknown = makeWorld();
  const room = makeRoom(unknown);
  unknown.set(room.maxX, 6, 0, null);
  assert.equal(runToEnd(makeSearch(unknown)).status, 'none');

  const unknownRoof = makeWorld();
  makeRoom(unknownRoof);
  unknownRoof.set(0, 8, 0, null);
  assert.equal(runToEnd(makeSearch(unknownRoof)).status, 'none');

  const atLimit = makeWorld({ defaultValue: stone });
  fillBox(atLimit, -3, 4, 6, 13, -3, 4, empty());
  const exactly512 = runToEnd(makeSearch(atLimit));
  assert.equal(exactly512.status, 'found');
  assert.equal(exactly512.containsCell(4, 13, 4), true);

  const beyondLimit = makeWorld({ defaultValue: stone });
  fillBox(beyondLimit, -3, 4, 6, 13, -3, 4, empty());
  beyondLimit.set(5, 6, -3, empty());
  assert.equal(runToEnd(makeSearch(beyondLimit)).status, 'none');
});

test('spawn candidates use inclusive 6/22 block horizontal and 8 block vertical boundaries', () => {
  const cases = [
    { x: 6, centerY: 5.5, random: offsetRandom(6), feet: 5.5 },
    { x: 22, centerY: 5.5, random: offsetRandom(22), feet: 5.5 },
    { x: 6, centerY: 5.5, random: offsetRandom(6, 0, 8), feet: 13.5 },
    { x: 6, centerY: 13.5, random: offsetRandom(6, 0, -8), feet: 5.5 }
  ];

  for (const boundary of cases) {
    const world = makeWorld();
    makeRoom(world, boundary.x, 0, boundary.feet === 5.5 ? 5 : Math.floor(boundary.feet));
    const seen = [];
    const result = runToEnd(makeSearch(world, {
      center: { x: 0, y: boundary.centerY, z: 0 },
      random: boundary.random,
      isCandidate: (position) => {
        seen.push(position);
        return true;
      }
    }));
    assert.equal(result.status, 'found', `${boundary.feet}: ${JSON.stringify(seen)} reads=${world.reads}`);
    assert.equal(result.position.y, boundary.feet);
    assert.ok(seen.some(({ x, y }) => x === boundary.x && y === boundary.feet));
  }

  const tooCloseWorld = makeWorld();
  makeRoom(tooCloseWorld, 6, 0);
  let calls = 0;
  const tooClose = runToEnd(makeSearch(tooCloseWorld, {
    center: { x: 0.1, y: 5.5, z: 0 },
    random: offsetRandom(6),
    isCandidate: () => {
      calls++;
      return true;
    }
  }));
  assert.equal(tooClose.status, 'none');
  assert.equal(calls, 0);
});

test('a sealed tile beyond 22 horizontal or eight vertical blocks stays ineligible', () => {
  const distant = makeWorld();
  makeRoom(distant, 22, 1);
  assert.equal(runToEnd(makeSearch(distant, {
    center: { x: 0, y: 5.5, z: 0 },
    random: offsetRandom(22, 1)
  })).status, 'none');

  const above = makeWorld();
  makeRoom(above, 0, 0, 14);
  assert.equal(runToEnd(makeSearch(above)).status, 'none');

  const below = makeWorld();
  makeRoom(below, 0, 0, 5);
  assert.equal(runToEnd(makeSearch(below, { center: { ...CENTER, y: 14.5 } })).status, 'none');
});

test('a sampled column also finds a sealed room on a different eligible floor', () => {
  const world = makeWorld();
  makeRoom(world, 0, 0, 11);
  const result = runToEnd(makeSearch(world));
  assert.equal(result.status, 'found');
  assert.deepEqual(result.position, { x: 0, y: 11.5, z: 0 });
});

test('floor support, body clearance and living mob occupancy are all enforced', () => {
  for (const floorId of [blocks.leaves.id, blocks.jungleLeaves.id, blocks.tnt.id, blocks.empty.id]) {
    const world = makeWorld();
    const room = makeRoom(world);
    world.set(0, room.floorY, 0, floorId);
    assert.equal(runToEnd(makeSearch(world)).status, 'none', `floor ${floorId}`);
  }

  const suspended = makeWorld();
  makeRoom(suspended);
  suspended.set(0, 5, 0, stone());
  suspended.set(0, 4, 0, empty());
  assert.equal(runToEnd(makeSearch(suspended)).status, 'found');

  const obstructed = makeWorld();
  makeRoom(obstructed);
  obstructed.set(0, 7, 0, stone());
  assert.equal(runToEnd(makeSearch(obstructed, { height: 1.85 })).status, 'none');

  const wideBody = makeWorld();
  makeRoom(wideBody, 0, 0, 5, 2);
  wideBody.set(1, 6, 0, stone());
  assert.equal(runToEnd(makeSearch(wideBody, { radius: 0.54, height: 1 })).status, 'none');

  const occupied = makeWorld();
  makeRoom(occupied);
  let containsProbe = null;
  const blocked = runToEnd(makeSearch(occupied, {
    hasLivingMob: (containsCell) => {
      containsProbe = containsCell;
      return containsCell(0, 7, 0);
    }
  }));
  assert.equal(blocked.status, 'none');
  assert.equal(containsProbe(0, 6, 0), true);
  assert.equal(containsProbe(0, 5, 0), false);
});

test('advance obeys each frame budget, the shared round budget and the 64-column cap', () => {
  const framed = makeWorld({ defaultValue: stone });
  fillBox(framed, -3, 4, 6, 13, -3, 4, empty());
  const frameTask = makeSearch(framed);
  let frameResult;
  for (let index = 0; index < 1000; index++) {
    const before = framed.reads;
    frameResult = frameTask.advance(17);
    assert.ok(framed.reads - before <= 17);
    if (frameResult.status !== 'pending') break;
  }
  assert.equal(frameResult.status, 'found');

  const capped = makeWorld();
  fillBox(capped, -24, 24, 5, 5, -24, 24, stone());
  const capResult = runToEnd(makeSearch(capped, { random: horizontalLcg(17) }));
  assert.equal(capResult.status, 'none');
  assert.equal(new Set(capped.floorQueries).size, 64);

  const tall = makeWorld({ height: 4096 });
  fillBox(tall, -24, 24, 5, 5, -24, 24, stone());
  const bounded = runToEnd(makeSearch(tall, { random: horizontalLcg(29) }));
  assert.equal(bounded.status, 'none');
  assert.ok(tall.reads <= 8192);
});
