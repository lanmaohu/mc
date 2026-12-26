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
  const doorEdge = new THREE.MeshLambertMaterial({ color: 0x6b421c });
  function doorPanel(upper) {
    const map = paintCanvasTexture((ctx) => {
      px(ctx, 0, 0, 16, 16, '#633819');
      for (let x = 1; x < 15; x += 3) {
        px(ctx, x, 0, 2, 16, '#a96c36');
        px(ctx, x, 0, 1, 16, '#bd8246');
      }
      for (const y of [0, 14]) {
        px(ctx, 0, y, 16, 2, '#593116');
        px(ctx, 1, y, 14, 1, '#915426');
      }
      if (upper) {
        px(ctx, 2, 2, 12, 10, '#482b1b');
        for (const x of [3, 9]) for (const y of [3, 8]) ctx.clearRect(x, y, 4, 3);
      } else {
        px(ctx, 11, 2, 3, 4, '#4b3323');
        px(ctx, 11, 3, 3, 2, '#ffc64c');
        px(ctx, 11, 3, 2, 1, '#fff1ad');
      }
      const hinge = upper ? 2 : 12;
      px(ctx, 0, hinge, 3, 2, '#343540');
      px(ctx, 1, hinge, 1, 1, '#b4bac1');
    });
    const face = new THREE.MeshLambertMaterial({ map, alphaTest: 0.5, side: THREE.DoubleSide });
    return [doorEdge, doorEdge, doorEdge, doorEdge, face, face];
  }
  const door = doorPanel(false);
  const doorUpper = doorPanel(true);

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

  return { ladder, torch, door, doorUpper, tnt };
}
