import test from 'node:test';
import assert from 'node:assert/strict';
import { action, advance, createGame, disconnectGame } from '../scripts/server/arcadeGame.js';
import { visibleGame } from '../scripts/server/arcadeSession.js';
import { botTick } from '../scripts/sky/bots.js';
import { MAP_IDS } from '../scripts/sky/maps.js';
import { clearTactics, invalidateOrders, PINGS, tacticView } from '../scripts/sky/tactics.js';

const deadlines={easy:1500,normal:1000,hard:500};
function setup(mapId='palace',difficulty='normal',variant='classic'){
  const m=createGame({id:'training',mapId,mode:'bed',size:2,practice:'ally',seed:2,difficulty,variant},
    [{id:'player',team:'red'}]);
  Object.assign(m,{stage:'play',time:65000,countdown:0});
  const [player,ally,enemy,second]=m.players;
  Object.assign(player,{x:-28,z:-5});
  Object.assign(ally,{x:-21,z:3});
  // Keep the other team's inputs fixed when checking individual responses.
  for(const q of [enemy,second])Object.assign(q,{bot:false,x:31});
  const inputs=new Map();
  const tick=n=>{for(let i=0;i<n;i++)advance(m,inputs);};
  const call=(item,seq=player.seq+1)=>action(m,player,{type:'ping',item,seq});
  const ack=()=>tacticView(m,player).orderAck;
  return {m,player,ally,enemy,inputs,tick,call,ack};
}

for(const mapId of MAP_IDS)for(const [difficulty,deadline] of Object.entries(deadlines)){
  test('A1 '+mapId+' '+difficulty+' · all eight commands steer to their destination and stay on the team',()=>{
    assert.equal(Object.keys(PINGS).length,8);
    for(const item of Object.keys(PINGS)){
      const {m,ally,player,enemy,call,tick,ack}=setup(mapId,difficulty);
      // Spawn near each objective so even an easy bot can arrive before expiry.
      const dest={home:[-26,-1],enemy:[-26,-1],help:[-28,-5],attack:[21,0],
        north:[0,-18],south:[0,18],center:[0,0],diamond:[0,18]}[item];
      if(item==='attack')Object.assign(ally,{x:20,z:0});
      else if(!dest[0])Object.assign(ally,{x:2,z:dest[1]});
      const issued=m.time;
      assert.ok(call(item).ok);
      while(!ack()&&m.time-issued<deadline)tick(1);
      assert.equal(ack()?.item,item);
      assert.ok(ack().text.startsWith('收到'),item+' '+ack().text);
      assert.equal(ack().until,issued+5000);
      const view=visibleGame(m,player);
      assert.deepEqual(view.tactics.orderAck,ack());
      assert.deepEqual(Object.keys(ack()).sort(),['item','text','until']);
      assert.equal(tacticView(m,ally).orderAck,undefined);
      const other=visibleGame(m,enemy);
      assert.equal(other.tactics.orderAck,undefined);
      assert.equal(other.tactics.ping,null);
      assert.equal(other.tactics.pingSite,undefined);
      assert.ok(!JSON.stringify(other).includes(ack().text));
      assert.ok(other.players.every(p=>!p.ai&&!p.ping&&!p.order));
      tick((issued+4950-m.time)/50);
      assert.ok(Math.hypot(ally.x-dest[0],ally.z-dest[1])<.2,item+' misses '+dest);
      if(item==='attack')assert.equal(m.teams.blue.bed,false);
      tick(1);
      assert.equal(ally.order,undefined);
      assert.equal(ack(),undefined);
      assert.equal(player.ping,undefined);
    }
  });

  test('A1 '+mapId+' '+difficulty+' · 2.6 s baseline, incoming pings just after a decision',()=>{
    const final=[];
    for(const item of ['none','home','help','center']){
      const {m,tick,call,ally,ack}=setup(mapId,difficulty);
      if(item!=='none')assert.ok(call(item).ok);
      tick(52);
      final.push([ally.x,ally.z]);
      assert.equal(ally.deaths,0);
      if(item==='none'){
        // Exercise the worst-case wait rather than only decisions at spawn.
        while(ally.ai.next>m.time+50)tick(1);
        tick(1);
        const at=m.time;
        assert.ok(call('help').ok);
        while(!ack()&&m.time-at<deadline)tick(1);
        assert.equal(ack()?.item,'help');
        assert.ok(m.time-at<=deadline);
      }
    }
    const [none,home,help,center]=final;
    assert.notDeepEqual(none,home);
    assert.notDeepEqual(none,help);
    assert.notDeepEqual(home,help);
    assert.ok(home[0]<-25&&home[1]<0);
    assert.ok(help[0]<-27&&help[1]<-2);
    assert.ok(center[0]>-20);
  });
}

