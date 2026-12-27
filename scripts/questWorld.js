import { dragonAction,dragonState,advanceDragons } from './wonders/dragon.js';
import { collect } from './wonders/rules.js';
import { readPersonal } from './personalData.js';
import { creditReason } from './questProgress.js';
import { Escort } from './escortEvent.js';
import { boundBed, decorate, exhibits, retractUnsafe, withRecords, withDeath } from './questRecords.js';
import { unlocks } from './keepsakeRules.js';
import { canStartSiege, startSiege, stepSiege } from './siegeRules.js';
import { publicRoster } from './rallyView.js';
import { combatTarget } from './bowFlight.js';
import { isSolidBlockId } from './voxelTerrain.js';
import { isInsideLargeCastle } from './largeCastleLayout.js';

const dist = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
const near = (a, b, radius) => dist(a, b) <= radius && Math.abs(a.y - b.y) <= 3;
const emptyStats = () => ({ kills: 0, assists: 0, guardMs: 0 });
export const southGate = site => site && ({ x: site.x, y: site.baseY + 1.5, z: site.z + 22 });

export function walkable(read, { x, y, z }) {
  const floor = Math.round(y - 0.5);
  return floor > 0 && floor < 30 && isSolidBlockId(read(x, floor, z)) &&
    read(x, floor + 1, z) === 0 && read(x, floor + 2, z) === 0;
}

// Bounded four-neighbour search. Never open a way through an existing build.
export function findPath(start, end, valid, limit = 24) {
  const queue = [{ point: start, path: [start] }];
  const seen = new Set([start.x + ',' + start.z]);
  if (!valid(start) || !valid(end)) return null;
  for (let i = 0; i < queue.length && i < 600; i++) {
    const { point, path } = queue[i];
    if (point.x === end.x && point.z === end.z) return path;
    if (path.length > limit) continue;
    for (const [dx, dz] of [[0,-1],[1,0],[-1,0],[0,1]]) {
      const next = { x: point.x + dx, y: point.y, z: point.z + dz };
      const key = next.x + ',' + next.z;
      if (seen.has(key) || !valid(next)) continue;
      seen.add(key);
      queue.push({ point: next, path: [...path, next] });
    }
  }
  return null;
}

export function siegeRoute(site, read, flag = null) {
  if (!site) return null;
  const gate = southGate(site);
  const valid = p => p.z <= gate.z && p.z >= site.z + 6 &&
    Math.abs(p.x - site.x) <= 7 && walkable(read, p);
  for (const dx of [0, -1, 1]) {
    const start = { x: gate.x + dx, y: site.baseY + 0.5, z: gate.z };
    const targets = flag ? [flag] : [0, -3, 3, -5, 5].map(x =>
      ({ x: site.x + x, y: start.y, z: site.z + 12 }));
    for (const target of targets) {
      const route = findPath(start, target, valid, 16);
      if (route) return route;
    }
  }
  return null;
}

export function moveAlong(mob, speed, dt) {
  let budget = speed * dt;
  while (mob.path.length && budget > 0) {
    const next = mob.path[0];
    const length = Math.hypot(mob.x - next.x, mob.y - next.y, mob.z - next.z);
    if (length <= budget) {
      Object.assign(mob, mob.path.shift());
      budget -= length;
    } else {
      for (const axis of ['x', 'y', 'z']) mob[axis] += (next[axis] - mob[axis]) * budget / length;
      break;
    }
  }
}

export function readQuestSave(raw) {
  return {
    day: Number.isSafeInteger(raw?.day) ? raw.day : -1,
    records: Array.isArray(raw?.records) ? raw.records.filter(row =>
      Array.isArray(row) && typeof row[0] === 'string' && row[1] && typeof row[1] === 'object').map(([key,record])=>[key,record.personal ?
        {...record,personal:readPersonal(record.personal)} : record]) : []
  };
}

