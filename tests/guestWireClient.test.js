import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import test from 'node:test';
import { Texture, TextureLoader, Vector3 } from 'three';
import { createServer } from 'vite';
import { WorldWorkshop } from '../scripts/worldWorkshop/controller.js';
import { composeAction, playRequest } from '../scripts/worldWorkshop/studioActions.js';
import { createStudio } from '../scripts/worldWorkshop/studioSession.js';
import { featured, getPlayCards } from '../scripts/worldWorkshop/playOptions.js';
import { openLibrary } from '../scripts/worldWorkshop/draft.js';

class BrowserSocket extends EventTarget {
  static OPEN=1;
  static CONNECTING=0;
  readyState=0;
  sent=[];
  constructor(url) { super(); this.url=url; }
  open() { this.readyState=1; this.dispatchEvent(new Event('open')); }
  close() { this.readyState=3; this.dispatchEvent(new Event('close')); }
  send(value) { this.sent.push(JSON.parse(value)); }
  receive(data) { this.dispatchEvent(Object.assign(new Event('message'),{data:JSON.stringify(data)})); }
}

async function client(t) {
  const vite=await createServer({configFile:false,optimizeDeps:{disabled:true},server:{middlewareMode:true,hmr:{server:new EventEmitter()},watch:null}});
  t.after(()=>vite.close());
  t.mock.method(TextureLoader.prototype,'load',()=>new Texture());
  const { MultiplayerClient }=await vite.ssrLoadModule('/scripts/multiplayer/mpClient.js');
  const game={ticket:'ticket',room:'g_'+'1'.repeat(32),owner:'FRIEND',nickname:'松鼠',role:'steve',
    guest:true,privateWorld:true,host:false,ready(){},partyStatus:t.mock.fn(),kicked:t.mock.fn(),disconnected:t.mock.fn()};
  const document=Object.assign(new EventTarget(),{getElementById:()=>null,querySelectorAll:()=>[],visibilityState:'visible'});
  const window=Object.assign(new EventTarget(),{location:{protocol:'http:',host:'localhost'}});
  for(const [name,value] of Object.entries({document,window,mcGame:game,WebSocket:BrowserSocket})) {
    const old=Object.getOwnPropertyDescriptor(globalThis,name);
    Object.defineProperty(globalThis,name,{value,configurable:true});
    t.after(()=>{if(old)Object.defineProperty(globalThis,name,old);else delete globalThis[name];});
  }
  const world={params:{},dataStore:{clear(){},set(){}},chunkSize:{width:32,height:32},
    addBlockChangeListener(fn){this.edit=fn;},generate(){},getBlock:()=>({id:0})};
  const player={position:new Vector3(32,32,32),velocity:new Vector3(),height:1.75,refreshSkinAndWeapons(){},
    camera:{getWorldDirection:d=>d.set(0,0,-1)},setInteractionModalOpen(value){this.interactionModalOpen=value;}};
  const mp=new MultiplayerClient({},world,player,{skipToNight(){},skipToDay(){}},{resetIndoorSpawning(){}},{});
  const socket=mp.socket;
  const init={type:'init',selfId:'b',hostId:'b',profileName:game.owner,saveSession:'session',players:[],
    worldMode:'survival',capabilities:{manual:false},worldRulesV2:true,visitorSpawn:{x:88,y:26.25,z:76}};
  return {mp,game,player,world,socket,init};
}

