import assert from 'node:assert/strict';
import test from 'node:test';
import { Texture, TextureLoader } from 'three';
import { createWildlifeState, killWildlifeAnimal, moveWildlife, refillWildlife, spawnWildlifeNow, wildlifeRefillBudget } from '../scripts/wildlifeState.js';

const loadTexture = TextureLoader.prototype.load;
TextureLoader.prototype.load = () => new Texture();
const { findForwardAnimalSpawn } = await import('../scripts/animalSpawn.js');
const { blocks } = await import('../scripts/blocks.js');
TextureLoader.prototype.load = loadTexture;

const player = { x: -0.1, y: 7.25, z: 0.25 };
const playerHeight = 1.75;
const east = Math.PI / 2;

test('a manual animal spawns in front of the player on the floor below a roof', () => {
  const world = {
    chunkSize: { height: 32 },
    getTerrainBlockId: (x, y) => [5, 9].includes(y) ? blocks.stone.id : blocks.empty.id
  };
  const animal = findForwardAnimalSpawn(world, player, playerHeight, east);

  assert.ok(animal);
  assert.equal(animal.y, 5.5);
  assert.ok(animal.x - player.x >= 3 && animal.x - player.x <= 4);
  assert.ok(Math.abs(animal.z - player.z) < 1e-8);
});

test('manual animal placement refuses a wall or a different ground level ahead', () => {
  const world = { chunkSize: { height: 32 } };
  world.getTerrainBlockId = (x, y) => y === 5 || (x === 2 && y === 6) ? blocks.stone.id : blocks.empty.id;
  assert.equal(findForwardAnimalSpawn(world, player, playerHeight, east), null);

  world.getTerrainBlockId = (x, y) => y === (x < 3 ? 5 : 4) ? blocks.stone.id : blocks.empty.id;
  assert.equal(findForwardAnimalSpawn(world, player, playerHeight, east), null);
});

test('manual spawns are added individually without consuming the natural refill budget', () => {
  const wildlife = createWildlifeState();
  const pig = { typeKey: 'pig', x: 3.4, y: 5.5, z: 0.25 };
  refillWildlife(wildlife, 1, [pig, pig]);
  for (let count = 0; count < 10; count++) {
    const before = wildlife.animals.length;
    assert.equal(spawnWildlifeNow(wildlife, pig), true);
    assert.equal(wildlife.animals.length, before + 1);
  }

  const restored = createWildlifeState(JSON.parse(JSON.stringify(wildlife)));
  assert.equal(restored.animals.length, 12);
  const moving = restored.animals.map((animal) => ({ ...animal, x: animal.x + 1 }));
  assert.equal(moveWildlife(restored, moving).length, 12);
  assert.equal(restored.animals.at(-1).x, pig.x + 1);
  assert.equal(wildlifeRefillBudget(restored, 2).pig, 0);

  killWildlifeAnimal(restored, restored.animals[0].id);
  assert.equal(wildlifeRefillBudget(restored, 2).pig, 1);
  refillWildlife(restored, 2, [pig, pig]);
  assert.equal(restored.animals.length, 12);
  spawnWildlifeNow(restored, pig);
  assert.equal(new Set(restored.animals.map(({ id }) => id)).size, 13);
});
