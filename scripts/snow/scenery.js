import * as THREE from 'three';
import {
  PARK, START, FINISH, SKI_LEFT, SKI_RIGHT, SLED_WIDTH, GATES, BOOSTS, RAMPS,
  slope, sledCenter
} from './layout.js';
import { RIDES } from './rides.js';
import { SPAWN_GATE, PARK_GATE, findSnowLanding } from './portal.js';

const white = '#f5fcff', navy = '#153966', orange = '#ff842e';
const box = new THREE.BoxGeometry();

// Bake the fixed ribbons into a single mesh. Each profile segment has its
// own colour and hard normal, so a curved chute still looks faceted.
class Ribbons {
  positions = [];
  colors = [];

  strip(points, profile) {
    let previous;
    for (const { x, y, z, yaw = 0, bank = 0 } of points) {
      const row = profile.map(([u, v]) => {
        const d = u * Math.cos(bank) - v * Math.sin(bank);
        return [x + Math.cos(yaw) * d, y + u * Math.sin(bank) + v * Math.cos(bank), z - Math.sin(yaw) * d];
      });
      if (previous) {
        for (let j = 1; j < row.length; j++) {
          const color = new THREE.Color(profile[j][2]);
          for (const p of [previous[j - 1], row[j - 1], row[j], row[j], previous[j], previous[j - 1]]) {
            this.positions.push(...p);
            this.colors.push(color.r, color.g, color.b);
          }
        }
      }
      previous = row;
    }
  }

  mesh() {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(this.positions, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(this.colors, 3));
    geo.computeVertexNormals();
    const mesh = new THREE.Mesh(geo, new THREE.MeshPhongMaterial({
      vertexColors: true, side: THREE.DoubleSide, shininess: 22, specular: 0x2f475a,
      emissive: 0x172439
    }));
    mesh.receiveShadow = true;
    return mesh;
  }
}

function sign(group, text, x, y, z, width, facing = 0) {
  const canvas = document.createElement('canvas');
  canvas.width = 768;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#102e56';
  ctx.fillRect(0, 0, 768, 128);
  ctx.strokeStyle = '#82eaff';
  ctx.lineWidth = 5;
  ctx.strokeRect(5, 5, 758, 118);
  ctx.fillStyle = '#ffffff';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = 'bold 80px system-ui';
  ctx.fillText(text, 384, 64, 704);
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  const board = new THREE.Mesh(new THREE.PlaneGeometry(width, width / 6), new THREE.MeshBasicMaterial({ map }));
  board.position.set(x, y, z);
  board.rotation.y = facing;
  group.add(board);
}

function buildChute({ path, length, color }, ribbons, cube) {
  const points = [];
  const steps = Math.ceil(length * 1.6);
  for (let i = 0; i <= steps; i++) {
    const u = i / steps;
    const p = path.getPointAt(u), tangent = path.getTangentAt(u);
    const yaw = Math.atan2(tangent.x, tangent.z);
    const ahead = path.getTangentAt(Math.min(1, u + 2 / length));
    const bank = (tangent.x * ahead.z - tangent.z * ahead.x) * 0.44;
    points.push({ ...p, yaw, bank });
    // Keep the crossing under the other chutes and the lower spiral open.
    const upperLoop = path === RIDES.gold.path && p.y > 14;
    if (i % 16 === 8 && p.y > 10 && !upperLoop && Math.abs(Math.hypot(p.x, p.z) - 16) > 2.6) {
      cube(p.x, (p.y + 6.4) / 2, p.z, 0.68, p.y - 7.6, 0.68, '#66a0da', yaw);
      cube(p.x, p.y - 0.72, p.z, 2, 0.44, 0.8, color, yaw);
    }
    if (i % 7 === 0) {
      for (const side of [-1, 1]) {
        cube(p.x + 1.38 * side * Math.cos(yaw), p.y + 0.95 + 1.38 * side * bank,
          p.z - 1.38 * side * Math.sin(yaw), 0.23, 0.12, 0.55, white, yaw);
      }
    }
  }
  ribbons.strip(points, [
    [-1.54, -0.38], [-1.54, 0.93, color], [-1.22, 0.93, white], [-1.22, 0.36, color],
    [-0.96, 0.02, color], [-0.77, 0, white], [0.77, 0, color], [0.96, 0.02, white],
    [1.22, 0.36, color], [1.22, 0.93, color], [1.54, 0.93, white],
    [1.54, -0.38, color], [-1.54, -0.38, color]
  ]);
  if (path === RIDES.violet.path) {
    const tunnel = points.slice(Math.floor(steps * 0.23), Math.floor(steps * 0.75));
    const arch = [[-2, 0], [-2, 2.8, navy], [-1.3, 3.8, '#553d99'], [1.3, 3.8, '#332164'],
      [2, 2.8, '#553d99'], [2, 0, navy]];
    ribbons.strip(tunnel, arch);
    for (let i = 1; i < tunnel.length - 1; i += 4) {
      ribbons.strip(tunnel.slice(i, i + 2), arch.map(([x, y]) =>
        [x * 0.95, y * 0.96, i % 8 === 1 ? '#ef9dff' : '#83edff']));
    }
  }
}