test('private client waits for init, freezes while the owner is away, and retires before private_end navigation',async t=>{
  const {mp,game,player,world,socket,init}=await client(t);
  socket.open();
  assert.equal(socket.sent[0].privateWorldV1,true);
  assert.equal(socket.sent[0].ticket,game.ticket);
  assert.equal(mp.connected,false);
  socket.receive(init);
  assert.equal(mp.connected,true);
  assert.deepEqual(player.position.toArray(),[88,26.25,76]);
  assert.equal(mp.isHost,true);
  assert.equal(game.host,false);
  assert.equal(mp.sendWorldWorkshop({action:'suggest',text:'测试',cards:[]}),false);
  assert.equal(mp.sendWorldWorkshop({action:'revise'}),false);
  assert.equal(mp.sendArcade({op:'workshop',action:'suggest'}),false);
  assert.ok(mp.sendWorldWorkshop({action:'start',cards:[]}));
  const away={type:'private_party',online:false,count:2,capacity:8,until:Date.now()+90000,inviting:true,expiresAt:0};
  socket.receive(away);
  assert.deepEqual(game.partyStatus.mock.calls[0].arguments,[away]);
  assert.equal(player.interactionModalOpen,true);
  assert.equal(mp.partyPaused,true);
  const before=socket.sent.length;
  assert.equal(mp.sendTeam({type:'team_ping'}),false);
  world.edit(1,2,3,4,true);
  mp.flushPendingBlockEdits();
  assert.equal(socket.sent.length,before);
  socket.receive({...away,online:true,until:0});
  assert.equal(mp.partyPaused,false);
  assert.equal(player.interactionModalOpen,false);
  game.guest=false;
  game.csrf='bound';
  assert.ok(mp.sendWorldWorkshop({action:'status',requestId:'after-bind'}));
  assert.equal(mp.socket,socket);
  assert.equal(game.ticket,'ticket');
  mp.onSaveAck=t.mock.fn();
  const ack={type:'save_ack',ok:true,manual:false,saveSequence:1,saveSession:'session',savedAt:500};
  socket.receive({...ack,saveSession:'previous'});
  assert.equal(mp.onSaveAck.mock.callCount(),0);
  socket.receive(ack);
  assert.deepEqual(mp.onSaveAck.mock.calls[0].arguments,[ack]);
  const ended=[];
  game.kicked=reason=>{mp.reconnectIfNeeded();ended.push([game.ended,socket.readyState,reason]);};
  socket.receive({type:'private_end',message:'房主已离开'});
  assert.deepEqual(ended,[[true,3,'房主已离开']]);
  assert.equal(game.disconnected.mock.callCount(),0);
  assert.equal(mp.socket,socket);
  socket.receive({...away,online:false});
  assert.equal(game.partyStatus.mock.callCount(),2);
});

test('guest studio keeps five examples, local edits and room-specific libraries while enforcing survival restrictions',()=>{
  const mpClient={connected:true,worldMode:'survival',accountGame:{guest:true,privateWorld:true,room:'home',owner:'MEMBER'}};
  let requests=0;
  mpClient.sendWorldWorkshop=()=>{requests++;return true;};
  const controller=new WorldWorkshop({mpClient,player:{},createPanel:actions=>actions});
  const studio=createStudio(controller.panel);
  studio.open();
  assert.equal(controller.panel.mode(),'survival');
  assert.equal(controller.panel.online(),false);
  assert.equal(featured.length,5);
  studio.setInput('天黑时夜视 20 秒');
  assert.equal(composeAction(studio.view()).label,'免费生成规则');
  assert.ok(studio.generate(true));
  assert.equal(studio.view().snapshot.cards.length,1);
  assert.equal(studio.view().canRevise,false);
  const memory=new Map();
  const storage={getItem:key=>memory.get(key)??null,setItem:(key,value)=>memory.set(key,value)};
  const library=()=>openLibrary(controller.scope(),storage);
  library().save({...studio.view().snapshot,name:'夜视'});
  assert.equal(library().works.length,1);
  for(const item of featured) {
    studio.load({name:item.name,cards:getPlayCards(item.id)});
    const plan=playRequest(studio.view(),controller.panel.mode(),{running:false,room:{}});
    if(['storm','curse'].includes(item.id))assert.ok(plan.blocked.length);
  }
  assert.equal(requests,0);
  mpClient.accountGame.guest=false;
  assert.equal(controller.panel.online(),true);
  assert.equal(library().works.length,1);
  mpClient.accountGame.room='friend';
  assert.equal(library().works.length,0);
  studio.close();
});
