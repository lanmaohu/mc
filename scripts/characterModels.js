import * as THREE from 'three';
import { ROLES } from './roles.js';
export { getSkinType } from './roles.js';

const UNIT_BOX = new THREE.BoxGeometry(1, 1, 1);

function makeBox(w, h, d, material, x = 0, y = 0, z = 0) {
  const mesh = new THREE.Mesh(UNIT_BOX, material);
  mesh.scale.set(w, h, d);
  mesh.position.set(x, y, z);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.frustumCulled = false;
  return mesh;
}

/**
 * 创建威武版·如意金箍棒（加粗加长、两头厚重金箍镶嵌、高耸过肩、气势磅礴）
 * @param {boolean} awakened 是否已觉醒强化
 * @returns {THREE.Group}
 */
export function createRuyiJinguBang(tier = false) {
  const level = typeof tier === 'boolean' ? (tier ? 1 : 0) : Math.max(0, Math.min(3, tier | 0));
  const awakened = level > 0;
  const root = new THREE.Group();
  const staff = new THREE.Group();

  const goldMat = new THREE.MeshLambertMaterial({
    color: level >= 3 ? 0xfb923c : awakened ? 0xffea00 : 0xffd700,
    emissive: level >= 3 ? 0xc2410c : level === 2 ? 0x0284c7 : awakened ? 0x854d0e : 0x000000,
    emissiveIntensity: level >= 3 ? 0.7 : level === 2 ? 0.55 : awakened ? 0.45 : 0
  });
  const redMat = new THREE.MeshLambertMaterial({
    color: level >= 3 ? 0xef4444 : awakened ? 0xdc2626 : 0x991b1b,
    emissive: level >= 3 ? 0x9a3412 : awakened ? 0x7f1d1d : 0x000000,
    emissiveIntensity: level >= 3 ? 0.55 : awakened ? 0.35 : 0
  });
  const brightGoldMat = new THREE.MeshLambertMaterial({ color: 0xffea00 });
  const runeMat = new THREE.MeshLambertMaterial({ color: 0xfef08a });

  // 主杆长 1.55，粗度 0.125
  const midStaff = makeBox(0.125, 1.55, 0.125, redMat, 0, 0.65, 0);

  // 顶端巨型金箍 (高 0.38, 粗 0.155)
  const topGold = makeBox(0.155, 0.38, 0.155, goldMat, 0, 1.55, 0);
  const topRing1 = makeBox(0.175, 0.07, 0.175, brightGoldMat, 0, 1.68, 0);
  const topRing2 = makeBox(0.175, 0.07, 0.175, runeMat, 0, 1.42, 0);

  // 底端金箍 (高 0.38, 粗 0.155)
  const btmGold = makeBox(0.155, 0.38, 0.155, goldMat, 0, -0.22, 0);
  const btmRing1 = makeBox(0.175, 0.07, 0.175, brightGoldMat, 0, -0.34, 0);
  const btmRing2 = makeBox(0.175, 0.07, 0.175, runeMat, 0, -0.09, 0);

  staff.add(midStaff, topGold, topRing1, topRing2, btmGold, btmRing1, btmRing2);

  // 觉醒特效：按阶数区分 1 阶金芒 / 2 阶苍蓝光环 / 3 阶炽焰流光
  if (awakened) {
    const auraColor = level >= 3 ? 0xf97316 : level === 2 ? 0x38bdf8 : 0xfde047;
    const auraMat = new THREE.MeshBasicMaterial({ color: auraColor, transparent: true, opacity: level >= 3 ? 0.92 : 0.85 });
    const count = level >= 3 ? 12 : level === 2 ? 10 : 7;
    for (let i = 0; i < count; i++) {
      const a = (i / count) * Math.PI * 2;
      const r = level >= 2 ? 0.21 : 0.18;
      const y = -0.1 + (i / count) * 1.8;
      const gem = makeBox(level >= 3 ? 0.08 : 0.065, level >= 3 ? 0.08 : 0.065, level >= 3 ? 0.08 : 0.065, auraMat, Math.cos(a) * r, y, Math.sin(a) * r);
      gem.rotation.set(0.78, 0.78, 0.78);
      staff.add(gem);
    }
    if (level >= 2) {
      const ringMat = new THREE.MeshBasicMaterial({ color: level >= 3 ? 0xfef08a : 0x7dd3fc, transparent: true, opacity: 0.72 });
      staff.add(makeBox(0.32, 0.04, 0.32, ringMat, 0, 1.48, 0));
      staff.add(makeBox(0.32, 0.04, 0.32, ringMat, 0, -0.16, 0));
    }
  }

  // 调整倾斜与重心，手握在中下段，上端高过头顶
  staff.rotation.set(0.24, 0.08, -0.2);
  staff.position.set(0, 0.12, 0);
  root.add(staff);

  return root;
}

/**
 * 创建霸气版·九齿钉耙（巨型排耙、长柄玄铁、九枚硕大冷钢利齿）
 * @param {boolean} awakened 是否已觉醒强化
 * @returns {THREE.Group}
 */