export function createScenery() {
  const group = new THREE.Group();
  group.position.set(PARK.x, 0, PARK.z);
  const ribbons = new Ribbons();
  const cubes = [];
  function cube(x, y, z, w, h, d, color, yaw = 0) {
    const matrix = new THREE.Matrix4().makeRotationY(yaw);
    matrix.scale(new THREE.Vector3(w, h, d)).setPosition(x, y, z);
    cubes.push([matrix, new THREE.Color(color)]);
  }
  for (const ride of Object.values(RIDES)) {
    if (ride.path) buildChute(ride, ribbons, cube);
  }
  const ski = [], sled = [];
  for (let z = START - 1; z <= FINISH + 1; z += 0.5) {
    const y = slope(z) + 0.17;
    ski.push({ x: 0, y, z });
    sled.push({ x: sledCenter(z), y, z });
    if (z % 6 === 0) {
      for (const side of [-1, 1]) {
        const x = sledCenter(z) + side * SLED_WIDTH;
        cube(x, y + 0.8, z, 0.44, 0.34, 0.48, white);
      }
    }
  }
  ribbons.strip(ski, [
    [SKI_LEFT - 1, 0], [SKI_LEFT, 0, navy], [-52, 0, '#eafaff'], [-51.7, 0, '#77beed'],
    [-38, 0, '#e1f5ff'], [-37.7, 0, '#77beed'], [SKI_RIGHT, 0, '#ecfbff'], [SKI_RIGHT + 1, 0, navy]
  ]);
  const w = SLED_WIDTH;
  ribbons.strip(sled, [
    [-w - 0.5, -0.6], [-w - 0.5, 0.92, navy], [-w, 0.92, orange], [-w, 0.45, white],
    [-w + 0.5, 0, '#7aaddd'], [-w + 1, 0, white], [w - 1, 0, '#8fdcf6'],
    [w - 0.5, 0, white], [w, 0.45, '#7aaddd'], [w, 0.92, white],
    [w + 0.5, 0.92, orange], [w + 0.5, -0.6, navy]
  ]);
  for (const { x, z } of RAMPS) {
    const lip = slope(z) + 1.18;
    ribbons.strip([{ x, z: z - 5, y: slope(z - 5) + 0.19 }, { x, z, y: lip }, { x, z, y: lip - 1 }],
      [[-2.4, 0], [-2, 0, '#e93250'], [2, 0, '#86ddff'], [2.4, 0, '#e93250']]);
    cube(x, lip, z, 4.8, 0.15, 0.22, '#e93250');
  }
  for (const { x, z } of BOOSTS) {
    for (let i = 0; i < 3; i++) {
      for (const side of [-1, 1]) {
        cube(x + side, slope(z + i - 1) + 0.26, z + i - 1, 2.25, 0.09, 0.52,
          i === 1 ? white : '#ff9e16', side * 0.42);
      }
    }
  }
  function flag(x, z, color, side, height = 2.55) {
    const y = slope(z);
    cube(x, y + height / 2, z, 0.12, height, 0.12, navy);
    cube(x + side * 0.5, y + height - 0.5, z, 1, 0.85, 0.1, color);
    cube(x + side * 0.5, y + height - 0.62, z, 1, 0.14, 0.12, white);
  }
  for (const side of [-1, 1]) {
    GATES.forEach(({ x, z }, i) => flag(x + 2.8 * side, z, i % 2 ? '#e12746' : '#196ae5', side));
    for (let z = START; z < FINISH; z += 9) {
      flag(side < 0 ? SKI_LEFT : SKI_RIGHT, z, side < 0 ? '#25be8d' : '#f73655', side, 1.6);
    }
  }
  for (const [x, title] of [[-59, '缓 坡'], [-45, '旗 门'], [-30, '跳 台'], [45, '爬 犁']]) {
    for (const z of [START - 1, FINISH]) {
      const y = slope(z) + 1;
      for (const side of [-1, 1]) {
        cube(x + side * 5, y + 1.8, z, 0.4, 5.6, 0.4, navy);
      }
      cube(x, y + 4.6, z, 10.5, 0.72, 0.48, navy);
      for (let k = -8; k <= 8; k++) {
        cube(x + k * 0.6, y + 4.6, z, 0.6, 0.68, 0.5, k % 2 ? white : navy);
      }
      sign(group, z === FINISH ? title + ' 终点' : title + ' 起点', x, y + 4.6, z + 0.26, 6.2);
    }
  }
  sign(group, '❄  冰 雪 大 世 界  ❄', 0, 14.25, 70.55, 12.7);
  sign(group, '冰 雪 滑 梯', 0, 15.65, 9.55, 6.8);
  sign(group, '↑  出 生 点', 0, 14.25, 69.45, 9, Math.PI);
  const accents = new THREE.InstancedMesh(box, new THREE.MeshLambertMaterial({ emissive: 0x202636 }), cubes.length);
  cubes.forEach(([matrix, color], i) => {
    accents.setMatrixAt(i, matrix);
    accents.setColorAt(i, color);
  });
  accents.castShadow = true;
  const tracks = ribbons.mesh();
  tracks.name = 'snow-tracks';
  group.add(tracks, accents);
  return group;
}

