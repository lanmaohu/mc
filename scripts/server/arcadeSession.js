import {clearRuleState} from '../sky/ruleEngine.js';
import {publicWorkshop} from './workshopStore.js';
import {publicBastion} from '../sky/bastion.js';
import {publicCache,interruptCache} from '../sky/cache.js';
import {finishRound, nextSeries, readySeries, resignSeries, seriesView} from '../sky/series.js';
import { validDojo } from '../arcade/dojo.js';
import { tickEvents } from '../arcade/encounters.js';
import {expireBoons,resetBoons} from '../arcade/boons.js';
import { expirePicks } from '../arcade/endless.js';
import { pickMap } from '../sky/maps.js';
import { publicBeacon } from '../sky/beacon.js';
import { leader,canGo } from '../arcade/campaign.js';
import { lineOfSight, look } from '../arcade/motion.js';
import { tacticView, clearTactics, invalidateOrders } from '../sky/tactics.js';
import {randomUUID} from 'node:crypto';
import {results} from './arcadeStore.js';
import {action,advance,createGame,disconnectGame,ownData,participants,readInput,terrain,verdict} from './arcadeGame.js';

const terminal=m=>m.stage==='result';
const findSeat=(m,id)=>m.players.find(p=>!p.bot&&p.id===id&&!p.left&&!p.returned);
const keys=(obj,names)=>Object.fromEntries(names.map(k=>[k,obj[k]]));
function publicSeat(p,v2){
  return keys(p,[...(v2?['maxHp','giantUntil']:[]),'id','bot','team','name','role','duty','x','y','z','yaw','pitch','hp','reviveAt','out','left','online','remaining','respawnAt','eliminated','shieldUntil','cacheShieldUntil','swing','downUntil','relic','armor','crouch','protectedUntil','channel']);
}

export function visibleGame(m,me){
  // No account/profile data, stored receipts, or enemy loadouts.
  const v=keys(m,['id','mode','size','variant','leader','practice','difficulty','dojo','secret','time','countdown','stage','resume','result','returnAt','canRetryPractice','rematch','votes','shots','journey','paused']);
  v.me=ownData(m,me);
  if(m.workshop)v.workshop=publicWorkshop(m.workshop,me.id);
  const v2=m.workshop?.format===2;
  if(v2){
    const {warning,log}=m.ruleState;
    v.ruleState={warning,...(m.practice && v.workshop.mine?{log}:{})};
  }
  const bed=m.mode==='bed';
  const spectator=bed&&(me.out||me.eliminated);
  const viewer=spectator?m.players.find(q=>q.team===me.team&&q.hp>0&&q.online&&!q.left&&!q.out&&!q.eliminated&&!q.respawnAt):me;
  if(spectator&&viewer)v.follow=viewer.id;
  const solid=bed&&terrain(m);
  const visible=q=>{
    if(!bed||q.team===me.team)return true;
    if(!viewer||q.veilUntil>m.time)return false;
    const dx=q.x-viewer.x,dz=q.z-viewer.z;
    if(viewer.blindUntil>m.time&&Math.hypot(dx,dz)>4)return false;
    if(!spectator)return true;
    const d=look(viewer.yaw);
    return dx*d.x+dz*d.z>=0&&lineOfSight(viewer,q,solid);
  };
  v.players=m.players.filter(visible).map(q=>q.team===me.team&&bed?
    {...publicSeat(q,v2),sword:q.sword,bow:q.bow,pick:q.pick}:publicSeat(q,v2));
  if(bed){
    if(m.series)v.series=seriesView(m,me);
    v.mapId=m.mapId||'palace';
    v.mapChoice=m.mapChoice||v.mapId;
    v.mapVersion=m.mapVersion||1;
    v.rush=m.rush;
    v.beacon=publicBeacon(m);
    v.cache=publicCache(m,me);
    v.bastion=publicBastion(m,me);
    v.tactics=tacticView(m,me);
    v.blind=!!(viewer?.blindUntil>m.time);
    if(spectator)v.shots=m.shots.filter(s=>s.team===me.team||visible(s));
    v.teams=Object.fromEntries(Object.entries(m.teams).map(([k,t])=>[k,{bed:t.bed,upgrades:k===me.team?t.upgrades:{}}]));
    v.mines=m.mines.map(site=>keys(site,['kind','x','z','count','nextAt','id']));
    v.blocks=m.blocks;
    v.tracks=v2||spectator||v.blind?[]:m.players.filter(q=>q.veilUntil>m.time&&q.movedAt>m.time-500).map(q=>({x:Math.round(q.x),y:q.y,z:Math.round(q.z)}));
    v.threat=m.players.some(q=>q.team!==me.team&&q.dig?.team===me.team);
  }
  if(m.journey){
    if(m.endless){
      const choices=Object.fromEntries(Object.entries(m.endless.choices).map(([id,k])=>[id,id===me.id?k:true]));
      v.endless={...m.endless,choices};
    }
    v.journey={...m.journey,awards:m.journey.awards.filter(r=>r.id===me.id)};
    if(me.starResult)v.journey.stars=me.starResult.stars;
    v.players=v.players.map(q=>{
      const member=m.players.find(r=>r.id===q.id);
      if(member.starResult&&['cleared','failed'].includes(m.journey.phase)){
        q.starResult={...member.starResult};
        if(q.id!==me.id)delete q.starResult.best;
      }
      return {...q,...keys(member,['maxHp','goldStyle','wearCape','loadout','revives','barriers','tauntUntil'])};
    });
    // Only publish the reason, never the other players' campaign records.
    if(!m.dojo&&!m.endless&&['cleared','failed'].includes(m.journey.phase)){
      if(!m.secret){v.next=canGo(m,me,'next');v.retry=canGo(m,me,'retry');}
      v.report=m.reports?.find(r=>r.player===me.id);
    }
  }
  if(m.news&&(!m.news.team||m.news.team===me.team)&&m.news.at>=m.time-2400)v.news=m.news.text;
  if(m.result)v.report=m.reports.find(r=>r.player===me.id);
  return v;
}

