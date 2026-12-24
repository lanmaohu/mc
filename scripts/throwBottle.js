import * as THREE from 'three';

const cube = new THREE.BoxGeometry(1, 1, 1);
const models = new Map();

export function createThrowBottle(item) {
  if (!models.has(item.key)) {
    const group = new THREE.Group();
    const glass = new THREE.MeshLambertMaterial({ color: 0xc0ecff });
    const liquid = new THREE.MeshLambertMaterial({ color: item.color, emissive: item.color, emissiveIntensity: 0.28 });
    const stopper = new THREE.MeshLambertMaterial({ color: 0xac6034 });
    const shine = new THREE.MeshBasicMaterial({ color: 0xffffff });
    function box(mat, w, h, d, y, x = 0, z = 0) {
      const part = new THREE.Mesh(cube, mat);
      part.scale.set(w, h, d);
      part.position.set(x, y, z);
      group.add(part);
    }
    box(liquid, 0.23, 0.18, 0.18, -0.035);
    box(liquid, 0.17, 0.24, 0.16, -0.035);
    box(glass, 0.13, 0.09, 0.12, 0.1);
    box(glass, 0.17, 0.035, 0.15, 0.14);
    box(stopper, 0.11, 0.045, 0.1, 0.18);
    box(shine, 0.035, 0.07, 0.01, -0.015, -0.065, 0.091);
    models.set(item.key, group);
  }
  return models.get(item.key).clone();
}
