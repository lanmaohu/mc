import { threatened, walkable } from './journeySafety.js';

export const traits = Object.freeze({
  drain: { name:'♥ 吸血', hint:'拉开距离，用盾挡住吸血', tip:'命中后吸取实际失血的 20%，每次最多 5 点。' },
  split: { name:'✦ 分裂', hint:'留好退路，提防两只分裂体', tip:'倒下后可能分成两只小怪。分裂体不会再分裂，也不触发回春。' },
  shield:{ name:'▣ 护盾', hint:'先打掉 20 点蓝盾', tip:'蓝色盾条抵挡前 20 点伤害，破盾后才能扣血。' },
  blast: { name:'◆ 自爆', hint:'倒下后 1.5 秒内撤出 3 格圈', tip:'离开 3 格危险圈，倒下 1.5 秒后爆炸。先留好退路。' }
});
const active = m => m.strategy===true && m.endless?.strategy===true &&
  m.endless.floor>=6 && !m.endless.boss && !m.dojo;

// One shuffled rotation per challenge. Looking ahead, reconnecting or
// selecting a boon must not consume the next wave's random draw.
export function elitePlan(seed, floor) {
  if (!Number.isInteger(floor) || floor<6 || floor%5===0) return;
  let state = Math.imul(seed ^ 0x36e71fa9,0x9e3779b9);
  function next() {
    state = (Math.imul(state,1664525)+1013904223)>>>0;
    return state/4294967296;
  }
  const keys = Object.keys(traits);
  for (let i=keys.length-1;i>0;i--) {
    const j = Math.floor(next()*(i+1));
    [keys[i], keys[j]] = [keys[j], keys[i]];
  }
  state ^= Math.imul(floor,0x9e3779b9);
  return { kind:keys[(floor-1)%5], pick:next() };
}

export function promoteElite(m) {
  const s=m.journey, run=m.endless;
  if (!active(m) || s.elite || s.mobs.some(q=>q.elite)) return;
  const plan=elitePlan(s.seed,run.floor);
  if (!plan) return;
  // prepareFloor labels only ordinary wave seats as guard<number>.
  const guards=s.mobs.filter(e=>/^guard\d+$/.test(e.id) && (e.kind==='stone'||e.kind==='archer') &&
    e.hp>0 && !e.splitChild && !e.owner && !e.summon);
  if (!guards.length) return;
  const e=guards[Math.floor(plan.pick*guards.length)], kind=plan.kind;
  e.elite=kind;
  e.name=traits[kind].name+' · '+e.name;
  e.maxHp=e.hp=e.maxHp*1.5;
  if (kind==='shield') e.eliteShield=20;
  const seen=run.elitesSeen??=[];
  s.elite={ id:e.id, kind, first:!seen.includes(kind) };
  if (s.elite.first) seen.push(kind);
  return e;
}

// loss is the final HP removed, after hero resistances, barriers and
// overkill. A projectile footprint and other secondary sources cannot heal.
export function eliteDrain(m,source,loss) {
  if (source?.elite!=='drain' || !active(m) || !Number.isFinite(loss) || loss<=0 ||
      source.hp<=0 || source.guarded || !m.journey.mobs.includes(source)) return 0;
  const gain=Math.max(0,Math.min(5,loss/5,source.maxHp-source.hp));
  source.hp+=gain;
  return gain;
}

export function absorbElite(e,raw) {
  if (e.elite!=='shield' || e.guarded || e.hp<=0 || !(e.eliteShield>0) ||
      !Number.isFinite(raw) || raw<=0) return 0;
  const saved=Math.min(e.eliteShield,raw);
  e.eliteShield-=saved;
  return saved;
}

// Both children must fit on connected ground next to the fallen guard.
// Check the entire short step to avoid splitting across a chasm.
function split(m,e) {
  const s=m.journey;
  if (s.mobs.length+2>6 || !walkable(s,e)) return;
  const spots=[];
  const occupied=[...s.mobs,...m.players.filter(p=>p.hp>0&&!p.left)];
  for (const [dx,dz] of [[1,0],[-1,0],[0,1],[0,-1],[1,1],[-1,-1],[-1,1],[1,-1]]) {
    const at=t=>({x:e.x+dx*t,z:e.z+dz*t});
    if (![.25,.5,.75,1].every(t=>walkable(s,at(t)))) continue;
    const q=at(1);
    if (occupied.some(p=>Math.hypot(p.x-q.x,p.z-q.z)<.8)) continue;
    spots.push(q);
    if (spots.length===2) break;
  }
  if (spots.length<2) return;
  const hp=e.maxHp/4;
  for (const [i,point] of spots.entries()) {
    s.mobs.push({ ...point, y:.5, kind:e.kind, id:e.id+'-child'+i, splitChild:true,
      name:e.kind==='archer'?'小弓手':'小石卫', height:1.5, radius:.44,
      hp, maxHp:hp, attackAt:s.now+1500 });
  }
}

export const blastPending = m => m.journey.warnings[0]?.kind==='blast';

// Called before pruning the wave, and once more after summons and periodic
// damage. Removing the corpse before effects are queued also prevents an
// extra split or a restarted countdown on the second pass or after recovery.
export function resolveElites(m,party,ctx) {
  if (!active(m)) return;
  const s=m.journey;
  if (s.phase!=='fight') return;
  const dead=s.mobs.find(e=>e.elite && e.hp<=0);
  if (dead) {
    s.mobs=s.mobs.filter(e=>e.hp>0);
    if (dead.elite==='split' && !dead.splitChild) split(m,dead);
    if (dead.elite==='blast') {
      // Cancel an overlapping volley. The one saved warning is both the
      // impact and the telegraph; every player gets the full escape window.
      const at=s.now+1500;
      s.warnings=[{kind:'blast',text:'自爆 · 离开 3 格圈',x:dead.x,z:dead.z,radius:3,windup:1500,at}];
      s.volleyAt=Math.max(s.volleyAt||0,at+250);
    }
  }
  if (!blastPending(m) || s.now<s.warnings[0].at) return;
  const [w]=s.warnings;
  s.warnings=[];
  for (const p of party) {
    if (p.hp>0 && !p.left && p.online!==false && threatened(s,w,p)) ctx.hurt(m,p,20,true,w);
  }
}
