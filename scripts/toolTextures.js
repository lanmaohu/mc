import * as THREE from 'three';

function paintCanvasTexture(paintFn) {
  const canvas = document.createElement('canvas');
  canvas.width = 16;
  canvas.height = 16;
  const ctx = canvas.getContext('2d');
  paintFn(ctx);

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.magFilter = THREE.NearestFilter;
  texture.minFilter = THREE.NearestFilter;
  return texture;
}

function px(ctx, x, y, w, h, color) {
  ctx.fillStyle = color;
  ctx.fillRect(x, y, w, h);
}

/**
 * 为梯子、火把、木门、TNT 生成像素风格 3D 材质（无 DOM 环境如 Node 测试自动降级为纯色材质）
 */
export function createToolMaterials() {
  if (typeof document === 'undefined' || typeof document.createElement !== 'function') {
    const ladderMat = new THREE.MeshLambertMaterial({ color: 0xa16207 });
    const torchMat = new THREE.MeshLambertMaterial({ color: 0xfacc15 });
    const doorMat = new THREE.MeshLambertMaterial({ color: 0x854d0e });
    const tntMat = new THREE.MeshLambertMaterial({ color: 0xdc2626 });
    return {
      ladder: [ladderMat, ladderMat, ladderMat, ladderMat, ladderMat, ladderMat],
      torch: [torchMat, torchMat, torchMat, torchMat, torchMat, torchMat],
      door: [doorMat, doorMat, doorMat, doorMat, doorMat, doorMat],
      tnt: [tntMat, tntMat, tntMat, tntMat, tntMat, tntMat]
    };
  }

  // 1. 梯子（双侧竖杆 + 四根横档，中间镂空透明）
  const ladderTex = paintCanvasTexture((ctx) => {
    ctx.clearRect(0, 0, 16, 16);
    // 左右竖杆
    px(ctx, 1, 0, 2, 16, '#8b5a2b');
    px(ctx, 2, 0, 1, 16, '#6b421c');
    px(ctx, 13, 0, 2, 16, '#8b5a2b');
    px(ctx, 14, 0, 1, 16, '#6b421c');

    // 四根横档
    for (const y of [2, 6, 10, 14]) {
      px(ctx, 1, y, 14, 2, '#a47148');
      px(ctx, 2, y + 1, 12, 1, '#784b26');
    }
  });
  const ladderFaceMat = new THREE.MeshLambertMaterial({
    map: ladderTex,
    alphaTest: 0.5,
    side: THREE.DoubleSide
  });
  const ladderEdgeMat = new THREE.MeshBasicMaterial({ visible: false });
  const ladder = [
    ladderEdgeMat,
    ladderEdgeMat,
    ladderEdgeMat,
    ladderEdgeMat,
    ladderFaceMat,
    ladderFaceMat
  ];

  // 2. 火把（木柄 + 自发光火焰顶端）
  const torchSideTex = paintCanvasTexture((ctx) => {
    px(ctx, 0, 0, 16, 16, '#6b4423');
    px(ctx, 3, 4, 4, 12, '#8b5a2b');
    px(ctx, 10, 5, 3, 11, '#58351a');
    // 顶部燃烧余烬
    px(ctx, 0, 0, 16, 5, '#ea580c');
    px(ctx, 2, 0, 12, 4, '#facc15');
    px(ctx, 4, 0, 8, 2, '#fef9c3');
  });
  const torchEmissiveTex = paintCanvasTexture((ctx) => {
    px(ctx, 0, 0, 16, 16, '#000000');
    px(ctx, 0, 0, 16, 5, '#ea580c');
    px(ctx, 2, 0, 12, 3, '#fde047');
  });
  const torchSideMat = new THREE.MeshLambertMaterial({
    map: torchSideTex,
    emissive: 0xffffff,
    emissiveMap: torchEmissiveTex,
    emissiveIntensity: 0.85
  });
  const torchTopMat = new THREE.MeshBasicMaterial({ color: 0xfef9c3 });
  const torchBottomMat = new THREE.MeshLambertMaterial({ color: 0x4b2e16 });
  const torch = [
    torchSideMat,
    torchSideMat,
    torchTopMat,
    torchBottomMat,
    torchSideMat,
    torchSideMat
  ];

  // 3. 木门（实木竖纹板 + 铁合页 + 黄铜把手 + 上半部镂空观察窗格）
  const doorTex = paintCanvasTexture((ctx) => {
    px(ctx, 0, 0, 16, 16, '#8b5a2b');
    // 竖木板拼接纹理
    for (const x of [3, 7, 11, 15]) {
      px(ctx, x, 0, 1, 16, '#663d1b');
    }
    px(ctx, 1, 1, 2, 14, '#9c6a3b');
    px(ctx, 5, 1, 2, 14, '#9c6a3b');
    px(ctx, 9, 1, 2, 14, '#9c6a3b');
    px(ctx, 13, 1, 2, 14, '#9c6a3b');

    // 外框包边
    px(ctx, 0, 0, 16, 1, '#543013');
    px(ctx, 0, 15, 16, 1, '#543013');
    px(ctx, 0, 0, 1, 16, '#543013');
    px(ctx, 15, 0, 1, 16, '#543013');

    // 2x2 观察窗格（镂空透明）
    ctx.clearRect(3, 2, 4, 2);
    ctx.clearRect(9, 2, 4, 2);
    ctx.clearRect(3, 5, 4, 2);
    ctx.clearRect(9, 5, 4, 2);

    // 左侧铁合页 & 右侧金色门把手
    px(ctx, 0, 3, 2, 2, '#334155');
    px(ctx, 0, 11, 2, 2, '#334155');
    px(ctx, 12, 9, 2, 2, '#facc15');
    px(ctx, 12, 10, 1, 1, '#b45309');
  });
  const doorFaceMat = new THREE.MeshLambertMaterial({
    map: doorTex,
    alphaTest: 0.5,
    side: THREE.DoubleSide
  });
  const doorEdgeMat = new THREE.MeshLambertMaterial({ color: 0x6b421c });
  const door = [
    doorEdgeMat,
    doorEdgeMat,
    doorEdgeMat,
    doorEdgeMat,
    doorFaceMat,
    doorFaceMat
  ];

  // 4. TNT 炸药（红底竖条雷管束 + 白色腰带 + 像素黑字 "TNT"）
  const tntSideTex = paintCanvasTexture((ctx) => {
    px(ctx, 0, 0, 16, 16, '#dc2626');
    for (let x = 1; x < 16; x += 3) {
      px(ctx, x, 0, 1, 5, '#b91c1c');
      px(ctx, x, 11, 1, 5, '#b91c1c');
      px(ctx, x + 1, 0, 1, 2, '#ef4444');
    }
    // 白色中带
    px(ctx, 0, 5, 16, 6, '#f1f5f9');
    px(ctx, 0, 5, 16, 1, '#cbd5e1');
    px(ctx, 0, 10, 16, 1, '#cbd5e1');

    // 像素字体 TNT
    // T
    px(ctx, 2, 6, 3, 1, '#0f172a');
    px(ctx, 3, 7, 1, 3, '#0f172a');
    // N
    px(ctx, 6, 6, 1, 4, '#0f172a');
    px(ctx, 7, 7, 1, 1, '#0f172a');
    px(ctx, 8, 8, 1, 1, '#0f172a');
    px(ctx, 9, 6, 1, 4, '#0f172a');
    // T
    px(ctx, 11, 6, 3, 1, '#0f172a');
    px(ctx, 12, 7, 1, 3, '#0f172a');
  });

  const tntTopTex = paintCanvasTexture((ctx) => {
    px(ctx, 0, 0, 16, 16, '#b91c1c');
    for (let y = 1; y <= 13; y += 3) {
      for (let x = 1; x <= 13; x += 3) {
        px(ctx, x, y, 2, 2, '#e2e8f0');
        px(ctx, x + 1, y + 1, 1, 1, '#94a3b8');
      }
    }
    // 中心黑火药与引线
    px(ctx, 6, 6, 4, 4, '#334155');
    px(ctx, 7, 7, 2, 2, '#0f172a');
    px(ctx, 7, 6, 1, 2, '#fde047');
  });

  const tntBottomTex = paintCanvasTexture((ctx) => {
    px(ctx, 0, 0, 16, 16, '#991b1b');
    for (let y = 1; y <= 13; y += 3) {
      for (let x = 1; x <= 13; x += 3) {
        px(ctx, x, y, 2, 2, '#dc2626');
      }
    }
  });

  const tntSideMat = new THREE.MeshLambertMaterial({ map: tntSideTex });
  const tntTopMat = new THREE.MeshLambertMaterial({ map: tntTopTex });
  const tntBottomMat = new THREE.MeshLambertMaterial({ map: tntBottomTex });
  const tnt = [
    tntSideMat,
    tntSideMat,
    tntTopMat,
    tntBottomMat,
    tntSideMat,
    tntSideMat
  ];

  return { ladder, torch, door, tnt };
}