// The gates are scenery, so existing blocks and the route on foot stay intact.
function portalGate(homeward) {
  const gate = new THREE.Group();
  const bright = homeward ? '#ffdf81' : '#94faff';
  const mid = homeward ? '#f9983c' : '#25bfe8';
  const dark = homeward ? '#973e32' : '#1552ae';
  const pieces = [];
  const block = (...args) => pieces.push(args);
  for (const side of [-1, 1]) {
    block(side * 1.25, 1.35, 0, 0.4, 2.7, 0.48, dark);
    block(side * 1.06, 1.3, 0, 0.12, 2.6, 0.52, bright);
    for (const y of [0.3, 2.46]) {
      block(side * 1.25, y, 0, 0.64, 0.52, 0.66, mid);
      block(side * 1.25, y + 0.3, 0, 0.7, 0.12, 0.7, white);
    }
    block(side * 1.25, 1.4, 0, 0.45, 0.24, 0.54, bright);
    block(side * 0.87, 2.55, 0, 0.32, 0.35, 0.5, bright);
  }
  block(0, 0.06, 0, 2.2, 0.12, 1.3, bright);
  block(0, 2.77, 0, 2.1, 0.26, 0.5, mid);
  block(0, 3.47, 0, 3.65, 0.15, 0.55, white);
  const frame = new THREE.InstancedMesh(box, new THREE.MeshBasicMaterial(), pieces.length);
  pieces.forEach(([x, y, z, w, h, d, color], i) => {
    frame.setMatrixAt(i, new THREE.Matrix4().makeScale(w, h, d).setPosition(x, y, z));
    frame.setColorAt(i, new THREE.Color(color));
  });
  const title = homeward ? '返回出生点' : '冰雪大世界';
  sign(gate, title, 0, 3.13, 0.1, 3.52);
  sign(gate, title, 0, 3.13, -0.1, 3.52, Math.PI);
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 84;
  const ctx = canvas.getContext('2d');
  const glow = ctx.createLinearGradient(0, 0, 0, 84);
  glow.addColorStop(0, dark);
  glow.addColorStop(0.65, mid);
  glow.addColorStop(1, bright);
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, 64, 84);
  ctx.fillStyle = '#ffffff85';
  for (let i = 0; i < 36; i++) ctx.fillRect(i * 23 % 64, i * 47 % 84, 2, 2);
  const symbol = homeward
    ? ['000010000','000111000','001111100','011111110','111111111','011111110','011000110','011000110','011000110']
    : ['100010001','010111010','001010100','010111010','111111111','010111010','001010100','010111010','100010001'];
  ctx.fillStyle = white;
  symbol.forEach((row, y) => [...row].forEach((cell, x) => {
    if (cell === '1') ctx.fillRect(14 + x * 4, 22 + y * 4, 4, 4);
  }));
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.magFilter = THREE.NearestFilter;
  const veil = new THREE.Mesh(new THREE.PlaneGeometry(2.04, 2.64),
    new THREE.MeshBasicMaterial({ map, transparent: true, opacity: 0.85, side: THREE.DoubleSide, depthWrite: false }));
  veil.position.y = 1.32;
  gate.add(frame, veil);
  gate.rotation.y = homeward ? -1.85 : 0.28;
  gate.visible = false;
  return { gate, veil, target: homeward ? PARK_GATE : SPAWN_GATE };
}

