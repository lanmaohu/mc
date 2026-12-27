// TNT 地板大战. All deadlines use the match's active clock, including pauses.
const LAYERS = [0, -6, -12];
const EDGE = 9;
const COLLAPSE = 800;
const LIMIT = 180_000;
const key = (x, y, z) => x + ',' + y + ',' + z;

function ringDeadline(x, z) {
  const radius = Math.max(Math.abs(x), Math.abs(z));
  return radius <= 1 ? Infinity : 120_000 + (EDGE - radius) * 5_000;
}

function inBoard(x, y, z) {
  return LAYERS.includes(y) && Number.isInteger(x) && Number.isInteger(z)
    && Math.abs(x) <= EDGE && Math.abs(z) <= EDGE;
}

export function floorSolid(m, x, y, z) {
  return inBoard(x, y, z) && m.time < ringDeadline(x, z)
    && m.time < (m.floors.cracks[key(x, y, z)] ?? Infinity);
}

export function floorBlocks(m) {
  const blocks = [];
  for (const y of LAYERS) {
    for (let x = -EDGE; x <= EDGE; x++) {
      for (let z = -EDGE; z <= EDGE; z++) {
        const collapse = m.floors.cracks[key(x, y, z)] ?? Infinity;
        const ring = ringDeadline(x, z);
        const due = Math.min(collapse, ring);
        if (due <= m.time) continue;
        const type = due - m.time <= 300 ? 'red'
          : collapse !== Infinity ? 'crack'
            : ring - m.time <= 2_000 ? 'warning' : 'floor';
        blocks.push({ x, y, z, type, due: Number.isFinite(due) ? due : null });
      }
    }
  }
  return blocks;
}

function touch(m, p, seat) {
  const y = Math.round(p.y - 0.5);
  if (p.grounded === false || Math.abs(p.y - y - 0.5) > 0.02) return;
  // The movement engine uses a 0.27-wide half-footprint. If the centre is
  // over a hole, trigger exactly one remaining support under the player's feet.
  let cell;
  for (const [dx, dz] of [[0, 0], [-0.27, -0.27], [0.27, -0.27], [-0.27, 0.27], [0.27, 0.27]]) {
    const x = Math.round(p.x + dx), z = Math.round(p.z + dz);
    if (floorSolid(m, x, y, z)) {
      cell = key(x, y, z);
      break;
    }
  }
  if (!cell) return;
  p.boosted = false;
  const { cracks, visited } = m.floors;
  // One sparse deadline per touched cell. Renderers derive warnings, expiry and
  // ring loss locally; never enqueue a second expiry or transmit the full board.
  cracks[cell] ??= m.time + COLLAPSE;
  const bit = 1 << seat;
  if (!(visited[cell] & bit)) {
    visited[cell] = (visited[cell] ?? 0) | bit;
    p.touched++;
  }
}

export function initFloors(m, seed = 1) {
  const count = m.players.length;
  if (count < 2 || count > 8) throw new RangeError('地板大战需要 2–8 人');
  m.floors = { cracks: {}, visited: {}, result: null };
  const angle = ((seed >>> 0) % 360) * Math.PI / 180;
  m.players.forEach((p, i) => {
    const direction = angle + 2 * Math.PI * i / count;
    Object.assign(p, {
      x: Math.round(7 * Math.cos(direction)), y: 0.5, z: Math.round(7 * Math.sin(direction)),
      grounded: true, vy: 0, jumps: 3, boosted: false, touched: 0, eliminated: false, eliminatedAt: null
    });
    touch(m, p, i);
  });
}

// Called on a new airborne jump input only. The movement system applies velocity.
export function floorBoost(m, p) {
  if (m.floors.result || !m.players.includes(p) || p.left || !p.online || p.eliminated
    || p.grounded !== false || p.jumps <= 0 || p.boosted || p.y < -12.5 || m.time >= LIMIT) return false;
  p.boosted = true;
  p.jumps--;
  return true;
}

export function stepFloors(m) {
  const game = m.floors;
  if (game.result) return game.result;
  const surviving = [];
  const fallen = [];
  m.players.forEach((p, seat) => {
    if (p.eliminated) return;
    if (p.left || p.y < -12.5) {
      p.eliminated = true;
      p.eliminatedAt = m.time;
      if (!p.left) fallen.push(p.id);
      return;
    }
    surviving.push(p.id);
    if (p.online) touch(m, p, seat);
  });
  if (surviving.length === 1) {
    game.result = { winners: surviving, draw: false, reason: '最后一名幸存者' };
  } else if (!surviving.length) {
    game.result = { winners: fallen, draw: true, reason: fallen.length ? '同一步坠落' : '全员退出' };
  } else if (m.time >= LIMIT) {
    game.result = { winners: surviving, draw: true, reason: '时间到，并列存活' };
  }
  return game.result;
}
