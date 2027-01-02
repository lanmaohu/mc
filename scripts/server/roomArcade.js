import {checkCards} from '../sky/workshopCards.js';
import {checkRules} from '../sky/workshopRules.js';
import {changeWork,listWorks,loadWork,publicWorkshop} from './workshopStore.js';
import {canUseWorkshopAI,createWorkshopModel,guestWorkshopMessage} from './workshopModel.js';
import {hallAccess} from '../arcade/secret.js';
import { validDojo } from '../arcade/dojo.js';
import { MAP_IDS, pickMap } from '../sky/maps.js';
import { DUTIES } from '../sky/defense.js';
import {progress,commonStage} from '../arcade/campaign.js';
import {randomUUID} from 'node:crypto';
import {ArcadeStore} from './arcadeStore.js';
import {createGame} from './arcadeGame.js';
import {openSession} from './arcadeSession.js';
import {ROLES} from '../roles.js';

export {visibleGame} from './arcadeSession.js';

const supported=mode=>mode==='bed'||mode==='journey';
const describe=c=>({id:c.arcId,name:c.displayName||c.name,role:c.grant?.user.role||'steve'});
// Extended SQLite codes retain the primary error in their low byte.
// Local trigger/constraint failures must not interrupt an unrelated match.
const unavailable=e=>e.global===true||e.code==='ERR_INVALID_STATE'||[8,10,11,13,14,26].includes(e.errcode&255);