// Signposts use the current surface, without writing blocks into older builds.
function waypost(text, x, z) {
  const post = new THREE.Group();
  sign(post, text, 0, 2.15, 0.14, 4.8);
  const pole = new THREE.Mesh(box, new THREE.MeshLambertMaterial({ color: navy }));
  pole.scale.set(0.21, 2.5, 0.21);
  pole.position.y = 1.25;
  const lamp = new THREE.Mesh(box, new THREE.MeshBasicMaterial({ color: 0xffce58 }));
  lamp.position.y = 2.73;
  lamp.scale.setScalar(0.36);
  post.add(pole, lamp);
  post.position.set(x, 0, z);
  post.visible = false;
  return post;
}

// Two runners lay short, continuous marks on the slope. A jump breaks both
// lines, and the circular buffer stays bounded even when braking for a while.
class Tracks {
  geometry = new THREE.BufferGeometry();
  positions = new THREE.BufferAttribute(new Float32Array(160 * 12), 3);
  lines = new THREE.LineSegments(this.geometry, new THREE.LineBasicMaterial({ color: 0x6796c2 }));
  count = 0;
  constructor(scene) {
    this.geometry.setAttribute('position', this.positions);
    this.lines.frustumCulled = false;
    scene.add(this.lines);
  }

  update(ride) {
    if (this.ride !== ride) {
      this.ride = ride;
      this.count = 0;
      this.previous = null;
      this.geometry.setDrawRange(0, 0);
    }
    if (!ride || ride.mode === 'slide') return;
    const { x, y, z, yaw, air } = ride;
    const last = this.previous;
    if (air) {
      this.previous = null;
      return;
    }
    if (last && Math.hypot(last.x - x, last.z - z) < 0.15) return;
    if (last) {
      let index = (this.count++ % 160) * 4;
      for (const side of [-1, 1]) {
        const offset = side * (ride.mode === 'ski' ? 0.18 : 0.37);
        for (const p of [last, ride]) {
          this.positions.setXYZ(index++, PARK.x + p.x + Math.cos(p.yaw) * offset, p.y + 0.05,
            PARK.z + p.z - Math.sin(p.yaw) * offset);
        }
      }
      this.positions.needsUpdate = true;
      this.geometry.setDrawRange(0, Math.min(160, this.count) * 4);
    }
    this.previous = { x, y, z, yaw };
  }
}

// Fixed buffers for falling flakes and puffs kicked up by the runners.
export class SnowFX {
  floorRay = new THREE.Raycaster(new THREE.Vector3(), new THREE.Vector3(0, -1, 0));

  // The tracks are finer than the voxel grid. Only catch feet crossing their
  // upper surface, allowing a player below a high spiral to walk under it.
  supportWalker(player, previousY) {
    if (!this.scenery || player.onLadder || player.velocity.y > 0) return;
    const { x, y, z } = player.position;
    const feet = y - player.height;
    const top = previousY - player.height + 0.45;
    if (feet > top) return;
    const last = this.floorRay.ray.origin;
    if (last.x !== x || last.y !== top || last.z !== z) {
      last.set(x, top, z);
      this.floorY = this.floorRay.intersectObject(this.scenery.getObjectByName('snow-tracks'), false)[0]?.point.y;
    }
    if (this.floorY >= feet) {
      player.position.y = this.floorY + player.height;
      player.velocity.y = 0;
      player.onGround = true;
    }
  }

