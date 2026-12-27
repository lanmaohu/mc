// Authoritative simulation. All clocks use active milliseconds. Only the caller
// owns pausing, authentication, action deduplication and durable checkpoints.
const STEP = 50;
const DIRECTIONS = [
  { x: 0, z: -19, name: '北门' }, { x: 19, z: 0, name: '东门' },
  { x: 0, z: 19, name: '南门' }, { x: -19, z: 0, name: '西门' }
];
export const MONSTERS = {
  grunt: '近战怪', bomber: '炸弹怪', digger: '掘地怪', flyer: '飞行怪',
  shield: '盾卫', witch: '巫师', bull: '巨型牛魔王'
};
const TYPES = Object.keys(MONSTERS).slice(0, 6);
const dist = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
const online = p => p && !p.left && p.online !== false;
const standing = p => online(p) && p.hp > 0;
const ok = (message = '') => ({ ok: true, message });
const fail = message => ({ ok: false, message });
const coord = (d, r, offset) => ({
  x: (d.x * r - d.z * offset) / 19, z: (d.z * r + d.x * offset) / 19
});

export function wavePlan(wave, count, seed = 1) {
  const entry = DIRECTIONS[(wave + (seed >>> 0) - 2 + 4) % 4];
  const total = Math.min(60, 6 + 2 * count + 2 * wave);
  const bossHp = wave % 5 === 0 ? 300 + 120 * count + 100 * (wave / 5 - 1) : 0;
  const kinds = TYPES.slice(0, wave);
  return {
    entry: { ...entry }, total, bossHp, kinds, hp: 40 + 4 * (wave - 1),
    damage: 8 + Math.floor((wave - 1) / 3),
    preview: [...kinds.map(k => MONSTERS[k]), ...(bossHp ? [MONSTERS.bull] : [])]
  };
}

function announce(s) {
  const plan = wavePlan(s.wave, s.count, s.seed);
  s.entry = plan.entry;
  s.preview = plan.preview;
  s.remaining = plan.total;
  s.bossPending = plan.bossHp > 0;
}

function spawnPoint(i) {
  return { ...coord(DIRECTIONS[Math.floor(i / 2)], 2, i % 2 ? -1 : 1), y: 0.5 };
}

function addWall(s, x, z, owner = null) {
  s.walls.push({ id: 'wall' + s.serial++, x, z, owner, hp: 80, maxHp: 80 });
}

export function create(m, { seed = 1, now = 0 } = {}) {
  const count = m.players.length;
  if (count < 1 || count > 8 || new Set(m.players.map(p => p.id)).size !== count) {
    throw new RangeError('守城需 1–8 位不同玩家');
  }
  const s = m.defense = {
    seed: seed >>> 0, now, count, serial: 1, phase: 'prepare', until: now + 60000,
    reason: '', wave: 1, completed: 0, repairs: 0, nextBatch: 0,
    core: { id: 'core', x: 0, z: 0, hp: 300, maxHp: 300 },
    walls: [], pads: [], slots: [], enemies: [], warnings: [], hits: []
  };
  for (const d of DIRECTIONS) {
    for (let side = -6; side < 6; side++) {
      if (!side) continue;
      const { x, z } = coord(d, 6, side);
      addWall(s, x, z);
    }
    for (const r of [4, 11]) {
      for (const side of [-2, 2]) {
        s.pads.push({ id: 'pad' + s.pads.length, ...coord(d, r, side), tower: null });
      }
    }
    for (const r of [4, 7, 9, 12, 15, 17]) {
      s.slots.push({ id: 'slot' + s.slots.length, ...coord(d, r, 0), trap: null });
    }
  }
  announce(s);
  m.players.forEach((p, i) => Object.assign(p, spawnPoint(i), {
    hp: 100, coins: 40, sword: 20, bow: 15, arrows: 16, arrowAt: 0, attackAt: 0,
    kills: 0, repairs: 0, rescues: 0, completed: 0, present: online(p),
    downUntil: 0, reviveAt: 0, rescue: null, selfGroup: -1, vote: ''
  }));
  return s;
}