test('A1 · newest ping wins, two-second cooldown, receipt replay cannot renew or replace it',()=>{
  const {m,player,ally,tick,call,ack}=setup();
  assert.ok(call('help',1).ok);
  tick(39);
  assert.equal(call('north',2).ok,false);
  assert.equal(ack().item,'help');
  tick(1);
  assert.ok(call('center',3).ok);
  assert.equal(ack(),undefined);
  tick(1);
  assert.equal(ack().item,'center');
  assert.equal(ally.order.seq,3);
  const until=ack().until;
  assert.ok(call('help',1).ok);
  assert.ok(call('center',3).ok);
  assert.equal(ack().item,'center');
  assert.equal(ack().until,until);
  tick(99);
  assert.equal(ack(),undefined);
  assert.ok(call('center',3).ok);
  assert.equal(player.ping,undefined);
  assert.equal(ally.order,undefined);
  assert.equal(m.time,until);
});

test('A1 · live aid follows the caller, self-defence pre-empts and later resumes',()=>{
  const {m,player,ally,enemy,tick,call,ack}=setup();
  Object.assign(enemy,{x:ally.x,z:ally.z-2});
  assert.ok(call('help').ok);
  tick(1);
  assert.match(ack().text,/交战/);
  assert.ok(enemy.hp<100);
  enemy.x=31;
  tick(11);
  assert.match(ack().text,/支援/);
  Object.assign(player,{x:-30,z:4});
  tick(70);
  assert.ok(Math.hypot(ally.x-player.x,ally.z-player.z)<.2);
  assert.equal(ack().until,70000);
  assert.equal(m.teams.red.bed,true);
});

test('A1 · intruder alert overrides a raid but never extends the order',()=>{
  const {m,ally,tick,call,ack}=setup('palace','easy');
  m.news={team:'red',text:'敌人进入我方基地！',at:m.time};
  assert.ok(call('attack').ok);
  tick(1);
  assert.match(ack().text,/回防/);
  tick(98);
  assert.ok(ally.x<=-25);
  tick(1);
  assert.equal(ack(),undefined);
  assert.equal(ally.order,undefined);
  assert.notEqual(ally.ai.task,'raid');
});

test('A1 · guard after bed destruction, opening protection and shrinking zone give reasons',()=>{
  const {m,ally,tick,call,ack}=setup('rainbow','easy');
  m.time=5000;
  assert.ok(call('attack').ok);
  tick(41);
  assert.match(ack().text,/开局保护/);
  assert.ok(ally.x<=0);
  m.teams.red.bed=false;
  assert.ok(call('home').ok);
  tick(1);
  assert.match(ack().text,/床已破/);
  m.time=721000;
  assert.ok(call('north').ok);
  tick(10);
  assert.match(ack().text,/缩圈/);
});

test('A1 · choose the reachable farther diamond island over an unbridgeable closer one',()=>{
  const {m,ally,tick,call,ack}=setup();
  Object.assign(ally,{x:2,z:-2});
  ally.bag.cloud=0;
  for(let z=7;z<=13;z++)m.blocks['2,0,'+z]='cloud';
  assert.ok(call('diamond').ok);
  tick(1);
  assert.match(ack().text,/南钻岛/);
  tick(35);
  assert.ok(ally.z>4);
});

test('A1 · a one-block repair on a long detour still makes the nearer diamond island reachable',()=>{
  const {m,ally,tick,call,ack}=setup();
  Object.assign(ally,{x:-2,z:-2});
  ally.bag.cloud=1;
  for(let x=-19;x<-6;x++)m.blocks[x+',0,-3']='cloud';
  for(let z=-18;z<-6;z++)if(z!==-10)m.blocks['-23,0,'+z]='cloud';
  for(let x=-22;x<-4;x++)m.blocks[x+',0,-18']='cloud';
  for(let z=7;z<=13;z++)m.blocks['2,0,'+z]='cloud';
  assert.ok(call('diamond').ok);
  tick(1);
  assert.match(ack().text,/北钻岛/);
  tick(22);
  assert.ok(ally.x<-5);
  assert.equal(ally.bag.cloud,1);
});

