import { count, feedback, received, restored } from './feedback.js';
// The caller supplies a durable, per-account progress record for each seat.
// All other fields belong to this run alone. No system time or ambient RNG.
export const STAGES = [
  { name: '五行山', boss: '山石巨人', move: 'rock', title: '破山行者', tip: '避开三处落石，趁首领硬直 3 秒出击' },
  { name: '高老庄', boss: '野猪妖王', move: 'charge', title: '伏妖先锋', tip: '横移躲冲锋，引首领撞柱眩晕 3 秒' },
  { name: '流沙河', boss: '河底妖王', move: 'current', title: '踏浪客', tip: '碰气泡补氧，躲开水流' },
  { name: '白骨洞', boss: '白骨精', move: 'clone', title: '火眼金睛', tip: '只攻击脚下有影子的真身' },
  { name: '火焰山', boss: '牛魔王', move: 'fire', title: '踏火英雄', tip: '越过熔岩，站上石台躲避火浪' },
  { name: '盘丝洞', boss: '蜘蛛精', move: 'web', title: '破网游侠', tip: '自己或队友攻击蛛网两次即可脱困' },
  { name: '雷音寺', boss: '最终妖王', move: 'rock', title: '功德圆满', tip: '躲落石、引冲锋、上石台，认准有影子的真身' }
];
export const RELICS = { gold: '金箍配饰', water: '避水珠', fire: '避火甲' };
const DROPS = { 1: 'gold', 3: 'water', 5: 'fire' };
const STEP = 50;
const online = p => p && p.online !== false && !p.left;
const alive = p => online(p) && p.hp > 0;
const dist = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
const clamp = v => Math.max(-14, Math.min(14, v));
const success = (message = '') => ({ ok: true, message });
const fail = message => ({ ok: false, message });
const validStage = n => Number.isInteger(n) && n >= 1 && n <= STAGES.length;

function progress(record) {
  // Only a contiguous prefix may unlock another stage. Old saves can carry
  // just an unlock number, with the seventh clear tracked separately.
  const history = Array.isArray(record?.cleared) ? record.cleared :
    STAGES.map((_, i) => i + 1).filter(n => validStage(record?.unlocked) && n < record.unlocked);
  const cleared = [];
  for (let i = 1; i <= STAGES.length && history.includes(i); i++) cleared.push(i);
  return {
    unlocked: Math.min(7, cleared.length + 1), cleared, seals: cleared.length,
    titles: cleared.map(n => STAGES[n - 1].title),
    relics: cleared.map(n => DROPS[n]).filter(Boolean),
    skin: cleared.length === 7 ? '取经归来' : ''
  };
}

export function commonStage(players) {
  const team = players.filter(p => !p.left);
  return team.length ? Math.min(...team.map(p => progress(p.progress).unlocked)) : 0;
}

function equip(p, relic) {
  p.relic = relic;
  p.maxOxygen = p.oxygen = relic === 'water' ? 16000 : 12000;
}

function resetPosition(p, index) {
  Object.assign(p, {
    x: [-1, 1, -3, 3][index], y: 0.5, z: 9, hp: 100, webUntil: 0,
    reviveAt: 0, shieldUntil: 0, heat: 0, suffocating: 0, oxygen: p.maxOxygen,
    vy: 0, kx: 0, kz: 0, grounded: true, charge: null, swungAt: 0
  });
}

const circles = (r, pairs) => pairs.map(([x, z]) => ({ x, z, radius: r }));