export const targets = m => m.defense.enemies;
export function blocked(m, x, z) {
  return m.defense.walls.some(w => w.x === Math.round(x) && w.z === Math.round(z));
}

// Segment clipping against 1 × 2 × 1 wall blocks. A tower can see over
// intervening low walls, but can't hit a monster sheltering just behind one.
function visible(s, from, to) {
  for (const w of s.walls) {
    let near = 0, far = 1;
    for (const axis of ['x', 'z']) {
      const v = to[axis] - from[axis], d = w[axis] - from[axis];
      if (v === 0) {
        if (Math.abs(d) > 0.5) far = -1;
      } else {
        near = Math.max(near, d / v - 0.5 / Math.abs(v));
        far = Math.min(far, d / v + 0.5 / Math.abs(v));
      }
    }
    if (near <= far) {
      const rise = to.y + 0.8 - from.y;
      if (from.y + Math.min(rise * near, rise * far) <= 2.5) return false;
    }
  }
  return true;
}

function nearest(list, p, id, eligible = () => true) {
  if (id != null && id !== '') return list.find(x => x.id === id && dist(p, x) <= 3);
  let best = null, range = 3;
  for (const x of list) {
    const d = dist(x, p);
    if (d <= range && eligible(x)) {
      best = x;
      range = d;
    }
  }
  return best;
}

function spend(p, cost, change, message) {
  if (p.coins < cost) return fail('还差 ' + (cost - p.coins) + ' 金币');
  change();
  p.coins -= cost;
  return ok(message);
}

function buildWall(m, p, x, z) {
  const s = m.defense;
  if (!Number.isInteger(x) || !Number.isInteger(z) || Math.max(Math.abs(x), Math.abs(z)) > 18 ||
      Math.max(Math.abs(x), Math.abs(z)) <= 2 || dist(p, { x, z }) > 3 ||
      DIRECTIONS.some(d => dist(d, { x, z }) < 2)) return fail('请选择身边 3 格内可建墙的空地');
  if ([...s.walls, ...s.pads, ...s.slots].some(b => b.x === x && b.z === z) ||
      [...m.players.filter(online), ...s.enemies].some(b => Math.abs(x - b.x) < 0.85 && Math.abs(z - b.z) < 0.85)) {
    return fail('这里已有设施或角色');
  }
  return spend(p, 5, () => addWall(s, x, z, p.id), '城墙已建成，堵路时怪物会破墙');
}

function votes(m, now) {
  const s = m.defense;
  const team = m.players.filter(p => !p.left);
  if (s.phase !== 'rest' || !team.length || !team.every(online)) return;
  if (team.every(p => p.vote === 'stop')) end(s, '全员收队', now);
  else if (team.every(p => p.vote === 'start')) beginWave(m, now);
}

