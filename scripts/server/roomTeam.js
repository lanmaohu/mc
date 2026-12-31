import { BEDROCK_Y } from '../worldBounds.js';
import { randomUUID } from 'node:crypto';
import { newDuel,duelStep } from '../duelRules.js';
import { pingWait,pingAlive,sortPings } from '../teamPingRules.js';
import { arenaContains,arenaCanEdit,arenaCoverEdits } from '../arenaRules.js';
import { visibleCell } from '../lineValidation.js';
import { duelGate, nearGate } from '../teamGates.js';

const alive=p=>p?.joined && p.isActive && !p.isDead && p.hp>0;
const range=(p,q)=>Math.hypot(p.x-q.x,p.y-q.y,p.z-q.z);
export function roomTeam({room,activeOwner,sendJson,saveRoom,read,arena,now=Date.now}) {
  const marks=new Map(), histories=new Map();
  let match=null;
  const site=()=>room.arena?.site;
  const inside=p=>p && arenaContains(site(),p.x,p.y,p.z);
  const locked=()=>match && !['invite','result','closed'].includes(match.state.phase);
  const member=p=>!match || !p?-1:match.keys.indexOf(activeOwner(p));
  const players=()=>[...room.players.values()].filter(p=>p.joined);
  const peer=key=>players().find(p=>activeOwner(p)===key);
  const atOwnGate=(i,p)=>nearGate(site(),p)===(i===0 ? (match.west?0:1) : (match.west?1:0));
  const visible=p=>alive(p) && p.p4 && !p.isCrouching && !p.isInvisible && activeOwner(p) &&
    !(room.profiles.get(activeOwner(p))?.potionEffects?.invisibilityPotion>now());
  const duelPlayer=p=>!!locked() && member(p)>=0;
  const fighting=p=>duelPlayer(p) && match.state.phase==='fight' && match.state.until>now();
  const excluded=(a,b)=>duelPlayer(a)||duelPlayer(b);
  const canHit=(a,b)=>!excluded(a,b) || (fighting(a)&&fighting(b)&&inside(a)&&inside(b));
  const canEdit=(p,c)=>!locked() || (!inside(c) && !duelPlayer(p)) || (inside(c) && fighting(p));
  const error=(p,text)=>sendJson(p.socket,{type:'team_error',text});
  function arenaBlocker() {
    if (!site()) return '场地尚未就绪';
    if (players().some(inside)) return '场内还有玩家，请等所有人离场';
    if (room.tnt?.fuses?.some(inside)) return '场内有待爆炸的 TNT，请稍候';
    return '';
  }

  function needsReset() {
    for (const c of room.blockChanges.values()) {
      if (c.blockId && arenaCanEdit(site(),c.x,c.y,c.z)) return true;
    }
    return arenaCoverEdits(site(),read).length > 0;
  }

  function clearArena(p,m) {
    if (match || !visible(p) || nearGate(site(),p)<0 || m.round!==room.arena?.round) {
      return error(p,'场地状态已变化，请到入口重新确认');
    }
    const reason=arenaBlocker();
    if (reason) return error(p,reason);
    if (!needsReset()) return error(p,'场地已就绪，可以约战');
    const reset=arena.stageReset(m.round);
    if (!reset || saveRoom(room)===null) {
      reset?.rollback();
      return error(p,'清场保存失败，请重试');
    }
    reset.commit();
    publish();
  }

  function ping(p,m) {
    const key=activeOwner(p), at=now();
    if (!visible(p) || !pingAlive({kind:m.kind,at},at)) return error(p,'当前无法标记');
    const times=histories.get(key)??[], delay=pingWait(times,at);
    if (delay) return error(p,'请等 '+Math.ceil(delay/1000)+' 秒再标记');
    const cell=m.foot?{x:Math.round(p.x),y:Math.floor(p.y-1.75),z:Math.round(p.z)}:m.cell;
    if (!cell || ![cell.x,cell.y,cell.z].every(Number.isSafeInteger) || cell.y<BEDROCK_Y || cell.y>=32 ||
        range(p,cell)>3.9 || (!m.foot && (!read(cell.x,cell.y,cell.z)||!visibleCell(p,cell,read)))) return error(p,'标记位置已变化');
    histories.set(key,[...times.filter(t=>at-t<10000),at]);
    marks.set(key,{at,kind:m.kind,x:cell.x,y:cell.y,z:cell.z,name:p.displayName??p.name});
  }

  function publish() {
    const at=now();
    for(const [key,mark] of marks) if (!visible(peer(key))||!pingAlive(mark,at)) marks.delete(key);
    for(const [key,times] of histories) if (at-times.at(-1)>=10000) histories.delete(key);
    const pings=sortPings([...marks.values()]);
    const all=players();
    const nearby=match?[]:all.filter(o=>visible(o)&&nearGate(site(),o)>=0);
    for(const p of all) {
      if (!p.p4) continue;
      if (!match && !pings.length && !nearby.includes(p) && p.teamIdle) continue;
      p.teamIdle=!match && !pings.length && !nearby.includes(p);
      const side=member(p);
      const duel=side>=0?{id:match.id,names:match.names,west:side===0?match.west:!match.west,side,...match.state}:null;
      const rivals=!match && visible(p) && nearGate(site(),p)>=0 ?
        nearby.filter(o=>p!==o).map(o=>({id:o.id,name:o.displayName??o.name})): [];
      const data={duel,pings,rivals,busy:!!locked()};
      const token=JSON.stringify(data);
      if (p.lastTeam===token) continue;
      p.lastTeam=token;
      sendJson(p.socket,{type:'team_state',...data,at});
    }
  }

  function place(p,position,hp) {
    Object.assign(p,position,{hp,isDead:false,pvpDead:false,line:null,rally:null});
    p.combatVersion++;
    p.arenaGeneration=(p.arenaGeneration??0)+1;
    room.combatRuntime?.clearRound(p);
    arena.updatePresence(p);
    sendJson(p.socket,{type:'team_place',position,hp,version:p.combatVersion});
  }

  function movePair(mode) {
    match.keys.forEach((key,i)=>{
      const p=peer(key);
      const hp=mode==='fight'?(p?.maxHp ?? 100):match.health[i];
      const position=duelGate(site(),i===0?match.west:!match.west,mode==='fight');
      match.pose[i]={position,hp};
      const profile=room.profiles.get(key);
      if (profile) room.profiles.set(key,{...profile,position:duelGate(site(),i===0?match.west:!match.west),health:match.health[i],pvpDeath:null});
      if (p) place(p,position,hp);
    });
  }

  function transition(event,cleaned=false) {
    if (!match) return false;
    const old=match.state, at=now();
    const next=duelStep(old,event,at);
    if (old===next) return false;
    const finish=locked() && ['closed','result','ready'].includes(next.phase) && next.phase!==old.phase &&
      !(old.phase==='pause' && event.type==='return');
    if (finish && !cleaned && match.started) {
      const cleanup=arena.stageReset(room.arena.round);
      if (!cleanup || saveRoom()===null) {cleanup?.rollback();return false;}
      cleanup.commit();
    }
    match.state=next;
    if (finish) {movePair('outside');match.started=false;}
    if (next.phase==='countdown' && event.type==='ready') {
      match.started=true;
      movePair('fight');
    }
    if (next.phase==='ready' && (old.phase==='invite'||old.phase==='result')) {
      match.health=match.keys.map(k=>peer(k)?.hp??100);
      match.west=nearGate(site(),peer(match.keys[0]))===0;
    }
    if (next.phase==='closed') match=null;
    publish();
    return true;
  }

  function tick() {
    if (match) {
      transition({type:'tick'});
      if (match?.state.phase==='pause') {
        const i=match.state.offline.findIndex(Boolean), actor=peer(match.keys[i]);
        if (actor?.p4 && actor.isActive) {
          const pose=match.pose[i];
          if (pose) place(actor,pose.position,pose.hp);
          transition({type:'return',side:i});
        }
      }
    }
    publish();
  }

  function action(p,m) {
    if (!p.p4 || !activeOwner(p)) return;
    tick();
    if (m.type==='team_ping') {ping(p,m);publish();return;}
    if (m.op==='clear') return clearArena(p,m);
    if (m.op==='invite') {
      const rival=room.players.get(m.target);
      if (match) return error(p,'已有约战进行中');
      const reason=arenaBlocker();
      if (reason) return error(p,reason);
      if (needsReset()) return error(p,'有临时方块或损坏的掩体，请先清理场地');
      if (!visible(p)||!visible(rival)||p===rival||nearGate(site(),p)<0||nearGate(site(),rival)<0 ||
          ![1,3].includes(m.best) || typeof m.scored!=='boolean') return error(p,'双方需在竞技场入口附近');
      match={id:randomUUID(),keys:[activeOwner(p),activeOwner(rival)],names:[p.displayName??p.name,rival.displayName??rival.name],
        pose:[],state:newDuel(m.best,m.scored,now())};
      publish();return;
    }
    const side=member(p);
    if (side<0 || m.id!==match.id || m.round!==match.state.round ||
        !['accept','decline','ready','rematch','leave'].includes(m.op)) return;
    if (['accept','rematch'].includes(m.op) &&
        (arenaBlocker() || needsReset() || !match.keys.every(key=>visible(peer(key))&&nearGate(site(),peer(key))>=0))) {
      return error(p,'场地使用中或选手已离开入口');
    }
    if (m.op==='ready' && (!alive(p)||!atOwnGate(side,p))) return error(p,'请到指定入口准备');
    if (!transition({type:m.op,round:m.round,side})) error(p,'本次操作已失效');
  }

  function disconnect(p) {
    const i=member(p);
    marks.delete(activeOwner(p));
    if (i>=0) {
      match.keys.forEach((k,j)=>{
        const other=peer(k);
        if (match.started && other) match.pose[j]={position:{x:other.x,y:other.y,z:other.z},hp:other.hp};
      });
      transition({type:'disconnect',side:i});
    }
  }

  function withdraw(p) {
    const key=activeOwner(p);
    if (marks.has(key) && !visible(p)) {
      marks.delete(key);
      publish();
    }
  }

  function position(p,msg) {
    if (!locked()) return;
    const i=member(p),state=match.state;
    if (i<0) {
      if (inside(p)) {
        const spot=duelGate(site(),p.x<site().x+16);
        Object.assign(p,spot);
        sendJson(p.socket,{type:'arena_relocate',arenaRound:room.arena.round,position:spot});
      }
      return;
    }
    const pose=match.pose[i];
    if (state.phase==='pause' && state.offline[i]) return;
    if (match.started && (state.phase!=='fight' || msg.combatVersion!==p.combatVersion)) {
      if (pose) {
        Object.assign(p,pose.position);
        if (state.phase==='pause') p.hp=pose.hp;
      }
    } else if (state.phase==='fight') {
      if (!inside(p)) transition({type:'leave',side:i});
      else match.pose[i]={position:{x:p.x,y:p.y,z:p.z},hp:p.hp};
    } else if (state.phase==='ready' && (inside(p)||state.ready[i] && !atOwnGate(i,p))) transition({type:'leave',side:i});
  }

  function settle(dead,cleaned=false) {
    if (!match || match.state.phase!=='fight') return false;
    return transition({type:'settle',side:0,round:match.state.round,dead:match.keys.map(k=>dead.includes(k))},cleaned);
  }
  return {tick,action,position,disconnect,withdraw,duelPlayer,fighting,canEdit,canHit,excluded,settle,
    blocked:p=>locked()&&inside(p),scored:p=>fighting(p)&&match.state.scored,
    outside:(k,profile)=>{
      const i=match?.keys.indexOf(k)??-1;
      return i<0 || !locked()?profile:{...profile,health:match.health[i],pvpDeath:null,
        position:duelGate(site(),i===0?match.west:!match.west)};
    }};
}