export function create(m, { seed = 1, now = 0, stage = commonStage(m.players) } = {}) {
  const team = m.players.filter(p => !p.left);
  if (team.length < 1 || m.players.length > 4 || new Set(m.players.map(p => p.id)).size !== m.players.length) {
    throw new RangeError('副本需 1–4 位不同玩家');
  }
  if (!validStage(stage) || stage > commonStage(team)) throw new RangeError('还有队员未解锁该关');
  const meta = STAGES[stage - 1];
  // Integer arithmetic avoids rounding 2.8 × base up by one.
  const hp = (300 + stage * 100) * (5 + 3 * (team.length - 1)) / 5;
  const s = m.journey = {
    stage, seed: seed >>> 0, count: team.length, phase: 'prepare', now, until: now + 15000,
    reason: '', serial: 1, awards: [], warnings: [], casts: 0, clones: [], webs: [],
    boss: {
      id: 'boss', name: meta.boss, kind: 'boss', move: meta.move, phase: 1, x: 0, y: 0.5, z: -6,
      hp, maxHp: hp, shadow: true, stunUntil: 0, attackAt: now + 16500, castAt: now + 23000
    },
    pillars: [2, 7].includes(stage) ? circles(1, [[0, 12], [0, -12], [-7, 0], [7, 0]]) : [],
    bubbles: stage === 3 ? circles(1.35, [[-6, -6], [6, -6], [-6, 6], [6, 6], [0, 0]]) : [],
    lava: stage === 5 ? [-3, 3].map(z => ({ x: 0, z, width: 29, depth: 2 })) : [],
    platforms: [5, 7].includes(stage) ? circles(2, [[-6, -6], [6, -6], [-6, 6], [6, 6], [0, 0]]) : [],
    gaps: [-10, 10].flatMap(x => Array.from({ length: 6 }, (_, i) => ({
      id: 'gap' + x + '/' + i, x, z: i - 2, bridged: false
    })))
  };
  m.players.forEach((p, i) => {
    if (p.left) return;
    p.progress = progress(p.progress);
    equip(p, p.progress.relics.includes(p.relic) ? p.relic : '');
    resetPosition(p, i);
    Object.assign(p, {
      eligible: online(p), revives: 2, out: false, blocks: p.role === 'steve' ? 12 : 0,
      skillAt: 0, attackAt: 0, damage: 0
    });
  });
  return s;
}

export function targets(m) {
  const s = m.journey;
  return [s.boss, ...s.clones, ...s.webs];
}

export function ground(m, x, z) {
  return Math.max(Math.abs(x), Math.abs(z)) <= 14.5 &&
    !m.journey.gaps.some(g => !g.bridged && Math.round(x) === g.x && Math.round(z) === g.z);
}

export function blocked(m, x, z) {
  return m.journey.pillars.some(p => Math.hypot(p.x - x, p.z - z) <= p.radius);
}

function lineDistance(a, b, p) {
  const x = b.x - a.x, z = b.z - a.z;
  const f = Math.max(0, Math.min(1, ((p.x - a.x) * x + (p.z - a.z) * z) / (x * x + z * z || 1)));
  return Math.hypot(a.x + f * x - p.x, a.z + f * z - p.z);
}

const visible = (s, a, b) => !s.pillars.some(p => lineDistance(a, b, p) <= p.radius);

function hurt(p, amount, now, combat = true, source) {
  const damage = combat && now < p.shieldUntil ? Math.round(amount * 0.4) : amount;
  received(p, Math.min(p.hp, damage), now, source, Math.max(0,Math.min(p.hp,amount) - damage));
  p.hp = Math.max(0, p.hp - damage);
}

function freeWeb(m, w) {
  const p = m.players.find(p => p.id === w.player);
  if (p) p.webUntil = 0;
  m.journey.webs = m.journey.webs.filter(other => other.id !== w.id);
}

export function hit(m, p, targetId, weapon = 'sword', now = m.journey.now) {
  const s = m.journey, ranged = weapon === 'bow';
  if (!m.players.includes(p) || !alive(p) || s.phase !== 'fight' || now >= s.until ||
      now < p.attackAt || (!ranged && weapon !== 'sword')) return fail('暂时无法攻击');
  const e = targets(m).find(e => e.id === targetId);
  if (!e || e.hp <= 0 || Math.hypot(dist(p, e), p.y - e.y) > (ranged ? 24 : 3) ||
      !visible(s, p, e)) return fail('目标被挡住或距离太远');
  if (s.warnings[0]?.kind === 'transition' && e.kind !== 'web') return fail('首领正在变招');
  p.attackAt = now + (ranged ? 1000 : 600);
  if (e.kind === 'web') {
    if (--e.hp === 0) {
      if (e.player !== p.id) count(p,'rescues');
      freeWeb(m, e);
    }
    return success(e.hp ? '再击一次破网' : '已挣脱蛛网');
  }
  if (e.kind === 'clone') {
    hurt(p, 10, now, true, e);
    return success('击中分身，遭到反击');
  }
  const damage = Math.min(e.hp, ranged ? 15 : 20);
  p.damage += damage;
  count(p, 'damage', damage);
  feedback(p, 'hit', damage, now);
  e.hp -= damage;
  for (const clone of s.clones) clone.hp = e.hp;
  return success();
}

function slide(m, e, dx, dz, length, avoidPlayers = false) {
  const size = Math.hypot(dx, dz);
  if (!size || !Number.isFinite(size)) return false;
  const steps = Math.ceil(length / 0.1);
  const start = { x: e.x, z: e.z };
  for (let i = 1; i <= steps; i++) {
    const x = start.x + dx / size * length * i / steps;
    const z = start.z + dz / size * length * i / steps;
    if (Math.max(Math.abs(x), Math.abs(z)) > 14 || blocked(m, x, z)) break;
    if (avoidPlayers && m.players.some(q => q !== e && alive(q) && dist({ x, z }, q) < 0.75)) break;
    e.x = x;
    e.z = z;
  }
  return dist(start, e) > 0;
}