export function createNineTeethRake(tier = false) {
  const level = typeof tier === 'boolean' ? (tier ? 1 : 0) : Math.max(0, Math.min(3, tier | 0));
  const awakened = level > 0;
  const root = new THREE.Group();
  const rake = new THREE.Group();

  const handleMat = new THREE.MeshLambertMaterial({ color: 0x3f3830 });
  const ironMat = new THREE.MeshLambertMaterial({ color: 0x222226 });
  const steelMat = new THREE.MeshLambertMaterial({
    color: level >= 3 ? 0xffedd5 : awakened ? 0xffffff : 0xf8fafc,
    emissive: level >= 3 ? 0xc2410c : level === 2 ? 0x0284c7 : awakened ? 0x0284c7 : 0x000000,
    emissiveIntensity: level >= 3 ? 0.65 : level === 2 ? 0.5 : awakened ? 0.35 : 0
  });
  const goldHeadMat = new THREE.MeshLambertMaterial({
    color: level >= 3 ? 0xfb923c : awakened ? 0xffea00 : 0xf59e0b,
    emissive: level >= 3 ? 0x9a3412 : awakened ? 0x854d0e : 0x000000,
    emissiveIntensity: level >= 3 ? 0.6 : awakened ? 0.45 : 0
  });
  const decoMat = new THREE.MeshLambertMaterial({ color: 0xfde047 });

  // 粗壮玄铁长柄 (长 1.85，粗 0.11)
  const handle = makeBox(0.11, 1.85, 0.11, handleMat, 0, 0.65, 0);

  // 耙头加固巨座 (T型粗重连接法兰)
  const socket = makeBox(0.19, 0.22, 0.19, ironMat, 0, 1.48, 0);
  const socketGold = makeBox(0.21, 0.08, 0.21, goldHeadMat, 0, 1.54, 0);

  // 巨型耙头横梁 (宽 1.08，厚重金钢铁座)
  const crossbeam = makeBox(1.08, 0.14, 0.18, goldHeadMat, 0, 1.62, 0);
  const crossbeamEdgeL = makeBox(0.08, 0.18, 0.2, decoMat, -0.52, 1.62, 0);
  const crossbeamEdgeR = makeBox(0.08, 0.18, 0.2, decoMat, 0.52, 1.62, 0);

  rake.add(handle, socket, socketGold, crossbeam, crossbeamEdgeL, crossbeamEdgeR);

  // 9 枚巨大而锋利的银刃长齿 (横向跨越 0.96m，直刺前伸)
  const prongCount = 9;
  const startX = -0.46;
  const stepX = 0.92 / (prongCount - 1);

  for (let i = 0; i < prongCount; i++) {
    const px = startX + i * stepX;
    // 主齿根部直刃 (长 0.44，粗 0.055)
    const prong = makeBox(0.055, 0.44, 0.065, steelMat, px, 1.82, 0.04);
    // 锋利前勾尖刃 (向前探出 0.14)
    const prongTip = makeBox(0.05, 0.07, 0.14, steelMat, px, 2.01, 0.1);
    rake.add(prong, prongTip);
  }

  // 觉醒特效：按阶数区分 1 阶金芒 / 2 阶冰蓝罡气 / 3 阶炽焰齿锋
  if (awakened) {
    const auraColor = level >= 3 ? 0xf97316 : level === 2 ? 0x38bdf8 : 0xfde047;
    const auraMat = new THREE.MeshBasicMaterial({ color: auraColor, transparent: true, opacity: level >= 3 ? 0.92 : 0.85 });
    for (let i = 0; i < 9; i++) {
      const px = startX + i * stepX;
      const spark = makeBox(level >= 3 ? 0.08 : 0.06, level >= 3 ? 0.08 : 0.06, level >= 3 ? 0.08 : 0.06, auraMat, px, 2.04, 0.13);
      spark.rotation.set(0.78, 0.78, 0.78);
      rake.add(spark);
    }
    if (level >= 2) {
      const beamMat = new THREE.MeshBasicMaterial({ color: level >= 3 ? 0xfef08a : 0x7dd3fc, transparent: true, opacity: 0.65 });
      rake.add(makeBox(1.16, 0.04, 0.24, beamMat, 0, 1.62, 0));
    }
  }

  // 调整整体倾角与握持位置
  rake.rotation.set(0.22, 0.1, -0.24);
  rake.position.set(0, 0.1, 0);
  root.add(rake);

  return root;
}

/**
 * 拼装齐天大圣·孙悟空 3D 方块身体（凤翅紫金冠翎毛、黄金甲、虎皮裙、大红披风）
 * @param {THREE.Group} modelGroup 待装配的容器
 * @returns {Object} 包含动画关节引用的对象
 */
