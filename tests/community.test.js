import test from 'node:test';
import assert from 'node:assert/strict';
import {createCommunity,readHomes,landAt} from '../scripts/server/community.js';
import {canBuild} from '../scripts/landRules.js';
import {RoomBlocks} from '../scripts/server/roomBlocks.js';
import {getTntBlastCells,prepareTntDetonation,TNT_BLOCK_ID} from '../scripts/tntState.js';
import {reconcileSalvageInventory} from '../scripts/salvageLedger.js';

function setup() {
  const room={homes:readHomes(),blockChanges:new RoomBlocks(),tnt:{fuses:[]},profiles:new Map(),players:new Map()};
  let clock=10000, serial=0;
  const players=Array.from({length:6},(_,i)=>{
    const id='peer'+i;
    const p={id,name:'玩家'+i,owner:'secret'+i,socket:[],community:true,joined:true,isActive:true,
      hp:90,x:200,y:12.25,z:200,saveSession:{savedSequence:0}};
    room.players.set(id,p);
    room.profiles.set(p.owner,{inventory:{tree:120,stone:4,iron:1},salvageLedger:{}});
    return p;
  });
  const service=createCommunity({room,activeOwner:p=>p.owner,sendJson:(s,m)=>s.push(structuredClone(m)),
    saveRoom:()=>room.fail?null:clock,now:()=>clock,ownsProfileWrite:()=>true,blocked:p=>!!p.blocked,
    read:(x,y,z)=>room.blocked?3:y===10?1:0});
  const request=(p,action,extra={})=>{
    const id='request'+ ++serial;
    service.request(p,{id,action,revision:room.homes.revision,x:p.x,y:10.5,z:p.z,title:'小屋',saveSequence:p.saveSession.savedSequence+1,...extra});
    return p.socket.findLast(m=>m.type==='home_result');
  };
  const invite=p=>{
    assert.equal(request(players[0],'invite',{target:p.id}).error,'');
    return {token:p.socket.at(-1).token};
  };
  return {room,players,request,invite,service,advance:n=>clock+=n,bag:p=>room.profiles.get(p.owner).inventory};
}

test('arena blocks homestead actions until exit and keeps room chat available',()=>{
  const {service,request,players:[a,b]}=setup();
  assert.equal(request(a,'claim').error,'');
  a.arenaInside=true;
  for(const action of ['return','box','move','invite']) {
    assert.match(request(a,action).error,/竞技场/);
  }
  service.chat(a,{id:'chat1',text:'准备好了'});
  assert.equal(b.socket.at(-1).author,a.name);
  a.arenaInside=false;
  assert.equal(request(a,'return').error,'');
});

test('AC01 public zones, old saved air, column cache invalidation, shortage and competing claims',()=>{
  const {room,players:[a,b],request,bag,advance}=setup();
  a.x=a.z=32;
  assert.match(request(a,'preview').error,/公共/);
  a.x=a.z=200;advance(200);
  assert.equal(request(a,'preview').error,'');
  room.blockChanges.set('test',{x:210,y:-2,z:211,blockId:0});
  assert.match(request(a,'claim').error,/建筑/);
  room.blockChanges.delete('test');
  bag(a).iron=0;
  assert.match(request(a,'claim').error,/材料|需要/);
  bag(a).iron=1;
  assert.equal(request(a,'claim').error,'');
  assert.ok(request(a,'claim').error);
  assert.ok(request(b,'claim',{revision:0}).error);
  assert.ok(request(b,'claim').error);
  assert.equal(bag(b).tree,120);
  b.x=222;
  assert.equal(request(b,'claim').error,'');
  assert.equal(landAt(room,{x:211,z:200}),null);
});

test('AC02 boundary filters TNT edits, chain ignition and loot on either side',()=>{
  const {room,request,players:[a]}=setup();
  request(a,'claim');
  for(const x of [210,211]) {
    const fuse={x,y:10,z:200,id:'test',owner:'A',dueAt:1};
    const cells=getTntBlastCells(fuse).map(c=>({...c,blockId:c.z===200?TNT_BLOCK_ID:1}));
    const loot=cells.filter(c=>c.blockId===1).map(c=>({...c,fromY:c.y,type:'stone'}));
    const r=prepareTntDetonation({fuses:[fuse],drops:[]},fuse,cells,loot,()=>crypto.randomUUID(),3,c=>!!landAt(room,c));
    for(const list of [r.edits,r.state.drops,r.state.fuses]) {
      assert.ok(list.length>0);
      assert.ok(list.every(c=>c.x>210));
    }
  }
});