function skill(m, p, input, now) {
  const s = m.journey;
  if (now < p.skillAt) return fail('神通冷却中');
  switch (p.role) {
    case 'steve': {
      const gap = s.gaps.find(g => !g.bridged && (!input.target || input.target === g.id) && dist(g, p) <= 3);
      if (p.blocks < 6 || !gap) return fail('请靠近标记的断口，需 6 块');
      for (const g of s.gaps) if (gap.x === g.x) g.bridged = true;
      p.blocks -= 6;
      p.skillAt = now + 30000;
      return success('临时桥已搭好');
    }
    case 'wukong':
      if (now < p.webUntil || !Number.isFinite(input.x) || !Number.isFinite(input.z) ||
          !slide(m, p, input.x, input.z, 8, true)) return fail('此处无法突进');
      p.skillAt = now + 35000;
      return success('筋斗云');
    case 'bajie': {
      const enemies = [s.boss, ...s.clones].filter(e => dist(p, e) <= 3 && visible(s, p, e));
      if (!enemies.length) return fail('附近没有可见敌人');
      for (const e of enemies) {
        const dx = e.x - p.x, dz = e.z - p.z;
        slide(m, e, dx || (!dz ? 1 : 0), dz, 3);
      }
      p.skillAt = now + 40000;
      return success('横扫千军');
    }
    case 'shaseng':
      p.shieldUntil = now + 5000;
      p.skillAt = now + 50000;
      return success('护盾生效 5 秒');
    case 'tangseng':
      for (const q of m.players) {
        if (alive(q) && dist(p, q) <= 5 && visible(s, p, q)) restored(q, 30, now, p);
      }
      p.skillAt = now + 45000;
      return success('佛光普照');
    default:
      return fail('神通不可用');
  }
}

export function act(m, p, input, now = m.journey.now) {
  const s = m.journey;
  if (!m.players.includes(p) || !online(p)) return fail('无法操作');
  if (input?.type === 'next' || input?.type === 'retry') {
    const retry = input.type === 'retry';
    if (retry ? !['cleared', 'failed'].includes(s.phase) : s.phase !== 'cleared') return fail('本关尚未结算');
    const stage = s.stage + (retry ? 0 : 1);
    if (stage > 7) return fail('已经通关');
    if (m.players.some(q => !q.left && !online(q))) return fail('请等待队友重连');
    if (stage > commonStage(m.players)) return fail('还有队员未解锁该关');
    create(m, { seed: s.seed, now, stage });
    return success(STAGES[stage - 1].name);
  }
  if (input?.type === 'equip') {
    if (s.phase !== 'prepare' || now >= s.until) return fail('只能在开战前装备法宝');
    if (input.target !== '' && !p.progress.relics.includes(input.target)) return fail('尚未解锁此法宝');
    equip(p, input.target);
    return success(p.relic ? '已装备' + RELICS[p.relic] : '已卸下法宝');
  }
  if (input?.type === 'skill' && s.phase === 'fight' && alive(p) && now < s.until) {
    return skill(m, p, input, now);
  }
  return fail('当前无法操作');
}

function split(m) {
  const s = m.journey, b = s.boss;
  // Keep all three silhouettes at the same scale, speed and health. Only
  // the true body casts a shadow. Rotate its position on every new split.
  const sites = [[-5, -5], [5, -5], [0, 5]];
  const i = (s.seed + s.casts) % sites.length;
  [b.x, b.z] = sites.splice(i, 1)[0];
  s.clones = sites.map(([x, z]) => ({
    id: 'clone' + s.serial++, kind: 'clone', name: b.name, x, y: b.y, z,
    hp: b.hp, maxHp: b.maxHp, shadow: false
  }));
}

function closest(party, e) {
  let target = party[0];
  for (const p of party) if (dist(e, p) < dist(e, target)) target = p;
  return target;
}

function warning(s, kind, text, center, radius, extra = {}) {
  s.warnings.push({ kind, text, x: center.x, z: center.z, at: s.now + 1500, radius, ...extra });
}

