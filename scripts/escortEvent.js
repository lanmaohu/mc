import { escortObstruction } from './escortObstruction.js';
import { protectedSnowCell } from './snow/layout.js';
import { arenaProtects } from './arenaRules.js';
import { creditReason } from './questProgress.js';
import { reserved } from './questRecords.js';
import { escortEligible, escortStartError, escortStep } from './escortRules.js';

const floorIds = new Set([1,2,3,4,5,8,10,14,35]);
const distance = (a,b) => Math.hypot(a.x-b.x,a.y-b.y,a.z-b.z);
const same = (a,b) => a.x === b.x && a.z === b.z && a.y === b.y;

// Ground coordinates are block centres. Step by one level at most, and
// reserve space for the taller player even where the fish would fit.
export function passable(p, read) {
  const {x,z} = p, y = p.y - 0.5;
  return y > 0 && y < 29 && floorIds.has(read(x,y,z)) &&
    !read(x,y+1,z) && !read(x,y+2,z) && !read(x,y+3,z);
}

function neighbours(p, read) {
  const out = [];
  for (const [dx,dz] of [[0,1],[1,0],[-1,0],[0,-1]]) {
    for (const dy of [0,1,-1]) {
      const next = {x:p.x+dx,y:p.y+dy,z:p.z+dz};
      if (passable(next,read)) { out.push(next); break; }
    }
  }
  return out;
}

function route(start, read, allowed, goal, limit) {
  const queue = [[start]];
  const seen = new Set([start.x+','+start.z]);
  for (let i=0;i<queue.length && i<950;i++) {
    const path = queue[i], last = path.at(-1);
    if (goal(last,path.length-1)) return path;
    if (path.length > limit) continue;
    for (const next of neighbours(last,read)) {
      const id = next.x+','+next.z;
      if (seen.has(id) || !allowed(next)) continue;
      seen.add(id);
      queue.push([...path,next]);
    }
  }
  return null;
}

export function expeditionRoute(site, read) {
  for (const dx of [0,-1,1]) {
    const gate = {x:site.x+dx,y:site.baseY+0.5,z:site.z+22};
    if (!passable(gate,read)) continue;
    const path = route(gate,read,p=>p.z>gate.z && Math.abs(p.x-site.x)<=11,
      (p,n)=>n>=36 && p.z-gate.z>=25,42);
    if (path) return path;
  }
  return null;
}

function advance(actor, speed, dt) {
  const next = actor.path[0];
  if (!next) return;
  const length = distance(actor.at,next);
  const t = length===0 ? 1 : Math.min(1,speed*dt/length);
  if (t === 1) {
    actor.at = actor.path.shift();
    actor.last = actor.at;
  } else {
    const a = actor.at;
    actor.at = {x:a.x+(next.x-a.x)*t,y:a.y+(next.y-a.y)*t,z:a.z+(next.z-a.z)*t};
  }
}

function openWay(fish,read) {
  if (!fish.path.length || passable(fish.path[0],read)) return true;
  const targets = fish.path.slice(1,10);
  const around = route(fish.last,read,()=>true,p=>targets.some(end=>same(end,p)),12);
  if (!around) return false;
  const index = fish.path.findIndex(p=>same(p,around.at(-1)));
  if (same(fish.at,fish.last)) around.shift();
  fish.path.splice(0,index+1,...around);
  return true;
}

export class Escort {
  constructor(world) {
    this.world = world;
    this.read = (x,y,z) => reserved(world.context,x,y,z) ? -1 : world.read(x,y,z);
    this.readyAt = 0;
    this.sequence = world.data.records.reduce((n,[,record])=>{
      const serial = Number(record.trip?.id?.split?.('-')[1]);
      return Number.isSafeInteger(serial) ? Math.max(n,serial) : n;
    },0);
  }

  cooldown() { return Math.max(0,Math.ceil((this.readyAt-this.world.now())/1000)); }