export function buildWukongAvatar(modelGroup) {
  // 材质
  const furMat = new THREE.MeshLambertMaterial({ color: 0x92400e }); // 金猴毛色
  const faceMat = new THREE.MeshLambertMaterial({ color: 0xfbbf24 }); // 猴面肉色
  const goldArmorMat = new THREE.MeshLambertMaterial({ color: 0xf59e0b }); // 锁子黄金甲
  const goldDecoMat = new THREE.MeshLambertMaterial({ color: 0xffd700 }); // 金箍与肩吞
  const tigerMat = new THREE.MeshLambertMaterial({ color: 0xd97706 }); // 虎皮底
  const tigerStripeMat = new THREE.MeshLambertMaterial({ color: 0x1c1917 }); // 虎皮黑纹
  const capeMat = new THREE.MeshLambertMaterial({ color: 0xd90429 }); // 大红披风
  const pantMat = new THREE.MeshLambertMaterial({ color: 0xb45309 }); // 战裤
  const bootMat = new THREE.MeshLambertMaterial({ color: 0x1e293b }); // 步云履
  const eyeRimMat = new THREE.MeshBasicMaterial({ color: 0xef4444 }); // 火眼金睛火红圈
  const eyeGoldMat = new THREE.MeshBasicMaterial({ color: 0xfef08a }); // 火眼金睛金瞳
  const featherRedMat = new THREE.MeshLambertMaterial({ color: 0xd90429 });
  const featherYellowMat = new THREE.MeshLambertMaterial({ color: 0xfde047 });

  const joints = {};

  // 1. 双腿
  const leftLegPivot = new THREE.Group();
  leftLegPivot.position.set(-0.14, 0.68, 0);
  const leftLeg = makeBox(0.24, 0.68, 0.24, pantMat, 0, -0.34, 0);
  const leftBoot = makeBox(0.26, 0.26, 0.26, bootMat, 0, -0.55, 0.01);
  leftLegPivot.add(leftLeg, leftBoot);
  modelGroup.add(leftLegPivot);
  joints.leftLegPivot = leftLegPivot;

  const rightLegPivot = new THREE.Group();
  rightLegPivot.position.set(0.14, 0.68, 0);
  const rightLeg = makeBox(0.24, 0.68, 0.24, pantMat, 0, -0.34, 0);
  const rightBoot = makeBox(0.26, 0.26, 0.26, bootMat, 0, -0.55, 0.01);
  rightLegPivot.add(rightLeg, rightBoot);
  modelGroup.add(rightLegPivot);
  joints.rightLegPivot = rightLegPivot;

  // 2. 躯干（黄金甲 + 虎皮裙腰围 + 飘逸大红披风）
  const torso = makeBox(0.54, 0.68, 0.28, goldArmorMat, 0, 1.02, 0);
  // 胸前护心镜
  const mirror = makeBox(0.26, 0.26, 0.03, goldDecoMat, 0, 1.12, 0.15);
  // 虎皮围裙
  const tigerSkirt = makeBox(0.56, 0.22, 0.3, tigerMat, 0, 0.78, 0);
  const stripe1 = makeBox(0.08, 0.18, 0.31, tigerStripeMat, -0.14, 0.78, 0);
  const stripe2 = makeBox(0.08, 0.18, 0.31, tigerStripeMat, 0.14, 0.78, 0);
  // 背后大红披风 (向后微扬)
  const cape = makeBox(0.5, 0.92, 0.04, capeMat, 0, 0.88, -0.17);
  cape.rotation.x = -0.15;
  modelGroup.add(torso, mirror, tigerSkirt, stripe1, stripe2, cape);

  // 3. 头部（猴脸、金箍环、两根长翎毛）
  const headGroup = new THREE.Group();
  headGroup.position.set(0, 1.58, 0);
  const head = makeBox(0.46, 0.46, 0.46, furMat, 0, 0, 0);
  // 猴面桃心脸
  const face = makeBox(0.38, 0.34, 0.06, faceMat, 0, -0.04, 0.22);
  // 金箍环 (额头一周)
  const bandFront = makeBox(0.48, 0.07, 0.03, goldDecoMat, 0, 0.12, 0.23);
  const bandBack = makeBox(0.48, 0.07, 0.03, goldDecoMat, 0, 0.12, -0.23);
  const bandLeft = makeBox(0.03, 0.07, 0.48, goldDecoMat, -0.23, 0.12, 0);
  const bandRight = makeBox(0.03, 0.07, 0.48, goldDecoMat, 0.23, 0.12, 0);

  // 火眼金睛
  const lEyeRim = makeBox(0.12, 0.08, 0.04, eyeRimMat, -0.11, -0.02, 0.245);
  const rEyeRim = makeBox(0.12, 0.08, 0.04, eyeRimMat, 0.11, -0.02, 0.245);
  const lPupil = makeBox(0.06, 0.06, 0.05, eyeGoldMat, -0.11, -0.02, 0.248);
  const rPupil = makeBox(0.06, 0.06, 0.05, eyeGoldMat, 0.11, -0.02, 0.248);

  headGroup.add(head, face, bandFront, bandBack, bandLeft, bandRight, lEyeRim, rEyeRim, lPupil, rPupil);

  // 两根帅气的凤翅紫金冠翎毛（从头顶斜向后扬）
  const buildFeather = (dirX) => {
    const feather = new THREE.Group();
    feather.position.set(dirX * 0.12, 0.24, 0);
    // 第一段向外上方
    const seg1 = makeBox(0.04, 0.24, 0.04, featherYellowMat, 0, 0.12, -0.05);
    seg1.rotation.set(-0.35, 0, -dirX * 0.25);
    // 第二段向后弧弯
    const seg2 = makeBox(0.035, 0.34, 0.035, featherRedMat, dirX * 0.05, 0.32, -0.22);
    seg2.rotation.set(-0.7, 0, -dirX * 0.15);
    // 第三段尾尖
    const seg3 = makeBox(0.04, 0.2, 0.03, featherYellowMat, dirX * 0.08, 0.48, -0.42);
    seg3.rotation.set(-0.95, 0, -dirX * 0.05);
    feather.add(seg1, seg2, seg3);
    return feather;
  };

  headGroup.add(buildFeather(1), buildFeather(-1));
  modelGroup.add(headGroup);
  joints.headGroup = headGroup;

  // 4. 双臂
  const leftArmPivot = new THREE.Group();
  leftArmPivot.position.set(-0.4, 1.32, 0);
  const leftArm = makeBox(0.22, 0.64, 0.22, goldArmorMat, 0, -0.26, 0);
  const leftHand = makeBox(0.2, 0.18, 0.2, furMat, 0, -0.54, 0);
  const leftBracer = makeBox(0.24, 0.18, 0.24, goldDecoMat, 0, -0.42, 0);
  leftArmPivot.add(leftArm, leftHand, leftBracer);
  modelGroup.add(leftArmPivot);
  joints.leftArmPivot = leftArmPivot;

  const rightArmPivot = new THREE.Group();
  rightArmPivot.position.set(0.4, 1.32, 0);
  const rightArm = makeBox(0.22, 0.64, 0.22, goldArmorMat, 0, -0.26, 0);
  const rightHand = makeBox(0.2, 0.18, 0.2, furMat, 0, -0.54, 0);
  const rightBracer = makeBox(0.24, 0.18, 0.24, goldDecoMat, 0, -0.42, 0);
  rightArmPivot.add(rightArm, rightHand, rightBracer);

  const handMount = new THREE.Group();
  handMount.position.set(0, -0.52, 0.16);
  rightArmPivot.add(handMount);
  modelGroup.add(rightArmPivot);
  joints.rightArmPivot = rightArmPivot;
  joints.handMount = handMount;
  joints.coveredByArmor = { head: [bandFront, bandBack, bandLeft, bandRight], chest: [cape, mirror, tigerSkirt, stripe1, stripe2] };

  return joints;
}

