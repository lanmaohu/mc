import * as THREE from 'three';
import { inPark } from './snow/layout.js';
import { getCoordinateHash, terrainBlocks as blocks } from './voxelTerrain.js';

const geometry = new THREE.BoxGeometry();
const material = new THREE.MeshLambertMaterial();
const hidden = new THREE.Matrix4().makeScale(0, 0, 0);
const deposits = new Map([
  [blocks.coalOre.id, { hint: '下挖 1 格 · 煤矿', body: 0x253042, tip: 0x788397 }],
  [blocks.ironOre.id, { hint: '下挖 1 格 · 铁矿', body: 0xb26547, tip: 0xffc688 }],
  [blocks.glowstone.id, { hint: '下挖 1 格 · 萤石', body: 0x18b6ac, tip: 0x98ffed }]
]);
const surfaces = new Set([blocks.grass.id, blocks.jungleGrass.id, blocks.snow.id, blocks.sand.id, blocks.cactus.id]);
const flowerColors = [0xfff8d2, 0xffbd2c, 0xff6885, 0xa397ff];

// Dimensions and offsets are in blocks, measured up from the support surface.
function crystals(box, ore, r) {
  if (r < .32) {
    box(.05, 0, 0, .23, .09, .17, ore.body);
    box(.05, .09, 0, .14, .04, .13, ore.tip);
    box(-.18, 0, .07, .14, .07, .13, 0x96938a);
    return;
  }
  box(0, 0, 0, .48, .073, .36, 0x63626a);
  box(-.26, 0, .18, .17, .095, .16, 0x96938a);
  for (const [x, z, w, h] of [[-.1, -.05, .16, .17 + r * .25], [.12, .07, .13, .22 - r * .08]]) {
    box(x, .06, z, w, h, w, ore.body);
    box(x, .06 + h, z, w * .7, .065, w * .7, ore.tip);
  }
}

function flower(box, color, h) {
  if (h > 0) {
    box(0, 0, 0, .055, h, .055, 0x458238);
    box(.07, h * .45, 0, .15, .065, .075, 0x88bc3b);
    box(-.075, h * .24, 0, .16, .065, .085, 0x579c2e);
  }
  box(0, h, 0, .26, .085, .125, color);
  box(0, h, 0, .125, .085, .26, color);
  box(0, h + .08, 0, .087, .052, .087, 0xffac22);
}

function reeds(box, r) {
  const h = .54 + r * .32;
  box(0, 0, 0, .055, h, .055, 0x7eab3c);
  box(0, h - .18, 0, .1, .26, .1, 0x914823);
  box(-.13, 0, -.09, .083, h * .72, .083, 0x509040);
  box(.14, 0, .07, .09, h * .5, .09, 0x9ec74a);
  box(.21, 0, -.1, .07, h * .8, .07, 0x74a539);
}

function lily(box, r) {
  // A pad rests on the water plane, 0.9 blocks above this shallow river bed.
  box(0, .91, 0, .67, .04, .42, 0x379358);
  box(0, .91, -.209, .4, .04, .24, 0x379358);
  box(-.11, .91, .259, .18, .04, .1, 0x379358);
  if (r < .55) {
    box(0, .95, 0, .31, .08, .14, 0xff84a3);
    box(0, .95, 0, .14, .08, .31, 0xffafc4);
    box(0, 1.03, 0, .13, .09, .13, 0xffdb63);
  }
}

// The terrain (including stored edits) remains the only source of collision,
// targeting and drops. One shared batch per chunk, no per-frame plant updates.
export function addWildScenery(chunk) {
  const { width, height } = chunk.size;
  const { seed, terrain: { waterOffset } } = chunk.params;
  const minY = Math.max(0, waterOffset - 1);
  const parts = [];
  const patches = new Map();

  for (let x = 0; x < width; x++) {
    for (let z = 0; z < width; z++) {
      const wx = chunk.position.x + x, wz = chunk.position.z + z;
      if (inPark(wx, wz, 16)) continue;
      let y = height - 2; // skip cloud layer
      while (y >= minY && chunk.data[x][y][z].id === 0) y--;
      if (y < minY) continue;
      const cell = chunk.data[x][y][z];
      if (!surfaces.has(cell.id)) continue;
      const ore = y > waterOffset && deposits.get(chunk.getBlock(x, y - 1, z)?.id);
      const pad = y === waterOffset - 1;
      const r = getCoordinateHash(seed, wx, 301, wz);
      if (!ore && r >= .4) continue;
      const variation = getCoordinateHash(seed, wx, 302, wz);
      const u = getCoordinateHash(seed, wx, 304, wz);
      const v = getCoordinateHash(seed, wx, 305, wz);
      const cx = x + (u - .5) * .27, cz = z + (v - .5) * .27;
      const flipX = u < .5 ? -1 : 1, flipZ = v < .5 ? -1 : 1;
      const start = parts.length;
      const box = (dx, dy, dz, w, h, d, color) => {
        parts.push([cx + flipX * dx, y + .5 + dy + h / 2, cz + flipZ * dz, w, h, d, color]);
      };

      if (ore) {
        crystals(box, ore, variation);
      } else if (pad && r < .17) {
        lily(box, variation);
      } else if (y === waterOffset && r < .32) {
        reeds(box, variation);
      } else if (cell.id === blocks.cactus.id) {
        flower(box, variation < .5 ? 0xff5749 : 0xffce32, 0);
      } else if (cell.id === blocks.grass.id || cell.id === blocks.jungleGrass.id) {
        const meadow = getCoordinateHash(seed, Math.floor(wx / 9), 303, Math.floor(wz / 9));
        if (r < (meadow < .25 ? .23 : .035)) {
          flower(box, flowerColors[Math.floor(meadow * 16) % 4], .22 + variation * .29);
        }
      }
      if (parts.length === start) continue;

      const low = ore ? y - 1 : y, high = pad ? y + 2 : y + 1;
      let edited = false;
      for (let i = low; i <= high; i++) {
        if (chunk.dataStore.contains(chunk.position.x, chunk.position.z, x, i, z)) edited = true;
      }
      if (edited) {
        parts.length = start;
        continue;
      }
      if (ore) cell.mineralHint = ore.hint;
      patches.set(x * width + z, { low, high, start, end: parts.length, cell });
    }
  }

  if (!parts.length) return null;
  const mesh = new THREE.InstancedMesh(geometry, material, parts.length);
  mesh.name = 'wildScenery';
  mesh.raycast = () => {};
  const matrix = new THREE.Matrix4(), color = new THREE.Color();
  parts.forEach(([x, y, z, w, h, d, tint], i) => {
    mesh.setMatrixAt(i, matrix.makeScale(w, h, d).setPosition(x, y, z));
    mesh.setColorAt(i, color.setHex(tint));
  });
  chunk.add(mesh);

  return {
    invalidate(x, y, z) {
      const key = x * width + z;
      const patch = patches.get(key);
      if (!patch || y < patch.low || y > patch.high) return;
      for (let i = patch.start; i < patch.end; i++) mesh.setMatrixAt(i, hidden);
      mesh.instanceMatrix.needsUpdate = true;
      delete patch.cell.mineralHint;
      patches.delete(key);
    }
  };
}
