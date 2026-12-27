import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { action, advance, createGame } from '../scripts/server/arcadeGame.js';
import { botTick } from '../scripts/sky/bots.js';

function game(practice='solo',difficulty='hard',id='unit'){
  const size=practice==='solo'?1:2;
  const humans=Array.from({length:practice==='duo'?2:1},(_,i)=>({
    id:'p'+i,team:'red',role:'steve',
  }));
  return createGame({mode:'bed',size,variant:'classic',id,practice,difficulty},humans);
}

// Deterministic red-side opening. Control a real seat using only inputs and
// server actions. Drop a four-block stub, cut the shore end, retreat and
// fight. Its exact lane is part of the reproducible roster seed.
function defender(match,inputs,lane){
  const p=match.players[0];
  let step=0;
  const east={yaw:-Math.PI/2,pitch:0,forward:0,side:0};
  function walk(x,z){
    const yaw=Math.atan2(p.x-x,p.z-z),forward=Math.min(1,Math.hypot(p.x-x,p.z-z)/.275);
    inputs.set(p.id,{yaw,forward,side:0,pitch:0});
    if(forward<.005)step++;
  }
  function request(cmd){
    const result=action(match,p,{...cmd,seq:p.seq+1});
    assert.ok(result.ok,result.message);
    step++;
  }
  return {
    cut:()=>step>9,
    play(){
      if(!p.hp){inputs.delete(p.id);return;}
      if(step===0)walk(-29,4);
      else if(step===1)walk(-25,4);
      else if(step===2){if(p.bag.iron>=4)step++;}
      else if(step===3)walk(-25,-4);
      else if(step===4)request({type:'buy',item:'cloud'});
      else if(step===5)walk(-25,lane);
      else if(step===6)walk(-20,lane);
      else if(step===7){inputs.set(p.id,east);step++;}
      else if(step===8)request({type:'place',item:'cloud',n:4,origin:'-19,0,'+lane});
      else if(step===9){
        inputs.set(p.id,{...east,pitch:Math.atan2(-2.05,1),dig:true});
        if(!match.blocks['-19,0,'+lane])step++;
      }else if(step===10)walk(-29,lane);
      else {
        const [target]=match.players.filter(q=>q.team==='blue'&&q.hp>0)
          .sort((a,b)=>Math.hypot(a.x-p.x,a.z-p.z)-Math.hypot(b.x-p.x,b.z-p.z));
        if(target)inputs.set(p.id,{...east,yaw:Math.atan2(p.x-target.x,p.z-target.z),attack:true});
      }
    },
  };
}

const intervals={easy:800,normal:450,hard:250};
for(const practice of ['solo','ally','duo'])for(const [difficulty,interval] of Object.entries(intervals)){
  const lane=practice==='duo'?3:-2;
  const seed=[practice,difficulty,lane].join('/');
  test('practice seed '+seed+' · break a bridge, raid and eliminate',t=>{
    const m=game(practice,difficulty,seed),inputs=new Map(),red=defender(m,inputs,lane);
    const blue=m.players.filter(p=>p.team==='blue');
    assert.equal(m.players.filter(p=>p.bot).length,{solo:1,ally:3,duo:2}[practice]);
    assert.ok(m.players.every(p=>p.hp===100&&p.bag.cloud===16&&p.bag.iron===0));
    let bought=false,built=false,wrapped=false,diamonds=false;
    const prior=new Map();
    while(!m.result&&m.time<180000){
      red.play();
      advance(m,inputs);
      for(const p of blue){
        const last=prior.get(p.id);
        if(last && p.ai.next!==last.next && p.deaths===last.deaths)
          assert.ok(p.ai.next-last.next>=interval);
        prior.set(p.id,{next:p.ai.next,deaths:p.deaths});
        if(p.bag.diamond)diamonds=true;
        if(p.bag.cloud>16)bought=true;
        if(p.bridgeAt)built=true;
      }
      if(m.blocks['22,1,0']==='cloud')wrapped=true;
    }
    assert.ok(red.cut()&&bought&&built,'cut, purchase and successful bridge required');
    assert.equal(m.result?.winner,'blue');
    assert.equal(m.result.reason,'对方全员出局');
    assert.equal(blue.reduce((n,p)=>n+p.beds,0),1);
    if(practice==='solo'&&difficulty!=='easy'){
      assert.ok(wrapped&&diamonds);
      assert.equal(blue[0].armor,1);
    }
    t.diagnostic(seed+' · '+m.time+'ms · '+m.result.winner+' · '+m.result.reason);
  });
}

function input(m){
  const inputs=new Map();
  botTick(m,inputs,(p,cmd)=>action(m,p,{...cmd,seq:p.seq+1}));
  return inputs.get(m.players[1].id);
}

test('no coordinate reads for invisible opponents, no through-wall, blind or offline target',()=>{
  const absent=game();
  absent.players[0].online=false;
  const expected=input(absent);
  const hidden=game();
  hidden.players[0].veilUntil=8000;
  for(const axis of ['x','y','z']){
    Object.defineProperty(hidden.players[0],axis,{get(){throw Error('private position');}});
  }
  assert.deepEqual(input(hidden),expected);
  const blocked=game();
  const [q,p]=blocked.players;
  Object.assign(q,{x:27,z:-1});
  blocked.blocks['28,2,-1']='wood';
  const wallOnly=structuredClone(blocked);
  wallOnly.players[0].online=false;
  assert.deepEqual(input(blocked),input(wallOnly));
  const open=game();
  Object.assign(open.players[0],{x:27,z:-1});
  assert.ok(input(open).attack);
  const blind=game();
  Object.assign(blind.players[0],{x:24,z:-1});
  blind.players[1].blindUntil=3000;
  assert.deepEqual(input(blind),expected);
  assert.equal(p.seq,0);
});