/**
 * 拼装天蓬元帅·猪八戒 3D 方块身体（黑僧帽、扇风大耳、拱嘴圆鼻、圆滚滚大肚腩、敞怀黑袍）
 * @param {THREE.Group} modelGroup 待装配的容器
 * @returns {Object} 包含动画关节引用的对象
 */
export function buildBajieAvatar(modelGroup) {
  // 材质
  const skinMat = new THREE.MeshLambertMaterial({ color: 0xfbcfe8 }); // 肉粉色
  const snoutMat = new THREE.MeshLambertMaterial({ color: 0xf472b6 }); // 猪鼻子粉色
  const nostrilMat = new THREE.MeshLambertMaterial({ color: 0x831843 }); // 鼻孔深色
  const robeMat = new THREE.MeshLambertMaterial({ color: 0x18181b }); // 黑色敞怀僧袍
  const sashMat = new THREE.MeshLambertMaterial({ color: 0xa16207 }); // 棕黄色粗布腰带
  const shoeMat = new THREE.MeshLambertMaterial({ color: 0x27272a }); // 僧履
  const capMat = new THREE.MeshLambertMaterial({ color: 0x18181b }); // 黑色僧帽
  const eyePupilMat = new THREE.MeshBasicMaterial({ color: 0x09090b });
  const eyeWhiteMat = new THREE.MeshBasicMaterial({ color: 0xffffff });

  const joints = {};

  // 1. 粗壮双腿
  const leftLegPivot = new THREE.Group();
  leftLegPivot.position.set(-0.16, 0.68, 0);
  const leftLeg = makeBox(0.28, 0.68, 0.28, robeMat, 0, -0.34, 0);
  const leftShoe = makeBox(0.3, 0.24, 0.32, shoeMat, 0, -0.56, 0.02);
  leftLegPivot.add(leftLeg, leftShoe);
  modelGroup.add(leftLegPivot);
  joints.leftLegPivot = leftLegPivot;

  const rightLegPivot = new THREE.Group();
  rightLegPivot.position.set(0.16, 0.68, 0);
  const rightLeg = makeBox(0.28, 0.68, 0.28, robeMat, 0, -0.34, 0);
  const rightShoe = makeBox(0.3, 0.24, 0.32, shoeMat, 0, -0.56, 0.02);
  rightLegPivot.add(rightLeg, rightShoe);
  modelGroup.add(rightLegPivot);
  joints.rightLegPivot = rightLegPivot;

  // 2. 宽厚躯干 + 标志性圆滚滚大肚腩
  // 基础躯干（比普通人更宽厚：宽 0.64，深 0.36）
  const torso = makeBox(0.64, 0.68, 0.36, robeMat, 0, 1.02, 0);
  // 前凸圆滚滚大肚子（肉粉色，肚腩突出 0.12）
  const fatBelly = makeBox(0.48, 0.38, 0.18, skinMat, 0, 0.95, 0.18);
  // 敞怀黑袍两侧衣襟
  const leftFlap = makeBox(0.12, 0.44, 0.19, robeMat, -0.26, 0.98, 0.15);
  const rightFlap = makeBox(0.12, 0.44, 0.19, robeMat, 0.26, 0.98, 0.15);
  // 腰间粗布带
  const sash = makeBox(0.66, 0.12, 0.42, sashMat, 0, 0.74, 0.04);

  modelGroup.add(torso, fatBelly, leftFlap, rightFlap, sash);

  // 3. 头部（大招风耳、凸出猪猪大鼻子、黑色僧帽）
  const headGroup = new THREE.Group();
  headGroup.position.set(0, 1.58, 0);
  const head = makeBox(0.48, 0.46, 0.46, skinMat, 0, 0, 0);

  // 黑色小僧帽
  const cap = makeBox(0.44, 0.14, 0.44, capMat, 0, 0.24, 0);
  const capTop = makeBox(0.28, 0.08, 0.28, capMat, 0, 0.33, 0);

  // 标志性两只大圆招风耳 (往外展开并微翘)
  const leftEar = makeBox(0.16, 0.26, 0.06, snoutMat, -0.31, 0.04, 0.04);
  leftEar.rotation.set(0, 0.35, -0.25);
  const rightEar = makeBox(0.16, 0.26, 0.06, snoutMat, 0.31, 0.04, 0.04);
  rightEar.rotation.set(0, -0.35, 0.25);

  // 标志性猪猪大拱嘴鼻子 (向前突出 0.12)
  const snout = makeBox(0.24, 0.16, 0.16, snoutMat, 0, -0.06, 0.28);
  // 两个黑孔
  const lNostril = makeBox(0.045, 0.06, 0.02, nostrilMat, -0.055, -0.06, 0.365);
  const rNostril = makeBox(0.045, 0.06, 0.02, nostrilMat, 0.055, -0.06, 0.365);

  // 眼睛
  const lWhite = makeBox(0.09, 0.07, 0.03, eyeWhiteMat, -0.11, 0.08, 0.235);
  const rWhite = makeBox(0.09, 0.07, 0.03, eyeWhiteMat, 0.11, 0.08, 0.235);
  const lPupil = makeBox(0.05, 0.05, 0.035, eyePupilMat, -0.11, 0.08, 0.24);
  const rPupil = makeBox(0.05, 0.05, 0.035, eyePupilMat, 0.11, 0.08, 0.24);

  headGroup.add(head, cap, capTop, leftEar, rightEar, snout, lNostril, rNostril, lWhite, rWhite, lPupil, rPupil);
  joints.coveredByArmor = { head: [cap, capTop], chest: [fatBelly, leftFlap, rightFlap, sash] };
  modelGroup.add(headGroup);
  joints.headGroup = headGroup;

  // 4. 双臂（黑色宽袍袖 + 粗实肉手）
  const leftArmPivot = new THREE.Group();
  leftArmPivot.position.set(-0.46, 1.32, 0);
  const leftSleeve = makeBox(0.26, 0.54, 0.26, robeMat, 0, -0.22, 0);
  const leftHand = makeBox(0.24, 0.2, 0.24, skinMat, 0, -0.55, 0);
  leftArmPivot.add(leftSleeve, leftHand);
  modelGroup.add(leftArmPivot);
  joints.leftArmPivot = leftArmPivot;

  const rightArmPivot = new THREE.Group();
  rightArmPivot.position.set(0.46, 1.32, 0);
  const rightSleeve = makeBox(0.26, 0.54, 0.26, robeMat, 0, -0.22, 0);
  const rightHand = makeBox(0.24, 0.2, 0.24, skinMat, 0, -0.55, 0);
  rightArmPivot.add(rightSleeve, rightHand);

  const handMount = new THREE.Group();
  handMount.position.set(0, -0.52, 0.16);
  rightArmPivot.add(handMount);
  modelGroup.add(rightArmPivot);
  joints.rightArmPivot = rightArmPivot;
  joints.handMount = handMount;

  return joints;
}

