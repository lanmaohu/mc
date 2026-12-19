import * as THREE from 'three';

/**
 * 使用方块拼接一把 3D 像素铁剑模型，用于第 9 号快捷栏近战打怪。
 * @returns {THREE.Group}
 */
export function createVoxelSword(tier = 0) {
  const level = typeof tier === 'boolean' ? (tier ? 1 : 0) : Math.max(0, Math.min(3, tier | 0));
  const root = new THREE.Group();
  const sword = new THREE.Group();

  const unitBox = new THREE.BoxGeometry(1, 1, 1);

  const bladeColors = [0xd9e8f5, 0xfef08a, 0xbae6fd, 0xfed7aa];
  const emissives = [0x000000, 0x854d0e, 0x0284c7, 0xc2410c];
  const emissiveIntensities = [0, 0.35, 0.55, 0.72];

  const bladeMat = new THREE.MeshLambertMaterial({
    color: bladeColors[level],
    emissive: emissives[level],
    emissiveIntensity: emissiveIntensities[level]
  });
  const bladeEdgeMat = new THREE.MeshLambertMaterial({
    color: level >= 3 ? 0xfb923c : level === 2 ? 0x38bdf8 : level === 1 ? 0xfacc15 : 0x99b8d4,
    emissive: level >= 2 ? emissives[level] : 0x000000,
    emissiveIntensity: level >= 2 ? 0.45 : 0
  });
  const guardMat = new THREE.MeshLambertMaterial({ color: level >= 1 ? 0xd97706 : 0x5c6670 });
  const gripMat = new THREE.MeshLambertMaterial({ color: 0x6b4423 });
  const pommelMat = new THREE.MeshLambertMaterial({ color: level >= 2 ? 0xfacc15 : 0x3b4248 });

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

  if (level >= 1) {
    const auraColor = level >= 3 ? 0xf97316 : level === 2 ? 0x38bdf8 : 0xfde047;
    const auraMat = new THREE.MeshBasicMaterial({ color: auraColor, transparent: true, opacity: level >= 3 ? 0.9 : 0.78 });
    const count = level === 1 ? 3 : level === 2 ? 6 : 9;
    for (let i = 0; i < count; i++) {
      const a = (i / count) * Math.PI * 2;
      const r = 0.15 + (level >= 3 ? 0.03 : 0);
      const y = 0.25 + (i / count) * 0.85;
      const spark = new THREE.Mesh(unitBox, auraMat);
      spark.scale.setScalar(level >= 3 ? 0.065 : 0.05);
      spark.position.set(Math.cos(a) * r, y, Math.sin(a) * r);
      spark.rotation.set(0.78, 0.78, 0.78);
      sword.add(spark);
    }
  }

  // 调整到符合第一人称右手的斜前方角度（搭配 player.tool.container 的坐标系）
  sword.rotation.set(0.25, 0.15, -0.35);
  sword.position.set(0, 0.1, 0);
  root.add(sword);

  return root;
}