test('A1 · stale movement halts at a suddenly severed crossing and recovers while the order is valid',()=>{
  const {m,ally,inputs,tick,call,ack}=setup('palace','easy');
  ally.x=-20;
  ally.bag.cloud=0;
  for(let x=-19;x<-6;x++)m.blocks[x+',0,3']='cloud';
  assert.ok(call('center').ok);
  tick(1);
  assert.ok(ally.x>-20);
  delete m.blocks['-19,0,3'];
  tick(1);
  assert.equal(inputs.get(ally.id).forward,0);
  assert.match(ack().text,/桥路中断/);
  tick(20);
  assert.match(ack().text,/云块不足/);
  assert.equal(ally.grounded,true);
  ally.bag.cloud=1;
  tick(43);
  assert.equal(m.blocks['-19,0,3'],'cloud');
  assert.ok(ally.x>-19);
  assert.equal(ally.deaths,0);
});

test('A1 · a helper detours rather than mining the caller’s home wall',()=>{
  const {m,player,ally,tick,call,ack}=setup('palace','hard');
  Object.assign(ally,{x:-21,z:2});
  Object.assign(player,{x:-29,z:2});
  for(let z=-4;z<=5;z++)m.blocks['-23,1,'+z]='cloud';
  assert.ok(call('help').ok);
  tick(95);
  assert.match(ack().text,/支援/);
  assert.equal(Object.keys(m.blocks).length,10);
  assert.ok(Math.hypot(player.x-ally.x,player.z-ally.z)<1);
});

test('A1 · invisible opponents cannot supply coordinates even when responding to a raid alarm',()=>{
  const {m,enemy,inputs,call,ack}=setup('ring','hard','magic');
  enemy.veilUntil=m.time+8000;
  for(const key of ['x','y','z']){
    Object.defineProperty(enemy,key,{get(){throw Error('read private coordinate '+key);}});
  }
  assert.ok(call('enemy').ok);
  botTick(m,inputs,()=>({ok:false}));
  assert.match(ack().text,/回防/);
  assert.equal(ack().item,'enemy');
});

test('A1 · disconnect, takeover, death, elimination, and respawn invalidate both steering and receipt',()=>{
  for(const invalidate of [
    (m,p)=>{disconnectGame(m,p);p.online=true;},
    (m,p)=>{p.buildEpoch=1;},
    (m,p)=>{p.deaths++;},
    (m,p,bot)=>{bot.deaths++;},
    (m,p,bot)=>{bot.out=true;},
    (m,p,bot)=>{bot.respawnAt=m.time+5000;},
    (m,p)=>{p.eliminated=true;},
    (m,p)=>{p.online=false;},
    (m,p)=>{p.left=true;},
  ]){
    const {m,player,ally,tick,call,ack}=setup();
    assert.ok(call('help').ok);
    tick(1);
    assert.ok(ack());
    invalidate(m,player,ally);
    assert.equal(ack(),undefined);
    invalidateOrders(m);
    assert.equal(ally.order,undefined);
    assert.equal(player.ping,undefined);
    Object.assign(ally,{out:false,respawnAt:0});
    Object.assign(player,{online:true,eliminated:false,left:false});
    tick(1);
    assert.equal(ack(),undefined);
    assert.equal(ally.order,undefined);
    assert.ok(ally.ai.command.to?.x<-21);
  }
});

test('A1 · a fallen bot cannot accept an order for its next life, terminal cleanup removes live orders',()=>{
  const {m,ally,call,player,tick,ack}=setup();
  ally.respawnAt=m.time+2500;
  assert.match(call('enemy').message,/复活/);
  assert.equal(ally.order,undefined);
  ally.respawnAt=0;
  assert.ok(call('help').ok);
  tick(1);
  assert.ok(ack());
  clearTactics(m);
  assert.equal(ack(),undefined);
  assert.equal(player.ping,undefined);
  assert.equal(ally.order,undefined);
});