/**
 * 拼装经典默认史蒂夫方块人
 * @param {THREE.Group} modelGroup 待装配的容器
 * @param {number} armorColor 护甲颜色
 * @returns {Object} 包含动画关节引用的对象
 */
export function buildSteveAvatar(modelGroup, armorColor = 0xe11d48) {
  const skinMat = new THREE.MeshLambertMaterial({ color: 0xf1c29b });
  const hairMat = new THREE.MeshLambertMaterial({ color: 0x2d241e });
  const torsoMat = new THREE.MeshLambertMaterial({ color: armorColor });
  const legMat = new THREE.MeshLambertMaterial({ color: 0x263248 });
  const eyeMat = new THREE.MeshBasicMaterial({ color: 0x1e293b });
  const eyeWhiteMat = new THREE.MeshBasicMaterial({ color: 0xffffff });

  const joints = {};

  // 双腿
  const leftLegPivot = new THREE.Group();
  leftLegPivot.position.set(-0.14, 0.68, 0);
  const leftLeg = makeBox(0.24, 0.68, 0.24, legMat, 0, -0.34, 0);
  leftLegPivot.add(leftLeg);
  modelGroup.add(leftLegPivot);
  joints.leftLegPivot = leftLegPivot;

  const rightLegPivot = new THREE.Group();
  rightLegPivot.position.set(0.14, 0.68, 0);
  const rightLeg = makeBox(0.24, 0.68, 0.24, legMat, 0, -0.34, 0);
  rightLegPivot.add(rightLeg);
  modelGroup.add(rightLegPivot);
  joints.rightLegPivot = rightLegPivot;

  // 躯干
  const torso = makeBox(0.54, 0.68, 0.28, torsoMat, 0, 1.02, 0);
  modelGroup.add(torso);

  // 头部
  const headGroup = new THREE.Group();
  headGroup.position.set(0, 1.58, 0);
  const head = makeBox(0.46, 0.46, 0.46, skinMat, 0, 0, 0);
  const hairTop = makeBox(0.48, 0.14, 0.48, hairMat, 0, 0.18, 0);
  const hairBack = makeBox(0.48, 0.34, 0.12, hairMat, 0, 0.04, -0.19);
  const lWhite = makeBox(0.1, 0.06, 0.03, eyeWhiteMat, -0.11, 0.02, 0.225);
  const rWhite = makeBox(0.1, 0.06, 0.03, eyeWhiteMat, 0.11, 0.02, 0.225);
  const lPupil = makeBox(0.05, 0.05, 0.035, eyeMat, -0.1, 0.02, 0.228);
  const rPupil = makeBox(0.05, 0.05, 0.035, eyeMat, 0.1, 0.02, 0.228);
  headGroup.add(head, hairTop, hairBack, lWhite, rWhite, lPupil, rPupil);
  joints.coveredByArmor = { head: [hairTop, hairBack] };
  modelGroup.add(headGroup);
  joints.headGroup = headGroup;

  // 双臂
  const leftArmPivot = new THREE.Group();
  leftArmPivot.position.set(-0.4, 1.32, 0);
  const leftArm = makeBox(0.22, 0.64, 0.22, skinMat, 0, -0.26, 0);
  leftArmPivot.add(leftArm);
  modelGroup.add(leftArmPivot);
  joints.leftArmPivot = leftArmPivot;

  const rightArmPivot = new THREE.Group();
  rightArmPivot.position.set(0.4, 1.32, 0);
  const rightArm = makeBox(0.22, 0.64, 0.22, skinMat, 0, -0.26, 0);
  rightArmPivot.add(rightArm);

  const handMount = new THREE.Group();
  handMount.position.set(0, -0.52, 0.16);
  rightArmPivot.add(handMount);
  modelGroup.add(rightArmPivot);
  joints.rightArmPivot = rightArmPivot;
  joints.handMount = handMount;

  return joints;
}

