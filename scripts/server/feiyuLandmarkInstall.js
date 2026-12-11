import fs from 'node:fs';
import path from 'node:path';
import { buildCastleLayout } from '../castleBuilder.js';
import { createCastleState } from '../castleState.js';
import { blockEditKey, isBlockEdit } from '../multiplayer/blockEdits.js';
import { writeRoomSaveAtomic } from './roomSaveFile.js';

const LANDMARK_VERSION = 'feiyu-landmarks-v1';
const PLAN_PATH = new URL('./feiyuLandmarkPlan.json', import.meta.url);
const SAVE_NAME = 'room_default.json';
const LANDMARK_MATERIALS = new Set([0, 3, 6, 8, 10]);

function isWorldPoint(point) {
  return point != null &&
    [point.x, point.y, point.z].every(Number.isSafeInteger) &&
    point.y >= 0 && point.y <= 31;
}

function validatePlan(plan) {
  if (plan?.version !== LANDMARK_VERSION || !Array.isArray(plan.sites) || plan.sites.length !== 4 ||
      !plan.sites.every(site => isWorldPoint(site) && site.y >= 1 && site.y <= 13) ||
      !Array.isArray(plan.blocks) || !plan.blocks.length || !Array.isArray(plan.clearance)) {
    throw new Error('Invalid Feiyu landmark installation plan.');
  }

  const affected = new Map();
  const foundations = new Map();
  const terrain = Object.fromEntries(plan.sites.map(site => [site.direction, { clear: [], fill: [] }]));
  for (const edit of plan.blocks) {
    if (!isWorldPoint(edit) || !LANDMARK_MATERIALS.has(edit.blockId)) {
      throw new Error('Feiyu landmark plan contains an invalid block.');
    }
    const key = blockEditKey(edit);
    if (affected.has(key)) throw new Error(`Duplicate Feiyu landmark location ${key}.`);
    const { x, y, z } = edit;
    affected.set(key, { x, y, z });

    const site = plan.sites.find(site => Math.abs(x - site.x) <= 11 && Math.abs(z - site.z) <= 11);
    if (!site) throw new Error(`Feiyu landmark plan contains a block outside all four sites at ${key}.`);
    if (edit.blockId === 0) {
      terrain[site.direction].clear.push({ x, y, z });
    } else if (y < site.y) {
      terrain[site.direction].fill.push({ x, y, z, blockId: edit.blockId });
    }
    if (edit.blockId !== 0 && y <= site.y) {
      const column = `${x},${z}`;
      const previous = foundations.get(column);
      foundations.set(column, {
        x,
        z,
        y: Math.min(y, previous?.y ?? y),
        hasPedestal: y === site.y || previous?.hasPedestal
      });
    }
  }
  for (const point of plan.clearance) {
    if (!isWorldPoint(point)) throw new Error('Feiyu landmark plan contains an invalid clearance coordinate.');
    const { x, y, z } = point;
    affected.set(blockEditKey(point), { x, y, z });
  }
  // Preserve any recorded edit where a pedestal column would rest on natural ground.
  for (const { x, y, z, hasPedestal } of foundations.values()) {
    if (hasPedestal && y > 0) {
      const bearingBlock = { x, y: y - 1, z };
      affected.set(blockEditKey(bearingBlock), bearingBlock);
    }
  }
  return { affected, terrain };
}

function savedBlockKeys(room) {
  if (room == null || !Array.isArray(room.blocks) ||
      (room.version !== undefined && room.version !== 1)) {
    throw new Error('Expected an existing, valid default-room save.');
  }

  const keys = new Set();
  for (const entry of room.blocks) {
    const tuple = Array.isArray(entry);
    const x = tuple ? entry[0] : entry?.x;
    const y = tuple ? entry[1] : entry?.y;
    const z = tuple ? entry[2] : entry?.z;
    const blockId = tuple ? entry[3] : entry?.blockId;
    const edit = { x, y, z, blockId };
    if (!isBlockEdit(edit)) throw new Error('Default-room save contains an invalid block edit.');
    keys.add(blockEditKey(edit));
  }
  return keys;
}

function castleBounds(savedCastle) {
  if (!savedCastle?.generated) return null;
  const castle = createCastleState(savedCastle);
  if (!castle.generated) throw new Error('Default-room save contains an invalid castle location.');

  const { blocks } = buildCastleLayout(castle);
  return ['x', 'y', 'z'].map(axis => {
    const coords = blocks.map(block => block[axis]);
    return { axis, min: Math.min(...coords), max: Math.max(...coords) };
  });
}

export function preflightFeiyuLandmarks(plan, savedRoom) {
  const { affected, terrain } = validatePlan(plan);
  const savedKeys = savedBlockKeys(savedRoom);
  const summary = {
    version: plan.version,
    sites: plan.sites,
    blockCount: plan.blocks.length,
    clearanceCount: plan.clearance.length,
    terrain,
    conflicts: []
  };

  if (Object.hasOwn(savedRoom, 'feiyuLandmarksVersion')) {
    if (savedRoom.feiyuLandmarksVersion !== plan.version) {
      throw new Error('Default-room save has a different Feiyu landmark version.');
    }
    return { ...summary, status: 'already-installed' };
  }

  const castle = castleBounds(savedRoom.castle);
  for (const [key, point] of affected) {
    if (savedKeys.has(key)) {
      summary.conflicts.push({ ...point, kind: 'saved-edit' });
    }
    if (castle?.every(({ axis, min, max }) => point[axis] >= min && point[axis] <= max)) {
      summary.conflicts.push({ ...point, kind: 'castle' });
    }
  }
  return { ...summary, status: summary.conflicts.length ? 'conflict' : 'ready' };
}

function inspectFeiyuLandmarks(saveDir, plan) {
  if (typeof saveDir !== 'string' || !path.isAbsolute(saveDir)) {
    throw new Error('Feiyu landmark installation requires the absolute path to the active save directory.');
  }
  const filePath = path.join(fs.realpathSync(saveDir), SAVE_NAME);
  if (!fs.lstatSync(filePath).isFile()) throw new Error('Default-room save must be a regular file.');
  const contents = fs.readFileSync(filePath, 'utf8');
  const room = JSON.parse(contents);
  const result = preflightFeiyuLandmarks(plan, room);
  return { filePath, contents, room, result };
}

function readPlan() {
  return JSON.parse(fs.readFileSync(PLAN_PATH, 'utf8'));
}

export function checkFeiyuLandmarks(saveDir) {
  return inspectFeiyuLandmarks(saveDir, readPlan()).result;
}

export function installFeiyuLandmarks(saveDir) {
  const plan = readPlan();
  const { filePath, contents, room, result } = inspectFeiyuLandmarks(saveDir, plan);
  if (result.status === 'conflict') {
    const sample = result.conflicts.slice(0, 12).map(edit => `${blockEditKey(edit)} (${edit.kind})`);
    throw new Error(`Feiyu landmark installation has ${result.conflicts.length} conflicts. First conflicts: ${sample.join('; ')}. Run the preflight for the full list.`);
  }
  if (result.status === 'already-installed') return result;

  const payload = {
    ...room,
    savedAt: Date.now(),
    feiyuLandmarksVersion: plan.version,
    blocks: [...room.blocks, ...plan.blocks.map(({ x, y, z, blockId }) => [x, y, z, blockId])]
  };
  writeRoomSaveAtomic(filePath, payload, { expectedContents: contents });
  return { ...result, status: 'installed' };
}