test('AC03 invite expiry, wrong recipient, exit, revoke, restart and four members',()=>{
  const {room,request,advance,invite,service,players:[a,b,...others]}=setup();
  request(a,'claim');
  const expired=invite(b);
  assert.ok(request(others[0],'accept',expired).error);
  advance(30000);
  assert.ok(request(b,'accept',expired).error);
  assert.equal(request(b,'decline',invite(b)).error,'');
  assert.equal(request(b,'accept',invite(b)).error,'');
  const plot=()=>room.homes.plots[0];
  b.displayName='改名';b.role='new';a.joined=false;
  room.homes=readHomes(JSON.parse(JSON.stringify(room.homes)));
  assert.equal(service.snapshot(b).plots[0].build,true);
  assert.ok(!JSON.stringify(service.snapshot(b)).includes('secret'));
  assert.ok(!JSON.stringify(service.snapshot(b)).includes('box'));
  assert.ok(request(b,'box').error);
  assert.equal(request(b,'leave',{plot:plot().id}).error,'');
  a.joined=true;
  assert.equal(request(b,'accept',invite(b)).error,'');
  b.joined=false;
  assert.equal(request(a,'remove',{member:plot().people[0].id}).error,'');
  assert.equal(canBuild(plot(),b.owner),false);
  b.joined=true;
  for(const p of others) assert.equal(request(p,'accept',invite(p)).error,'');
  assert.ok(request(a,'invite',{target:b.id}).error);
});

test('AC04/08 atomic box, ledger, replay, safe landing, move rollback and empty-only dissolve',()=>{
  const {room,players:[a],request,bag}=setup();
  const initial=bag(a);
  room.fail=true;
  assert.ok(request(a,'claim').error);
  assert.equal(room.homes.revision,0);
  assert.equal(a.saveSession.savedSequence,0);
  room.fail=false;
  const r=request(a,'claim');
  assert.deepEqual(reconcileSalvageInventory(initial,{},r.ledger),{tree:112,stone:0,iron:0});
  const trade=(amount,args={})=>request(a,'transfer',{amount,key:'tree',...args});
  const t=trade(10);
  trade(10,{id:t.id});
  assert.equal(bag(a).tree,102);
  assert.equal(request(a,'query',{id:t.id}).error,'');
  room.fail=true;
  assert.ok(trade(-1).error);
  assert.equal(bag(a).tree,102);
  room.fail=false;
  for(let i=0;i<8;i++) trade(10);
  for(let i=0;i<9;i++) trade(1);
  assert.ok(trade(1).error);
  assert.equal(bag(a).tree,13);
  assert.ok(request(a,'dissolve').error);
  request(a,'style',{style:'flower'});
  a.x=260;
  assert.ok(trade(-1).error);
  room.fail=true;
  assert.ok(request(a,'move').error);
  assert.equal(room.homes.plots[0].x,200);
  room.fail=false;
  room.blocked=true;
  assert.ok(request(a,'return').error);
  room.blocked=false;
  a.blocked=true;
  assert.ok(request(a,'return').error);
  a.blocked=false;
  assert.ok(Math.abs(request(a,"return").spot.x-200)<=3);
  assert.equal(request(a,'move').error,'');
  assert.equal(room.homes.plots[0].style,'flower');
  for(let i=0;i<9;i++) {trade(-10);trade(-1);}
  assert.equal(bag(a).tree,112);
  assert.equal(request(a,'dissolve').error,'');
  assert.equal(room.homes.plots.length,0);
  assert.ok(request(a,'claim',{revision:0}).error);
});