// 沙悟净。四肢沿用普通体型的装备挂点，发箍、念珠和衣襟在穿甲时收起。
export function buildShasengAvatar(body) {
  const mat = color => new THREE.MeshLambertMaterial({ color });
  const skin = mat(0xbf7346), hair = mat(0x972c1a), copper = mat(0xde5521);
  const robe = mat(0x127879), lapel = mat(0x40cbbb), indigo = mat(0x142a48);
  const boots = mat(0x241c26), gold = mat(0xf4ad31), ivory = mat(0xffedbe);
  const pupil = new THREE.MeshBasicMaterial({ color: 0x1b1520 });
  const joints = {};
  const head = new THREE.Group();
  head.name = 'shaseng';
  head.position.y = 1.59;
  body.add(head);
  joints.headGroup = head;
  head.add(makeBox(0.46, 0.46, 0.45, skin));
  const crown = new THREE.Group();
  crown.add(
    makeBox(0.49, 0.13, 0.48, hair, 0, 0.207, 0),
    makeBox(0.36, 0.07, 0.35, copper, 0, 0.287, -0.018),
    makeBox(0.49, 0.41, 0.1, hair, 0, 0.001, -0.208),
    makeBox(0.516, 0.071, 0.528, gold, 0, 0.141, 0),
    makeBox(0.092, 0.092, 0.03, gold, 0, 0.141, 0.266),
    makeBox(0.049, 0.049, 0.03, lapel, 0, 0.141, 0.277)
  );
  crown.children.at(-1).rotation.z = Math.PI / 4;
  head.add(crown);
  // 分层赤须，眉峰向外上扬。
  head.add(
    makeBox(0.39, 0.13, 0.099, hair, 0, -0.176, 0.24),
    makeBox(0.289, 0.105, 0.083, hair, 0, -0.276, 0.238),
    makeBox(0.16, 0.09, 0.075, copper, 0, -0.34, 0.236),
    makeBox(0.096, 0.042, 0.02, boots, 0, -0.163, 0.29),
    makeBox(0.071, 0.077, 0.064, skin, 0, -0.058, 0.243)
  );
  const mantle = new THREE.Group();
  mantle.add(
    makeBox(0.54, 0.117, 0.33, indigo, 0, 0.77, 0),
    makeBox(0.126, 0.09, 0.036, gold, 0, 0.77, 0.181),
    makeBox(0.061, 0.047, 0.039, robe, 0, 0.77, 0.186),
    makeBox(0.39, 0.54, 0.045, indigo, 0, 1.066, -0.161),
    makeBox(0.39, 0.042, 0.05, gold, 0, 0.872, -0.164)
  );
  body.add(makeBox(0.51, 0.68, 0.29, robe, 0, 1.02, 0), mantle);
  for (const sign of [-1, 1]) {
    const side = sign < 0 ? 'left' : 'right';
    const brow = makeBox(0.143, 0.04, 0.032, hair, sign * 0.11, 0.065, 0.238);
    brow.rotation.z = sign * 0.2;
    head.add(brow,
      makeBox(0.107, 0.063, 0.02, ivory, sign * 0.105, 0.006, 0.23),
      makeBox(0.048, 0.061, 0.02, pupil, sign * 0.092, 0.006, 0.243),
      makeBox(0.068, 0.145, 0.074, hair, sign * 0.194, -0.086, 0.217),
      makeBox(0.136, 0.052, 0.037, copper, sign * 0.08, -0.111, 0.295)
    );
    crown.add(makeBox(0.062, 0.14, 0.088, skin, sign * 0.244, -0.039, 0.018),
      makeBox(0.056, 0.072, 0.05, gold, sign * 0.253, -0.124, 0.056));
    const trim = makeBox(0.078, 0.54, 0.034, lapel, sign * 0.079, 1.105, 0.159);
    trim.rotation.z = sign * 0.44;
    mantle.add(trim);
    const arm = new THREE.Group();
    arm.position.set(sign * 0.39, 1.32, 0);
    arm.add(makeBox(0.24, 0.44, 0.25, robe, 0, -0.164, 0),
      makeBox(0.25, 0.112, 0.26, indigo, 0, -0.41, 0),
      makeBox(0.252, 0.033, 0.263, gold, 0, -0.372, 0),
      makeBox(0.203, 0.19, 0.21, skin, 0, -0.557, 0));
    const leg = new THREE.Group();
    leg.position.set(sign * 0.134, 0.68, 0);
    leg.add(makeBox(0.24, 0.655, 0.24, indigo, 0, -0.33, 0),
      makeBox(0.247, 0.13, 0.255, robe, 0, -0.065, 0),
      makeBox(0.25, 0.04, 0.258, lapel, 0, -0.14, 0),
      makeBox(0.246, 0.164, 0.29, boots, 0, -0.598, 0.023),
      makeBox(0.246, 0.062, 0.246, ivory, 0, -0.48, 0));
    body.add(leg, arm);
    joints[side + 'LegPivot'] = leg;
    joints[side + 'ArmPivot'] = arm;
  }
  // 九枚念珠沿衣领垂下，中央为金色主珠。
  for (let i = -4; i <= 4; i++) {
    const angle = i * 0.38;
    const size = i === 0 ? 0.107 : 0.083;
    const bead = makeBox(size, size, size, i === 0 ? gold : ivory,
      0.25 * Math.sin(angle), 1.31 - 0.381 * Math.cos(angle), 0.214);
    bead.rotation.set(0.23, 0.38, angle);
    mantle.add(bead);
  }
  joints.handMount = new THREE.Group();
  joints.handMount.position.set(0, -0.545, 0.137);
  joints.rightArmPivot.add(joints.handMount);
  joints.coveredByArmor = { head: [crown], chest: [mantle] };
  return joints;
}

