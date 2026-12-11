import { CASTLE_SPAWN } from './castleBuilder.js';

export const FEIYU_LANDMARK_VERSION = 'feiyu-landmarks-v1';
const DISTANCE = 50;
const WORLD_TOP = 31;
const STATUE_TOP = 18;
const FRONT_Z = -8;
const BACK_Z = 7;
const FOUNDATION_ID = 3;
const GROUND_IDS = new Set([1, 2, 3, 4, 5, 8, 10, 14]);
const BLUEPRINT_MATERIALS = new Map([
  ['stone', 3], ['snow', 10], ['sand', 8], ['tree', 6]
]);

// Use the same horizontal world spawn as the existing castle generation.
export const FEIYU_LANDMARK_SITES = Object.freeze([
  Object.freeze({ direction: 'north', x: CASTLE_SPAWN.x, z: CASTLE_SPAWN.z - DISTANCE, facing: '+Z' }),
  Object.freeze({ direction: 'south', x: CASTLE_SPAWN.x, z: CASTLE_SPAWN.z + DISTANCE, facing: '-Z' }),
  Object.freeze({ direction: 'east', x: CASTLE_SPAWN.x + DISTANCE, z: CASTLE_SPAWN.z, facing: '-X' }),
  Object.freeze({ direction: 'west', x: CASTLE_SPAWN.x - DISTANCE, z: CASTLE_SPAWN.z, facing: '+X' })
]);

const cellKey = ({ x, y, z }) => `${x},${y},${z}`;
const columnKey = ({ x, z }) => `${x},${z}`;

export function parseFeiyuBlueprint(csv) {
  const [header, ...rows] = csv.trim().split(/\r?\n/);
  if (header !== 'x,y,z,material,part') throw new Error('Unexpected Feiyu blueprint header');
  const seen = new Set();
  const cells = rows.map((row, index) => {
    const [rawX, rawY, rawZ, material, part, ...extra] = row.split(',');
    const x = Number(rawX);
    const y = Number(rawY);
    const z = Number(rawZ);
    const blockId = BLUEPRINT_MATERIALS.get(material);
    const key = cellKey({ x, y, z });
    if (
      ![rawX, rawY, rawZ].every((field) => /^-?\d+$/.test(field)) ||
      x < -11 || x > 11 || y < 0 || y > STATUE_TOP || z < FRONT_Z || z > BACK_Z ||
      !blockId || !part || extra.length > 0 || seen.has(key)
    ) {
      throw new Error(`Invalid Feiyu blueprint row ${index + 2}`);
    }
    seen.add(key);
    return { x, y, z, blockId };
  });
  if (cells.length !== 1826 || !cells.some(({ y }) => y === STATUE_TOP)) {
    throw new Error('The Feiyu blueprint must contain 1,826 blocks and reach local Y=18');
  }
  return cells;
}

export function rotateFeiyuCell({ x, y, z }, site) {
  switch (site.facing) {
    case '+Z': return { x: site.x + x, y: site.y + y, z: site.z - z };
    case '-Z': return { x: site.x - x, y: site.y + y, z: site.z + z };
    case '-X': return { x: site.x + z, y: site.y + y, z: site.z + x };
    case '+X': return { x: site.x - z, y: site.y + y, z: site.z - x };
    default: throw new Error(`Unknown Feiyu facing ${site.facing}`);
  }
}

function terrainAt(readTerrain, { x, y, z }) {
  const id = readTerrain(x, y, z);
  if (!Number.isInteger(id) || id < 0) throw new Error(`Missing natural terrain at ${x},${y},${z}`);
  return id;
}

function findGround(terrain, column, fromY) {
  for (let y = fromY; y >= 0; y--) {
    if (GROUND_IDS.has(terrainAt(terrain, { ...column, y }))) return y;
  }
  throw new Error(`No ground for Feiyu foundation at ${column.x},${column.z}`);
}

function findFootprintAndAir(blueprint) {
  const occupied = new Set(blueprint.map(cellKey));
  const foundation = blueprint.filter(({ y }) => y === 0);
  if (foundation.length === 0) throw new Error('Feiyu blueprint is missing its pedestal');
  const columns = new Map();
  const frontByRow = new Map();
  for (const { x, y, z } of blueprint) {
    const key = columnKey({ x, z });
    const column = columns.get(key);
    columns.set(key, { x, z, bottom: Math.min(column?.bottom ?? y, y), top: Math.max(column?.top ?? y, y) });
    const frontKey = `${x},${y}`;
    const previous = frontByRow.get(frontKey);
    if (!previous || z < previous.z) frontByRow.set(frontKey, { x, y, z });
  }

  const air = new Map();
  function addAir(x, y, z) {
    const cell = { x, y, z };
    const key = cellKey(cell);
    if (!occupied.has(key)) air.set(key, cell);
  }
  for (const { x, z, bottom, top } of columns.values()) {
    for (let y = bottom; y <= top; y++) addAir(x, y, z);
  }
  // Keep the silhouette open from the front of the blueprint's own envelope.
  for (const { x, y, z } of frontByRow.values()) {
    for (let depth = FRONT_Z; depth < z; depth++) addAir(x, y, depth);
  }
  // The two finger gaps and the two tail notches have no blueprint voxel anywhere on their rays.
  for (const [x, y] of [[7, 12], [7, 13], [-9, 9], [-9, 10]]) {
    for (let z = FRONT_Z; z <= BACK_Z; z++) {
      if (occupied.has(cellKey({ x, y, z }))) throw new Error('Feiyu blueprint contains an obstructed silhouette gap');
      addAir(x, y, z);
    }
  }
  return { foundation, air: [...air.values()] };
}

export function buildFeiyuLandmarkPlan(blueprint, getTerrainBlockId) {
  const { foundation, air } = findFootprintAndAir(blueprint);
  const sites = [];
  const blocks = [];
  const clearance = [];
  for (const location of FEIYU_LANDMARK_SITES) {
    const foundationColumns = foundation.map((cell) => rotateFeiyuCell(cell, { ...location, y: 0 }));
    const highestGround = Math.max(...foundationColumns.map((column) =>
      findGround(getTerrainBlockId, column, WORLD_TOP)
    ));
    const y = Math.min(highestGround + 1, WORLD_TOP - STATUE_TOP);
    const site = { ...location, y };
    sites.push(site);

    for (const blueprintCell of blueprint) {
      blocks.push({ ...rotateFeiyuCell(blueprintCell, site), blockId: blueprintCell.blockId });
    }
    for (const column of foundationColumns) {
      const ground = findGround(getTerrainBlockId, column, y - 1);
      for (let fillY = ground + 1; fillY < y; fillY++) {
        blocks.push({ ...column, y: fillY, blockId: FOUNDATION_ID });
      }
    }
    for (const cell of air) {
      const rotated = rotateFeiyuCell(cell, site);
      if (terrainAt(getTerrainBlockId, rotated) === 0) {
        clearance.push(rotated);
      } else {
        blocks.push({ ...rotated, blockId: 0 });
      }
    }
  }
  return { version: FEIYU_LANDMARK_VERSION, sites, blocks, clearance };
}