// One instance per world, independent of the host connection. Only durable
// outcomes enter the world save. A restart never replays an interrupted wave.
export class QuestWorld {
  riders=new Set();
  growth=new Map();
  nestRetries=new Map();
  context = {};
  inspectAt = 0;
  members = new Map();
  mobs = new Map();
  run = null;
  pending = null;
  revision = 0;
  message = '';
  constructor({ data, persist, read, clock, now = () => performance.now() }) {
    this.data = readQuestSave(data);
    this.escort = new Escort(this);
    this.persist = persist;
    this.read = read;
    this.now = now;
    this.last = now();
    this.clock = { timeOfDay: clock.timeOfDay, dayCount: clock.dayCount, dayDuration:clock.dayDuration };
  }

  record(key) { return this.data.records.find(([k])=>k===key)?.[1] ?? {}; }

  edit(key,patch) {
    const next = withRecords(this.data,[[key,patch]]);
    if (!this.persist(next)) return 'save_failed';
    this.data = next;
    this.revision++;
    return '';
  }

  // Pair a real removal with its miner. Preserve the trophy in any
  // in-flight siege result too. Room edits share the block save transaction.
  minedLucky(key,offline=false) {
    const finds=this.record(key).finds;
    if(!key || finds?.luck) return;
    const patch=[[key,{finds:{...finds,luck:'好运金币'}}]];
    if(offline) {
      this.pending=withRecords(this.pending??this.data,patch);
      this.retry();
    } else {
      this.data=withRecords(this.data,patch);
      if(this.pending) this.pending=withRecords(this.pending,patch);
    }
    this.revision++;
  }

  died(key,p) {
    const record = withDeath(this.record(key),p);
    this.pending = withRecords(this.pending ?? this.data,[[key,{death:record.death}]]);
    this.retry();
    this.revision++;
  }

  updateContext(site, actors, context = {}) {
    this.context = context;
    this.site = site;
    this.actors = actors;
    advanceDragons(this);
    if (this.now()>=this.inspectAt) {
      this.inspectAt = this.now()+500;
      retractUnsafe(this);
    }
  }

  present(key) {
    const p = this.actors.get(key);
    return !!(p?.alive && p.active!==false && this.site && (isInsideLargeCastle(this.site, p) || near(p, southGate(this.site), 5)));
  }

  command(key, msg) {
    if (!this.actors.has(key)) return 'not_ready';
    if (msg.action === 'retry') return this.retry() ? '' : 'save_failed';
    if (this.pending) return 'save_failed';
    if (msg.action==='nature') {
      if(!Array.isArray(msg.ids) || msg.ids.length>4) return 'not_ready';
      const old=this.record(key).scenery??[];
      const ids=['peach','pond','pine','vein'].filter(id=>old.includes(id)||msg.ids.includes(id));
      return ids.length===old.length?'':this.edit(key,{scenery:ids});
    }
    if (msg.action==='dragon') return dragonAction(this,key,msg);
    if (msg.action==='wild') return collect(this,key,msg);
    if (msg.round !== this.round()) return 'stale';
    if (['escortStart','escortJoin','escortExit'].includes(msg.action))
      return this.escort.command(key,msg.action,msg.trip ?? '');
    if (['place','recall','wear','removeTitle'].includes(msg.action)) return decorate(this,key,msg);
    const current = this.members.get(key);
    if (msg.action === 'leave') {
      this.members.delete(key);
      if (this.run && !this.members.size) this.finish('abort', 'left');
    } else if (msg.action === 'join') {
      if (!this.site) return 'no_site';
      if (!current) this.members.set(key, { role: '' });
      if (this.run && !this.run.stats.has(key)) this.run.stats.set(key, emptyStats());
      this.message = '';
    } else if (msg.action === 'role' && current && ['melee','ranged','supply'].includes(msg.role)) {
      current.role = msg.role;
    } else return 'not_ready';
    this.revision++;
    return '';
  }

  round() {
    return this.run?.id ?? ('waiting:' + this.data.day);
  }