// One coordinator per world. Invitations hold the actual authenticated clients,
// never just the account or the socket id supplied by another device.
export function openArcade({room,saveDir,sendJson,saveRoom,detach,allow,now=Date.now,storage,manual=false,
  paused=()=>false, stillAuthorized=()=>true}){
  const wallTime = room.privateWorld ? Date.now : now;
  const db=storage||new ArcadeStore(saveDir,wallTime), key=room.key;
  const tables=new Map(), invited=new Map(), matches=new Set();
  const send=(c,what,data={})=>sendJson(c.socket,{type:'arcade',what,...data});
  const response=(c,message)=>send(c,'notice',{message});
  const seat=c=>db.seat(key,c.grant.user.owner);
  const present=c=>c?.arcId&&c.joined&&!c.removed&&!c.arcReturning&&!c.inGame&&room.players.get(c.id)===c;
  const online=()=>[...room.players.values()].filter(present);
  const sessionFor=id=>{
    for(const session of matches)if(session.inside(id))return session;
  };
  const floorFor=(id,record,strategy=false)=>db.unlockedFloor?.(key,id,record,strategy)??0;
  const available=c=>present(c)&&!invited.has(c.arcId)&&!sessionFor(c.arcId)&&allow(c);
  const erase=id=>db.remove?db.remove(key,id):db.save(key,null);
  function storageIssue(e){
    if(unavailable(e))for(const session of matches)session.hold(e);
  }
  function register(game,recovering=false){
    const session=openSession({game,recovering,db,key,now,send,detach,erase,storageIssue,
      canRestart:c=>c.inGame&&!!c.saveSession&&room.profiles.has(c.saveSession.profileKey),
      closed(){
        matches.delete(session);
        broadcastLobby();
      }
    });
    matches.add(session);
    return session;
  }
  const loaded=db.loadAll?db.loadAll(key):[db.load(key)].filter(Boolean);
  for(const m of loaded){
    if(!supported(m.mode)||m.stage==='result')erase(m.id);
    else register(m,true);
  }

  function broadcastLobby(only){
    const world=online();
    const free=world.filter(available);
    const activeGames=[...matches].filter(s=>s.match.stage!=='result').length;
    for(const c of world){
      const invitation=invited.get(c.arcId);
      const t=invitation?.peers.get(c.arcId)===c?invitation.table:null;
      if((only&&only!==c)||(!c.lobbyWatch&&!t))continue;
      try{
        const players=free.filter(q=>q!==c).map(q=>{
          const book=progress(seat(q).progress);
          return {...describe(q),...(q.workshopV1?{workshop:true}:{}),...(q.workshopV2?{workshopV2:true}:{}),hallOpen:hallAccess(book).ok,unlocks:{normal:book.unlocked,hard:book.hard.unlocked},endlessStart:floorFor(q.arcId,book),strategyStart:floorFor(q.arcId,book,true)};
        });
        // Only the owner of this connection can see its progress and results.
        const book=progress(seat(c).progress);
        const wins=db.wins?.(key,c.arcId)??db.stats?.(key,c.arcId).wins??0;
        send(c,'lobby',{id:c.arcId,players,progress:book,honor:db.honor?.(key,c.arcId),growth:db.growth?.(key,c.arcId),endlessStart:floorFor(c.arcId,book),strategyStart:floorFor(c.arcId,book,true),roomBusy:false,activeGames,wins,firstEasy:!db.introPlayed?.(c.arcId),
          table:t?{...t,...(t.workshop?{workshop:publicWorkshop(t.workshop,c.arcId)}:{}),deadline:Math.max(0,t.until-now())}:null});
      }catch(e){
        storageIssue(e);
        response(c,'比赛数据暂时不可用，请重试');
      }
    }
  }
  function freeTable(entry){
    tables.delete(entry.table.id);
    for(const [id,c] of entry.peers){
      if(invited.get(id)===entry)invited.delete(id);
      if(c.arcLock===entry.table.id)c.arcLock=null;
    }
  }
  function cancel(entry,message){
    freeTable(entry);
    for(const c of entry.peers.values())if(present(c))send(c,'cancel',{message});
    broadcastLobby();
  }
  function valid(entry){
    return now()<entry.table.until&&entry.table.players.every(q=>{
      const peer=entry.peers.get(q.id);
      return present(peer)&&(entry.table.workshop?.format!==2||peer.workshopV2)&&peer.arcId===q.id&&allow(peer)&&peer.hp>=q.hp&&invited.get(q.id)===entry;
    });
  }
  const model = db.db && createWorkshopModel(db.db,{now:wallTime});
  const pendingGeneration = new Map();
  function workshop(c,a){
    const user=c.grant?.user, owner=user?.account, {action,requestId}=a;
    // Original-world work keys are unchanged. Binding a guest keeps both
    // account and room, while visiting another world opens a separate library.
    const library=room.privateWorld ? JSON.stringify([key,owner]) : owner;
    if(!model || !owner || !c.workshopV1 || typeof requestId!=='string' ||
      !/^[a-zA-Z0-9_-]{8,64}$/.test(requestId) ||
      !['list','save','delete','suggest','play'].includes(action))
      return response(c,'请刷新到新版再使用工坊');
    const reply=data=>{
      if(!present(c)||c.grant?.user?.account!==owner)return;
      const quota=canUseWorkshopAI(c.grant.user) ? model.status(owner) : {enabled:false,remaining:0};
      send(c,'workshop',{action,requestId,...data,...quota});
    };
    const v2=c.workshopV2===true;
    if(!v2 && Object.hasOwn(a,'cards'))return reply({error:'请刷新到新版后再使用规则卡片。'});
    if(action==='suggest'){
      if(!canUseWorkshopAI(user))return reply({error:guestWorkshopMessage});
      if(v2 && !checkCards(a.cards))return reply({error:'请检查规则卡片。'});
      if(!available(c))return reply({error:'当前状态无法生成，请先回到大厅。'});
      const ongoing=pendingGeneration.get(c);
      const content=JSON.stringify([a.text,a.rules,a.cards]);
      if(ongoing){
        if(ongoing.requestId===requestId){
          if(ongoing.content!==content)reply({error:'同一请求不能更改内容，请重新生成。'});
          return;
        }
        return reply({error:'已有请求正在生成，请稍候。'});
      }
      const controller=new AbortController();
      pendingGeneration.set(c,{controller,requestId,content});
      const deliver = data => {
        if(controller.signal.aborted || !present(c))return;
        try { if(!stillAuthorized(c,a))return; } catch { return; }
        const current=c.grant.user;
        if(canUseWorkshopAI(current) && (!room.privateWorld || current.room===key))reply(data);
      };
      model.suggest({owner,user,requestId,text:a.text,rules:a.rules,cards:a.cards,signal:controller.signal})
        .then(deliver,()=>deliver({error:'服务暂不可用，请手动调整。'}))
        .finally(()=>pendingGeneration.delete(c));
      return;
    }
    if(action==='play'){
      if(!available(c))return response(c,'请先退出战斗、下蹲或其他活动，再重新开局。');
      if(process.env.WORKSHOP_OPEN==='0')return response(c,'暂时不能新建工坊对局');
      const solo=a.practice==='solo';
      if(['mode','variant','bestOf','mapChoice','mapId','difficulty','workshop','chapter','secret','dojo','endlessStart'].some(k=>Object.hasOwn(a,k)) ||
        (solo ? a.id!=null || a.size && a.size!==1 || a.others?.length : a.practice || a.rules!==undefined || a.cards!==undefined))
        return response(c,'仅支持神通单局，好友局请使用已保存的版本。');
      const work=solo?{name:'草稿试玩',version:0,rules:checkRules(a.rules),cards:v2?checkCards(a.cards):[]}:loadWork(db.db,library,a.id,a.version);
      if(!work?.rules || !work.cards)return response(c,'规则或作品版本无效，请重新检查。');
      const {cards,...base}=work;
      const snapshot={...base,...(cards.length?{format:2,cards}:{format:1}),creator:c.arcId,author:describe(c).name};
      return create(c,{mode:'bed',mapChoice:'palace',variant:'magic',
        ...(solo?{practice:'solo',size:1,difficulty:'normal',others:[]}:{size:a.size,others:a.others})},snapshot);
    }
    const result=action==='list'?{}:changeWork(db,library,a,v2);
    reply(result.error?result:{...result,works:listWorks(db.db,library,v2)});
  }
  function create(c,a,workshopSnapshot){
    if(!supported(a.mode))return response(c,'玩法已下线，请更新后再试');
    const practice=a.practice||'';
    const bestOf=a.bestOf??1;
    if(bestOf!==1&&(bestOf!==3||practice||a.mode!=='bed'))return response(c,'三局两胜仅限守床好友对战');
    if(practice&&(a.mode!=='bed'||!['solo','ally','duo'].includes(practice)||
      !['easy','normal','hard'].includes(a.difficulty)||a.size!==(practice==='solo'?1:2))){
      return response(c,'练习设置无效');
    }
    if(!Array.isArray(a.others)||a.others.length>3||
      (a.mode==='bed'&&(![1,2].includes(a.size)||a.others.length!==(practice?Number(practice==='duo'):2*a.size-1)))){
      return response(c,'人数或模式不符合规则');
    }
    const ids=[c.arcId,...a.others];
    const peers=new Map(online().map(q=>[q.arcId,q]));
    if(new Set(ids).size!==ids.length||peers.get(c.arcId)!==c||!ids.every(id=>available(peers.get(id)))){
      return response(c,'人数不符或好友正在忙，请重新选择');
    }
    if(workshopSnapshot&&ids.some(id=>!peers.get(id).workshopV1||workshopSnapshot.format===2&&!peers.get(id).workshopV2))return response(c,'请邀请已更新游戏的好友');
    const difficulty=a.difficulty??'normal';
    const start=a.endlessStart??0;
    const strategy=a.strategy===true;
    const secret=a.secret===true;
    if(a.secret!==undefined&&typeof a.secret!=='boolean'||secret&&(
      a.mode!=='journey'||difficulty!=='normal'||start||a.dojo!=null||strategy||
      a.chapter!=null&&a.chapter!==7&&a.chapter!==0
    ))return response(c,'请在普通取经地图选择听雷殿');
    if(secret&&ids.some(id=>!hallAccess(seat(peers.get(id)).progress).ok)){
      return response(c,'全员需通关普通雷音寺并累计至少 14 星，请在地图补星');
    }
    if((a.strategy!==undefined&&typeof a.strategy!=='boolean')||strategy&&!start)return response(c,'请在无尽挑战中选择奇策');
    if(![0,1,6,11].includes(start)||start&&(a.mode!=='journey'||difficulty!=='normal'||
      ids.some(id=>floorFor(id,seat(peers.get(id)).progress,strategy)<start)))return response(c,'全队需通关普通七关，并拥有相应无尽层数资格');
    let chapter=0;
    if(a.mode==='journey'){
      if(!['normal','hard'].includes(difficulty))return response(c,'难度无效');
      const unlocked=commonStage(ids.map(id=>({progress:seat(peers.get(id)).progress})),difficulty);
      chapter=secret?7:start?1:a.chapter===0||a.chapter===undefined?unlocked:a.chapter;
      if(!Number.isInteger(chapter)||chapter<1||chapter>unlocked)return response(c,'还有队员未解锁此关，请重新选关');
    }
    const dojo=a.dojo;
    if(dojo!==undefined&&(a.mode!=='journey'||start||ids.length!==1||
      !validDojo(chapter,dojo)))return response(c,'请单人选择已解锁关卡的对应招式');
    const bed={};
    if(a.mode==='bed'){
      if(bestOf===3)bed.bestOf=3;
      if(a.mapChoice!==undefined&&a.mapChoice!=='random'&&!MAP_IDS.includes(a.mapChoice))
        return response(c,'地图不可用，请重新选图');
      bed.intro=!!practice&&difficulty==='easy'&&ids.some(id=>!db.introPlayed?.(id));
      bed.mapChoice=bed.intro?'palace':a.mapChoice??'random';
      // Lock the map once for the entire invitation, even on a late acceptance.
      bed.mapId=pickMap(bed.mapChoice);
      bed.mapVersion=1;
    }
    const table={...bed,...(workshopSnapshot?{workshop:workshopSnapshot}:{}),id:randomUUID(),mode:a.mode,size:a.mode==='bed'?a.size:1,
      ...(practice?{practice,difficulty:a.difficulty}:{}),
      variant:a.mode==='bed'&&a.variant==='magic'?'magic':'classic',
      chapter,...(secret?{secret:true}:{}),...(dojo?{dojo}:{}),...(start?{endlessStart:start,...(strategy?{strategy:true}:{})}:{}),...(a.mode==='journey'?{difficulty}:{}),
      phase:ids.length===1?'ready':'invite',until:now()+(ids.length===1?30000:15000),
      players:ids.map((id,i)=>({...describe(peers.get(id)),hp:peers.get(id).hp,
        team:a.mode==='bed'&&!practice&&i%2?'blue':'red',accepted:i===0,ready:false}))};
    // Reserve the entire roster synchronously. No world actions are locked until
    // each participant has actually confirmed their main-world save.
    const entry={table,peers:new Map(ids.map(id=>[id,peers.get(id)]))};
    tables.set(table.id,entry);
    for(const id of ids)invited.set(id,entry);
    broadcastLobby();
  }
  function waiting(c,a){
    if(a.op==='workshop')return workshop(c,a);
    if(a.op==='create'&&Object.hasOwn(a,'workshop'))return response(c,'请通过工坊选择玩法');
    if(a.op==='lobby'){c.lobbyWatch=true;broadcastLobby(c);return;}
    if(a.op==='hide'){c.lobbyWatch=false;return;}
    if(a.op==='history')return send(c,'history',db.stats(key,c.arcId));
    if(a.op==='cape'){
      if(!available(c))return response(c,'请先离开对局或取消邀约');
      const message=db.cape(key,c.arcId,a.worn);
      broadcastLobby(c);
      return response(c,message);
    }
    if(a.op==='upgrade'||a.op==='gold'){
      if(!available(c))return response(c,'请先离开对局或取消邀约');
      const message=db.improve(key,c.arcId,a);
      broadcastLobby(c);
      return response(c,message);
    }
    if(a.op==='create')return create(c,a);
    const entry=invited.get(c.arcId), t=entry?.table;
    if(!entry||entry.peers.get(c.arcId)!==c||t.id!==a.game)return response(c,'邀请已失效');
    if(a.op==='cancel'||!valid(entry))return cancel(entry,'邀约已取消、到期或入场条件已改变');
    if(t.phase==='saving')return;
    const p=t.players.find(q=>q.id===c.arcId);
    if(a.op==='accept'&&t.phase==='invite'){
      p.accepted=true;
      if(t.players.every(q=>q.accepted)){t.phase='ready';t.until=now()+30000;}
    }else if(a.op==='swap'&&t.mode==='bed'&&t.size===2&&!t.practice){
      const peer=t.players.find(q=>q.id===a.target);
      if(peer&&peer.team!==p.team){
        [p.team,peer.team]=[peer.team,p.team];
        for(const q of t.players)q.ready=false;
      }
    }else if(a.op==='duty'&&t.mode==='bed'&&t.phase==='ready'){
      if(typeof a.target!=='string'||(a.target!==''&&!Object.hasOwn(DUTIES,a.target)))return response(c,'分工无效');
      if(p.duty!==a.target){p.duty=a.target;p.ready=false;
        if(t.bestOf===3)for(const q of t.players)q.ready=false;}
    }else if(a.op==='role'&&(t.variant==='magic'||t.mode==='journey')&&ROLES.some(r=>r.id===a.role)){
      p.role=a.role;
      for(const q of t.players)q.ready=false;
    }else if(a.op==='ready'&&t.phase==='ready'){
      p.ready=!p.ready;
      if(t.players.every(q=>q.ready)){
        t.phase='saving';t.until=now()+8000;
        for(const q of t.players){
          const peer=entry.peers.get(q.id);
          q.hp=peer.hp;send(peer,'save',{game:t.id});
        }
      }
    }
    broadcastLobby();
  }
  function saved(c,id,success){
    const entry=tables.get(id);
    if(!entry||entry.table.phase!=='saving'||entry.peers.get(c.arcId)!==c)return;
    if(!success||!valid(entry))return cancel(entry,'原世界保存失败或状态已改变，未开始比赛');
    c.arcLock=id;
    const {table,peers}=entry;
    if(!table.players.every(p=>peers.get(p.id).arcLock===id))return;
    let game;
    try{
      const people=table.players.map(q=>{
        const peer=peers.get(q.id), current=seat(peer);
        if(current.id!==q.id||!room.profiles.has(peer.saveSession.profileKey))throw Error('状态已更改');
        const growth=table.mode==='journey'?db.growth?.(key,q.id):undefined;
        const honor=table.mode==='journey'?db.honor?.(key,q.id):null;
        return {...describe(peer),growth,honor,team:q.team,role:q.role,duty:q.duty||'',progress:current.progress,relic:q.relic};
      });
      const {mode,size,variant,chapter,practice,difficulty}=table;
      if(mode==='journey'&&chapter>commonStage(people,difficulty))return cancel(entry,'队伍进度变化，请重新选择共同关');
      const bed=mode==='bed'?{...(table.bestOf===3?{bestOf:3}:{}),mapId:table.mapId,mapChoice:table.mapChoice,mapVersion:table.mapVersion,intro:table.intro}:{};
      if(table.workshop)bed.workshop=table.workshop;
      const start=table.endlessStart,strategy=table.strategy;
      if(table.secret&&people.some(p=>!hallAccess(p.progress).ok))return cancel(entry,'听雷殿资格已变化，请全员解锁后再战');
      if(start&&people.some(p=>floorFor(p.id,p.progress,strategy)<start))return cancel(entry,'队伍无尽资格变化，请重新选择');
      game=createGame({...bed,...(table.secret?{secret:true}:{}),...(table.dojo?{dojo:table.dojo}:{}),...(start?{endlessStart:start,...(strategy?{strategy:true}:{})}:{}),mode,size,variant,chapter,practice,difficulty,id:randomUUID(),seed:Math.floor(Math.random()*2147483647)},people);
      if(saveRoom(room)===null)throw Error('原档保存失败');
      game.origin=Object.fromEntries(people.map(p=>{
        const file=room.profiles.get(peers.get(p.id).saveSession.profileKey);
        return [p.id,{savedAt:file.updatedAt,position:file.position}];
      }));
      db.save(key,game,{enter:true});
    }catch(e){
      storageIssue(e);
      return cancel(entry,'入场失败，原世界已保留');
    }
    freeTable(entry);
    const session=register(game);
    session.enter(peers);
    broadcastLobby();
  }

  function handle(c,a){
    if(c.arcReturning||c.removed||!c.arcId||!c.joined)return;
    const bucket=Math.floor(now()/1000);
    if(c.arcBucket!==bucket){c.arcBucket=bucket;c.arcPackets=0;}
    if(++c.arcPackets>70)return;
    if(c.inGame)return sessionFor(c.arcId)?.handle(c,a);
    if(!present(c)||sessionFor(c.arcId))return;
    try{waiting(c,a);}
    catch(e){
      storageIssue(e);
      response(c,'比赛数据暂时不可用，请重试');
    }
  }
  function tick(){
    if(paused())return;
    for(const entry of tables.values()){
      if(!valid(entry))cancel(entry,'邀请到期或入场条件已改变');
    }
    for(const session of matches)session.tick();
  }
  const interval=manual?null:setInterval(tick,50);
  interval?.unref();
  return {
    handle,saved,tick,
    remove(c){
      pendingGeneration.get(c)?.controller.abort();
      const entry=invited.get(c.arcId);
      if(entry?.peers.get(c.arcId)===c)cancel(entry,'有玩家离线，邀约已取消');
      sessionFor(c.arcId)?.remove(c);
    },
    attach(c){
      const session=sessionFor(c.arcId);
      if(session?.match.workshop?.format===2 && !c.workshopV2)return false;
      return !!session?.attach(c);
    },
    get active(){return !!(tables.size||matches.size);},
    get match(){return matches.values().next().value?.match??null;},
    get matches(){return [...matches].map(s=>s.match);},
    owns:c=>!!sessionFor(c.arcId)?.owns(c),
    blocks:owner=>db.seat(key,owner).restore,
    handover:c=>!!sessionFor(c.arcId)?.handover(c),
    identify(c, create=true){
      const s=db.seat(key,c.grant.user.owner,create);
      if (!s) return {deferred:true};
      c.arcId=s.id;c.arcJoin=now();c.arcSynced=false;
      const session=sessionFor(s.id);
      return {resume:!!session,restore:s.restore,...(session?.match.workshop?{workshop:true}:{}),...(session?.match.workshop?.format===2?{workshopV2:true}:{})};
    },
    restored(c){db.restored(c.arcId||seat(c).id);},
    flush(){for(const session of matches)session.flush();},
    close(){
      clearInterval(interval);
      for(const {controller} of pendingGeneration.values())controller.abort();
      db.close();
    }
  };
}
