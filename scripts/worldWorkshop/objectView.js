import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { objectGeometry } from './objectModels.js';

const status = {
  waiting: { text: '等待', tint: '#93d4ff' },
  active: { text: '激活', tint: '#93ffcb' },
  rest: { text: '休眠', tint: '#ffcc8a' }
};

function makeMaterial() {
  const material = new THREE.MeshLambertMaterial({ vertexColors: true });
  // A little colored light preserves the chosen hue at night and in caves.
  material.onBeforeCompile = shader => {
    shader.fragmentShader = shader.fragmentShader.replace('#include <emissivemap_fragment>',
      'totalEmissiveRadiance += diffuseColor.rgb * 0.42;');
  };
  return material;
}

function glints() {
  const parts = [0, 1, 2, 3].map(i => {
    const size = i % 2 ? .025 : .041;
    return new THREE.BoxGeometry(size, size, size).rotateZ(Math.PI/4)
      .translate(.46, .19 + .23*i, 0).rotateY(i * Math.PI/2);
  });
  const geometry = mergeGeometries(parts);
  for (const part of parts) part.dispose();
  return new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ color: 0xfff4bc }));
}

function makeLabel() {
  const canvas = document.createElement('canvas');
  canvas.height = 108;
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  const label = new THREE.Sprite(new THREE.SpriteMaterial({ map, depthWrite: false, fog: false }));
  label.center.set(.5, 0);
  return label;
}

function paintLabel(label, { name, color, stage, remaining, radius }) {
  const { map } = label.material;
  const canvas = map.image;
  const width = Math.max(328, Array.from(name).length * 38 + 44);
  if (canvas.width !== width) canvas.width = width;
  const ctx = canvas.getContext('2d');
  const { text, tint } = status[stage];
  const phase = remaining ? text + ' ' + remaining + '秒' : '常开';
  ctx.fillStyle = '#07162c';
  ctx.fillRect(0, 0, width, 108);
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, 9, 108);
  ctx.fillRect(9, 0, width-9, 4);
  ctx.font = 'bold 38px "PingFang SC", "Microsoft YaHei", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#ffffff';
  ctx.fillText(name, width/2+4, 34, width-34);
  ctx.font = 'bold 30px "PingFang SC", "Microsoft YaHei", sans-serif';
  ctx.fillStyle = tint;
  ctx.fillText(phase + ' · ' + radius + ' 格', width/2+4, 81);
  map.needsUpdate = true;
}

function dispose(mesh) {
  mesh.geometry.dispose();
  mesh.material.dispose();
}

// Reserve screen space for labels near the player first. When a row of bases
// projects onto the same space, hide the farther labels, never their meshes.
function visibleLabel(camera, body, label, occupied) {
  if (!camera?.isPerspectiveCamera) return true;
  const anchor = body.position.clone();
  anchor.y += label.position.y;
  anchor.applyMatrix4(camera.matrixWorldInverse);
  const depth = -anchor.z;
  if (depth <= camera.near) return false;
  const matrix = camera.projectionMatrix;
  const w = label.scale.x * matrix.elements[0] / (2*depth);
  const h = label.scale.y * matrix.elements[5] / (2*depth);
  const { x, y } = anchor.applyMatrix4(matrix);
  if (occupied.some(r => Math.abs(x-r.x) < w+r.w && Math.abs(y+h-r.y) < h+r.h)) return false;
  occupied.push({ x, y: y+h, w, h });
  return true;
}

// Display only: these meshes never enter terrain, hit testing or inventory.
export function createObjectView(scene, player) {
  const entries = new Map();
  const shapes = new Map();
  const animate = !globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  let material, spark, time = 0;

  function drawObjects(objects) {
    const live = new Set();
    for (const object of objects) {
      const { x, y, z, color, shape, stage, name, remaining, radius } = object;
      const key = [x, y, z].join();
      live.add(key);
      const model = [shape, color, stage].join();
      if (!shapes.has(model)) shapes.set(model, objectGeometry(object));
      let entry = entries.get(key);
      if (!entry) {
        material ??= makeMaterial();
        const body = new THREE.Mesh(shapes.get(model), material);
        body.name = 'workshop-object';
        body.position.set(x, y-.5, z);
        body.castShadow = body.receiveShadow = true;
        scene.add(body);
        entry = { body, phase: x*1.3 + z*2.7 };
        entries.set(key, entry);
      }
      if (entry.model === model && entry.name === name && entry.remaining === remaining && entry.radius === radius) continue;
      Object.assign(entry, { model, name, color, shape, stage, remaining, radius, dirty: true });
      entry.body.geometry = shapes.get(model);
      if (stage === 'active' && !entry.spark) {
        spark ??= glints();
        entry.body.add(entry.spark = spark.clone());
      }
      if (entry.spark) entry.spark.visible = stage === 'active';
    }
    for (const [key, { body, label }] of entries) {
      if (live.has(key)) continue;
      scene.remove(body);
      label?.material.map.dispose();
      label?.material.dispose();
      entries.delete(key);
    }
    if (entries.size) return drawObjects.update();
    for (const shape of shapes.values()) shape.dispose();
    shapes.clear();
    material?.dispose();
    if (spark) dispose(spark);
    material = spark = null;
  }

  drawObjects.update = (dt = 0) => {
    if (!entries.size) return;
    if (animate) time += Math.min(dt, .1);
    const camera = player.getActiveCamera?.();
    const eye = camera?.position ?? player.position;
    camera?.updateMatrixWorld?.();
    const occupied = [];
    const distanceToPlayer = entry => entry.body.position.distanceToSquared(player.position);
    for (const entry of [...entries.values()].sort((a,b) => distanceToPlayer(a) - distanceToPlayer(b))) {
      const { body, shape, spark, phase } = entry;
      if (shape === 'ring') body.rotation.y = .24 + time * .58;
      else body.rotation.y = 0;
      if (spark?.visible) {
        spark.rotation.y = phase + time;
        spark.position.y = Math.sin(phase + time*2) * .065;
      }
      if (distanceToPlayer(entry) > 6.5 ** 2) {
        if (entry.label) entry.label.visible = false;
        continue;
      }
      if (!entry.label) body.add(entry.label = makeLabel());
      const label = entry.label;
      if (entry.dirty) {
        label.position.y = body.geometry.boundingBox.max.y + .22;
        paintLabel(label, entry);
        entry.dirty = false;
      }
      const ratio = label.material.map.image.width / 108;
      const distance = Math.hypot(eye.x-body.position.x, eye.y-body.position.y-label.position.y, eye.z-body.position.z);
      const height = Math.min(.42, distance * .103, distance * .48 / ratio);
      label.scale.set(height * ratio, height, 1);
      label.visible = visibleLabel(camera, body, label, occupied);
    }
  };
  return drawObjects;
}