  constructor(scene, touch, world) {
    this.scene = scene;
    this.world = world;
    this.tracks = new Tracks(scene);
    this.bounce = new THREE.HemisphereLight(0xc3eaff, 0xb2c9ff, 0);
    this.spawnGate = portalGate(false);
    this.parkGate = portalGate(true);
    this.gates = [this.spawnGate, this.parkGate];
    this.posts = [
      waypost('❄ 雪场 ↑', 52, 14),
      waypost('❄ 雪场 ↑', 52, -24),
      waypost('❄ 雪场 ↑', 52, -64),
      waypost('↖ 冰雪大世界', 52, -102)
    ];
    scene.add(this.bounce, ...this.posts, ...this.gates.map(entry => entry.gate));
    const count = touch ? 380 : 850;
    this.flakes = new THREE.BufferAttribute(new Float32Array(count * 3), 3);
    for (let i = 0; i < this.flakes.array.length; i++) this.flakes.array[i] = Math.random() * 32;
    this.fall = this.points(this.flakes, 0.082);
    this.spray = new THREE.BufferAttribute(new Float32Array(96 * 3), 3);
    this.puffs = this.points(this.spray, 0.134);
    this.particles = Array.from({ length: 96 }, () => ({ life: 0 }));
    this.next = 0;
  }

  points(attribute, size) {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', attribute);
    const points = new THREE.Points(geo, new THREE.PointsMaterial({
      size, color: 0xffffff, transparent: true, opacity: 0.87, depthWrite: false
    }));
    points.frustumCulled = false;
    points.visible = false;
    this.scene.add(points);
    return points;
  }

  update(dt, camera, near, snowfall, ride) {
    for (const entry of this.gates) {
      const { gate, target, veil } = entry;
      gate.visible = Math.hypot(camera.x - target.x, camera.z - target.z) < 48;
      if (!gate.visible) continue;
      if (entry.revision !== this.world.terrainRevision) {
        entry.spot = findSnowLanding(this.world, target, 2);
        entry.revision = this.world.terrainRevision;
        if (entry.spot) gate.position.copy(entry.spot);
      }
      gate.visible = !!entry.spot;
      veil.material.opacity = 0.82 + 0.09 * Math.sin(performance.now() * 0.0025);
    }
    for (const post of this.posts) {
      const { x, z } = post.position;
      post.visible = false;
      if (Math.hypot(camera.x - x, camera.z - z) > 48) continue;
      for (let y = 30; y >= 0; y--) {
        const id = this.world.getBlock(x, y, z)?.id;
        if (!id) continue;
        if ([1, 8, 10, 14].includes(id)) {
          post.position.y = y + 0.5;
          post.visible = true;
        }
        break;
      }
    }
    this.bounce.intensity += ((snowfall ? 0.76 : 0) - this.bounce.intensity) * (1 - Math.exp(-3 * dt));
    this.tracks.update(ride);
    if (near && !this.scenery) {
      this.scenery = createScenery();
      this.scene.add(this.scenery);
    }
    if (this.scenery) this.scenery.visible = near;
    this.fall.visible = snowfall;
    if (snowfall) {
      const a = this.flakes;
      this.fall.position.set(camera.x - 16, camera.y - 16, camera.z - 16);
      for (let i = 0; i < a.count; i++) {
        const wrap = (value, center) => value - Math.floor((value - center) / 32) * 32 - center;
        a.setXYZ(i, wrap(a.getX(i) + (this.lastX ?? camera.x) + dt * 0.58, camera.x),
          wrap(a.getY(i) + (this.lastY ?? camera.y) - dt * (1.6 + i % 4 * 0.44), camera.y),
          wrap(a.getZ(i) + (this.lastZ ?? camera.z), camera.z));
      }
      this.lastX = camera.x;
      this.lastY = camera.y;
      this.lastZ = camera.z;
      a.needsUpdate = true;
    }
    if (ride?.speed > 2 && !ride.air) {
      const burst = ride.flash > 0.62 && ride.event === '落地';
      const count = burst ? 14 : Math.ceil(dt * (50 + ride.speed * 5 + Math.abs(ride.lateral) * 6));
      for (let i = 0; i < count; i++) {
        const p = this.particles[this.next++ % this.particles.length];
        const s = Math.random() < 0.5 ? -1 : 1;
        p.x = PARK.x + ride.x + s * 0.22;
        p.y = ride.y + 0.11;
        p.z = PARK.z + ride.z;
        p.vx = s * (1 + Math.random() * 3);
        p.vy = Math.random() * (burst ? 6 : 3);
        p.life = 0.35;
      }
    }
    if (!ride && !this.puffs.visible) return;
    let n = 0;
    for (const p of this.particles) {
      if ((p.life -= dt) <= 0) continue;
      p.vy -= 12 * dt;
      this.spray.setXYZ(n++, p.x += p.vx * dt, p.y += p.vy * dt, p.z);
    }
    this.puffs.visible = n > 0;
    this.puffs.geometry.setDrawRange(0, n);
    this.spray.needsUpdate = true;
  }
}