  command(key, action, token) {
    const w = this.world, player = w.actors.get(key), s = w.site;
    const r = this.run;
    if (token !== (r?.id ?? '')) return 'stale';
    if (action === 'escortStart') {
      if (!s || !player?.alive) return 'not_ready';
      const t = w.clock.timeOfDay;
      const error = escortStartError({won:w.record(key).won, active:!!r || !!w.run,
        night:t>=0.6,secondsLeft:(0.6-t)*(w.clock.dayDuration || 120)/0.6,
        distance:distance(player,{x:s.x,y:s.baseY+1.5,z:s.z+22}),length:36,cooldown:this.cooldown()});
      if (error) return error;
      const lane = expeditionRoute(s,this.read);
      if (!lane) return '南门外没有安全路线，请先清障。';
      this.run = {
        id:'trip-'+(++this.sequence), length:lane.length-1, at:lane[0], last:lane[0], path:lane.slice(1),
        members:new Set([key]), stats:new Map([[key,{seconds:0,kills:0}]]),
        state:{elapsed:0,blocked:0,disconnected:0,hearts:3,wave:0}, progress:0,
        lastTick:w.now(), checkAt:0
      };
    } else if (!r) return 'stale';
    else if (action === 'escortJoin') {
      if (!player?.alive) return 'not_ready';
      if (r.members.size>=4 && !r.members.has(key)) return '队伍已满，最多四人。';
      r.members.add(key);
      if (!r.stats.has(key)) r.stats.set(key,{seconds:0,kills:0});
    } else if (action === 'escortExit') {
      r.members.delete(key);
      if (!r.members.size) this.tick('',false);
    } else return 'not_ready';
    w.revision++;
    return '';
  }

  near(key) {
    const p = this.world.actors.get(key);
    return !!(this.run?.members.has(key) && p?.alive && distance(p,this.run.at)<=8);
  }

  tick(skip,night) {
    const r = this.run, w = this.world;
    if (!r) return;
    const now = w.now(), dt = Math.max(0,(now-r.lastTick)/1000);
    r.lastTick = now;
    const keys = [...r.members], near = keys.filter(k=>this.near(k));
    const online = keys.some(k=>w.actors.has(k));
    for (const k of near) {
      const stats = r.stats.get(k);
      stats.seconds = Math.round((stats.seconds+Math.min(0.25,dt))*1e6)/1e6;
    }
    if (now>=r.checkAt || (r.stuck && r.path[0] && passable(r.path[0],this.read))) {
      r.stuck = !openWay(r,this.read);
      r.checkAt = now + (r.stuck ? 300 : 0);
    }
    const speedDt = Math.min(dt,0.25);
    if (near.length && !r.stuck) advance(r,1.35,speedDt);
    r.progress = Math.max(r.progress,1-r.path.length/r.length);
    let arrivals = 0;
    for (const m of w.mobs.values()) {
      if (!m.path.length || !passable(m.path[0],this.read)) {
        const lane = route(m.last,this.read,()=>true,p=>same(p,r.last),12);
        m.path = lane?.slice(1) ?? [];
      }
      advance(m,1.75,speedDt);
      Object.assign(m,m.at);
      if (distance(m,r.at)<=1.15) { arrivals++; w.mobs.delete(m.id); }
    }
    const old = r.state;
    const state = r.state = escortStep(old,{dt,near:!!near.length,online,blocked:r.stuck,
      progress:r.progress,arrivals,skip:!!skip,night,empty:!keys.length});
    if (state.outcome) {
      this.readyAt = now + 15000;
      const records = new Map(w.data.records);
      for (const [key,stats] of r.stats) {
        const record = w.record(key);
        const credit = state.outcome === 'win' && escortEligible({...stats,near:this.near(key)});
        records.set(key,{...record, escorted:!!record.escorted || credit,
          trip:{id:r.id,outcome:state.outcome,reason:state.reason,credit,
            ...(state.outcome === 'win' && !credit ? {miss: !r.members.has(key) ? '结算前已退出护送' :
              creditReason('escort',stats,this.near(key))} : {})}});
      }
      w.mobs.clear();
      this.run = null;
      w.pending = {...w.data,records:[...records]};
      w.retry();
    } else if (state.wave > old.wave) {
      for (const i of [5,8]) {
        const lane = r.path.slice(0,i).reverse();
        const id = r.id+'-'+state.wave+'-'+i;
        w.mobs.set(id,{id,...lane[0],at:lane[0],last:lane[0],path:lane.slice(1),hp:40});
      }
    }
    w.revision++;
  }

  snapshot(key) {
    const r = this.run;
    if (!r) return null;
    const obstruction = r.members.has(key) && r.state.warning && escortObstruction(
      r.path[0],r.state.blocked,this.read,(x,y,z)=>reserved(this.world.context,x,y,z) ||
        protectedSnowCell(x,y,z) || arenaProtects(this.world.context.arena,x,y,z));
    return { ...(obstruction ? {obstruction} : {}), id:r.id, joined:r.members.has(key), count:r.members.size, seconds:Math.max(0,Math.ceil(60-r.state.elapsed)),
      warn:r.state.warning, wait:![...r.members].some(k=>this.near(k)),
      hp:r.state.hearts,wave:r.state.wave,percent:Math.floor(r.progress*100),flag:r.at,
      goal:r.path.at(-1) ?? r.at,kind:'escort',
      mobs:r.members.has(key) ? [...this.world.mobs.values()].map(({id,x,y,z,hp})=>({id,x,y,z,hp})) : [] };
  }
}
