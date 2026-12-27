// 方块跑酷. The clock starts at the shared starter's signal (after countdown).
const LIMIT = 360_000;
const STEP = 50;
const PERIOD = 3_000;
const VERSION = 1;

// Paths run east. Every 3×3 landing is separated from the next by one air
// column. Each tuple gives lateral offset, altitude and optional mechanism.
function track(name, path) {
  const platforms = path.map(([z, y, type = 'platform'], i) => ({ x: i * 4, y, z, type }));
  const flags = platforms.filter(cell => cell.type === 'flag');
  return { name, platforms, flags, finish: platforms.at(-1) };
}

export const COURSES = [
  track('云梯', [
    [0, 0, 'start'], [1, 1], [2, 1], [2, 2, 'flag'],
    [1, 2], [0, 3], [-2, 3, 'flag'],
    [-3, 4], [-2, 4], [-1, 5, 'flag'],
    [1, 5], [0, 6, 'finish']
  ]),
  track('机关廊', [
    [0, 0, 'start'], [-1, 0], [-1, 0, 'moving'], [-2, 0, 'flag'],
    [-3, 1], [-3, 1, 'moving'], [-2, 1, 'flag'],
    [0, 1], [1, 2], [2, 2, 'flag'],
    [3, 2, 'moving'], [4, 2], [3, 3, 'flag'],
    [2, 3], [1, 3, 'moving'], [0, 3, 'flag'],
    [-1, 4], [0, 4, 'finish']
  ]),
  track('凌霄顶', [
    [0, 0, 'start'], [1, 1], [2, 1, 'blink'], [3, 1, 'flag'],
    [3, 1, 'moving'], [2, 1], [1, 2, 'flag'],
    [-1, 2, 'blink'], [-2, 2], [-3, 3, 'flag'],
    [-4, 3, 'moving'], [-3, 3, 'blink'], [-2, 3, 'flag'],
    [-1, 4], [1, 4, 'blink'], [2, 4, 'flag'],
    [3, 4, 'blink'], [2, 4, 'moving'], [1, 4, 'flag'],
    [0, 5], [-1, 5, 'blink'], [-2, 5, 'flag'],
    [-1, 5, 'moving'], [0, 5, 'blink'], [0, 5, 'finish']
  ])
];

// The same integer phase is used for drawing and for server voxel collisions.
export function racePlatform(platform, time) {
  const phase = time % PERIOD;
  if (platform.type === 'moving') {
    const offset = Math.round(2 - Math.abs(phase - 1_500) / 375);
    return { ...platform, z: platform.z + offset };
  }
  if (platform.type === 'blink' && phase >= 2_000) return { ...platform, type: 'off' };
  return platform;
}

export function raceSolid(m, x, y, z) {
  if (!Number.isInteger(x) || !Number.isInteger(z) || x < -3) return false;
  if (x <= 1) return y === 0 && Math.abs(z) <= 2;
  const tile = COURSES[m.race.course].platforms[Math.round(x / 4)];
  if (!tile || tile.y !== y || Math.abs(tile.x - x) > 1) return false;
  const live = racePlatform(tile, m.time);
  return live.type !== 'off' && Math.abs(live.z - z) <= 1;
}

export function raceBlocks(m) {
  const blocks = [];
  for (const base of COURSES[m.race.course].platforms) {
    const { x, y, z, type } = racePlatform(base, m.time);
    const start = type === 'start';
    for (let dx = start ? -3 : -1; dx <= 1; dx++) {
      for (let dz = start ? -2 : -1; dz <= (start ? 2 : 1); dz++) {
        const stripe = type === 'flag' || type === 'finish';
        blocks.push({ x: x + dx, y, z: z + dz, type: stripe && dx ? 'platform' : type });
      }
    }
  }
  return blocks;
}

function remember(m, p) {
  p.race.prev = { x: p.x, y: p.y, z: p.z, time: m.time };
}

export function resetRunner(m, p, practice = false) {
  if (!m.players.includes(p) || p.left || p.race.done) return false;
  const route = COURSES[m.race.course];
  const tile = route.flags[p.race.flag - 1] ?? route.platforms[0];
  Object.assign(p, { x: tile.x, y: tile.y + 0.5, z: tile.z, vy: 0, grounded: true });
  if (practice) p.race.practice = true;
  remember(m, p);
  return true;
}

export function initRace(m, course = 0) {
  if (!Number.isInteger(course) || !COURSES[course]) throw new RangeError('赛道不存在');
  if (!m.players.length || m.players.length > 8) throw new RangeError('跑酷需要 1–8 人');
  m.race = { course, version: VERSION, result: null };
  for (const p of m.players) {
    p.race = { flag: 0, splits: [], delta: null, finish: null, done: false, practice: false };
    resetRunner(m, p);
  }
}

// Only the forward segment through a gate counts. Use elapsed server time at
// intersection, not receipt time, the end of the frame, or the client's clock.
function crossing(prev, p, gate, now) {
  if (prev.x >= gate.x || p.x < gate.x) return null;
  const t = (gate.x - prev.x) / (p.x - prev.x);
  const z = prev.z + t * (p.z - prev.z);
  const y = prev.y + t * (p.y - prev.y);
  if (Math.abs(z - gate.z) > 1.5 || y < gate.y + 0.48 || y > gate.y + 2) return null;
  return Math.round((prev.time + t * (now - prev.time)) / 10);
}

function advance(m, p, route) {
  const run = p.race;
  const prev = run.prev;
  if (m.time === prev.time) return;
  const dy = p.y - prev.y;
  if (![p.x, p.y, p.z].every(Number.isFinite) || m.time - prev.time !== STEP
    || Math.hypot(p.x - prev.x, p.z - prev.z) > 5.5 * STEP / 1000 + 1e-6
    || dy > 0.42 || dy < -2 || Math.abs(p.z) > 9 || p.x < -5 || p.x > route.finish.x + 3
    || p.y > route.finish.y + 2.1 || p.y < (route.flags[run.flag - 1]?.y ?? 0) - 4) {
    resetRunner(m, p);
    return;
  }
  const next = route.flags[run.flag];
  const cs = crossing(prev, p, next ?? route.finish, m.time);
  if (cs !== null) {
    if (next) {
      const best = p.bestSplits?.[run.flag];
      run.delta = Number.isInteger(best) ? cs - best : null;
      run.flag++;
      run.splits.push(cs);
    } else {
      run.finish = cs;
      run.done = true;
    }
  }
  remember(m, p);
}

export function stepRace(m) {
  if (m.race.result) return m.race.result;
  if (m.race.version !== VERSION) throw new RangeError('赛道版本不兼容');
  const route = COURSES[m.race.course];
  for (const p of m.players) {
    if (p.race.done) continue;
    if (p.left) p.race.done = true;
    else if (!p.online) resetRunner(m, p, true);
    else if (m.time <= LIMIT) advance(m, p, route);
    if (m.time >= LIMIT) p.race.done = true;
  }
  if (m.players.some(p => !p.race.done)) return null;
  const valid = m.players.filter(p => !p.race.practice && p.race.finish !== null);
  const best = Math.min(...valid.map(p => p.race.finish));
  const winners = valid.filter(p => p.race.finish === best).map(p => p.id);
  const practiceOnly = m.players.some(p => p.race.finish !== null);
  const reason = winners.length ? '最先冲线' : practiceOnly ? '练习完赛' : '未完成';
  m.race.result = { winners, reason, draw: winners.length > 1 };
  return m.race.result;
}
