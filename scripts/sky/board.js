// Integer block centres. A player's position is the centre of their feet.
function base(side) {
  const x = 26 * side;
  return {
    x, z: 0,
    spawns: [-1, 1].map(z => ({ x: x + side * 3, y: 0.5, z })),
    beds: [0, 1].map(z => ({ x: x - side * 3, y: 1, z })),
    shop: { x, y: 0.5, z: -4 },
  };
}

export const BASES = { red: base(-1), blue: base(1) };

export const ISLANDS = [
  { id: 'red', x: -26, z: 0, r: 6 },
  { id: 'blue', x: 26, z: 0, r: 6 },
  { id: 'center', x: 0, z: 0, r: 6 },
  { id: 'north', x: 0, z: -18, r: 4 },
  { id: 'south', x: 0, z: 18, r: 4 },
];

export const MINES = [
  ...Object.entries(BASES).flatMap(([team, { x }]) =>
    ['iron', 'gold'].map((kind, i) => ({
      id: team + '-' + kind, team, kind, x: x + Math.sign(x) * (2 * i - 1), y: 0.5, z: 4,
    }))),
  { id: 'north', team: null, kind: 'diamond', x: 0, y: 0.5, z: -18 },
  { id: 'south', team: null, kind: 'diamond', x: 0, y: 0.5, z: 18 },
  { id: 'center', team: null, kind: 'emerald', x: 0, y: 0.5, z: 0 },
];

const TEAMS = ['red', 'blue'];
const MATERIALS = ['cloud', 'wood', 'stone'];
const FACES = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];

export function key({ x, y, z }) {
  return [x, y, z].join(',');
}

export function ground(x, z) {
  for (const i of ISLANDS) {
    if (Math.abs(x - i.x) <= i.r + 0.5 && Math.abs(z - i.z) <= i.r + 0.5) return i.id;
  }
  return null;
}

export function bedAt(m, { x, y, z }) {
  if (y !== 1 || (z !== 0 && z !== 1)) return null;
  for (const t of TEAMS) {
    if (BASES[t].beds[0].x === x && m.teams[t].bed) return t;
  }
  return null;
}

export function solid(m, c) {
  if (c.y === 0 && ground(c.x, c.z)) return 'island';
  if (bedAt(m, c)) return 'bed';
  return m.blocks[key(c)] ?? null;
}

export function zone(time) {
  const t = Math.max(0, Math.min(1, (time - 720000) / 120000));
  return { x: 34 - t * 27.5, z: 24 - t * 17.5 };
}

export function inZone(pos, time) {
  const bounds = zone(time);
  return Math.abs(pos.x) <= bounds.x && Math.abs(pos.z) <= bounds.z;
}

function legalCell(c) {
  return c && [c.x, c.y, c.z].every(Number.isInteger)
    && Math.abs(c.x) <= 34 && Math.abs(c.z) <= 24 && c.y >= 0 && c.y <= 8;
}

function near(x, z, point) {
  return Math.abs(x - point.x) <= 1 && Math.abs(z - point.z) <= 1;
}

// Keep three-wide spawn/shop/forge lanes open to an island edge, and leave
// a north/south approach to each neutral mine. The two bed cells stay reserved.
export function reserved({ x, y, z }) {
  for (const t of TEAMS) {
    const b = BASES[t];
    if (b.spawns.some(s => near(x, z, s))) return true;
    if (Math.abs(x - b.x) <= 1 && ((z <= -3 && z >= -6) || (z >= 3 && z <= 6))) return true;
    // Even after all three layers, preserve a walkable two-block-high
    // corridor from spawn to both the merchant and the resource generators.
    if (y <= 2 && ((x === b.x && Math.abs(z) < 3)
      || (x === b.x + Math.sign(b.x) && z === 0))) return true;
    if (y === 1 && b.beds.some(c => c.x === x && c.z === z)) return true;
  }
  return Math.abs(x) <= 1 && (Math.abs(z) <= 6 || (Math.abs(z) >= 14 && Math.abs(z) <= 22));
}

function alive(p) {
  return !p.left && !p.out && !p.respawnAt && p.hp > 0 && p.y >= -8;
}

