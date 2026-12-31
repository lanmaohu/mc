import {hallAccess,hallComplete,hallRetry} from './secret.js';
import {thunderSetup,thunderStart,thunderTick,thunderDamage} from './thunder.js';
import {absorbElite,blastPending,resolveElites,promoteElite} from './elites.js';
import {boonPower,boonTick,boonHit,chooseBoon,beginBoons,expireBoons} from './boons.js';
import { beginDojo, dojoOutcome, validDojo } from './dojo.js';
import { relicEffect } from './relics.js';
import { applyBlessing, eventAction, mirrorHit, mirrorTick, startEvents, tickEvents } from './encounters.js';
import { startFloor, prepareFloor, scaledDamage, waveTick, clearFloor, expirePicks, floorAction } from './endless.js';
import { beginChallenge, brokenWeb, splitHit, starResult } from './challenges.js';
import { count, feedback } from './feedback.js';
import { comboHit, pruneCombo } from './combo.js';
import { STAGES, RELICS, progress, commonStage, leader, handover, canGo, award } from './campaign.js';
import { heroReset, gear, harm, gain, power, heroAct, heroTick, selfRescue } from './heroes.js';
import { bossSetup, fightStart, bossTick, bossDamage, bossCleanup } from './bosses.js';

export { STAGES, RELICS, commonStage };
const ctx={visible:(...args)=>visible(...args),slide,hurt:(m,p,n,combat,source)=>harm(m,p,combat?scaledDamage(m.endless,n):n,combat,source),reset,blocked,ground,strike};
const STEP = 50;
const online = p => p && p.online !== false && !p.left;
const alive = p => online(p) && p.hp > 0;
const dist = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
const clamp = v => Math.max(-14, Math.min(14, v));
const success = (message = '') => ({ ok: true, message });
const fail = message => ({ ok: false, message });
const validStage = n => Number.isInteger(n) && n >= 1 && n <= STAGES.length;

function reset(m,p) {
  const index=m.players.indexOf(p);
  p.barriers=[];p.tauntUntil=p.shieldUntil=p.protectedUntil=p.webImmuneUntil=0;
  if(p.reviveAt&&p.revives===0&&p.loadout?.includes('pill')){
    const hp=relicEffect(p,'pill');
    if(hp)p.barriers.push({owner:null,hp,until:m.journey.now+5000});
  }
  Object.assign(p, {
    x: [-1, 1, -3, 3][index], y: 0.5, z: m.secret?6:9, hp: p.maxHp||100, webUntil: 0,
    reviveAt: 0, shieldUntil: 0, heat: 0, suffocating: 0, oxygen: p.maxOxygen,
    vy: 0, kx: 0, kz: 0, grounded: true, charge: null, swungAt: 0
  });
}

const circles = (r, pairs) => pairs.map(([x, z]) => ({ x, z, radius: r }));