export function act(m, p, action, now = m.defense.now) {
  const s = m.defense;
  if (!m.players.includes(p) || !online(p) || s.phase === 'ended') return fail('当前无法操作');
  const { type, target, x, z } = action || {};
  if (type === 'start' || type === 'stop') {
    if (s.phase !== 'rest') return fail('清完一波后才能投票');
    p.vote = type;
    votes(m, now);
    return ok(type === 'start' ? '已同意开波' : '已同意收队');
  }
  if (type === 'cancel') {
    p.rescue = null;
    return ok();
  }
  if (!standing(p)) return fail('请等待救援或下一波');
  if (type === 'revive') {
    const q = nearest(m.players, p, target, ally => ally.downUntil > now && online(ally));
    if (!online(q) || q === p || q.hp > 0 || q.downUntil <= now || dist(p, q) > 2) return fail('请靠近 2 格内的倒地队友');
    if (p.rescue?.id !== q.id) p.rescue = { id: q.id, at: now + 3000 };
    return ok('持续救援 3 秒');
  }
  p.rescue = null;
  switch (type) {
    case 'sword':
      return p.sword === 30 ? fail('近战已强化') : spend(p, 20, () => { p.sword = 30; }, '近战伤害提升至 30');
    case 'bow':
      return p.bow === 25 ? fail('弓已强化') : spend(p, 15, () => { p.bow = 25; }, '弓伤害提升至 25');
    case 'wall':
      return buildWall(m, p, x, z);
    case 'repair': {
      const w = nearest(s.walls, p, target, w => w.hp < w.maxHp);
      if (!w || w.hp >= w.maxHp) return fail('3 格内没有需要修补的城墙');
      return spend(p, 3, () => {
        w.hp = Math.min(w.hp + 40, w.maxHp);
        p.repairs++;
      }, '城墙已修复');
    }
    case 'core':
      if (s.phase !== 'rest' || dist(p, s.core) > 3) return fail('休整期间请靠近核心修复');
      if (s.repairs >= 3 || s.core.hp >= 300) return fail(s.repairs >= 3 ? '本轮修复次数已用完' : '核心完好');
      return spend(p, 10, () => {
        s.core.hp = Math.min(300, s.core.hp + 20);
        s.repairs++;
        p.repairs++;
      }, '核心已修复');
    case 'tower':
    case 'upgrade': {
      const pad = nearest(s.pads, p, target, a => type === 'tower' ? !a.tower : !!a.tower);
      if (!pad) return fail('请靠近 3 格内的塔基');
      if (type === 'tower') {
        if (pad.tower) return fail('这座塔基已被占用');
        if (s.pads.filter(a => a.tower?.owner === p.id).length >= 3) return fail('每人最多建 3 座箭塔');
        return spend(p, 30, () => {
          pad.tower = { id: 'tower' + s.serial++, owner: p.id, damage: 12, range: 9, fireAt: now, shot: null };
        }, '箭塔已建成');
      }
      const tower = pad.tower;
      if (!tower || tower.range === 11) return fail('无可升级箭塔');
      if (tower.owner !== p.id && m.players.some(q => q.id === tower.owner && !q.left)) return fail('仅建造者可升级');
      return spend(p, 25, () => {
        tower.damage = 18;
        tower.range = 11;
      }, '箭塔已升级');
    }
    case 'spikes':
    case 'frost': {
      const slot = nearest(s.slots, p, target, a => !a.trap);
      if (!slot || slot.trap) return fail('请靠近空闲陷阱位');
      return spend(p, type === 'spikes' ? 12 : 15, () => {
        slot.trap = { id: 'trap' + s.serial++, kind: type, owner: p.id, uses: 8, readyAt: now };
      }, '陷阱已布置');
    }
    default:
      return fail('未知守城操作');
  }
}

function shoot(s, from, enemy, owner, damage, ranged) {
  if (enemy.kind === 'shield' && ranged &&
      (from.x - enemy.x) * enemy.dx + (from.z - enemy.z) * enemy.dz > 0) {
    damage = Math.round(damage * 0.3);
  }
  s.hits.push({ id: enemy.id, owner, damage });
}

// Call with the server's own aim result. Commit damage together at step end,
// so even the last fatal hit cannot suppress an already due boss charge.
export function hit(m, p, targetId, weapon = 'sword', now = m.defense.now) {
  const s = m.defense, ranged = weapon === 'bow';
  if (!m.players.includes(p) || s.phase !== 'wave' || !standing(p) || p.attackAt > now ||
      (!ranged && weapon !== 'sword')) return fail('暂时无法攻击');
  const e = s.enemies.find(e => e.id === targetId);
  if (!e || Math.hypot(dist(p, e), p.y - e.y) > (ranged ? 24 : 3) ||
      !visible(s, { x: p.x, y: p.y + 1.4, z: p.z }, e)) return fail('目标被挡住或距离太远');
  if (ranged) {
    if (p.arrows < 1) return fail('箭支补充中');
    if (p.arrows === 16) p.arrowAt = now + 2000;
    p.arrows--;
  }
  p.attackAt = now + (ranged ? 1000 : 600);
  p.rescue = null;
  shoot(s, p, e, p.id, p[weapon], ranged);
  return ok();
}

