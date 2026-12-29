import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

// The palette is baked into each rigid piece. Players can share the geometry
// without sharing their pose, equipment state or material lifetime.
const palettes = {
  iron: [0x53647b, 0x91a5bb, 0xc6d4e2, 0xf5fcff],
  diamond: [0x03526e, 0x07869f, 0x23d6e0, 0xa1fffa]
};
const geometryCache = new Map();

function armorGeometry(part, wide, metal) {
  const key = [part, wide, metal].join(':');
  if (geometryCache.has(key)) return geometryCache.get(key);
  const boxes = [];
  function box(shade, w, h, d, x, y, z) {
    const geo = new THREE.BoxGeometry(w, h, d).translate(x, y, z);
    const color = new THREE.Color(palettes[metal][shade]);
    const count = geo.attributes.position.count;
    const colors = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) color.toArray(colors, i * 3);
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    boxes.push(geo);
  }

  const leg = wide ? 0.31 : 0.274;
  switch (part) {
    case 'helmet': {
      const width = wide ? 0.56 : 0.54;
      // Open visor, two cheek guards and a continuous back down to the neck.
      box(2, width, 0.14, 0.55, 0, 0.21, 0);
      box(3, width + 0.004, 0.025, 0.554, 0, 0.264, 0);
      box(0, width, 0.024, 0.55, 0, 0.128, 0);
      box(2, width - 0.004, 0.296, 0.056, 0, -0.032, -0.249);
      box(1, width, 0.042, 0.06, 0, -0.201, -0.25);
      box(3, 0.12, 0.04, 0.01, 0.135, 0.215, -0.276);
      for (const side of [-1, 1]) {
        box(2, 0.067, 0.302, 0.5, side * (width / 2 - 0.0335), -0.035, 0.029);
        box(1, 0.069, 0.032, 0.5, side * (width / 2 - 0.0335), -0.202, 0.029);
      }
      break;
    }
    case 'chest': {
      const w = wide ? 0.674 : 0.572;
      const d = wide ? 0.5 : 0.354;
      const z = wide ? 0.045 : 0;
      box(2, w, 0.59, d, 0, 1.05, z);
      box(0, w + 0.004, 0.055, d + 0.008, 0, 0.7275, z);
      box(1, w + 0.006, 0.04, d + 0.01, 0, 0.68, z);
      box(3, w + 0.004, 0.022, d + 0.006, 0, 0.792, z);
      for (const side of [-1, 1]) {
        const face = z + side * (d / 2 + 0.006);
        box(1, 0.32, 0.06, 0.018, 0, 1.315, face);
        box(0, 0.19, 0.05, 0.018, 0, 1.26, face);
        // Stepped chevron across the breastplate and backplate.
        box(1, 0.24, 0.046, 0.018, 0, 0.995, face);
        box(3, 0.24, 0.029, 0.018, 0, 1.0325, face);
        for (const x of [-0.17, 0.17]) {
          box(1, 0.1, 0.046, 0.018, x, 1.041, face);
          box(3, 0.1, 0.029, 0.018, x, 1.0785, face);
        }
        box(2, 0.124, 0.075, 0.026, 0, 0.717, face);
      }
      break;
    }
    case 'shoulder': {
      const w = wide ? 0.303 : 0.266;
      box(2, w, 0.21, 0.328, 0, -0.017, 0);
      box(3, w + 0.002, 0.032, 0.334, 0, 0.104, 0);
      box(1, w, 0.04, 0.328, 0, -0.142, 0);
      box(0, w, 0.024, 0.328, 0, -0.174, 0);
      break;
    }
    case 'leg':
      box(2, leg, 0.36, leg + 0.016, 0, -0.19, 0);
      box(1, leg, 0.044, leg + 0.016, 0, -0.392, 0);
      box(3, leg, 0.026, leg + 0.02, 0, -0.329, 0);
      // A bevel separates the two greaves even when the idle legs are flush.
      box(1, 0.024, 0.306, leg + 0.02, (leg - 0.024) / 2, -0.163, 0);
      box(1, leg * 0.7, 0.13, 0.035, 0, -0.282, leg / 2 + 0.018);
      break;
    case 'boot':
      box(1, leg, 0.047, leg + 0.07, 0, -0.44, 0.026);
      box(2, leg, 0.162, leg + 0.07, 0, -0.5445, 0.026);
      box(3, leg, 0.028, leg + 0.076, 0, -0.488, 0.026);
      box(2, leg, 0.093, 0.068, 0, -0.579, leg / 2 + 0.095);
      box(1, 0.024, 0.09, leg + 0.142, (leg - 0.024) / 2, -0.58, 0.06);
      box(0, leg, 0.06, leg + 0.138, 0, -0.6555, 0.06);
      break;
  }
  const geometry = mergeGeometries(boxes);
  geometryCache.set(key, geometry);
  return geometry;
}

export function showHeldItem(invisible, slot, skin) {
  return !invisible || (slot !== 0 && (slot !== 9 || Boolean(skin.weapon)));
}

export function attachAvatarArmor(body, joints, skin) {
  // Capture only the original skin. Equipment uses the same joints but is added later.
  const skinMeshes = [];
  body.traverse(node => { if (node.isMesh) skinMeshes.push(node); });
  let invisible = false;
  function setInvisible(value) {
    if (invisible === value) return;
    invisible = value;
    for (const mesh of skinMeshes) mesh.visible = !invisible;
    for (const [slot, originals] of Object.entries(joints.coveredByArmor ?? {})) {
      for (const original of originals) original.visible = !invisible && !current[slot];
    }
  }
  const mount = (part, parent) => ({ part, parent, mesh: null });
  const slots = Object.entries({
    head: [mount('helmet', joints.headGroup)],
    chest: [mount('chest', body), mount('shoulder', joints.leftArmPivot), mount('shoulder', joints.rightArmPivot)],
    legs: [mount('leg', joints.leftLegPivot), mount('leg', joints.rightLegPivot)],
    feet: [mount('boot', joints.leftLegPivot), mount('boot', joints.rightLegPivot)]
  });
  const current = {};
  const material = new THREE.MeshLambertMaterial({ vertexColors: true });

  function update(appearance) {
    for (const [slot, mounts] of slots) {
      const value = appearance?.[slot];
      const metal = value === 'iron' || value === 'diamond' ? value : null;
      if ((current[slot] ?? null) === metal) continue;
      current[slot] = metal;
      for (const original of joints.coveredByArmor?.[slot] ?? []) original.visible = !invisible && !metal;
      for (const piece of mounts) {
        const { part, parent } = piece;
        if (!metal) {
          piece.mesh.visible = false;
          continue;
        }
        const geometry = armorGeometry(part, skin === 'bajie', metal);
        if (!piece.mesh) {
          const mesh = new THREE.Mesh(geometry, material);
          mesh.name = 'armor-' + part;
          mesh.castShadow = mesh.receiveShadow = true;
          mesh.frustumCulled = false;
          parent.add(mesh);
          piece.mesh = mesh;
        }
        piece.mesh.geometry = geometry;
        piece.mesh.visible = true;
      }
    }
  }
  return { update, setInvisible, dispose: () => material.dispose() };
}