test('AC05/06 chat ignores spoofed sender, hidden bubbles, replays, arcade peers and cooldown bypass',()=>{
  const {room,service,advance,players:[a,b,c]}=setup();
  c.inGame=true;
  const send=(id,data={})=>service.chat(a,{id,text:'你'.repeat(60),author:'假名',...data});
  send('a');send('a');
  assert.equal(b.socket.length,1);
  assert.equal(b.socket[0].author,a.name);
  send('b',{emote:'heart'});
  assert.ok(a.socket.at(-1).error);
  advance(2000);
  send('c',{text:'你'.repeat(61)});
  assert.ok(a.socket.at(-1).error);
  a.isCrouching=true;
  send('d',{emote:'wave'});
  assert.equal(b.socket.at(-1).bubble,false);
  a.isCrouching=false;
  room.profiles.get(a.owner).potionEffects={invisibilityPotion:16000};
  advance(2000);send('e');
  assert.equal(b.socket.at(-1).bubble,false);
  advance(2000);send('f');
  assert.equal(b.socket.at(-1).bubble,true);
  a.isDead=true;
  advance(2000);send('g');
  assert.equal(b.socket.at(-1).bubble,false);
  assert.deepEqual(c.socket,[]);
  assert.equal(JSON.stringify(room.homes).includes('你'),false);
});

test('AC01 full reserved footprints, edited building, four sides and title limits',()=>{
  const {room,players:[a],request,advance}=setup();
  room.arena={site:{x:200,y:7,z:200}};
  room.castle={generated:true,x:310,z:200};
  room.largeCastle={site:{x:450,z:200}};
  for(const [x,z] of [[67,32],[-3,32],[32,67],[32,-3],[32,-216],[32,-78],[210,213],[310,200],[450,200],[450,259],[101,32]]) {
    a.x=x;a.z=z;advance(200);
    assert.match(request(a,'preview').error,/公共/,x+','+z);
  }
  a.x=600;a.z=200;
  for(const author of [a.owner,'other']) {
    room.blockChanges.set('test',{x:609,y:22,z:190,blockId:3,author});
    assert.match(request(a,'claim').error,/建筑/);
  }
  room.blockChanges.clear();
  for(const title of [' ','地'.repeat(13)]) assert.ok(request(a,'claim',{title}).error);
  assert.equal(request(a,'claim',{title:'地'.repeat(12)}).error,'');
  assert.equal(request(a,'rename',{title:'家'}).error,'');
  assert.equal(room.homes.plots[0].name,'家');
  for(const axis of ['x','z']) for(const sign of [-1,1]) {
    assert.ok(landAt(room,{...a,[axis]:a[axis]+sign*10}));
    assert.equal(landAt(room,{...a,[axis]:a[axis]+sign*11}),null);
  }
});

test('AC03/04 six materials, move and dissolve preserve buildings, membership and balance',()=>{
  const {room,players:[a,b],request,invite,bag}=setup();
  assert.equal(request(a,'claim').error,'');
  assert.equal(request(b,'accept',invite(b)).error,'');
  for(const action of ['rename','move','remove','invite','style','dissolve','return','box','transfer'])
    assert.ok(request(b,action,{target:a.id,title:'改名'}).error,action);
  for(const style of ['flower','off','wood']) {
    assert.equal(request(a,'style',{style}).error,'');
    assert.equal(room.homes.plots[0].style,style);
  }
  const materials=['iron','stone','dirt','tree','sand','coal'];
  for(const key of materials) {
    bag(a)[key]=11;
    for(const amount of [10,1]) assert.equal(request(a,'transfer',{key,amount}).error,'');
    assert.equal(bag(a)[key],0);
  }
  const build={x:201,y:12,z:202,blockId:3};
  room.blockChanges.set('original',build);
  a.x=280;
  assert.equal(request(a,'move').error,'');
  assert.equal(landAt(room,build),null);
  assert.equal(room.blockChanges.get('original'),build);
  assert.equal(canBuild(landAt(room,a),b.owner),true);
  const newBuild={...build,x:281};
  room.blockChanges.set('new',newBuild);
  for(const key of materials) {
    for(const amount of [-1,-10]) assert.equal(request(a,'transfer',{key,amount}).error,'');
    assert.equal(bag(a)[key],11);
  }
  assert.equal(request(a,'dissolve').error,'');
  assert.equal(landAt(room,newBuild),null);
  assert.equal(room.blockChanges.get('new'),newBuild);
  assert.equal(bag(a).tree,11);
});
