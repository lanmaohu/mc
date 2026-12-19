import * as THREE from 'three';

const unit = new THREE.BoxGeometry();
const wood = new THREE.MeshLambertMaterial({ color: 0xaa6d31 });
const grip = new THREE.MeshLambertMaterial({ color: 0x553720 });
const string = new THREE.MeshLambertMaterial({ color: 0xe5ddbd });

export function createBowModel() {
  const bow = new THREE.Group();
  const piece = (material, x, y, width, height, angle = 0) => {
    const mesh = new THREE.Mesh(unit, material);
    mesh.position.set(x, y, 0);
    mesh.scale.set(width, height, width);
    mesh.rotation.z = angle;
    mesh.frustumCulled = false;
    bow.add(mesh);
  };
  piece(grip, 0.18, 0, 0.085, 0.27);
  piece(wood, 0.12, 0.24, 0.065, 0.28, 0.47);
  piece(wood, 0.12, -0.24, 0.065, 0.28, -0.47);
  piece(wood, 0.02, 0.41, 0.05, 0.15, 0.7);
  piece(wood, 0.02, -0.41, 0.05, 0.15, -0.7);
  piece(string, -0.027, 0, 0.014, 0.91);
  return bow;
}