function beginWave(m, now) {
  const s = m.defense;
  s.phase = 'wave';
  s.until = 0;
  s.nextBatch = now;
  m.players.forEach((p, i) => {
    p.vote = '';
    p.present = online(p);
    if (p.present && p.hp <= 0) revive(p, 100, i);
  });
}

function spawn(s) {
  const plan = wavePlan(s.wave, s.count, s.seed);
  if (s.now < s.nextBatch || (!s.bossPending && !s.remaining) || s.enemies.length >= 32) return;
  for (let i = 0; i < 4 && s.enemies.length < 32; i++) {
    if (!s.bossPending && !s.remaining) break;
    const boss = s.bossPending;
    const kind = boss ? 'bull' : plan.kinds[(s.remaining - 1) % plan.kinds.length];
    if (boss) s.bossPending = false;
    else s.remaining--;
    const hp = boss ? plan.bossHp : plan.hp;
    s.enemies.push({
      id: 'mob' + s.serial++, kind, hp, maxHp: hp, damage: plan.damage,
      ...coord(s.entry, 19, [0, -1, 1, 0][i]), y: kind === 'flyer' ? 3 : 0.5,
      dx: -s.entry.x / 19, dz: -s.entry.z / 19, next: null, slowUntil: 0,
      attackAt: s.now + 1000, healAt: s.now + 5000, chargeAt: s.now + 2000, slamAt: 0,
      aggro: null, ignoreUntil: 0, cast: null
    });
  }
  s.nextBatch = s.now + 2000;
}

function facilities(s) {
  for (const slot of s.slots) {
    const t = slot.trap;
    if (!t || t.readyAt > s.now) continue;
    const group = s.enemies.filter(e => e.kind !== 'flyer' && dist(e, slot) <= 1.5);
    if (!group.length) continue;
    for (const e of group) {
      if (t.kind === 'spikes') shoot(s, slot, e, t.owner, 25, false);
      else e.slowUntil = s.now + 3000;
    }
    t.readyAt = s.now + (t.kind === 'spikes' ? 3000 : 6000);
    if (!--t.uses) slot.trap = null;
  }
  // Distribute visibility checks over five ticks. Re-select at firing time.
  const group = Math.floor(s.now / STEP) % 5;
  for (let i = group; i < s.pads.length; i += 5) {
    const pad = s.pads[i], t = pad.tower;
    if (!t || t.fireAt > s.now) continue;
    let target = null, best = Infinity;
    const from = { x: pad.x, y: 3.5, z: pad.z };
    for (const e of s.enemies) {
      const d = dist(e, s.core);
      if (d < best && dist(e, pad) <= t.range && visible(s, from, e)) {
        best = d;
        target = e;
      }
    }
    if (!target) continue;
    shoot(s, from, target, t.owner, t.damage, true);
    t.fireAt = s.now + 1000;
    t.shot = { at: s.now, x: target.x, y: target.y, z: target.z, target: target.id };
  }
}