  begin(day) {
    const keys = [...this.members.keys()];
    if (!keys.length || day <= this.data.day || this.pending) return;
    const present = keys.filter(k => this.present(k)).length;
    const route = present && siegeRoute(this.site, this.read);
    if (!canStartSiege({ naturalNight: true, day, lastDay: this.data.day, present, routeOpen: !!route })) {
      this.message = present ? '南门到庭院的路线被挡住了，清障后再报名。' : '入夜时无人到场，请改约下一夜。';
      this.members.clear();
      this.revision++;
      return;
    }
    const data = { ...this.data, day };
    if (!this.persist(data)) {
      this.message = '无法保存开局，已保留报名。请在下一夜重试。';
      this.revision++;
      return;
    }
    this.data = data;
    this.run = { id: 'siege:' + day, state: startSiege(present), flag: route.at(-1),
      stats: new Map(keys.map(key => [key, emptyStats()])) };
    this.revision++;
  }

  spawn(id, route) {
    this.mobs.set(id, { id, ...route[0], hp: 40, hits: new Map(), path: route.slice(1) });
  }

  targets(key) {
    if (this.escort.run ? !this.escort.near(key) : !this.run || !this.members.has(key) || !this.present(key)) return [];
    return [...this.mobs.values()].map(m => combatTarget(m.id, m, 0.45, 1.85));
  }

  hit(key, id, damage) {
    const m = this.mobs.get(id);
    if (this.escort.run) {
      if (!m || !this.escort.near(key) || !(damage>0)) return false;
      m.hp -= damage;
      if (m.hp<=0) {
        this.mobs.delete(id);
        this.escort.run.stats.get(key).kills++;
      }
      this.revision++;
      return true;
    }
    if (!m || !this.members.has(key) || !this.present(key) || !(damage > 0)) return false;
    const now = this.now();
    m.hp = Math.max(0, m.hp - damage);
    m.hits.set(key, now);
    if (!m.hp) {
      this.mobs.delete(id);
      this.run.stats.get(key).kills++;
      for (const [other, time] of m.hits) {
        if (other !== key && now - time <= 10000 && this.members.has(other)) this.run.stats.get(other).assists++;
      }
    }
    this.revision++;
    return true;
  }

  tick(clock, skip = '') {
    const now = this.now();
    const dt = Math.max(0, Math.min(250, now - this.last));
    this.last = now;
    const prev = this.clock;
    this.clock = { timeOfDay: clock.timeOfDay, dayCount: clock.dayCount, dayDuration:clock.dayDuration };
    const night = clock.timeOfDay >= 0.6;
    this.escort.tick(skip,night);
    for (const [key, member] of this.members) {
      if (this.actors.has(key)) delete member.gone;
      else if (now - (member.gone ??= now) >= 10000) {
        this.members.delete(key);
        this.revision++;
      }
    }
    if (skip) {
      if (this.run) this.finish('abort', skip);
      return;
    }
    if (night && prev.timeOfDay < 0.6 && !this.run) this.begin(clock.dayCount);
    const run = this.run;
    if (!run) return;
    const dawn = !night && clock.dayCount === prev.dayCount + 1;
    if (!this.site || (!night && !dawn) || clock.dayCount !== prev.dayCount && night) {
      return this.finish('abort', 'manual');
    }
    let present = 0;
    for (const key of this.members.keys()) {
      if (!this.present(key)) continue;
      present++;
      if (near(this.actors.get(key), run.flag, 5)) run.stats.get(key).guardMs += dt;
    }
    const arrivals = [];
    const valid = p => Math.abs(p.x - this.site.x) <= 7 && p.z <= this.site.z + 22 &&
      p.z >= this.site.z + 6 && walkable(this.read, p);
    if (!valid(run.flag)) return this.finish('abort', 'blocked');
    for (const mob of this.mobs.values()) {
      if (mob.path.length && !valid(mob.path[0])) {
        const at = {x: Math.round(mob.x), y: mob.y, z: Math.round(mob.z)};
        const path = findPath(at, run.flag, valid);
        if (!path) return this.finish('abort', 'blocked');
        mob.path = path;
      }
      moveAlong(mob, 2, dt / 1000);
      if (dist(mob, run.flag) <= 1.5) {
        arrivals.push(mob.id);
        this.mobs.delete(mob.id);
      }
    }
    const old = run.state;
    run.state = stepSiege(old, { now, progress: (clock.timeOfDay - 0.6) / 0.4 + 1e-9, arrivals, present, dawn });
    if (run.state.outcome) return this.finish(run.state.outcome, run.state.reason);
    for (let wave = old.wave + 1; wave <= run.state.wave; wave++) {
      const route = siegeRoute(this.site, this.read, run.flag);
      if (!route) return this.finish('abort', 'blocked');
      for (let i = 0; i < old.perWave; i++) {
        const start = { ...route[0], x: this.site.x + [0,-1,1][i] };
        const lane = findPath(start, run.flag, valid, 16);
        this.spawn(run.id + ':' + wave + ':' + i, lane || route);
      }
    }
    this.revision++;
  }

