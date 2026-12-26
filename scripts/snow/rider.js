import * as THREE from 'three';
import { SEAT_OFFSET } from './rides.js';

const unit = new THREE.BoxGeometry();
const materials = new Map();
function part(group, x, y, z, w, h, d, color, pitch = 0) {
  if (!materials.has(color)) materials.set(color, new THREE.MeshLambertMaterial({ color }));
  const piece = new THREE.Mesh(unit, materials.get(color));
  piece.scale.set(w, h, d);
  piece.position.set(x, y, z);
  piece.rotation.x = pitch;
  piece.castShadow = true;
  group.add(piece);
}

// All avatars face local +Z. Keep the equipment separate from skin and armor.
export function makeGear(mode) {
  const group = new THREE.Group();
  group.name = mode;
  if (mode === 'ski') {
    for (const side of [-1, 1]) {
      const x = side * 0.18;
      part(group, x, 0.06, 0, 0.15, 0.09, 1.95, 0xed2347);
      part(group, x, 0.135, 1.1, 0.15, 0.09, 0.3, 0xfcc047, -0.52);
      part(group, x, 0.11, -0.69, 0.16, 0.02, 0.17, 0xffffff);
      part(group, side * 0.51, 0.51, -0.51, 0.044, 1.24, 0.044, 0x254269, 0.76);
      part(group, side * 0.51, 0.15, -0.86, 0.15, 0.035, 0.15, 0xe83b46);
    }
  } else if (mode === 'sled' || mode === 'tandem') {
    const extra = mode === 'tandem' ? SEAT_OFFSET : 0;
    for (const side of [-1, 1]) {
      const x = side * 0.37;
      part(group, x, 0.08, 0, 0.1, 0.13, 1.9 + extra * 2, 0x24426c);
      part(group, x, 0.2, 1.1 + extra, 0.11, 0.14, 0.48, 0xec382d, -0.6);
      for (const z of [-0.55 - extra, 0.57 + extra]) part(group, x, 0.22, z, 0.12, 0.26, 0.13, 0xc45726);
      if (extra) {
        part(group, x, 0.22, 0, 0.12, 0.26, 0.13, 0xc45726);
        part(group, x, 0.54, -0.46, 0.1, 0.2, 1.2, 0xffcb51);
      }
    }
    for (let i = -2; i <= 2; i++) part(group, i * 0.19, 0.35, 0, 0.17, 0.1, 1.6 + extra * 2, 0xf9a545);
    if (extra) {
      for (const z of [-extra, extra]) part(group, 0, 0.415, z, 0.81, 0.05, 0.69, z > 0 ? 0xd33321 : 0x126c9c);
    }
    part(group, 0, 0.52, -0.68 - extra, 0.99, 0.36, 0.12, 0xc84524);
    part(group, 0, 0.36, 1.29 + extra, 0.93, 0.12, 0.11, 0xffba56);
  } else {
    part(group, 0, 0.11, 0.18, 0.85, 0.19, 1.28, 0xffbe3b);
    part(group, 0, 0.22, 0.87, 0.85, 0.16, 0.3, 0xfa612b, -0.65);
  }
  return group;
}

export function ridingPose(joints, mode, lean = 0) {
  const seated = mode !== 'ski';
  joints.handMount.visible = false;
  joints.leftLegPivot.rotation.x = joints.rightLegPivot.rotation.x = seated ? -1.46 : -0.1;
  joints.leftArmPivot.rotation.x = (seated ? -1 : -0.48) - lean * 0.22;
  joints.rightArmPivot.rotation.x = (seated ? -1 : -0.48) + lean * 0.22;
  joints.headGroup.rotation.x = seated ? 0.04 : -0.16;
  return mode === 'ski' ? 0.1 : mode === 'sled' ? -0.21 : -0.42;
}

export function resetPose(group, joints) {
  group.rotation.x = group.rotation.z = 0;
  joints.handMount.visible = true;
  for (const key of ['leftArmPivot', 'rightArmPivot', 'leftLegPivot', 'rightLegPivot', 'headGroup']) {
    joints[key].rotation.x = 0;
  }
}
