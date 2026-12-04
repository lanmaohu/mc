import { ANIMAL_RULES } from './animalDefinitions.js';
import { canSpawnOnFloor, getSpawnFloorY, isSpawnSpaceClear } from './spawnTerrain.js';

const spawnDistances = [3.5, 3.25, 3.75, 3, 4];

export function findForwardAnimalSpawn(world, position, playerHeight, yaw) {
  const floorY = getSpawnFloorY(position.y - playerHeight);
  const forwardX = Math.sin(yaw);
  const forwardZ = Math.cos(yaw);
  let clearDistance = 0;

  for (let distance = 0.25; distance <= 4; distance += 0.25) {
    const x = position.x + forwardX * distance;
    const z = position.z + forwardZ * distance;
    if (!isSpawnSpaceClear(world, x, floorY, z, 0.1, 1)) break;
    clearDistance = distance;
  }

  for (const distance of spawnDistances) {
    if (distance > clearDistance) continue;
    const x = position.x + forwardX * distance;
    const z = position.z + forwardZ * distance;
    const eligible = Object.entries(ANIMAL_RULES).filter(([, rule]) =>
      canSpawnOnFloor(world, x, floorY, z, rule.radius, rule.height)
    );
    if (eligible.length > 0) {
      const [typeKey] = eligible[Math.floor(Math.random() * eligible.length)];
      return { typeKey, x, y: floorY, z };
    }
  }
  return null;
}
