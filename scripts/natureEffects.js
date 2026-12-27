import * as THREE from 'three';
import { uploadPrefix } from './dynamicGeometry.js';
import { getCoordinateHash } from './voxelTerrain.js';

// A soft halo around a bright square core. Particle positions stay in world
// space, so hills and walls occlude the lights like other transparent objects.
function glowTexture() {
  const size = 32, pixels = new Uint8Array(size * size * 4);
  for (let i = 0; i < size * size; i++) {
    const dx = i % size - 15.5, dy = Math.floor(i / size) - 15.5;
    const intensity = Math.max(Math.abs(dx), Math.abs(dy)) < 3 ? 1 :
      Math.max(0, 1 - Math.hypot(dx, dy) / 16) ** 3 * .8;
    pixels.set([255, 255, 255, Math.round(intensity * 255)], i * 4);
  }
  const texture = new THREE.DataTexture(pixels, size, size);
  texture.needsUpdate = true;
  return texture;
}

export class NatureEffects {
  time = 0;
  pose = new THREE.Object3D();

  constructor(scene) {
    this.petals = new THREE.InstancedMesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial(), 64);
    // Each tree contributes the same sixteen colors. Only the poses move.
    const color = new THREE.Color();
    for (let i=0;i<this.petals.instanceMatrix.count;i++) {
      this.petals.setColorAt(i,color.setHex((i%16)%3 ? 0xffaabe : 0xffe9d8));
    }
    const lights = new THREE.BufferGeometry();
    lights.setAttribute('position', new THREE.BufferAttribute(new Float32Array(64 * 3), 3));
    lights.setAttribute('color', new THREE.BufferAttribute(new Float32Array(64 * 3), 3));
    this.flies = new THREE.Points(lights, new THREE.PointsMaterial({
      size: .61, vertexColors: true, map: glowTexture(), depthWrite: false,
      transparent: true, blending: THREE.AdditiveBlending
    }));
    for (const obj of [this.petals, this.flies]) {
      obj.visible = false;
      obj.raycast = () => {};
      obj.frustumCulled = false;
      scene.add(obj);
    }
  }

  update(dt, phase, sites) {
    const { petals, flies, pose } = this;
    this.time += dt;
    const t = this.time;
    const dusk = THREE.MathUtils.clamp(Math.min((phase - .5) * 10, (1 - phase) * 14), 0, 1);
    const { position, color: tint } = flies.geometry.attributes;
    let n = 0, m = 0;
    for (const site of sites) {
      const { x, y, z, type, top } = site;
      if (type === 'peach' && n < petals.instanceMatrix.count) {
        for (let i = 0; i < 16; i++) {
          const phase = getCoordinateHash(327, x, i, z) * 6.28;
          const fall = (t * (.14 + .014 * (i % 4)) + i / 16 + phase * .04) % 1;
          const angle = i * 2.4 + phase * .1;
          const radius = 1.4 + (i % 3) * .46;
          pose.position.set(x + Math.cos(angle) * radius + .65 * Math.sin(t + phase) + fall * .65,
            THREE.MathUtils.lerp(top - .4, y - 1.65, fall),
            z + Math.sin(angle) * radius + .36 * Math.cos(t * 1.2 + i));
          pose.rotation.set(t * 1.7 + i, angle, t + phase);
          pose.scale.set(.12, .027, .075).multiplyScalar(Math.min(1, fall * 9, (1-fall) * 8));
          pose.updateMatrix();
          petals.setMatrixAt(n++, pose.matrix);
        }
      } else if (type === 'pond' && dusk > 0 && m < position.count) {
        for (let i = 0; i < 4; i++) {
          const angle = getCoordinateHash(592, x, i, z) * 6.28;
          const orbit = angle + t * (.33 + i * .07);
          const pulse = .56 + .44 * Math.sin(angle + t * 2.2);
          position.setXYZ(m, x + Math.sin(orbit) * 1.32, y - .2 + .5 * Math.sin(t + angle) + i * .23,
            z + Math.cos(orbit * .86) * 1.23);
          tint.setXYZ(m++, pulse, pulse, pulse * .19);
        }
      }
    }
    petals.count = n;
    petals.visible = n > 0;
    if (n) {
      uploadPrefix(petals.instanceMatrix,n);
      petals.material.color.setScalar(1 - .72 * dusk);
    }
    flies.geometry.setDrawRange(0, m);
    flies.visible = m > 0;
    if (m) {
      flies.material.opacity = dusk;
      uploadPrefix(position,m);
      uploadPrefix(tint,m);
    }
  }
}