test('reopening a checkpoint restores decisions, no extra purchases or movement on pause',()=>{
  const m=game('ally','normal'),inputs=new Map();
  for(let i=0;i<250;i++)advance(m,inputs);
  const replica=JSON.parse(JSON.stringify(m)),other=new Map();
  replica.paused=true;
  const paused=JSON.stringify(replica);
  botTick(replica,other,()=>assert.fail('action while paused'));
  assert.equal(JSON.stringify(replica),paused);
  assert.equal(other.size,0);
  replica.paused=false;
  for(let i=0;i<300;i++){
    advance(m,inputs);
    advance(replica,other);
  }
  assert.equal(JSON.stringify(m),JSON.stringify(replica));
});

test('hard scout changes lane and cuts off a visible enemy on the bridge',()=>{
  const m=game(),[q,p]=m.players;
  Object.assign(p,{x:20,z:2});
  Object.assign(q,{x:16,z:2});
  for(let x=16;x<20;x++)m.blocks[x+',0,2']='cloud';
  const inputs=new Map();
  for(let i=0;i<10;i++)advance(m,inputs);
  assert.equal(p.ai.lane,-3);
  assert.ok(!m.blocks['18,0,2']);
  assert.equal(p.bag.cloud,16);
});

test('hard bot equips a bow through the shop, charges for one second and spends an arrow',()=>{
  const m=game(),[q,p]=m.players;
  Object.assign(p,{x:26,z:-4});
  p.bag.gold=14;
  input(m);
  p.ai.task='shop';
  delete p.ai.command.to;
  const inputs=new Map();
  for(let i=0;i<10;i++)advance(m,inputs);
  assert.ok(p.bow);
  assert.equal(p.bag.arrow,8);
  assert.equal(p.bag.gold,0);
  Object.assign(q,{x:20,z:-4});
  for(let i=0;i<24;i++)advance(m,inputs);
  assert.equal(p.bag.arrow,8);
  advance(m,inputs);
  assert.equal(p.bag.arrow,7);
  for(let i=0;i<8;i++)advance(m,inputs);
  assert.equal(q.hp,80);
});

test('hard bot uses TNT against bed cover via ordinary item action',()=>{
  const m=game(),[q,p]=m.players;
  Object.assign(q,{x:-30,z:4});
  Object.assign(p,{x:-21,z:0});
  p.bag.tnt=1;
  m.blocks['-22,1,0']='stone';
  const inputs=new Map();
  for(let i=0;i<6;i++)advance(m,inputs);
  assert.equal(p.bag.tnt,0);
  assert.ok(m.shots.some(s=>s.type==='tnt'&&s.owner===p.id));
});

test('with no spare blocks, a missing section diverts movement to an adjacent intact crossing',()=>{
  const m=game('solo','easy'),[,p]=m.players;
  Object.assign(p,{x:20,z:-2});
  input(m);
  p.ai.task='raid';
  p.bag.cloud=0;
  for(let x=7;x<20;x++){
    if(x!==17)m.blocks[x+',0,-2']='cloud';
    m.blocks[x+',0,-3']='cloud';
    m.blocks[-x+',0,-3']='cloud';
  }
  const inputs=new Map();
  for(let i=0;i<110;i++)advance(m,inputs);
  assert.ok(p.x<=6.5);
  assert.equal(p.deaths,0);
  assert.equal(p.bag.cloud,0);
  assert.equal(m.blocks['17,0,-2'],undefined);
});

test('hard ally responds to a real guard ping, no enemy coordinates needed',()=>{
  const m=game('ally','hard'),[p,ally]=m.players;
  Object.assign(ally,{x:-20,z:-1});
  assert.ok(action(m,p,{seq:1,type:'ping',item:'home'}).ok);
  const inputs=new Map();
  for(let i=0;i<18;i++)advance(m,inputs);
  assert.ok(ally.x<-24&&Math.abs(ally.z+1)<.01);
});

test('normal guard abandons mining for a visible base intruder',()=>{
  const m=game('solo','normal'),[enemy,guard]=m.players;
  Object.assign(guard,{x:26,z:4});
  Object.assign(enemy,{x:26,z:-4});
  const first=input(m);
  assert.equal(first.forward,1);
  assert.ok(Math.abs(first.yaw)<.01);
});

test('controller cannot fill a rejected order, skip the round or take over a human',()=>{
  const m=game(),[human,p]=m.players;
  Object.assign(p,{x:26,z:-4});
  p.bag.iron=4;
  human.online=false;
  input(m);
  p.ai.task='shop';
  m.time=p.ai.next;
  const inputs=new Map(),before=structuredClone(p.bag);
  let attempted=false;
  botTick(m,inputs,(actor,cmd)=>{
    attempted=true;
    assert.equal(actor,p);
    assert.equal(cmd.type,'buy');
    return {ok:false};
  });
  assert.ok(attempted);
  assert.deepEqual(p.bag,before);
  assert.equal(human.ai,undefined);
  assert.equal(inputs.has(human.id),false);
  m.practice=undefined;
  inputs.clear();
  botTick(m,inputs,()=>assert.fail('outside practice'));
  assert.equal(inputs.size,0);
});