// A single reverse flood is shared by all ground units. Reach every open
// tile first; if a ring is sealed, admit one more layer of breakable walls.
// The field is scratch data and never encoded into a match checkpoint.
const SIZE = 41;
const AREA = SIZE * SIZE;
const index = (x, z) => Math.round(x) + 20 + SIZE * (Math.round(z) + 20);
const cell = i => ({ x: i % SIZE - 20, z: Math.floor(i / SIZE) - 20 });
function flow(walls) {
  const next = new Int16Array(AREA).fill(-1);
  const solid = new Map(walls.map(w => [index(w.x, w.z), w]));
  const center = index(0, 0);
  const open = [center], pending = [];
  next[center] = center;
  function visit(at, n) {
    if (next[n] !== -1) return;
    next[n] = at;
    if (solid.has(n)) pending.push(n);
    else open.push(n);
  }
  let head = 0;
  while (head < open.length) {
    const at = open[head++];
    if (at % SIZE !== 0) visit(at, at - 1);
    if (at % SIZE !== SIZE - 1) visit(at, at + 1);
    if (at >= SIZE) visit(at, at - SIZE);
    if (at < AREA - SIZE) visit(at, at + SIZE);
    if (head === open.length && pending.length) {
      open.push(...pending);
      pending.length = 0;
    }
  }
  return { next, solid };
}

function walk(e, to) {
  const d = dist(e, to);
  if (d < 0.001) return;
  e.dx = (to.x - e.x) / d;
  e.dz = (to.z - e.z) / d;
  const speed = e.kind === 'bull' ? 1.25 : e.kind === 'flyer' ? 2.1 : 1.65;
  const n = Math.min(d, speed * (STEP / 1000) * e.pace);
  e.x += e.dx * n;
  e.z += e.dz * n;
}

function warn(e, kind, at, text, center, radius, extra = {}) {
  e.cast = { kind, at, text, x: center.x, z: center.z, radius, ...extra };
}

function lineDistance(w, a) {
  const dx = w.endX - w.x, dz = w.endZ - w.z;
  const t = Math.max(0, Math.min(1, ((a.x - w.x) * dx + (a.z - w.z) * dz) / (dx * dx + dz * dz || 1)));
  return Math.hypot(w.x + t * dx - a.x, w.z + t * dz - a.z);
}

function hurt(p, n) {
  p.hp = Math.max(0, p.hp - n);
  p.rescue = null;
}

// Resolve a warning exactly where it was marked. Any third intact wall
// shortens the impact strip, so players behind that wall are protected.
function resolve(s, e, party) {
  const w = e.cast;
  if (s.now < w.at) return;
  e.cast = null;
  e.next = null;
  if (w.kind === 'dig') {
    if (!blocked({ defense: s }, w.x, w.z)) Object.assign(e, { x: w.x, z: w.z });
    e.dug = true;
    return;
  }
  if (w.kind === 'charge') {
    const walls = s.walls.filter(a => a.hp > 0 && lineDistance(w, a) <= 1.5)
      .sort((a, b) => dist(w, a) - dist(w, b));
    for (const a of walls.slice(0, 2)) a.hp = 0;
    const length = Math.hypot(w.endX - w.x, w.endZ - w.z);
    const fraction = walls[2] ? Math.min(1, Math.max(0, (dist(w, walls[2]) - 1.6) / length)) : 1;
    e.x = w.endX = w.x + (w.endX - w.x) * fraction;
    e.z = w.endZ = w.z + (w.endZ - w.z) * fraction;
    for (const p of party) if (lineDistance(w, p) <= 1.5) hurt(p, 35);
    if (lineDistance(w, s.core) <= 1.5) s.core.hp -= 35;
    return;
  }
  if (w.kind === 'bomb') {
    for (const a of s.walls) if (dist(a, w) <= w.radius) a.hp = 0;
    if (dist(s.core, w) <= w.radius) s.core.hp -= e.damage;
    e.exploded = true;
  }
  for (const p of party) if (dist(p, w) <= w.radius) hurt(p, w.kind === 'bomb' ? e.damage : 25);
}

