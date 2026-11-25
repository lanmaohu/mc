import * as THREE from 'three';

/**
 * 使用方块拼接一把 3D 像素铁剑模型，用于第 9 号快捷栏近战打怪。
 * @returns {THREE.Group}
 */
export function createVoxelSword() {
  const root = new THREE.Group();
  const sword = new THREE.Group();

  const unitBox = new THREE.BoxGeometry(1, 1, 1);

  const bladeMat = new THREE.MeshLambertMaterial({ color: 0xd9e8f5 });
  const bladeEdgeMat = new THREE.MeshLambertMaterial({ color: 0x99b8d4 });
  const guardMat = new THREE.MeshLambertMaterial({ color: 0x5c6670 });
  const gripMat = new THREE.MeshLambertMaterial({ color: 0x6b4423 });
  const pommelMat = new THREE.MeshLambertMaterial({ color: 0x3b4248 });

  const addPart = (w, h, d, x, y, z, mat) => {
    const mesh = new THREE.Mesh(unitBox, mat);
    mesh.scale.set(w, h, d);
    mesh.position.set(x, y, z);
    mesh.castShadow = true;
    sword.add(mesh);
  };

  // 剑尾配重球
  addPart(0.16, 0.14, 0.14, 0, -0.34, 0, pommelMat);
  // 握柄
  addPart(0.11, 0.34, 0.11, 0, -0.1, 0, gripMat);
  // 护手横梁
  addPart(0.46, 0.11, 0.16, 0, 0.11, 0, guardMat);
  // 剑身主体
  addPart(0.18, 0.88, 0.08, 0, 0.6, 0, bladeMat);
  // 剑脊纹理
  addPart(0.08, 0.84, 0.10, 0, 0.6, 0, bladeEdgeMat);
  // 剑尖
  addPart(0.11, 0.14, 0.07, 0, 1.1, 0, bladeMat);

  // 调整到符合第一人称右手的斜前方角度（搭配 player.tool.container 的坐标系）
  sword.rotation.set(0.25, 0.15, -0.35);
  sword.position.set(0, 0.1, 0);
  root.add(sword);

  return root;
}