// Call in seat order, applying each result before asking for the next spawn.
export function safeSpawn(m, p) {
  const slots = BASES[p.team].spawns;
  const index = m.players.filter(q => q.team === p.team).findIndex(q => q.id === p.id);
  const first = slots[index === 1 ? 1 : 0];
  const candidates = [first, ...slots.filter(s => s !== first)];
  for (const s of slots) {
    for (let dx = -1; dx <= 1; dx++) {
      for (let dz = -1; dz <= 1; dz++) {
        candidates.push({ x: s.x + dx, y: s.y, z: s.z + dz });
      }
    }
  }
  const spawn = candidates.find(c => !m.players.some(q =>
    q.id !== p.id && alive(q) && Math.abs(q.x - c.x) < 0.8
    && Math.abs(q.z - c.z) < 0.8 && Math.abs(q.y - c.y) < 1.8));
  return spawn ? { ...spawn } : null;
}

export function bridge(start, direction, n) {
  if (!legalCell(start) || !Number.isInteger(n) || n < 1 || n > 6
    || !Number.isInteger(direction?.x) || !Number.isInteger(direction.z)
    || Math.abs(direction.x) + Math.abs(direction.z) !== 1) return [];
  return Array.from({ length: n }, (_, i) => ({
    x: start.x + i * direction.x, y: start.y, z: start.z + i * direction.z,
  }));
}

export function occupied(m, c) {
  return m.players.some(p => alive(p) && Math.abs(p.x - c.x) < 0.8
    && Math.abs(p.z - c.z) < 0.8 && p.y < c.y + 0.5 && p.y + 1.8 > c.y - 0.5);
}

// The server derives the first face from its raycast. Never accept a client
// list of unrelated coordinates, even if each one would be legal by itself.
export function place(m, p, cells, kind = 'cloud', { skill = false, preview = false } = {}) {
  if (!alive(p)) return { ok: false, reason: '阵亡时不能建造' };
  if (!Array.isArray(cells) || !cells.length || cells.length > 6 || !Array.from(cells).every(legalCell)
    || !MATERIALS.includes(kind)) return { ok: false, reason: '无效的搭建位置或材料' };
  if (skill ? (cells.length !== 6 || kind !== 'cloud'
    || m.variant !== 'magic' || p.role !== 'steve') : cells.length > 4) {
    return { ok: false, reason: '超出本次可搭建长度' };
  }
  if (!(p.bag[kind] >= cells.length)) return { ok: false, reason: '方块不足' };
  const [a, b] = cells;
  if (Math.hypot(a.x - p.x, a.y - p.y, a.z - p.z) > 3) {
    return { ok: false, reason: '搭建起点太远' };
  }
  if (b) {
    const dx = b.x - a.x, dz = b.z - a.z;
    if (Math.abs(dx) + Math.abs(dz) !== 1 || !cells.every((c, i) =>
      c.y === a.y && c.x === a.x + dx * i && c.z === a.z + dz * i)) {
      return { ok: false, reason: '须沿同一水平方向连续搭建' };
    }
  }
  if (!FACES.some(([x, y, z]) => solid(m, { x: a.x + x, y: a.y + y, z: a.z + z }))) {
    return { ok: false, reason: '起点须紧贴已有方块' };
  }
  for (const c of cells) {
    if (reserved(c) || solid(m, c) || occupied(m, c)) {
      return { ok: false, reason: '不能覆盖方块、玩家或保护区' };
    }
  }
  if (!preview) {
    for (const c of cells) m.blocks[key(c)] = kind;
    p.bag[kind] -= cells.length;
    p.protectedUntil = p.veilUntil = 0;
  }
  return { ok: true, cells };
}

export function breakBlock(m, cell) {
  if (!legalCell(cell) || !MATERIALS.includes(solid(m, cell))) {
    return { ok: false, reason: '只能拆除搭建块' };
  }
  delete m.blocks[key(cell)];
  return { ok: true };
}

export function blast(m, pos, kind = 'tnt') {
  if (!['tnt', 'fireball'].includes(kind) || ![pos.x, pos.y, pos.z].every(Number.isFinite)) return [];
  const r = kind === 'tnt' ? 3 : 2;
  const removed = [];
  for (let x = Math.max(-34, Math.ceil(pos.x - r)); x <= Math.min(34, pos.x + r); x++) {
    for (let y = Math.max(0, Math.ceil(pos.y - r)); y <= Math.min(8, pos.y + r); y++) {
      for (let z = Math.max(-24, Math.ceil(pos.z - r)); z <= Math.min(24, pos.z + r); z++) {
        if (Math.hypot(x - pos.x, y - pos.y, z - pos.z) > r) continue;
        const cell = { x, y, z };
        if (kind === 'fireball' && m.blocks[key(cell)] === 'stone') continue;
        if (breakBlock(m, cell).ok) removed.push(cell);
      }
    }
  }
  return removed;
}