export function createMoonSpade(tier = 0) {
  const level = Math.max(0, Math.min(3, tier | 0));
  const root = new THREE.Group();
  root.name = '月牙铲';
  const shaft = new THREE.Group();
  const wood = new THREE.MeshLambertMaterial({ color: 0x273451 });
  const gold = new THREE.MeshLambertMaterial({ color: 0xf4ab34 });
  const blade = new THREE.MeshLambertMaterial({
    color: [0xb2d9de, 0xffe58a, 0x95eaff, 0xffb364][level],
    emissive: [0x345060, 0x98560d, 0x0585c8, 0xe73c09][level], emissiveIntensity: 0.72
  });
  shaft.add(makeBox(0.083, 1.72, 0.083, wood, 0, 0.223),
    makeBox(0.113, 0.24, 0.113, gold, 0, 0.954),
    makeBox(0.19, 0.155, 0.088, blade, 0, -0.66),
    makeBox(0.26, 0.111, 0.082, blade, 0, -0.763));
  for (const y of [-0.562, -0.48, 0.39, 0.81, 1.026]) {
    shaft.add(makeBox(0.134, 0.048, 0.134, gold, 0, y));
  }
  // 两侧逐级上挑，月牙内缘镂空。
  shaft.add(makeBox(0.31, 0.13, 0.09, blade, 0, 1.115));
  for (const side of [-1, 1]) {
    shaft.add(makeBox(0.126, 0.148, 0.087, blade, side * 0.194, 1.177),
      makeBox(0.092, 0.144, 0.082, blade, side * 0.275, 1.261),
      makeBox(0.058, 0.124, 0.076, blade, side * 0.319, 1.373));
  }
  shaft.rotation.set(-0.2, 0, -0.155);
  root.add(shaft);
  return root;
}

// 法冠、袈裟和两片衣摆分别随头、胸、腿部装备显隐，避免穿甲时穿模。
export function buildTangsengAvatar(body) {
  const mat = color => new THREE.MeshLambertMaterial({ color });
  const skin = mat(0xffc48f), blush = mat(0xe7885f), ink = mat(0x392330);
  const red = mat(0xcd2922), wine = mat(0x861c22), saffron = mat(0xef8b1d);
  const gold = mat(0xffbf32), light = mat(0xffe590), ivory = mat(0xfff0ca), jade = mat(0x0da899);
  const head = new THREE.Group(), crown = new THREE.Group(), robe = new THREE.Group();
  const joints = { headGroup: head, coveredByArmor: { head: [crown], chest: [robe], legs: [] } };
  head.name = 'tangseng';
  head.position.y = 1.59;
  body.add(head, makeBox(0.51, 0.68, 0.29, saffron, 0, 1.02), robe);
  head.add(crown, makeBox(0.46, 0.46, 0.45, skin),
    makeBox(0.034, 0.034, 0.013, red, 0, 0.069, 0.23),
    makeBox(0.058, 0.045, 0.037, skin, 0, -0.066, 0.239),
    makeBox(0.077, 0.017, 0.012, wine, 0, -0.135, 0.23));
  crown.add(makeBox(0.5, 0.157, 0.49, red, 0, 0.203),
    makeBox(0.526, 0.052, 0.511, gold, 0, 0.139),
    makeBox(0.48, 0.04, 0.47, light, 0, 0.282));
  // 五瓣金冠从中央向两侧逐级降低，后侧垂下两条飘带。
  for (let i = -2; i <= 2; i++) {
    const petal = new THREE.Group();
    const height = 0.222 - Math.abs(i) * 0.032;
    petal.position.set(i * 0.107, 0.163, 0.25 - i * i * 0.012);
    petal.rotation.z = -i * 0.083;
    petal.rotation.y = i * 0.23;
    petal.add(makeBox(0.104, height, 0.067, gold, 0, height / 2),
      makeBox(0.065, 0.04, 0.068, light, 0, height + 0.012),
      makeBox(0.065, height - 0.042, 0.018, wine, 0, height / 2, 0.035),
      makeBox(0.044, 0.044, 0.021, i === 0 ? jade : light, 0, height / 2, 0.045));
    petal.children.at(-1).rotation.z = Math.PI / 4;
    crown.add(petal);
  }
  // 金线田相纹延伸到背后，第三人称下也能辨认袈裟。
  robe.add(makeBox(0.528, 0.659, 0.309, red, 0, 1.013),
    makeBox(0.54, 0.053, 0.326, wine, 0, 0.731),
    makeBox(0.54, 0.026, 0.328, light, 0, 0.691));
  for (const z of [-0.159, 0.159]) {
    for (const y of [0.846, 1.036, 1.226]) {
      robe.add(makeBox(0.53, 0.014, 0.012, gold, 0, y, z));
    }
    for (const x of [-0.175, 0, 0.175]) {
      robe.add(makeBox(0.015, 0.59, 0.014, gold, x, 1.048, z));
    }
  }
  const sash = makeBox(0.087, 0.692, 0.031, light, 0, 1.058, 0.18);
  sash.rotation.z = -0.697;
  robe.add(sash, makeBox(0.118, 0.118, 0.045, gold, 0.146, 1.243, 0.202),
    makeBox(0.065, 0.065, 0.054, jade, 0.146, 1.243, 0.206));
  for (const sign of [-1, 1]) {
    const side = sign < 0 ? 'left' : 'right';
    const brow = makeBox(0.113, 0.022, 0.018, ink, sign * 0.11, 0.046, 0.231);
    brow.rotation.z = -sign * 0.038;
    head.add(brow, makeBox(0.077, 0.057, 0.015, ivory, sign * 0.106, -0.016, 0.229),
      makeBox(0.039, 0.06, 0.022, ink, sign * 0.096, -0.016, 0.236),
      makeBox(0.069, 0.02, 0.013, blush, sign * 0.155, -0.075, 0.229));
    crown.add(makeBox(0.063, 0.138, 0.087, skin, sign * 0.24, -0.064, 0.025),
      makeBox(0.082, 0.51, 0.042, ivory, sign * 0.192, -0.077, -0.249),
      makeBox(0.083, 0.05, 0.043, gold, sign * 0.192, -0.327, -0.249));
    const lapel = makeBox(0.063, 0.241, 0.024, ivory, sign * 0.062, 1.253, 0.169);
    lapel.rotation.z = -sign * 0.57;
    robe.add(lapel);
    const arm = new THREE.Group(), leg = new THREE.Group(), hem = new THREE.Group();
    arm.position.set(sign * 0.39, 1.32, 0);
    arm.add(makeBox(0.242, 0.465, 0.26, sign > 0 ? red : saffron, 0, -0.165),
      makeBox(0.26, 0.064, 0.28, gold, 0, -0.39),
      makeBox(0.238, 0.095, 0.252, ivory, 0, -0.459),
      makeBox(0.2, 0.162, 0.21, skin, 0, -0.574));
    leg.position.set(sign * 0.134, 0.68, 0);
    leg.add(hem, makeBox(0.225, 0.54, 0.226, ivory, 0, -0.27),
      makeBox(0.24, 0.165, 0.296, ink, 0, -0.592, 0.026),
      makeBox(0.242, 0.039, 0.298, light, 0, -0.659, 0.026));
    hem.add(makeBox(0.262, 0.342, 0.297, wine, 0, -0.165),
      makeBox(0.264, 0.045, 0.301, gold, 0, -0.317),
      makeBox(0.223, 0.25, 0.304, red, 0, -0.129));
    joints.coveredByArmor.legs.push(hem);
    body.add(arm, leg);
    joints[side + 'ArmPivot'] = arm;
    joints[side + 'LegPivot'] = leg;
  }
  joints.handMount = new THREE.Group();
  joints.handMount.position.set(0, -0.545, 0.137);
  joints.rightArmPivot.add(joints.handMount);
  return joints;
}

