import { CatmullRomCurve3, Vector3 } from 'three';
import {
  DECK, START, FINISH, SLED_WIDTH, SKI_LEFT, SKI_RIGHT, GATES, RAMPS, BOOSTS, TREES,
  clamp, slope, sledCenter
} from './layout.js';

function chute(name, color, waypoints) {
  const path = new CatmullRomCurve3(waypoints.map(p => new Vector3(...p)));
  path.arcLengthDivisions = 600;
  return { mode: 'slide', name, color, path, length: path.getLength() };
}

function spiral() {
  const points = [[10, 21.6, 0], [14, 21, -1]];
  for (let i = 1; i <= 36; i++) {
    const a = i * Math.PI / 12;
    points.push([16 * Math.cos(a), 21 - i * 0.29 - 2.1 * Math.sin(a / 3), -16 * Math.sin(a)]);
  }
  return [...points, [-18, 10, 12], [-21, 8.4, 25], [-19, 7.6, 39], [-16, 7.6, 51]];
}

export const RIDES = {
  blue: chute('冰川弯道', '#279dff', [
    [-5, 21.6, 10], [-6, 20, 15], [-13, 16, 22], [-12, 13, 28],
    [-6, 10, 36], [-9, 7.6, 46], [-10, 7.6, 53]
  ]),
  gold: chute('金环螺旋', '#ffb52d', spiral()),
  red: chute('飞跃雪坡', '#ff4456', [
    [0, 21.6, 10], [0, 20.8, 16], [0, 11, 25], [0, 10.7, 28],
    [0, 11.4, 32], [0, 8, 41], [0, 7.6, 48], [0, 7.6, 56]
  ]),
  violet: chute('星光隧道', '#b066fc', [
    [5, 21.6, 10], [6, 20.5, 14], [14, 16.5, 20], [17, 13.2, 27],
    [13, 10.5, 34], [7, 8, 42], [9, 7.6, 52]
  ]),
  bunny: { name: '初级 · 缓坡', mode: 'ski', x: -59, color: '#25d4a0' },
  slalom: { name: '中级 · 旗门', mode: 'ski', x: -45, color: '#299dff' },
  jump: { name: '高级 · 跳台', mode: 'ski', x: -30, color: '#ff5869' },
  sled: { name: '弯道爬犁', mode: 'sled', x: 45, color: '#ff842e' }
};

export function rideOrigin(id) {
  const route = RIDES[id];
  return route.path?.points[0] ?? { x: route.x, y: slope(START) + 0.18, z: START };
}

// Offsets along the pitched sled, in the same coordinates as the track.
export const SEAT_OFFSET = 0.57;

export function sledSeat(r, seat) {
  const offset = seat === 'front' ? SEAT_OFFSET : -SEAT_OFFSET;
  const along = offset * Math.cos(r.pitch);
  return {
    x: r.x + along * Math.sin(r.yaw),
    y: r.y - offset * Math.sin(r.pitch),
    z: r.z + along * Math.cos(r.yaw)
  };
}

export function startRide(id) {
  const route = RIDES[id];
  const origin = rideOrigin(id);
  return {
    id, mode: route.mode, x: origin.x, y: origin.y, z: origin.z, yaw: 0, pitch: 0,
    speed: 0, lateral: 0, lean: 0, progress: 0, distance: 0, time: 0,
    air: 0, vy: 0, gates: 0, jumps: 0, count: 0, bestSpeed: 0, drift: false, finished: false,
    cooldown: 0, event: '', flash: 0, jumpHeld: false
  };
}

function feedback(r, message) {
  r.event = message;
  r.flash = 0.75;
}

function launch(r, v, message) {
  r.vy = v;
  r.air = 0.001;
  feedback(r, message);
}

function flight(r, floor, dt) {
  if (!r.air) {
    r.y = floor;
    return;
  }
  // Integrate in world coordinates, independently of the surface falling away.
  r.y = Math.max(floor, r.y + r.vy * dt - 11 * dt * dt);
  r.vy -= 22 * dt;
  r.air = r.y - floor;
  if (!r.air) {
    r.vy = 0;
    feedback(r, '落地');
  }
}

function slide(r, dt) {
  const { path, length } = RIDES[r.id];
  const tangent = path.getTangentAt(r.progress);
  const drop = Math.max(0, -tangent.y);
  const max = r.id === 'red' ? 24 : r.id === 'blue' ? 12 : 17;
  r.speed = clamp(r.speed + (2.3 + 23 * drop - 0.026 * r.speed ** 2) * dt, 0, max);
  r.distance += r.speed * dt;
  r.progress = Math.min(r.distance / length, 1);
  const point = path.getPointAt(r.progress);
  if (r.id === 'red' && r.z < 32 && point.z >= 32) launch(r, 7.5, '飞跃！');
  flight(r, point.y, dt);
  const ahead = path.getTangentAt(Math.min(1, r.progress + 2 / length));
  r.lean = clamp((tangent.x * ahead.z - tangent.z * ahead.x) * 2.4, -1, 1);
  r.yaw = Math.atan2(tangent.x, tangent.z);
  r.pitch = r.air ? -Math.atan2(r.vy, r.speed) * 0.58 : -Math.asin(tangent.y);
  r.x = point.x;
  r.z = point.z;
}