function bossCast(s, e, party) {
  if (e.hp <= e.maxHp / 2 && !e.slamAt) e.slamAt = s.now + 1000;
  if (s.now >= e.chargeAt) {
    const aim = dist(e, s.core) > 1.5 ? s.core : party[0] ?? s.entry;
    const d = dist(e, aim);
    const dx = d ? (aim.x - e.x) / d : 1, dz = d ? (aim.z - e.z) / d : 0;
    const limit = v => Math.min(19, Math.max(-19, v));
    warn(e, 'charge', s.now + 2000, '牛魔王冲撞，横向躲避', e, 1.5, {
      width: 3, endX: limit(e.x + dx * 12), endZ: limit(e.z + dz * 12)
    });
    e.chargeAt = s.now + 10000;
  } else if (e.slamAt && s.now >= e.slamAt) {
    warn(e, 'slam', s.now + 2000, '即将砸地，离开红圈', party[0] ?? e, 3);
    e.slamAt = s.now + 10000;
  }
  return !!e.cast;
}

function engage(s, e, goal, isPlayer = false) {
  e.next = null;
  const d = dist(e, goal);
  if (d > 0) {
    e.dx = (goal.x - e.x) / d;
    e.dz = (goal.z - e.z) / d;
  }
  if (e.kind === 'bomber') {
    warn(e, 'bomb', s.now + 1500, '炸弹怪即将自爆', e, 2.5);
  } else if (s.now >= e.attackAt) {
    if (isPlayer) hurt(goal, e.damage);
    else goal.hp -= e.damage;
    e.attackAt = s.now + 1000;
  }
}

function grounded(s, e, field) {
  const at = index(e.x, e.z), next = field.next[at];
  const obstacle = field.solid.get(next);
  if (obstacle && dist(e, obstacle) <= 1.2) {
    const beyond = field.next[next];
    if (e.kind === 'digger' && !e.dug && !field.solid.has(beyond)) {
      warn(e, 'dig', s.now + 1500, '掘地怪即将钻出', cell(beyond), 1);
    } else engage(s, e, obstacle);
    return;
  }
  // Finish the current segment before turning. If a new wall changes
  // that segment, re-evaluate immediately without stepping inside it.
  if (!e.next || dist(e, e.next) < 0.001 || field.solid.has(index(e.next.x, e.next.z))) {
    e.next = cell(next);
  }
  walk(e, e.next);
}

function updateEnemy(s, e, party, field) {
  e.pace = s.now >= e.slowUntil ? 1 : e.kind === 'bull' ? 0.8 : 0.6;
  if (e.cast) {
    resolve(s, e, party);
    return;
  }
  if (e.kind === 'bull' && bossCast(s, e, party)) return;
  if (e.kind === 'witch' && s.now >= e.healAt) {
    for (const q of s.enemies) {
      if (q.kind !== 'bull' && q !== e && dist(q, e) <= 5) q.hp = Math.min(q.hp + 10, q.maxHp);
    }
    e.healAt = s.now + 5000;
  }
  if (e.aggro && s.now >= e.aggro.until) {
    e.aggro = null;
    e.ignoreUntil = s.now + 5000;
  }
  if (!e.aggro && s.now >= e.ignoreUntil) {
    const p = party.find(p => dist(p, e) <= 2 && visible(s, { x: e.x, y: e.y + 0.8, z: e.z }, p));
    if (p) e.aggro = { id: p.id, until: s.now + 5000 };
  }
  if (e.aggro) {
    const q = party.find(q => q.id === e.aggro.id);
    if (q && dist(e, q) <= 2.5 && visible(s, { x: e.x, y: e.y + 0.8, z: e.z }, q)) {
      e.next = null;
      if (dist(e, q) > 1.3) walk(e, q);
      else engage(s, e, q, true);
      return;
    }
    e.aggro = null;
  }
  if (dist(e, s.core) <= 1.3) engage(s, e, s.core);
  else if (e.kind === 'flyer') walk(e, s.core);
  else grounded(s, e, field);
}

