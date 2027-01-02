import * as THREE from 'three';
import { WorldChunk } from './worldChunk.js';
import { DataStore } from './dataStore.js';
import { createTerrainParams } from './voxelTerrain.js';

const size = { width: 32, height: 32 };
const key = (x, z) => x + ',' + z;

// Reuse the game's meshes and deterministic terrain, without creating a World
// (which would install storage and input handlers even in an empty room).
function buildChunk({ x, z, blocks, terrain }) {
  const params = createTerrainParams();
  if (terrain !== 2) params.wildPreserve = [(terrain === 1 ? 'v1:' : '') + key(x, z)];
  const edits = new DataStore();
  const chunk = new WorldChunk(size, params, edits);
  chunk.position.set(x, 0, z);
  chunk.doorBases = new Map();
  for (const [wx, y, wz, id, doorBase, doorAxis] of blocks) {
    edits.set(x, z, wx - x, y, wz - z, id);
    if (doorBase !== undefined) chunk.doorBases.set([wx, y, wz].join(','), { doorBase, doorAxis });
  }
  chunk.generate();
  return chunk;
}

export function createViewerScene(canvas, walk) {
  const renderer = new THREE.WebGLRenderer({ canvas });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(72, 1, .05, 68);
  camera.layers.enable(1);
  const sun = new THREE.DirectionalLight(0xfff3d8, 1.6);
  sun.position.set(40, 55, 25);
  scene.add(sun, new THREE.HemisphereLight(0xf1fbff, 0xf0d3ad, 1.7));
  scene.background = new THREE.Color(0x9ad4fb);
  scene.fog = new THREE.Fog(scene.background, 14, 33);
  const region = new Map();
  // Look along the meadow from the public spawn point.
  walk.pose.yaw = 1.37;
  walk.pose.pitch = -.08;

  function blockAt(x, y, z) {
    const ox = Math.floor(x / 32) * 32, oz = Math.floor(z / 32) * 32;
    return region.get(key(ox, oz))?.chunk.getBlock(x - ox, y, z - oz)?.id;
  }
  function remove(id) {
    const item = region.get(id);
    if (!item) return;
    scene.remove(item.chunk);
    item.chunk.disposeInstances();
    region.delete(id);
  }
  function update(chunks) {
    const present = new Set();
    for (const part of chunks) {
      const id = key(part.x, part.z);
      present.add(id);
      if (part.version === region.get(id)?.version) continue;
      remove(id);
      const chunk = buildChunk(part);
      scene.add(chunk);
      region.set(id, { chunk, version: part.version });
      dirty = true;
    }
    for (const id of region.keys()) if (!present.has(id)) remove(id);
  }

  let dirty = true, lastDraw = 0, width = 0, height = 0;
  function frame(dt, time) {
    const { pose } = walk;
    walk.step(dt, blockAt);
    if (pose.y === null) return;
    if (width !== canvas.clientWidth || height !== canvas.clientHeight) {
      width = Math.max(1, canvas.clientWidth);
      height = Math.max(1, canvas.clientHeight);
      renderer.setSize(width, height, false);
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
      dirty = true;
    }
    // Draw idle frames sparingly while textures finish loading.
    if (!dirty && time - lastDraw < 250 &&
        camera.position.x === pose.x && camera.position.z === pose.z && camera.position.y === pose.y + 1.53 &&
        camera.rotation.x === pose.pitch && camera.rotation.y === pose.yaw) return;
    camera.position.set(pose.x, pose.y + 1.53, pose.z);
    camera.rotation.set(pose.pitch, pose.yaw, 0, 'YXZ');
    renderer.render(scene, camera);
    lastDraw = time;
    dirty = false;
  }

  return {
    frame, update,
    known: () => Object.fromEntries([...region].map(([id, item]) => [id, item.version])),
    dispose() {
      for (const id of region.keys()) remove(id);
      renderer.dispose();
      renderer.forceContextLoss();
    }
  };
}