function ski(r, previousZ, jump) {
  if (jump && !r.jumpHeld && !r.air && r.z < FINISH - 4) launch(r, 7.5, '起跳');
  for (const gate of GATES) {
    if (previousZ < gate.z && r.z >= gate.z && Math.abs(r.x - gate.x) <= 2.8) {
      r.gates++;
      r.count++;
      feedback(r, '穿旗  +1');
    }
  }
  for (const ramp of RAMPS) {
    if (previousZ < ramp.z && r.z >= ramp.z && Math.abs(r.x - ramp.x) < 2.4 && r.air < 1) {
      launch(r, 9 + r.speed * 0.09, '腾空！');
      r.jumps++;
      r.count++;
    }
  }
  if (r.air < 1.5 && r.cooldown === 0) {
    for (const [x, z] of TREES) {
      if (Math.hypot(r.x - x, r.z - z) >= 1.1) continue;
      const side = r.x > x ? 1 : -1;
      r.x = x + side * 1.2;
      r.lateral = side * 4;
      r.speed *= 0.38;
      r.cooldown = 0.6;
      feedback(r, '撞树减速');
      break;
    }
  }
  if (r.x < SKI_LEFT || r.x > SKI_RIGHT) {
    r.x = clamp(r.x, SKI_LEFT, SKI_RIGHT);
    r.lateral *= -0.3;
    if (!r.cooldown) {
      r.speed *= 0.85;
      r.cooldown = 0.35;
    }
  }
}

function sled(r, previousZ) {
  const center = sledCenter(r.z);
  const offset = r.x - center;
  if (Math.abs(offset) > SLED_WIDTH - 0.6) {
    const side = Math.sign(offset);
    r.x = center + side * (SLED_WIDTH - 0.6);
    // Reflect only the outward component relative to the moving edge.
    const edgeSpeed = (sledCenter(r.z + 0.05) - sledCenter(r.z - 0.05)) * 10 * r.speed;
    r.lateral = edgeSpeed - side * Math.abs(r.lateral - edgeSpeed) * 0.32;
    if (!r.cooldown) {
      r.speed *= r.drift ? 0.94 : 0.78;
      r.cooldown = 0.32;
      feedback(r, r.drift ? '贴弯漂移' : '擦边减速');
    }
  }
  for (const pad of BOOSTS) {
    if (previousZ < pad.z && r.z >= pad.z && Math.abs(r.x - pad.x) < 2.6) {
      r.count++;
      r.speed = Math.min(23, r.speed + 5);
      feedback(r, '加速！');
    }
  }
}

function downhill(r, input, dt) {
  const steer = clamp(input.turn || 0, -1, 1);
  const push = clamp(input.push || 0, -1, 1);
  const isSled = r.mode === 'sled';
  r.drift = isSled && !!input.jump;
  const grade = slope(r.z - 0.5) - slope(r.z + 0.5);
  const drag = isSled ? 0.018 : 0.024;
  const gravity = 1.9 + 17 * grade;
  const accel = gravity - drag * r.speed ** 2 + (push > 0 ? 4 : 16) * push;
  r.speed = clamp(r.speed + (r.air ? 0 : accel) * dt, 0, 23);
  const previousZ = r.z;
  const grip = isSled ? (r.drift ? 1.6 : 3.1) : (r.air ? 1.6 : 8.5);
  // Downhill is +Z, so screen-right is world -X.
  const target = -steer * Math.min(13, r.speed * (isSled ? 1.25 : 0.84));
  r.lateral += (target - r.lateral) * (1 - Math.exp(-grip * dt));
  r.x += r.lateral * dt;
  r.z = Math.min(FINISH, r.z + r.speed * dt);
  if (isSled) sled(r, previousZ);
  else ski(r, previousZ, input.jump);
  r.jumpHeld = input.jump;
  let floor = slope(r.z) + 0.18;
  if (!isSled) {
    for (const ramp of RAMPS) {
      if (Math.abs(r.x - ramp.x) < 2.4 && r.z <= ramp.z) {
        floor += Math.max(0, 1 + (r.z - ramp.z) / 5);
      }
    }
  }
  flight(r, floor, dt);
  r.lean += (steer - r.lean) * (1 - Math.exp(-7 * dt));
  r.yaw = Math.atan2(r.lateral, Math.max(4, r.speed)) * 0.68 - (r.drift ? r.lean * 0.38 : 0);
  r.pitch = Math.atan(grade) - r.vy * 0.024;
  r.progress = (r.z - START) / (FINISH - START);
}

// Bound the distance per contact check, even on a slow touch device.
export function advanceRide(r, input, seconds, onBand) {
  for (let left = seconds; left > 0 && !r.finished; ) {
    const dt = Math.min(1 / 120, left);
    left -= dt;
    if (r.progress === 1) {
      // Coast out on the flat apron. The timer stops at the finish line.
      const braking = 24;
      const v = Math.max(0, r.speed - braking * dt);
      r.z += (r.speed + v) * 0.5 * dt;
      r.speed = v;
      r.drift = false;
      r.yaw *= Math.exp(-6 * dt);
      r.lean *= Math.exp(-6 * dt);
      r.pitch *= Math.exp(-6 * dt);
      flight(r, DECK + 0.1, dt);
      r.finished = !v && !r.air;
      continue;
    }
    r.time += dt;
    r.flash = Math.max(0, r.flash - dt);
    r.cooldown = Math.max(0, r.cooldown - dt);
    if (r.mode === 'slide') slide(r, dt);
    else {
      const from = r.z, count = r.count;
      downhill(r, input, dt);
      if (onBand && r.mode==='sled') {
        const i = BOOSTS.findIndex(pad=>from<pad.z && pad.z<=r.z);
        if (i!==-1) {
          const remaining = left + dt*(r.z-BOOSTS[i].z)/(r.z-from);
          onBand(i,r.count>count,remaining);
        }
      }
    }
    r.bestSpeed = Math.max(r.bestSpeed, r.speed);
    if (r.progress === 1) feedback(r, '冲线！');
  }
}
