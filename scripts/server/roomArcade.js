import {randomUUID} from 'node:crypto';
import {ArcadeStore, results} from './arcadeStore.js';
import {action,advance,createGame,disconnectGame,ownData,participants,readInput,verdict} from './arcadeGame.js';
import {ROLES} from '../roles.js';

const modes={bed:[2,4],siege:[1,8],island:[1,8],race:[1,8],journey:[1,4],floors:[2,8]};
const terminal=m=>m?.stage==='result';
const findSeat=(m,id)=>m?.players.find(p=>p.id===id);
const describe=p=>({id:p.arcId,name:p.displayName||p.name,role:p.grant?.user.role||'steve'});
const duel=m=>m.mode==='bed'||m.mode==='floors';
const counted=m=>m.players.filter(p=>!p.left);
const keys=(obj,names)=>Object.fromEntries(names.map(k=>[k,obj[k]]));
function publicSeat(p){
  return keys(p,['id','team','name','role','x','y','z','yaw','pitch','hp','reviveAt','out','left','online','remaining','respawnAt','eliminated','shieldUntil','swing','downUntil','relic','armor','crouch','protectedUntil','channel']);
}

export function visibleGame(m,me){
  // No account/profile data, stored receipts, island bags or enemy loadouts.
  const v=keys(m,['id','mode','size','variant','course','time','countdown','stage','resume','result','returnAt','rematch','votes','shots','defense','journey','race']);
  // Scenery is diffed separately from moving enemies and private AI state.
  if(m.defense){
    const s=m.defense;
    v.defense=keys(s,['phase','until','entry','preview','wave','completed','core','warnings']);
    v.foes=s.enemies.map(e=>keys(e,['x','y','z','hp','kind']));
    v.forts=s.walls.map(w=>keys(w,['x','z','hp']));
    v.pads=s.pads.map(({x,z,tower:t})=>({x,z,tower:t&&{damage:t.damage}}));
    v.slots=s.slots.map(({x,z,trap:t})=>({x,z,trap:t&&{kind:t.kind,uses:t.uses}}));
  }
  v.paused=m.paused;
  v.me=ownData(m,me);
  const spectator=me.out||me.eliminated;
  v.players=m.players.filter(q=>q.id===me.id||m.mode==='bed'&&q.team===me.team||
    !(q.veilUntil>m.time)&&!(spectator&&m.mode==='bed')).map(publicSeat);
  if(m.mode==='bed'){
    v.teams=Object.fromEntries(Object.entries(m.teams).map(([k,t])=>[k,{bed:t.bed,upgrades:k===me.team?t.upgrades:{}}]));
    v.mines=m.mines.map(site=>keys(site,['kind','x','z','count','nextAt','id']));
    v.blocks=m.blocks;
    v.tracks=m.players.filter(q=>q.veilUntil>m.time&&q.movedAt>m.time-500).map(q=>({x:Math.round(q.x),y:q.y,z:Math.round(q.z)}));
    v.threat=m.players.some(q=>q.team!==me.team&&q.dig);
  }
  if(m.mode==='island')v.island=keys(m.island,['growth','blocks','progress','chest','owner','charge','age','recoveredAt']);
  if(m.mode==='floors')v.floors={cracks:m.floors.cracks};
  if(m.news&&(!m.news.team||m.news.team===me.team)&&m.news.at>=m.time-2400)v.news=m.news.text;
  if(m.result)v.report=m.reports.find(r=>r.player===me.id);
  return v;
}

function changed(m){
  return JSON.stringify([m.stage,m.result,m.shots.length,m.teams,m.blocks,m.defense?.wave,m.defense?.phase,m.defense?.core?.hp,
    m.journey?.phase,m.journey?.stage,m.island?.progress,m.island?.blocks,m.floors?.cracks,
    m.players.map(p=>[p.hp,p.bag,p.respawnAt,p.out,p.eliminated,p.race?.flag,p.race?.finish,p.coins,p.kills,p.jumps])]);
}