const STAFF_RING = new THREE.TorusGeometry(0.061, 0.012, 4, 8);

export function createNineRingStaff(tier = 0) {
  const level = Math.max(0, Math.min(3, tier | 0));
  const root = new THREE.Group(), staff = new THREE.Group();
  root.name = '九环锡杖';
  const wood = new THREE.MeshLambertMaterial({ color: 0x8c261e });
  const gold = new THREE.MeshLambertMaterial({ color: 0xffba32, emissive: 0x582b02 });
  const edge = new THREE.MeshLambertMaterial({ color: 0xffed96, emissive: 0x80520d });
  const gem = new THREE.MeshLambertMaterial({
    color: [0x13bdad, 0xffe043, 0x68eaff, 0xff7629][level],
    emissive: [0x00574b, 0xba7602, 0x008edf, 0xf23804][level], emissiveIntensity: 0.75
  });
  staff.add(makeBox(0.077, 1.59, 0.077, wood, 0, 0.153),
    makeBox(0.106, 0.154, 0.106, gold, 0, -0.639),
    makeBox(0.142, 0.156, 0.128, gold, 0, 0.891),
    makeBox(0.116, 0.117, 0.1, gem, 0, 1.164));
  staff.children.at(-1).rotation.z = Math.PI / 4;
  for (const y of [-0.475, 0.47, 0.744, 0.964, 1.365]) {
    staff.add(makeBox(0.118, 0.04, 0.118, edge, 0, y));
  }
  for (const sign of [-1, 1]) {
    for (const end of [-1, 1]) {
      const arch = makeBox(0.061, 0.277, 0.068, gold, sign * 0.088, 1.164 + end * 0.094);
      arch.rotation.z = sign * end * 0.75;
      staff.add(arch);
    }
  }
  // 两翼各悬四环，顶端一环。共用低多边形环几何体。
  for (let i = -4; i <= 4; i++) {
    const x = Math.sign(i) * (Math.abs(i) > 2 ? 0.206 : 0.142);
    const y = i === 0 ? 1.438 : [1.289, 1.017, 1.195, 1.104][Math.abs(i) - 1];
    const ring = new THREE.Mesh(STAFF_RING, level ? gem : edge);
    ring.position.set(x, y, Math.abs(i) % 2 ? 0.035 : -0.035);
    ring.rotation.y = Math.sign(i) * 0.33;
    staff.add(ring);
  }
  staff.rotation.set(-0.2, 0, -0.144);
  root.add(staff);
  return root;
}

const skins = {
  steve: { build: buildSteveAvatar, icon: '⚔️', action: '挥砍' },
  wukong: { build: buildWukongAvatar, icon: '🐒', action: '金箍棒', weapon: createRuyiJinguBang },
  bajie: { build: buildBajieAvatar, icon: '🐷', action: '九齿钉耙', weapon: createNineTeethRake },
  shaseng: { build: buildShasengAvatar, icon: '📿', action: '月牙铲', weapon: createMoonSpade, longWeapon: true },
  tangseng: { build: buildTangsengAvatar, icon: '🪷', action: '锡杖', weapon: createNineRingStaff, longWeapon: true }
};
for (const { id, weapon } of ROLES) skins[id].weaponName = weapon;

export function getSkin(skinType) {
  return Object.hasOwn(skins, skinType) ? skins[skinType] : skins.steve;
}

/**
 * 根据角色获取专属武器模型
 * @param {keyof typeof skins} skinType
 * @param {number|boolean} tier 武器阶数，兼容旧存档的觉醒标记
 * @returns {THREE.Group|null}
 */
export function createExclusiveWeapon(skinType, tier = 0) {
  return getSkin(skinType).weapon?.(tier) ?? null;
}