function changed(m){
  return JSON.stringify([m.stage,m.result,m.ruleState?.warning,m.ruleState?.ticks,m.shots.length,m.teams,m.blocks,m.rush,m.beacon,m.cache,m.bastion?.red,m.bastion?.blue,m.journey?.phase,m.journey?.stage,m.journey?.mirror?.serial,m.endless?.boonUntil,
    m.players.map(p=>[p.hp,p.bag,p.respawnAt,p.out,p.eliminated,p.kills,p.lamp,p.cacheShield,p.blastUntil])]);
}

// All clocks, actions, checkpoints and view deltas belong to one match. The
// room routes by authenticated seat, then we check the socket and match id.
export function openSession({game,recovering,db,key,now,send,detach,erase,storageIssue,canRestart,closed}){
  let m=game,last=now(),retryAt=0,lastCheckpoint=m.time,recovery=0,broken=false;
  const clients=new Map(),inputs=new Map(),views=new Map(),unsynced=new Map();
  if(recovering){
    for(const p of m.players){
      p.buildEpoch=(p.buildEpoch||0)+1;
      p.online=!!p.bot;p.dig=p.mining=p.charge=p.channel=p.rescue=null;
    }
    if(m.mode==='bed'){invalidateOrders(m);interruptCache(m);}
    m.paused=true;recovery=now()+45000;
  }
  let checkpoint=JSON.stringify(m);
  function hold(e){
    if(broken)return;
    console.error('[arcade] 无法保存对局',e.code||e.name);
    broken=true;retryAt=now()+1500;
    m=JSON.parse(checkpoint);
    inputs.clear();views.clear();
    for(const c of clients.values())send(c,'hold',{message:'保存未完成，比赛已暂停。正在重试…'});
  }
  function fault(e){
    if(broken)retryAt=now()+1500;
    else hold(e);
    storageIssue(e);
  }
  function save(flags){
    try{
      db.save(key,m,flags);
      checkpoint=JSON.stringify(m);
      lastCheckpoint=m.time;
      return true;
    }catch(e){fault(e);return false;}
  }
  function state(c,full=false){
    const p=findSeat(m,c.arcId);
    if(!p||broken||c.socket.writableLength>256000)return;
    const v=visibleGame(m,p);
    if(terminal(m))v.wait=Math.max(0,m.returnAt-now());
    if(recovery)v.recovery=Math.max(0,recovery-now());
    const prev=views.get(c.arcId)||{};
    const next={},data={};
    for(const k in v){
      if(v[k]===undefined)continue;
      next[k]=JSON.stringify(v[k]);
      if(full||prev[k]!==next[k])data[k]=v[k];
    }
    const removed=Object.keys(prev).filter(k=>!Object.hasOwn(next,k));
    views.set(c.arcId,next);
    send(c,'state',{full:full||!prev.id,data,removed});
  }
  function publish(all=false){for(const c of clients.values())state(c,all);}
  function moveIn(c,initial=false){
    c.arcLock=null;c.arcJoin=now();c.arcSynced=false;c.inGame=true;c.lobbyWatch=false;
    clients.set(c.arcId,c);
    // Fresh entry has four seconds to acknowledge the first full snapshot.
    // Only the original handshake gets this grace, never a reconnect.
    if(!unsynced.has(c.arcId))unsynced.set(c.arcId,c.arcJoin+(initial?4000:0));
    detach(c);
  }
  function release(c){
    const id=c.arcId;
    views.delete(id);inputs.delete(id);unsynced.delete(id);
    clients.delete(id);
    c.arcReturning=true;
    send(c,'return');
    // A fresh authenticated join obtains a new save session and current terrain.
    c.socket.end();
  }
  function leaveAll(){
    try{erase(m.id);}catch(e){fault(e);return;}
    for(const c of [...clients.values()])release(c);
    closed();
  }
  function end(result){
    if(terminal(m))return;
    if(result.aborted)result.abort=true;
    if(m.mode==='bed'&&!result.winner&&!result.abort)result.draw=true;
    m.result=result;
    if(m.mode==='bed')clearTactics(m);
    if(m.workshop?.format===2)clearRuleState(m);
    if(m.strategy)resetBoons(m);
    if(m.endless||m.dojo||m.series)m.reports=[];
    else if(!m.journey||!m.reports?.length)m.reports=results(m,result);
    m.stage='result';
    m.paused=false;m.votes=[];
    m.rematch=m.mode==='bed'&&!m.series&&!m.practice&&!m.players.some(p=>p.left||p.returned||!p.online)&&!result.abort;
    m.canRetryPractice=!!m.practice&&!result.abort&&m.players.every(q=>q.bot||(!q.left&&!q.returned&&q.online));
    m.returnAt=now()+15000;
    if(save({finish:true})){recovery=0;publish(true);}
  }
  function startNextRound(){
    if(m.players.some(p=>!p.online||!clients.get(p.id)?.arcSynced))return;
    for(const p of m.players){
      const c=clients.get(p.id);
      const seat=c.joined&&!c.removed&&!c.arcReturning&&canRestart(c)&&db.seat(key,c.grant.user.owner);
      if(!seat||seat.id!==p.id||!seat.restore||!m.origin?.[p.id]){
        end({abort:true,reason:'席位已变化，系列赛已中止'});return;
      }
    }
    const next=nextSeries(m,randomUUID(),Math.floor(Math.random()*2147483647),createGame);
    if(next)replaceMatch(next);
  }

  function rematch(){
    // Save the new game and remove the old checkpoint in a single transaction.
    const people=[];
    for(const p of m.players.filter(q=>!q.bot)){
      const c=clients.get(p.id);
      const valid=c&&!c.removed&&!c.arcReturning&&c.joined&&c.arcSynced&&c.grant?.user?.owner!==undefined&&canRestart(c);
      const s=valid&&db.seat(key,c.grant.user.owner);
      if(!s||s.id!==p.id||!s.restore||!m.origin?.[p.id]){
        m.votes=[];m.canRetryPractice=m.rematch=false;
        for(const peer of clients.values())send(peer,'notice',{message:'席位或存档已变更，请回大厅重开'});
        publish(true);return;
      }
      people.push({id:p.id,name:p.name,role:p.role,duty:p.duty||'',team:m.practice?'red':p.team==='red'?'blue':'red',progress:s.progress});
    }
    const mapChoice=m.mapChoice||m.mapId||'palace';
    const next=createGame({...(m.workshop?{workshop:m.workshop}:{}),mapChoice,mapId:pickMap(mapChoice),mapVersion:1,id:randomUUID(),mode:'bed',size:m.size,variant:m.variant,practice:m.practice,difficulty:m.difficulty,
      seed:Math.floor(Math.random()*2147483647)},people);
    replaceMatch(next);
  }

  // This switches a single authenticated seat, never an entire party. The
  // fresh match gets the saved campaign record, not the preceding arena state.
  function changeDrill(c,p,a){
    const s=m.journey;
    const toStory=a.op==='dojoReturn';
    if(!s||m.endless||m.secret||m.players.length!==1||
      !(toStory?m.dojo:!m.dojo&&s.phase==='failed'&&validDojo(s.stage,a.move))){
      return send(c,'notice',{message:'请从单人失败页或已解锁的选关页开始练习'});
    }
    const saved=canRestart(c)&&db.seat(key,c.grant.user.owner);
    if(!saved||saved.id!==p.id||!saved.restore||!m.origin?.[p.id]){
      return send(c,'notice',{message:'席位已变化，请回大厅重新进入'});
    }
    const player={id:p.id,name:p.name,team:p.team,role:p.role,progress:saved.progress,growth:db.growth?.(key,p.id),honor:db.honor?.(key,p.id)};
    const next=createGame({mode:'journey',size:1,id:randomUUID(),difficulty:m.difficulty,chapter:s.stage,
      ...(!toStory?{dojo:a.move}:{}),seed:Math.floor(Math.random()*2147483647)},[player]);
    replaceMatch(next);
  }
  function replaceMatch(next){
    next.origin=m.origin;
    db.save(key,next,{enter:true,replace:m.id});
    m=next;checkpoint=JSON.stringify(m);last=now();lastCheckpoint=0;
    inputs.clear();views.clear();unsynced.clear();
    for(const c of clients.values()){
      c.arcActionAt=0;c.arcSynced=false;c.arcJoin=last;unsynced.set(c.arcId,last+4000);
    }
    publish(true);
  }

  function playing(c,a){
    const p=findSeat(m,c.arcId);
    if(!p||clients.get(p.id)!==c||a.game!==m.id||broken)return;
    if(a.op==='sync'){
      if(!c.arcSynced&&!terminal(m)&&participants(m).includes(p)){
        const ts=now();
        // A join packet can run before the interval callback at the exact
        // deadline. Expiry wins the tie, and only a timely sync starts resume.
        if(recovery&&ts>=recovery){
          end({abort:true,reason:'重启后未到齐，安全返回'});return;
        }
        if(!recovery){
          chargeAbsence(p,ts);
          if(!p.remaining){expire();return;}
        }
        if(m.paused&&participants(m).every(q=>q===p||clients.get(q.id)?.arcSynced))last=ts;
      }
      c.arcSynced=true;p.online=true;unsynced.delete(p.id);
      if(m.journey)leader(m);
      state(c,true);return;
    }
    if(terminal(m)){
      if(((a.op==='again'&&m.rematch)||(a.op==='retryPractice'&&m.canRetryPractice))&&
        c.arcSynced&&now()<m.returnAt){
        if(!m.votes.includes(p.id))m.votes.push(p.id);
        if(m.players.every(q=>q.bot||m.votes.includes(q.id)))rematch();
        else publish();
      }else if(a.op==='exit'){
        if(clients.size===1)return leaveAll();
        m.canRetryPractice=m.rematch=false;p.returned=true;p.online=false;
        if(save()){release(c);publish();}
      }
      return;
    }
    if(a.op==='exit'){
      if(m.series){
        p.left=true;p.online=false;
        end(resignSeries(p));
        if(!broken)release(c);
        return;
      }
      if(m.stage==='countdown'){
        end({abort:true,reason:'战前取消'});
        if(!broken)leaveAll();
        return;
      }
      if(m.mode==='bed'&&(p.out||p.eliminated)){
        p.returned=true;p.online=false;
        if(m.practice&&!m.players.some(q=>!q.bot&&!q.left&&!q.returned)){
          end({abort:true,reason:'练习结束'});
          if(!broken)leaveAll();
        }else if(save())release(c);
        return;
      }
      const result=verdict(m,p);
      if(result)end(result);else save();
      if(!broken)release(c);
      return;
    }
    if(m.series&&m.stage==='interval'&&a.op==='seriesReady'&&c.arcSynced){
      if(!readySeries(m,p.id))return;
      if(m.series.ready.length===m.players.length)startNextRound();
      else if(save())publish(true);
      return;
    }
    if(m.paused||m.stage!=='play'||!c.arcSynced)return;
    if(a.op==='dojo'||a.op==='dojoReturn')return changeDrill(c,p,a);
    if(!m.endless&&!m.dojo&&m.journey&&a.op==='finish'&&m.leader===p.id&&['cleared','failed'].includes(m.journey.phase)){
      if(m.journey.wander?.until||m.journey.mirror?.state==='voting')return send(c,'notice',{message:'请先完成选择或等待投票结束'});
      if(participants(m).some(q=>!q.online))return send(c,'notice',{message:'请等待队友重连或保位结束'});
      const winners=m.secret?m.journey.victors:m.players.filter(q=>q.earnedStage&&!q.left).map(q=>q.id);
      end({reason:m.journey.reason,winners});return;
    }
    if(a.op==='input'){
      if(m.endless?.boonUntil||['cleared','failed'].includes(m.journey?.phase))return;
      const u=readInput(a),prior=inputs.get(p.id);
      u.jump ||= !!prior?.jump;
      u.tap=!!(prior?.tap||u.attack&&!u.bow&&!prior?.attack);
      u.validUntil=m.time+300;inputs.set(p.id,u);
      return;
    }
    if(a.op!=='action'||!Number.isSafeInteger(a.seq))return;
    if(a.seq>p.seq+64||a.seq<=0)return send(c,'notice',{message:'操作序号已失效'});
    if(a.action!=='cancel'&&now()-(c.arcActionAt||0)<65&&p.seq<a.seq){
      send(c,'ack',{seq:a.seq,ok:false,message:'操作太快，请稍后再试'});return;
    }
    c.arcActionAt=now();
    const attempt=m.journey?.attempt, phase=m.journey?.phase;
    const answer=action(m,p,{...a,type:a.action});
    if(phase!==m.journey?.phase)inputs.clear();
    if(attempt!==m.journey?.attempt){inputs.clear();m.reports=[];}
    if(save()){state(c);send(c,'ack',{seq:a.seq,...answer});}
  }
  function attach(c){
    const p=findSeat(m,c.arcId);
    if(!p||!c.joined||c.removed||c.arcReturning)return false;
    const old=clients.get(p.id);
    if(old&&old!==c){
      p.buildEpoch=(p.buildEpoch||0)+1;
      if(m.mode==='bed'){invalidateOrders(m);interruptCache(m,p);}
      inputs.delete(p.id);views.delete(p.id);
      old.arcReturning=true;old.socket.end();
    }
    p.online=!m.journey;
    moveIn(c);
    if(broken)send(c,'hold',{message:'等待存档恢复'});
    else state(c,true);
    return true;
  }
  function remove(c){
    if(clients.get(c.arcId)!==c)return;
    clients.delete(c.arcId);inputs.delete(c.arcId);views.delete(c.arcId);
    const p=findSeat(m,c.arcId);
    if(!p)return;
    unsynced.set(p.id,Math.min(unsynced.get(p.id)??Infinity,now()));
    disconnectGame(m,p);
    if(!terminal(m)){
      if(m.series&&m.stage==='interval')m.series.ready=m.series.ready.filter(id=>id!==p.id);
      if(m.series||m.endless||m.secret||m.mode==='bed'&&!p.out&&!p.eliminated){
        m.paused=true;inputs.clear();m.resume=3000;
      }
      if(!broken)save();
    }else {m.canRetryPractice=m.rematch=false;m.votes=[];}
    publish();
  }
  function chargeAbsence(p,ts){
    const since=unsynced.get(p.id)??ts;
    if(ts<=since)return;
    p.remaining=Math.max(0,p.remaining-(ts-since));
    unsynced.set(p.id,ts);
  }
  function expire(){
    const pending=participants(m);
    const missing=pending.filter(p=>!p.online||!clients.get(p.id)?.arcSynced);
    const expired=missing.filter(p=>!p.remaining);
    if(!expired.length)return false;
    if(missing.length===pending.length&&(!m.journey||expired.length===pending.length)){
      end({abort:true,reason:'全员离线，比赛中止'});return true;
    }
    if(m.series){
      if(new Set(expired.map(p=>p.team)).size>1)end({abort:true,reason:'双方断线超时，系列赛中止'});
      else end(resignSeries(expired[0],true));
      return true;
    }
    for(const p of expired){
      const answer=verdict(m,p), c=clients.get(p.id);
      if(answer)end(answer);else save();
      if(c&&!broken)release(c);
      if(broken||answer)break;
    }
    return true;
  }
  function tick(){
    const ts=now();
    if(broken){
      if(ts>=retryAt){
        for(const p of m.players)p.online=!!p.bot||(m.journey?!!clients.get(p.id)?.arcSynced:clients.has(p.id));
        if(save()){
          last=ts;broken=false;publish(true);
        }
      }
      return;
    }
    if(terminal(m)){
      if(ts>=m.returnAt||!clients.size)leaveAll();
      else if(Math.floor(ts/500)!==Math.floor(last/500))publish();
      last=ts;return;
    }
    const pending=participants(m);
    const missing=pending.filter(p=>!p.online||!clients.get(p.id)?.arcSynced);
    const elapsed=Math.max(0,ts-last);
    if(recovery){
      if(ts>=recovery&&missing.length){end({abort:true,reason:'重启后未到齐，安全返回'});return;}
      if(!missing.length){recovery=0;m.resume=3000;}
      else {if(Math.floor(ts/500)!==Math.floor(last/500))publish();last=ts;return;}
    }
    // A solo drill is playable immediately. Wait for the first snapshot
    // acknowledgement without treating normal latency as a disconnection.
    // Once the initial grace expires, the usual timeout and resume apply.
    if(m.dojo&&!m.paused&&!m.time&&missing.length===1&&unsynced.get(missing[0].id)>ts){
      last=ts;return;
    }
    for(const p of missing){
      chargeAbsence(p,ts);
      if(m.journey&&p.online&&unsynced.get(p.id)<=ts)p.online=false;
    }
    if(m.journey)leader(m);
    if(missing.length&&expire()){last=ts;return;}
    if(missing.length&&(m.endless||m.secret||m.mode==='bed'||missing.length===pending.length)){
      m.paused=true;m.resume=3000;inputs.clear();
      if(Math.floor(ts/500)!==Math.floor(last/500)&&save())publish();
      last=ts;return;
    }
    if(m.paused){
      m.resume=Math.max(0,(m.resume??3000)-elapsed);
      last=ts;
      if(!m.resume)m.paused=false;
      if(!m.resume||Math.floor(ts/100)!==Math.floor((ts-elapsed)/100))publish();
      return;
    }
    if(m.stage==='interval'&&m.series){
      const before=m.series.wait;
      m.series.wait=Math.max(0,before-elapsed);last=ts;
      if(!m.series.wait||m.series.ready.length===m.players.length)startNextRound();
      else if(Math.ceil(before/1000)!==Math.ceil(m.series.wait/1000)&&save())publish();
      return;
    }
    if(m.journey&&['failed','cleared'].includes(m.journey.phase)){
      const pick=m.endless?.pickUntil,boon=m.endless?.boonUntil;
      if(pick||boon){
        m.journey.now=m.time+=elapsed;
        if(pick)expirePicks(m,m.time);
        if(boon)expireBoons(m,m.time);
      }
      const event=(!m.secret&&tickEvents(m,elapsed))||(pick&&!m.endless.pickUntil)||(boon&&!m.endless.boonUntil);
      if(event||Math.floor(ts/500)!==Math.floor(last/500)){
        if((event||missing.length||m.time-lastCheckpoint>=1000)&&!save())return;
        publish();
      }
      last=ts;return;
    }
    if(elapsed<50)return;
    // Do not fast-forward a whole suspension as gameplay.
    const steps=Math.min(5,Math.floor(elapsed/50));
    last=ts-elapsed%50;
    const before=changed(m);
    for(let n=0;n<steps;n++){
      if(m.countdown>0){
        m.countdown-=50;
        if(!m.countdown){
          m.stage='play';
          if(m.mode==='bed')m.seasonStartedAt=ts;
        }
        continue;
      }
      const answer=advance(m,inputs);
      if(answer){
        const result=m.series?finishRound(m,answer):answer;
        if(result)end(result);
        else{
          inputs.clear();clearTactics(m);
          if(save())publish(true);
        }
        return;
      }
      const s=m.journey;
      if(s&&['cleared','failed'].includes(s.phase)){
        const winners=m.secret?s.victors:m.players.filter(p=>p.earnedStage&&!p.left).map(p=>p.id);
        inputs.clear();
        if(!m.endless&&!m.dojo&&!m.reports?.length)m.reports=results(m,{reason:s.reason,winners});
        if(save())publish(true);
        return;
      }
    }
    if((before!==changed(m)||m.time-lastCheckpoint>=1000)&&!save())return;
    if(Math.floor((m.time-m.countdown)/100)!==Math.floor((m.time-m.countdown-steps*50)/100))publish();
  }
  return {
    get match(){return m;},
    inside:id=>!!findSeat(m,id),
    enter(peers){for(const c of peers.values())moveIn(c,true);publish(true);},
    attach,remove,hold,
    handle(c,a){try{playing(c,a);}catch(e){fault(e);}},
    tick(){try{tick();}catch(e){fault(e);}},
    owns:c=>clients.get(c.arcId)===c,
    handover:c=>!broken&&clients.get(c.arcId)===c&&save(),
    flush(){if(!broken)save();}
  };
}