function windup(s, party) {
  const b = s.boss, aim = party[s.casts % party.length];
  s.casts++;
  b.castAt = s.now + 8000;
  switch (b.move) {
    case 'rock': {
      const offsets = [[0, 0], [-4, 2], [4, -2]];
      for (let i = 0; i < 3; i++) {
        const at = party[i] ?? aim;
        const [x, z] = party[i] ? offsets[0] : offsets[i];
        warning(s, 'rock', '落石，离开光圈', { x: clamp(at.x + x), z: clamp(at.z + z) }, 2);
      }
      break;
    }
    case 'charge':
    case 'current': {
      const current = b.move === 'current';
      const dx = aim.x - b.x, dz = aim.z - b.z;
      const len = Math.hypot(dx, dz);
      const ux = len ? dx / len : 0, uz = len ? dz / len : 1;
      const edgeX = ux ? (Math.sign(ux) * 14 - b.x) / ux : Infinity;
      const edgeZ = uz ? (Math.sign(uz) * 14 - b.z) / uz : Infinity;
      const reach = Math.min(edgeX, edgeZ);
      const end = { x: b.x + ux * reach, z: b.z + uz * reach };
      let stop = reach;
      if (!current) {
        for (const p of s.pillars) {
          if (lineDistance(b, end, p) > p.radius + 0.5) continue;
          const projection = (p.x - b.x) * ux + (p.z - b.z) * uz;
          if (projection <= 0) continue;
          const perpendicular = (p.x - b.x) * uz - (p.z - b.z) * ux;
          const entry = projection - Math.sqrt(Math.max(0, (p.radius + 0.5) ** 2 - perpendicular ** 2));
          stop = Math.min(stop, Math.max(0, entry));
        }
      }
      warning(s, b.move, current ? '水流冲击，离开蓝纹' : '横移躲避，引首领撞柱', b, 1.5,
        { endX: b.x + ux * stop, endZ: b.z + uz * stop, width: 3, collision: stop < reach });
      break;
    }
    case 'clone':
      warning(s, 'clone', '分身移形，寻找有影子的真身', aim, 2);
      break;
    case 'web':
      for (const p of party) warning(s, 'web', '蛛网将落，离开光圈', p, 2);
      break;
    case 'fire':
      warning(s, 'fire', '火浪将至，快上石台', { x: 0, z: 0 }, 21);
      break;
  }
}

function resolve(m, party) {
  const s = m.journey, b = s.boss, w = s.warnings[0];
  const marks = s.warnings;
  s.warnings = [];
  if (w.kind === 'transition') {
    if (b.phase === 3) split(m);
    b.castAt = s.now;
    return;
  }
  for (const p of party) {
    let affected;
    if (w.kind === 'charge' || w.kind === 'current') {
      affected = lineDistance(w, { x: w.endX, z: w.endZ }, p) <= w.radius;
    } else if (w.kind === 'fire') {
      affected = !s.platforms.some(a => dist(p, a) <= a.radius);
    } else {
      affected = marks.some(mark => dist(p, mark) <= mark.radius);
    }
    if (!affected) continue;
    hurt(p, 20, s.now, true, b);
    if (w.kind === 'current') slide(m, p, w.endX - w.x, w.endZ - w.z, 3);
    if (w.kind === 'web' && p.hp > 0) {
      p.webUntil = s.now + 4000;
      s.webs.push({
        id: 'web' + s.serial++, kind: 'web', player: p.id, x: p.x, y: p.y, z: p.z,
        hp: 2, maxHp: 2, until: p.webUntil
      });
    }
  }
  if (w.kind === 'rock' || w.collision) b.stunUntil = s.now + 3000;
  if (w.kind === 'charge') {
    b.x = w.endX;
    b.z = w.endZ;
  }
  if (w.kind === 'clone') split(m);
}

function follow(m, e, p) {
  const d = dist(e, p);
  if (d < 1.45) return;
  const angle = Math.atan2(p.z - e.z, p.x - e.x);
  // Steer around pillars on approach. Charge paths intentionally do not.
  for (const offset of [0, 0.8, -0.8, 1.6, -1.6]) {
    const x = e.x + Math.cos(angle + offset) * 0.09;
    const z = e.z + Math.sin(angle + offset) * 0.09;
    if (blocked(m, x, z) || !ground(m, x, z)) continue;
    // Do not let the three bodies collapse into one unpickable silhouette.
    // Each keeps the same stopping distance and follows the same rule.
    if (m.journey.clones.length && targets(m).some(other =>
      other !== e && dist({ x, z }, other) < 1.65 && dist({ x, z }, other) < dist(e, other))) continue;
    e.x = x;
    e.z = z;
    break;
  }
}

