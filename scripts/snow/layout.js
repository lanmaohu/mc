// Local X/Z coordinates in the valley. The approach is from the south (+Z).
export const PARK = { x: 32, z: -216 };
export const ICE = 37;
export const GLACIER = 38;
export const CRYSTAL = 39;
export const LANTERN = 40;
export const FIR = 41;
export const POWDER = 42;
export const DECK = 7.5;
export const START = -64;
export const FINISH = 52;
export const SKI_LEFT = -65;
export const SKI_RIGHT = -24;
export const SLED_WIDTH = 5;
export const clamp = (v, min, max) => Math.min(max, Math.max(min, v));
const blend = (v) => {
  const t = clamp(v, 0, 1);
  return t * t * (3 - 2 * t);
};

export function inPark(x, z, margin = 0) {
  return Math.abs(x - PARK.x) <= 73 + margin && Math.abs(z - PARK.z) <= 73 + margin;
}

// Leave underground mining and the surrounding forest open. Reserve the
// surfaces and the air over the runs, castle, lake and arrival bridge.
export function protectedSnowCell(x, y, z) {
  if (y < 7 || !inPark(x, z, 16)) return false;
  const dx = x - PARK.x, dz = z - PARK.z;
  return (Math.abs(dx) <= 67 && dz >= -69 && dz <= 64) ||
    (Math.abs(dx) <= 9 && dz >= 64 && dz <= 89);
}

export function onLake(x, z) {
  return (x / 24) ** 2 + ((z - 51) / 15) ** 2 <= 1;
}

export function slope(z) {
  const t = clamp((34 - z) / (34 - START), 0, 1);
  return DECK + 18 * (t - 0.042 * Math.sin(2 * Math.PI * t));
}

export function sledCenter(z) {
  const s = z - START;
  return 45 + Math.sin(s * 0.112) * 8.8 * blend(s / 16) * blend((FINISH - z) / 22);
}

export const GATES = [-46, -30, -14, 2, 18, 34].map((z, i) => ({ x: -45 + (i % 2 ? 3 : -3), z }));
export const RAMPS = [{ x: -30, z: -38 }, { x: -33, z: -5 }, { x: -28, z: 26 }];
export const BOOSTS = [-42, -10, 22].map(z => ({ x: sledCenter(z), z }));
export const TREES = [
  [-39, -41], [-51, -32], [-40, -20], [-51, -7], [-39, 12], [-50, 23],
  [-36, -28], [-26, -16], [-36, 6], [-34, 16], [-36, 36]
];

export function valleyHeight(x, z) {
  // A broad saddle separates the two slopes from the castle.
  const ridge = Math.max(blend((Math.abs(x) - 16) / 7), blend((-z - 18) / 42));
  const peaks = blend((-z - 66) / 8) * (2.6 + 2.2 * Math.cos(x * 0.3)) +
    blend((Math.abs(x) - 66) / 9) * (4 + Math.sin(z * 0.26) * 2);
  return Math.min(29, Math.floor(DECK - 0.5 + (slope(z) - DECK) * ridge + peaks));
}

// Sparse, deterministic decorations, also used by the server's terrain reader.
const columns = new Map();
function put(x, y, z, id) {
  const key = x * 256 + z;
  if (!columns.has(key)) columns.set(key, new Map());
  if (y < 32) columns.get(key).set(y, id);
}
function pillar(x, z, from, to, id) {
  for (let y = from; y <= to; y++) put(x, y, z, id);
}

function fir(x, z, h) {
  const y = valleyHeight(x, z);
  pillar(x, z, y + 1, y + h - 1, 6);
  for (let i = 0; i < h - 2; i++) {
    const r = i === 0 ? 0 : i < 3 || i === 4 ? 1 : 2;
    for (let a = -r; a <= r; a++) {
      for (let b = -r; b <= r; b++) {
        if (Math.abs(a) + Math.abs(b) > r + 1) continue;
        put(x + a, y + h - i, z + b, i % 2 === 0 ? POWDER : FIR);
      }
    }
  }
  put(x, y + h + 1, z, POWDER);
}