  finish(outcome, reason) {
    const run = this.run;
    if (!run) return;
    const records = new Map(this.data.records);
    for (const [key, stats] of run.stats) {
      const before = records.get(key) ?? {};
      const guardSec = Math.floor(stats.guardMs / 1000);
      const eligible = this.members.has(key) && this.present(key) && (stats.kills || stats.assists || guardSec >= 5);
      const won = outcome === 'win' && Boolean(eligible);
      records.set(key, { ...before, won: before.won || won, report: {
        id: run.id, outcome, reason, kills: stats.kills, assists: stats.assists, guardSec, won,
        ...(outcome === 'win' && !won ? {miss: !this.members.has(key) ? '结算前已退出守城' :
          creditReason('siege', {...stats, seconds:guardSec}, this.present(key))} : {})
      } });
    }
    this.run = null;
    this.members.clear();
    this.mobs.clear();
    this.pending = { ...this.data, records: [...records] };
    this.retry();
    this.revision++;
  }

  retry() {
    if (!this.pending) return true;
    if (!this.persist(this.pending)) return false;
    this.data = this.pending;
    this.pending = null;
    this.revision++;
    return true;
  }

  snapshot(key) {
    const run = this.run;
    const member = this.members.get(key);
    const roster = publicRoster([...this.members].map(([k, row]) => {
      const actor = this.actors.get(k);
      return { name: actor?.name, role: row.role, hidden: !actor || actor.hidden };
    }));
    const record = this.record(key);
    const escort = this.escort.snapshot(key);
    // Send only the active player's own contribution, at the precision used in the UI.
    const stats = escort?.joined ? this.escort.run.stats.get(key) : member && run?.stats.get(key);
    const progress = stats ? { kills: stats.kills, assists: stats.assists ?? 0,
      seconds: Math.floor(escort?.joined ? stats.seconds : stats.guardMs / 1000) } : undefined;
    return {
      ...dragonState(this,key),scenery:record.scenery,finds:record.finds, personal:record.personal,
      death:record.death, bed:boundBed(this.context.beds,key,this.read),
      duel:record.duel, unlocks:unlocks(record), title:!!record.title,
      display:record.display ?? {}, exhibits:exhibits(this.data), trip:record.trip,
      escort, progress, cooldown:this.escort.cooldown(),
      revision: this.revision, round: this.round(), roster, joined: !!member, role: member?.role,
      won: !!record?.won, report: record?.report, message: this.message, failed: !!this.pending,
      event: escort?.joined ? escort : member && run ? { flag: run.flag, hp: run.state.hp, wave: run.state.wave,
        absent: run.state.absentSince != null,
        mobs: [...this.mobs.values()].map(({ id,x,y,z,hp }) => ({id,x,y,z,hp})) } : null,
      active: !!run
    };
  }
}