function bossTurn(m, party) {
  const s = m.journey, b = s.boss;
  if (s.warnings[0]?.kind === 'transition') {
    if (s.now >= s.warnings[0].at) resolve(m, party);
    return;
  }
  if (s.stage === 7 && b.phase < 3 && b.hp * 3 <= b.maxHp * (3 - b.phase)) {
    b.phase++;
    b.move = b.phase === 2 ? 'charge' : 'fire';
    b.stunUntil = 0;
    s.warnings = [];
    warning(s, 'transition', b.phase === 2 ? '即将冲锋，找好石柱' : '即将分身，认准真身并寻找石台', b, 0);
    return;
  }
  if (s.warnings.length) {
    if (s.now >= s.warnings[0].at) resolve(m, party);
    return;
  }
  if (!party.length || s.now < b.stunUntil) return;
  if (s.now >= b.castAt) {
    windup(s, party);
    return;
  }
  for (const e of [b, ...s.clones]) {
    const p = closest(party, e);
    follow(m, e, p);
    if (e === b && s.now >= b.attackAt && dist(b, p) <= 1.8 && visible(s, b, p)) {
      hurt(p, 12, s.now, true, b);
      b.attackAt = s.now + 1500;
    }
  }
}

function hazards(s, p) {
  if (p.y < -8) p.hp = 0;
  if (s.stage === 3) {
    if (s.bubbles.some(a => dist(p, a) <= a.radius)) {
      p.oxygen = p.maxOxygen;
      p.suffocating = 0;
    } else if (p.oxygen > 0) p.oxygen -= STEP;
    else if ((p.suffocating += STEP) >= 1000) {
      p.suffocating = 0;
      hurt(p, 5, s.now, false);
    }
  }
  if (s.stage === 5) {
    const hot = p.y <= 0.6 && s.lava.some(a =>
      Math.abs(p.x - a.x) <= a.width / 2 && Math.abs(p.z - a.z) <= a.depth / 2);
    p.heat = hot ? p.heat + STEP : 0;
    if (p.heat >= 1000) {
      p.heat = 0;
      hurt(p, p.relic === 'fire' ? 3 : 5, s.now, false);
    }
  }
}

function settleLives(m) {
  const s = m.journey;
  m.players.forEach((p, i) => {
    if (p.left || p.out || p.hp > 0) return;
    if (p.reviveAt) {
      if (s.now >= p.reviveAt) {
        if (online(p)) { resetPosition(p, i); count(p, 'revives'); }
        else {
          p.reviveAt = 0;
          p.out = true;
        }
      }
      return;
    }
    count(p, 'deaths');
    p.shieldUntil = 0;
    if (!p.revives) p.out = true;
    else {
      p.revives--;
      p.reviveAt = s.now + 5000;
    }
  });
  for (const web of s.webs) {
    const player = m.players.find(p => p.id === web.player);
    if (web.until <= s.now || !player || player.hp <= 0 || player.left) freeWeb(m, web);
  }
}

function finish(m, phase, reason) {
  const s = m.journey;
  Object.assign(s, { phase, reason, until: s.now, warnings: [] });
  if (phase !== 'cleared') return;
  for (const p of m.players) {
    if (!online(p) || !p.eligible || p.progress.unlocked < s.stage || p.progress.cleared.includes(s.stage)) continue;
    p.progress = progress({ cleared: [...p.progress.cleared, s.stage] });
    s.awards.push({
      id: p.id, stage: s.stage, title: STAGES[s.stage - 1].title,
      relic: DROPS[s.stage] || '', skin: s.stage === 7 ? '取经归来' : ''
    });
  }
}

export function disconnect(m, p) {
  const s = m.journey;
  if (['prepare', 'fight'].includes(s.phase) && m.players.some(q => q !== p && online(q))) p.eligible = false;
}

function tick(m) {
  const s = m.journey;
  for (const p of m.players) if (!online(p)) disconnect(m, p);
  if (s.phase === 'prepare') {
    if (s.now >= s.until) {
      s.phase = 'fight';
      s.until = s.now + 360000;
      if (s.stage === 4) split(m);
    }
    return;
  }
  if (s.now >= s.until) return finish(m, 'failed', '本关超时');
  const party = m.players.filter(alive);
  bossTurn(m, party);
  for (const p of party) hazards(s, p);
  settleLives(m);
  if (!m.players.some(p => online(p) && (p.hp > 0 || p.reviveAt))) finish(m, 'failed', '全队阵亡');
  else if (s.boss.hp <= 0) finish(m, 'cleared', STAGES[s.stage - 1].name + '通关');
}

export function step(m, now) {
  const s = m.journey;
  if (!Number.isFinite(now) || !m.players.some(online)) return s;
  while ((s.phase === 'prepare' || s.phase === 'fight') && s.now + STEP <= now) {
    s.now += STEP;
    tick(m);
  }
  return s;
}