function castle() {
  // A walk-through vaulted hall, crenellated balcony and four icy spires.
  for (let x = -9; x <= 9; x++) {
    for (let z = -8; z <= 9; z++) {
      const a = Math.abs(x);
      const wall = a === 9 || z === -8 || z === 9;
      put(x, 7, z, ICE);
      put(x, 21, z, GLACIER);
      if (!wall) continue;
      for (let y = 8; y <= 20; y++) {
        if (a <= 2 && y <= 14 - a) continue;
        const rim = y === 8 || y === 16 || y === 20;
        const window = (a === 4 || (a === 9 && z % 3 === 0)) && (y === 13 || y === 14 || y === 18);
        put(x, y, z, window ? LANTERN : rim ? POWDER : (a + z) % 3 ? GLACIER : CRYSTAL);
      }
      if (z === -8 || (a === 9 && Math.abs(z) > 2)) {
        put(x, 22, z, CRYSTAL);
        if ((x + z) % 2 === 0) put(x, 23, z, POWDER);
      }
    }
  }
  for (const s of [-1, 1]) {
    pillar(s * 3, 10, 8, 21, 15); // ladders
    for (const z of [-7, 5]) tower(s * 9, z, 2, 22);
  }
  tower(0, -4, 3, 23);
  for (let x = -2; x <= 2; x++) put(x, 18 + 2 - Math.abs(x), 10, LANTERN);
  put(0, 18, 10, CRYSTAL);
  put(0, 17, 10, LANTERN);
}
function tower(cx, cz, radius, top) {
  for (let y = 8; y <= top + radius * 2 + 2; y++) {
    const r = y <= top ? radius : radius + 1 - Math.floor((y - top) / 2);
    for (let x = -r; x <= r; x++) {
      for (let z = -r; z <= r; z++) {
        if (r && Math.abs(x) + Math.abs(z) === r * 2) continue;
        const edge = Math.max(Math.abs(x), Math.abs(z)) === r;
        const window = edge && x * z === 0 && [13, 14, 18, 19].includes(y);
        const cap = y === top || y === 11 || y === 16 || (y > top && (y - top) % 2 === 1);
        put(cx + x, y, cz + z, window ? LANTERN : cap ? POWDER : edge ? CRYSTAL : GLACIER);
      }
    }
  }
  put(cx, top + radius * 2 + 3, cz, LANTERN);
}

castle();
for (const [x, z] of TREES) fir(x, z, 6);
for (const side of [-1, 1]) {
  for (let i = 0; i < 16; i++) fir(side * (69 + i % 3), -52 + 8 * i, 6 + i % 4);
  for (let i = 0; i < 6; i++) {
    fir(side * (13 + i * 9), 68 + (i % 2) * 4, 6 + i % 4);
    fir(side * (6 + i * 2), -53 + (i % 3) * 8, 6 + i % 3);
  }
  for (let z = -42; z < 51; z += 12) {
    if (side > 0 || z < 0) fir(side < 0 ? -21 : 26, z, 7);
  }
  for (let z = 72; z <= 85; z++) {
    put(side * 4, 8, z, GLACIER);
    if (z % 4 === 0) {
      put(side * 4, 9, z, CRYSTAL);
      put(side * 4, 10, z, LANTERN);
    }
  }
  pillar(side * 7, 70, 8, 14, GLACIER);
  pillar(side * 7, 70, 15, 16, POWDER);
  put(side * 7, 17, 70, LANTERN);
}
for (let x = -7; x <= 7; x++) {
  put(x, 14, 70, CRYSTAL);
  put(x, 15, 70, POWDER);
}

export function generateSnowPark(terrain) {
  const { width, height } = terrain.size;
  const ox = terrain.position.x - PARK.x, oz = terrain.position.z - PARK.z;
  if (height < 32 || ox > 90 || oz > 90 || ox + width < -90 || oz + width < -90) return;
  for (let i = 0; i < width; i++) {
    for (let j = 0; j < width; j++) {
      const x = ox + i, z = oz + j;
      const distance = Math.max(Math.abs(x), Math.abs(z));
      if (distance >= 90) continue;
      const bridge = z >= 72 && z <= 86 && Math.abs(x) <= 4;
      const water = z >= 74 && z < 85 && Math.abs(x) < 19;
      let y = height - 1;
      const column = terrain.data[i];
      while (y > 0 && ![1, 8, 10, 14].includes(column[y][j].id)) y--;
      const blendWeight = blend((90 - distance) / 17);
      const approach = Math.abs(x) <= 4 && z > 86;
      const steps = 7 - (z - 86);
      const ground = approach ? Math.max(steps, y) :
        water ? 3 : Math.round(y + (valleyHeight(x, z) - y) * blendWeight);
      for (let k = Math.min(ground, y); k < height; k++) {
        column[k][j].id = k > ground ? 0 : k === ground ? (water ? 8 : onLake(x, z) ? ICE : POWDER) : 2;
      }
      if (bridge) column[7][j].id = Math.abs(x) === 4 ? GLACIER : ICE;
      for (const [k, id] of columns.get(x * 256 + z) ?? []) column[k][j].id = id;
    }
  }
}