function settle(m) {
  const s = m.defense;
  for (const { id, damage, owner } of s.hits) {
    const e = s.enemies.find(e => e.id === id);
    if (!e || e.hp <= 0) continue;
    e.hp = Math.max(0, e.hp - damage);
    if (e.hp) continue;
    for (const p of m.players) {
      if (!online(p)) continue;
      if (p.id === owner) p.kills++;
      p.coins += e.kind === 'bull' ? 25 : p.id === owner ? 5 : 2;
    }
  }
  s.hits.length = 0;
  s.core.hp = Math.max(0, s.core.hp);
  s.enemies = s.enemies.filter(e => e.hp && !e.exploded);
  s.walls = s.walls.filter(w => w.hp > 0);
  s.warnings = s.enemies.filter(e => e.cast).map(e => e.cast);
}

function revive(p, hp, index) {
  if (index !== undefined) Object.assign(p, spawnPoint(index));
  Object.assign(p, { hp, downUntil: 0, reviveAt: 0, rescue: null,
    vy: 0, kx: 0, kz: 0, grounded: true, charge: null, swungAt: 0 });
}

export function disconnect(m, p) {
  p.present = false;
  p.rescue = null;
  p.vote = '';
  for (const q of m.players) if (q.rescue?.id === p.id) q.rescue = null;
}

function status(m) {
  const s = m.defense;
  for (const p of m.players) {
    if (!online(p)) {
      disconnect(m, p);
      if (p.arrows < 16) p.arrowAt += STEP;
      continue;
    }
    if (p.hp > 0 && p.y < -8) {
      p.hp = 0;
      Object.assign(p, spawnPoint(m.players.indexOf(p)));
    }
    if (p.hp <= 0 && !p.downUntil) {
      p.hp = 0;
      p.downUntil = s.now + 15000;
      p.rescue = null;
      const group = Math.floor((s.wave - 1) / 5);
      if (s.count === 1 && p.selfGroup !== group) {
        p.selfGroup = group;
        p.reviveAt = s.now + 3000;
      }
    }
    if (p.reviveAt && p.reviveAt <= s.now) revive(p, 50);
    if (p.arrows < 16 && p.arrowAt <= s.now) {
      p.arrows++;
      p.arrowAt = p.arrows === 16 ? 0 : s.now + 2000;
    }
  }
  for (const p of m.players) {
    const r = p.rescue;
    if (!r) continue;
    const q = m.players.find(q => q.id === r.id);
    if (!standing(p) || !online(q) || !q.downUntil || q.downUntil < s.now || dist(p, q) > 2) p.rescue = null;
    else if (s.now >= r.at) {
      revive(q, 50);
      p.rescue = null;
      p.rescues++;
    }
  }
}

function end(s, reason, now) {
  Object.assign(s, { phase: 'ended', reason, until: now, warnings: [] });
}

function tick(m) {
  const s = m.defense;
  if (s.phase === 'rest') votes(m, s.now);
  if (s.phase === 'ended') return;
  if (s.phase !== 'wave' && s.now >= s.until) beginWave(m, s.now);
  if (s.phase === 'wave') {
    spawn(s);
    facilities(s);
    const party = m.players.filter(standing);
    const field = flow(s.walls);
    for (const e of s.enemies) updateEnemy(s, e, party, field);
    settle(m);
  }
  status(m);
  if (s.core.hp <= 0) end(s, '核心失守', s.now);
  else if (!m.players.some(p => standing(p) || (online(p) && p.reviveAt))) end(s, '全队倒地', s.now);
  else if (s.phase === 'wave' && !s.remaining && !s.bossPending && !s.enemies.length) {
    s.completed = s.wave;
    for (const p of m.players) {
      if (online(p) && p.present && p.completed === s.wave - 1) p.completed = s.wave;
    }
    s.phase = 'rest';
    s.until = s.now + 20000;
    s.wave++;
    s.repairs = 0;
    announce(s);
  }
}

export function step(m, now) {
  const s = m.defense;
  if (!Number.isFinite(now) || !m.players.some(online)) return s;
  while (s.phase !== 'ended' && s.now + STEP <= now) {
    s.now += STEP;
    tick(m);
  }
  return s;
}