// One runtime per world room. Input identity always comes from the current
// authenticated connection, never from a player id inside the command.
export function openArcade({room,saveDir,sendJson,saveRoom,detach,allow,now=Date.now,storage,manual=false}){
  const db=storage||new ArcadeStore(saveDir), key=room.key;
  let m=db.load(key), lobby=null, last=now(), retryAt=0, lastCheckpoint=0, recovery=0, broken=false;
  const clients=new Map(),inputs=new Map(),views=new Map();
  const send=(client,what,data={})=>sendJson(client.socket,{type:'arcade',what,...data});
  const response=(c,message)=>send(c,'notice',{message});
  const online=()=>[...room.players.values()].filter(c=>c.arcId&&c.joined);
  const locate=id=>online().find(c=>c.arcId===id);
  const seat=c=>db.seat(key,c.grant.user.owner);
  const inside=id=>findSeat(m,id)&&!findSeat(m,id).left&&!findSeat(m,id).returned;
  if(m){
    if(m.mode==='island'||terminal(m)){
      db.save(key,null);m=null;
    }else{
      for(const p of counted(m)){
        p.online=false;p.dig=p.mining=p.charge=p.channel=p.rescue=null;
        if(m.mode==='race')disconnectGame(m,p);
      }
      m.paused=m.mode!=='race';
      if(m.paused)recovery=now()+45000;
    }
  }
  let checkpoint=m?JSON.stringify(m):null;
  function broadcastLobby(only){
    for(const c of online()){
      if(only&&only!==c||!c.lobbyWatch&&!findSeat(lobby,c.arcId))continue;
      const players=online().filter(q=>q!==c&&allow(q)).map(describe);
      const invite=findSeat(lobby,c.arcId);
      const data={id:c.arcId,players,progress:seat(c).progress,island:db.island(c.arcId)?.progress,roomBusy:!!m||!!lobby&&!invite,
        table:invite?{...lobby,deadline:Math.max(0,lobby.until-now())}:null};
      send(c,'lobby',data);
    }
  }
  function cancel(message){
    for(const p of lobby?.players||[]){
      const c=locate(p.id);
      if(c){c.arcLock=null;send(c,'cancel',{message});}
    }
    lobby=null;broadcastLobby();
  }
  function freezeError(e){
    if(!broken)console.error('[arcade] 无法保存对局',e.code||e.name);
    broken=true;retryAt=now()+1500;
    m=checkpoint?JSON.parse(checkpoint):null;
    inputs.clear();views.clear();
    for(const c of clients.values())send(c,'hold',{message:'保存未完成，比赛已暂停。正在重试…'});
  }
  function save(flags){
    try{
      db.save(key,m,flags);
      checkpoint=m?JSON.stringify(m):null;
      lastCheckpoint=m?.time||0;
      return true;
    }catch(e){freezeError(e);return false;}
  }
  function state(c,full=false){
    const p=findSeat(m,c.arcId);
    if(!p||p.left||broken||c.socket.writableLength>256000)return;
    const v=visibleGame(m,p);
    if(terminal(m))v.wait=Math.max(0,m.returnAt-now());
    if(recovery)v.recovery=Math.max(0,recovery-now());
    const prev=views.get(c.arcId)||{};
    const next={},data={};
    for(const k in v) {
      if(v[k]===undefined)continue;
      next[k]=JSON.stringify(v[k]);
      if(full||prev[k]!==next[k])data[k]=v[k];
    }
    const removed=Object.keys(prev).filter(k=>!Object.hasOwn(next,k));
    views.set(c.arcId,next);
    send(c,'state',{full:full||!prev.id,data,removed});
  }
  function publish(all=false){for(const c of clients.values())state(c,all);}
  function moveIn(c){
    c.arcLock=null;c.arcJoin=now();c.arcSynced=false;c.inGame=true;c.lobbyWatch=false;
    clients.set(c.arcId,c);
    detach(c);
  }
  function release(c){
    const id=c.arcId;
    views.delete(id);inputs.delete(id);
    clients.delete(id);
    c.arcReturning=true;
    send(c,'return');
    // A fresh authenticated join obtains a new save session and current terrain.
    c.socket.end();
  }
  function leaveAll(){
    m=null;
    if(!save())return;
    for(const c of [...clients.values()])release(c);
    inputs.clear();views.clear();broadcastLobby();
  }
  function end(result){
    if(!m||terminal(m))return;
    if(result.aborted)result.abort=true;
    if(m.mode==='bed'&&!result.winner&&!result.abort)result.draw=true;
    m.result=result;m.reports=results(m,result);m.stage='result';
    m.paused=false;m.votes=[];recovery=0;
    m.rematch=m.mode==='bed'&&!m.players.some(p=>p.left||!p.online)&&!result.abort;
    m.returnAt=now()+(m.mode==='island'?500:15000);
    if(save({finish:true}))publish(true);
  }
  function launch(table,again=false){
    const people=table.players.map(q=>{
      const c=again?clients.get(q.id):locate(q.id);
      if(!c||!again&&(!allow(c)||!c.arcLock||!room.profiles.has(c.saveSession.profileKey)))throw Error('状态已更改');
      const recovery=seat(c);
      const person={...describe(c),team:again?(q.team==='red'?'blue':'red'):q.team,
        role:q.role,bestSplits:recovery.progress?.best?.[table.course]?.splits,progress:recovery.progress,relic:q.relic};
      return person;
    });
    const options={...keys(table,['mode','size','variant','course','chapter']),id:randomUUID(),seed:Math.floor(Math.random()*2147483647)};
    const saved=table.mode==='island'?db.island(people[0].id):null;
    const game=createGame(options,people,saved);
    if(!again&&saveRoom(room)===null)throw Error('原档保存失败');
    game.origin=again?m.origin:Object.fromEntries(people.map(p=>{
      const c=locate(p.id), file=room.profiles.get(c.saveSession.profileKey);
      return [p.id,{savedAt:file?.updatedAt,position:file?.position}];
    }));
    db.save(key,game,{enter:true});
    checkpoint=JSON.stringify(game);m=game;last=now();lastCheckpoint=0;inputs.clear();views.clear();
    lobby=null;
    if(!again)for(const p of people)moveIn(locate(p.id));
    broadcastLobby();publish(true);
  }
  function create(c,a){
    if(m||lobby)return response(c,'本房已有一场活动');
    if(!Object.hasOwn(modes,a.mode)||!Array.isArray(a.others)||a.others.length>7||
       a.mode==='bed'&&![1,2].includes(a.size))return response(c,'人数或模式不符合规则');
    const ids=[c.arcId,...a.others], [lo,hi]=modes[a.mode];
    if(new Set(ids).size!==ids.length||ids.length<lo||ids.length>hi||
      a.mode==='bed'&&ids.length!==2*a.size||!ids.every(id=>locate(id)&&allow(locate(id))))return response(c,'人数不符或好友正在忙，请重新选择');
    const picks=ids.map(id=>describe(locate(id)));
    const size=a.mode==='bed'?ids.length/2:1;
    const variant=a.mode==='bed'&&a.variant==='magic'?'magic':'classic';
    lobby={id:randomUUID(),mode:a.mode,island:a.mode==='island'?db.island(c.arcId)?.progress:null,size,variant,course:[0,1,2].includes(a.course)?a.course:0,
      chapter:Number.isInteger(a.chapter)&&a.chapter>0&&a.chapter<=7?a.chapter:0,
      phase:ids.length===1?'ready':'invite',until:now()+(ids.length===1?30000:15000),
      players:picks.map((q,i)=>({...q,hp:locate(q.id).hp,team:a.mode==='bed'&&i%2?'blue':'red',accepted:i===0,ready:false}))};
    broadcastLobby();
  }
  function waiting(c,a){
    if(a.op==='lobby'){c.lobbyWatch=true;broadcastLobby(c);return;}
    if(a.op==='hide'){c.lobbyWatch=false;return;}
    if(a.op==='history')return send(c,'history',db.stats(key,c.arcId));
    if(a.op==='create')return create(c,a);
    const p=findSeat(lobby,c.arcId);
    if(!p||lobby.id!==a.game)return response(c,'邀请已失效');
    if(a.op==='cancel'||now()>=lobby.until)return cancel('邀约已取消或过期');
    if(!allow(c))return cancel('当前状态不能参赛');
    if(lobby.phase==='saving')return;
    if(a.op==='accept'&&lobby.phase==='invite'){
      p.accepted=true;
      if(lobby.players.every(q=>q.accepted)){lobby.phase='ready';lobby.until=now()+30000;}
    }else if(a.op==='swap'&&lobby.mode==='bed'&&lobby.size===2){
      const peer=findSeat(lobby,a.target);
      if(peer&&peer.team!==p.team){
        [p.team,peer.team]=[peer.team,p.team];
        for(const q of lobby.players)q.ready=false;
      }
    }else if(a.op==='role'&&(lobby.variant==='magic'||lobby.mode==='journey')&&ROLES.some(r=>r.id===a.role)){
      p.role=a.role;
      for(const q of lobby.players)q.ready=false;
    }else if(a.op==='ready'&&lobby.phase==='ready'){
      p.ready=!p.ready;
      if(lobby.players.every(q=>q.ready)){
        lobby.phase='saving';lobby.until=now()+8000;
        for(const q of lobby.players){
          const peer=locate(q.id);
          if(!peer||!allow(peer))return cancel('好友状态已改变');
          q.hp=peer.hp;send(peer,'save',{game:lobby.id});
        }
      }
    }
    broadcastLobby();
  }
  function saved(c,id,success){
    if(!lobby||lobby.id!==id||lobby.phase!=='saving'||!findSeat(lobby,c.arcId))return;
    if(!success||!allow(c))return cancel('原世界保存失败，未开始比赛');
    c.arcLock=id;
    if(lobby.players.every(p=>locate(p.id)?.arcLock===id)){
      try{launch(lobby);}catch(e){console.error('[arcade entry]',e.message);cancel('入场失败，原世界已保留');}
    }
  }

  function playing(c,a){
    const p=findSeat(m,c.arcId);
    if(!p||p.left||clients.get(p.id)!==c||a.game!==m.id||broken)return;
    if(a.op==='sync'){c.arcSynced=true;state(c,true);return;}
    if(terminal(m)){
      if(a.op==='again'&&m.rematch&&now()<m.returnAt){
        if(!m.votes.includes(p.id))m.votes.push(p.id);
        if(m.votes.length===m.players.length)launch(m,true);
        else publish();
      }else if(a.op==='exit')leaveAll();
      return;
    }
    if(a.op==='exit'){
      if(m.stage==='countdown'){end({abort:true,reason:'战前取消'});leaveAll();return;}
      if((duel(m)&&(p.out||p.eliminated))||p.race?.done){
        p.returned=true;p.online=false;
        if(save())release(c);
        return;
      }
      const result=verdict(m,p);
      if(result)end(result);else save();
      if(!broken)release(c);
      return;
    }
    if(m.paused||m.stage!=='play'||!c.arcSynced)return;
    if(a.op==='input'){
      const u=readInput(a),prior=inputs.get(p.id);
      u.jump ||= !!prior?.jump;
      u.tap=!!(prior?.tap||u.attack&&!u.bow&&!prior?.attack);
      u.validUntil=m.time+300;inputs.set(p.id,u);
      return;
    }
    if(a.op!=='action'||!Number.isSafeInteger(a.seq))return;
    if(a.seq>p.seq+64||a.seq<=0)return response(c,'操作序号已失效');
    if(a.action!=='cancel'&&now()-(c.arcActionAt||0)<65&&p.seq<a.seq){
      send(c,'ack',{seq:a.seq,ok:false,message:'操作太快，请稍后再试'});return;
    }
    c.arcActionAt=now();
    const answer=action(m,p,{...a,type:a.action});
    if(save()){state(c);send(c,'ack',{seq:a.seq,...answer});}
  }
  function handle(c,a){
    if(c.arcReturning||!c.arcId||!c.joined)return;
    const bucket=Math.floor(now()/1000);
    if(c.arcBucket!==bucket){c.arcBucket=bucket;c.arcPackets=0;}
    if(++c.arcPackets>70)return;
    try{
      if(c.inGame)playing(c,a);
      else waiting(c,a);
    }catch(e){
      if(c.inGame)freezeError(e);
      else{response(c,'比赛数据暂时不可用');cancel('操作失败，已保留原世界');}
    }
  }
  function attach(c){
    if(!inside(c.arcId))return false;
    const p=findSeat(m,c.arcId);
    const old=clients.get(p.id);
    if(old&&old!==c){
      if(m.mode==='race')disconnectGame(m,p);
      inputs.delete(p.id);
      old.arcReturning=true;old.socket.end();
    }
    p.online=true;
    moveIn(c);
    if(broken)send(c,'hold',{message:'等待存档恢复'});
    else state(c,true);
    return true;
  }
  function remove(c){
    if(findSeat(lobby,c.arcId))cancel('有玩家离线，邀约已取消');
    if(clients.get(c.arcId)!==c)return;
    clients.delete(c.arcId);inputs.delete(c.arcId);views.delete(c.arcId);
    const p=findSeat(m,c.arcId);
    if(p&&!p.left){
      disconnectGame(m,p);
      if(!terminal(m)){
        if(m.stage==='countdown'){end({reason:'开战前断线',abort:true});return;}
        if(!p.out&&!p.eliminated&&(duel(m)||m.mode==='island'&&m.players[0]===p)){
          m.paused=true;inputs.clear();m.resume=3000;
        }
        if(!broken)save();
      }else m.rematch=false;
      publish();
    }
  }
  function tick(){
    const ts=now();
    if(lobby&&(ts>=lobby.until||lobby.players.some(p=>{
      const peer=locate(p.id);return !peer||!allow(peer)||peer.hp<p.hp;
    })))cancel('邀请到期或入场条件已改变');
    if(!m){last=ts;return;}
    if(broken){
      if(ts>=retryAt){
        for(const p of counted(m))p.online=clients.has(p.id);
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
    for(const p of missing){
      if(p.online&&ts-(clients.get(p.id)?.arcJoin||0)<4000)continue;
      p.remaining=Math.max(0,p.remaining-elapsed);
      if(!p.remaining){
        if(missing.length===pending.length&&m.mode!=='island'&&m.mode!=='race'){
          end({abort:true,reason:'全员离线，比赛中止'});return;
        }
        const answer=verdict(m,p), c=clients.get(p.id);
        if(answer)end(answer);else save();
        if(c&&!broken)release(c);
        return;
      }
    }
    const freeze=missing.length&&(duel(m)||m.mode==='island'&&missing.includes(m.players[0])||
      missing.length===pending.length&&m.mode!=='race');
    if(freeze){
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
    if(elapsed<50)return;
    // Do not fast-forward a whole suspension as gameplay.
    const steps=Math.min(5,Math.floor(elapsed/50));
    last=ts-elapsed%50;
    const before=changed(m);
    for(let n=0;n<steps;n++){
      if(m.countdown>0){
        m.countdown-=50;
        if(!m.countdown)m.stage='play';
        continue;
      }
      const answer=advance(m,inputs);
      if(answer){end(answer);return;}
    }
    if((before!==changed(m)||m.time-lastCheckpoint>=1000)&&!save())return;
    if(m.time%100===0||steps>1)publish();
  }
  const interval=manual?null:setInterval(()=>{
    try{tick();}catch(e){freezeError(e);}
  },50);
  interval?.unref();
  return {
    handle,saved,remove,tick,attach,
    get active(){return !!(lobby||m||clients.size);},
    get match(){return m;},
    owns:c=>clients.get(c.arcId)===c,
    blocks:owner=>db.seat(key,owner).restore,
    handover:c=>!broken&&clients.get(c.arcId)===c&&save(),
    identify(c){
      const s=seat(c);
      c.arcId=s.id;c.arcJoin=now();c.arcSynced=false;
      return {resume:inside(s.id),restore:s.restore};
    },
    restored(c){db.restored(c.arcId);},
    flush(){if(m&&!broken)save();},
    close(){clearInterval(interval);db.close();}
  };
}