export function create(m, { seed = 1, now = 0, stage = commonStage(m.players,m.difficulty) } = {}) {
  const team = m.players.filter(p => !p.left);
  if (team.length < 1 || m.players.length > 4 || new Set(m.players.map(p => p.id)).size !== m.players.length) {
    throw new RangeError('副本需 1–4 位不同玩家');
  }
  if(m.secret&&(m.secret!==true||stage!==7||m.difficulty==='hard'||m.dojo!=null||m.endlessStart!=null||m.endless||team.some(q=>!hallAccess(q.progress).ok))){
    throw new RangeError('请全员解锁听雷殿后再挑战');
  }
  if(m.dojo!=null&&(team.length!==1||m.players.length!==1||m.endlessStart!=null||m.endless||
      !validDojo(stage,m.dojo)||(m.difficulty!=null&&!['normal','hard'].includes(m.difficulty)))){
    throw new RangeError('请单人选择已解锁关卡的可练招式');
  }
  const carry=m.endlessStart!=null?startFloor(m,team):null;
  if(carry)stage=m.endless.stage;
  if (!validStage(stage) || stage > commonStage(team,m.difficulty)) throw new RangeError('还有队员未解锁该关');
  m.difficulty=m.difficulty==='hard'?'hard':'normal';
  const hard=m.difficulty==='hard';
  const attempt=(m.journey?.attempt||0)+1;
  const meta = STAGES[stage - 1];
  // Integer arithmetic avoids rounding 2.8 × base up by one.
  const hp = (300 + stage * 100) * (5 + 3 * (team.length - 1)) / 5 * (hard?1.5:1);
  const s = m.journey = {
    attempt, hard, deaths:0, mobs:[], summons:[], startedAt:now+15000,
    stage, seed: seed >>> 0, count: team.length, phase: 'prepare', readyIds: [], now, until: now + 15000,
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
  leader(m);
  for(const p of team){
    p.progress=progress(p.progress);
    Object.assign(p,{eligible:online(p),remaining:45000,revives:2,out:false,blocks:p.role==='steve'?12:0,
      stats:{},skillAt:0,attackAt:0,damage:0,earnedStage:0,rewards:[],feedback:[]});
    if(!m.secret)beginChallenge(s,p);
    heroReset(m,p);
    reset(m,p);
    p.yaw=Math.atan2(p.x,p.z);p.pitch=0;
  }
  if(m.secret)thunderSetup(m);
  else bossSetup(m,ctx);
  if(carry){
    prepareFloor(m,team,carry);
    promoteElite(m);
    beginBoons(m,now);
  }
  if(m.dojo){
    fightStart(m,ctx);
    beginDojo(m);
  }
  return s;
}

export function targets(m) {
  const s = m.journey;
  if(m.endless&&!m.endless.boss)return s.mobs.filter(e=>e.hp>0&&!e.guarded);
  if(s.phase==='mirror')return s.mirror.targets;
  return [s.boss, ...s.clones, ...s.webs, ...s.mobs];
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

function freeWeb(m, w) {
  const p = m.players.find(p => p.id === w.player);
  if (p) {p.webUntil=0;p.webImmuneUntil=m.journey.now+4000;}
  m.journey.webs = m.journey.webs.filter(other => other.id !== w.id);
}

export function hit(m, p, targetId, weapon = 'sword', now = m.journey.now) {
  const s = m.journey, ranged = weapon === 'bow';
  if (!m.players.includes(p) || !alive(p) || !['fight','mirror'].includes(s.phase) || now >= s.until ||
      now < p.attackAt || (!ranged && weapon !== 'sword')) return fail('暂时无法攻击');
  const e = targets(m).find(e => e.id === targetId);
  if (!e || e.hp <= 0 || Math.hypot(dist(p, e), p.y - e.y) > (ranged ? 24 : 3) ||
      !visible(s, p, e)) return fail('目标被挡住或距离太远');
  if (s.warnings[0]?.kind === 'transition' && e.kind !== 'web') return fail('首领正在变招');
  p.attackAt = now + (ranged ? 1000 : 600);
  if(s.phase==='mirror')return mirrorHit(m,p,e,now);
  if (e.kind === 'web') {
    if (--e.hp === 0) {
      brokenWeb(s,p,e,now);
      if (e.player !== p.id) count(p,'rescues');
      freeWeb(m, e);
    }
    return success(e.hp ? '再击一次破网' : '已挣脱蛛网');
  }
  if (e.kind === 'clone') {
    splitHit(s,p,false);
    ctx.hurt(m,p,10,true,e);
    p.mistakeUntil=now+1500;
    return success('击中分身，遭到反击');
  }
  if(!strike(m,p,e,power(p,weapon),false,weapon))return fail('未造成伤害');
  if(!s.dojo&&!m.secret&&e===s.boss)comboHit(m,p,weapon,now);
  return success();
}

function strike(m,p,e,amount,derived=false,weapon){
  const s=m.journey;
  if(!alive(p)||s.phase!=='fight'||s.warnings[0]?.kind==='transition'||e.hp<=0||
    e.guarded||e.kind==='clone'||e.kind==='web'||!Number.isFinite(amount)||amount<=0)return 0;
  const raw=Math.round(m.secret&&!derived&&e===s.boss?thunderDamage(m,amount):
    bossDamage(m,e,weapon?boonPower(m,p,e,amount):amount));
  if(!(raw>0))return 0;
  const absorbed=absorbElite(e,raw);
  const damage=Math.min(e.hp,raw-absorbed);
  if(absorbed)feedback(p,'hit',absorbed,s.now);
  e.hp-=damage;
  p.damage+=damage;
  count(p,'damage',damage);feedback(p,'hit',damage,s.now);
  if(!derived)gain(p,'hit',damage,s.now);
  if(weapon)boonHit(m,p,e,weapon,raw,ctx);
  if(!m.secret&&e===s.boss&&!derived)splitHit(s,p,true);
  if(e===s.boss)for(const clone of s.clones)clone.hp=e.hp;
  return damage+absorbed;
}

function slide(m, e, dx, dz, length, avoidPlayers = false) {
  if(!avoidPlayers&&e.loadout?.includes('needle'))length*=(100-relicEffect(e,'needle'))/100;
  const size = Math.hypot(dx, dz);
  if (!size || !Number.isFinite(size)) return false;
  const steps = Math.ceil(length / 0.1);
  const start = { x: e.x, z: e.z };
  for (let i = 1; i <= steps; i++) {
    const x = start.x + dx / size * length * i / steps;
    const z = start.z + dz / size * length * i / steps;
    if (Math.max(Math.abs(x), Math.abs(z)) > (m.journey.thunder?.half??14) || blocked(m, x, z)) break;
    if (avoidPlayers && m.players.some(q => q !== e && alive(q) && dist({ x, z }, q) < 0.75)) break;
    e.x = x;
    e.z = z;
  }
  return dist(start, e) > 0;
}

export function act(m,p,input,now=m.journey.now){
  const s=m.journey;
  if(!m.players.includes(p)||!online(p)||!input)return fail('无法操作');
  const {type,target}=input;
  if(m.secret){
    if(type==='retry')return hallRetry(m,p,now,create);
    if(!['prepareNow','equip','skill','ultimate','fan','handover'].includes(type))return fail('听雷殿是独立挑战，请返回地图选关');
  }
  if(type==='endlessBoon')return chooseBoon(m,p,target,now);
  if(m.endless?.boonUntil)return fail('请等待全队完成强化');
  if(s.dojo){
    if(type==='retry'&&['cleared','failed'].includes(s.phase)){
      create(m,{seed:s.seed+1,now,stage:s.stage});
      return success('再练 30 秒');
    }
    if(type!=='skill')return fail('单招练习不能跳关或领奖');
  }
  if(['blessing','mirror','vote','leaveMirror'].includes(type))return eventAction(m,p,type,target);
  if(type==='endlessPick'||type==='endlessNext')return floorAction(m,p,input,now,create);
  if(m.endless&&(type==='next'||type==='retry'))return fail('无尽挑战不能跳关或重打');
  if(type==='handover')return handover(m,p,target);
  if(type==='next'||type==='retry'){
    if(s.wander?.until||s.mirror?.state==='voting')return fail('请等队友完成选择');
    const check=canGo(m,p,type);
    if(!check.ok)return check;
    create(m,{seed:s.seed,now,stage:check.stage});
    return success(STAGES[check.stage-1].name);
  }
  if(type==='prepareNow'){
    if(s.phase!=='prepare'||s.until-now<=2000)return fail('即将开战，备战已锁定');
    const group=m.players.filter(q=>!q.left);
    s.readyIds=(s.readyIds||[]).filter(id=>group.some(q=>q.id===id));
    if(!s.readyIds.includes(p.id))s.readyIds.push(p.id);
    if(group.every(q=>online(q)&&s.readyIds.includes(q.id)))s.until=now+2000;
    return success(s.until-now===2000?'全员就绪，2 秒后开战':'已就绪，等待队友');
  }
  if(type==='equip'){
    if(s.phase!=='prepare'||now>=s.until)return fail('只能在开战前装备法宝');
    if(s.until-now<=2000)return fail('即将开战，装备已锁定');
    if(target!==''&&!p.progress.relics.includes(target))return fail('尚未解锁此法宝');
    const items=!target?[]:p.loadout.includes(target)?p.loadout.filter(k=>k!==target):p.loadout.concat(target);
    if(items.length>2)return fail('最多两件，请先卸下一件');
    s.readyIds=s.readyIds?.filter(id=>id!==p.id)||[];
    gear(m,p,items);
    return success(items.length?'已装备 '+items.map(k=>RELICS[k]).join('、'):'已卸下法宝');
  }
  if(['skill','ultimate','fan'].includes(type)&&s.phase==='fight'&&alive(p)&&now<s.until){
    return heroAct(m,p,input,ctx);
  }
  return fail('当前无法操作');
}

function settleLives(m) {
  const s = m.journey;
  m.players.forEach((p, i) => {
    if (!online(p) || p.out || p.hp > 0) return;
    if (p.reviveAt) {
      if (s.now >= p.reviveAt) {
        reset(m,p);count(p,'revives');
      }
      return;
    }
    s.deaths++;
    p.shieldUntil=p.tauntUntil=p.protectedUntil=0;p.barriers=[];
    count(p,'deaths');
    if (!p.revives) p.out = !selfRescue(m,p,ctx);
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
  bossCleanup(m);s.summons=[];
  if(s.dojo)return;
  if(m.secret)return hallComplete(m,phase);
  if(m.endless){
    if(phase==='cleared')clearFloor(m);
    return;
  }
  if(phase==='cleared'){award(m);startEvents(m);}
  else for(const p of m.players){
    const path=s.hard?p.progress?.hard:p.progress;
    p.starResult=starResult(s,p,false,path?.stars?.[s.stage]);
  }
}

export function disconnect(m,p){
  // An absence only costs participation if it expires or includes the kill.
  pruneCombo(m,m.journey.now);
  if(!p.online)leader(m);
}

function tick(m){
  const s=m.journey;
  if(m.endless?.boonUntil){
    expireBoons(m,s.now);
    return;
  }
  if(s.phase==='mirror')return mirrorTick(m);
  if(s.phase==='prepare'){
    if(s.now>=s.until){
      s.startedAt=s.now;
      s.count=m.players.filter(p=>!p.left).length;
      if(!m.endless&&!m.secret)s.boss.hp=s.boss.maxHp=(300+s.stage*100)*(5+3*(s.count-1))/5*(s.hard?1.5:1);
      s.phase='fight';s.until=s.now+(m.endless?.duration??360000);
      if(m.secret){
        s.until=s.now+180000;
        thunderStart(m);
        return;
      }
      if(!m.endless||m.endless.boss)fightStart(m,ctx);
      for(const p of m.players)applyBlessing(m,p);
      boonTick(m,ctx);
    }
    return;
  }
  if(s.dojo){
    // Resolve direct hits before an impact on the same tick. No campaign
    // respawn, victory, star, side quest or currency path runs in a drill.
    const p=m.players[0];
    let outcome=dojoOutcome(s,p);
    if(!outcome){
      bossTick(m,[p],ctx);
      outcome=dojoOutcome(s,p);
    }
    if(outcome)finish(m,outcome.phase,outcome.reason);
    return;
  }
  if(s.now>=s.until)return finish(m,'failed',m.secret?'听雷殿 · 180 秒已到':'本关超时');
  const party=m.players.filter(alive);
  const wave=m.endless&&!m.endless.boss;
  boonTick(m,ctx);
  if(m.secret)thunderTick(m,party,ctx);
  else if(wave)waveTick(m,party,ctx);
  else bossTick(m,party,ctx);
  heroTick(m,ctx);
  if(wave)resolveElites(m,m.players,ctx);
  settleLives(m);
  pruneCombo(m,s.now);
  if(!m.players.some(p=>online(p)&&(p.hp>0||p.reviveAt)))finish(m,'failed','全队阵亡');
  else if((!(m.strategy||m.secret)||m.players.some(alive))&&(wave?!s.mobs.some(e=>e.hp>0)&&!blastPending(m):s.boss.hp<=0)){
    finish(m,'cleared',m.secret?'听雷殿 · 降伏鸣雷大王':m.endless?'第 '+m.endless.floor+' 层已过':STAGES[s.stage-1].name+'通关');
  }
}

export function step(m, now) {
  const s = m.journey;
  if (!Number.isFinite(now) || !m.players.some(online)) return s;
  if(m.endless&&s.phase==='cleared'){
    expirePicks(m,now);
    expireBoons(m,now);
    return s;
  }
  if(!m.secret&&!s.dojo&&s.phase==='cleared')tickEvents(m,now-s.now);
  while ((s.phase === 'prepare' || s.phase === 'fight' || s.phase === 'mirror') && s.now + STEP <= now) {
    s.now += STEP;
    tick(m);
  }
  return s;
}
