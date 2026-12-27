import test from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ArcadeStore } from '../scripts/server/arcadeStore.js';
import { strict as assert } from 'node:assert';
import { createGame, advance, action, readInput } from '../scripts/server/arcadeGame.js';
import { visibleGame } from '../scripts/server/arcadeSession.js';
import { BASES, blast, breakBlock, key, place, safeSpawn } from '../scripts/sky/board.js';
import { buildAction, layers, wrapPlan } from '../scripts/sky/construction.js';
import { DUTIES, rushHint, wrapStrength } from '../scripts/sky/defense.js';
import { digTime, kit, mineTick } from '../scripts/sky/economy.js';
import { damage, cast } from '../scripts/sky/powers.js';
import { createInvite, createRound, lobbyAction, settle, storm, quit } from '../scripts/sky/round.js';

function game({size=1,variant='classic',mapId='palace',duties=[],practice=''}={}){
  const people=Array.from({length:practice ? 1 : size*2},(_,i)=>({
    id:'p'+i,team:i<size?'red':'blue',role:'bajie',duty:duties[i]
  }));
  const m=createGame({id:'defense',mode:'bed',mapId,variant,size,practice,difficulty:'easy'},people);
  m.stage='play';m.countdown=0;return m;
}
const resolve=m=>settle(m,safeSpawn,kit);
const tick=(m,at)=>{m.time=at;return mineTick(m);};
const ores=p=>[p.bag.iron,p.bag.gold,p.bag.diamond,p.bag.emerald];
const stock=(p,iron=13,gold=7)=>Object.assign(p.bag,{iron,gold,diamond:9,emerald:8});
const materials=['cloud','wood','stone'];
const maps=['palace','rainbow','ring'];

test('bed duties synchronize ready state, are optional, never stack and lock before saving',()=>{
  const table=createInvite({id:'d',size:1,variant:'classic',players:[{id:'a'},{id:'b'}]},0);
  const send=(id,type,duty)=>lobbyAction(table,id,{type,duty},100);
  assert.ok(!send('a','duty','guard').ok);
  assert.ok(send('b','accept').ok);
  assert.ok(send('a','ready').ok);
  for(const invalid of ['constructor','__proto__',null,['guard'],'builder+guard']){
    assert.ok(!send('b','duty',invalid).ok);
    assert.ok(table.players[0].ready);
  }
  for(const duty of [...Object.keys(DUTIES),'','builder']){
    assert.ok(send('b','duty',duty).ok);
    assert.equal(table.players[1].duty,duty);
    assert.ok(table.players.every(p=>!p.ready));
  }
  assert.ok(send('a','duty','builder').ok);
  for(const id of ['a','b'])assert.ok(send(id,'ready').ok);
  assert.equal(table.stage,'saving');
  assert.ok(!send('b','duty','guard').ok);
  assert.deepEqual(createRound(table).players.map(p=>p.duty),['builder','builder']);
});

test('builder gets four blocks only at launch, not when restoring, respawning or changing skills',()=>{
  for(const variant of ['classic','magic']){
    const m=game({variant,size:2,duties:['builder','builder','guard','__proto__']});
    const [a,b,c,d]=m.players;
    assert.deepEqual(m.players.map(p=>p.bag.cloud),[20,20,16,16]);
    assert.equal(d.duty,'');
    assert.ok(!action(m,a,{type:'duty',item:'guard',seq:1}).ok);
    assert.equal(a.duty,'builder');assert.equal(a.role,'bajie');
    assert.equal(JSON.parse(JSON.stringify(m)).players[0].bag.cloud,20);
    a.hp=0;resolve(m);m.time=5000;resolve(m);
    assert.deepEqual([a.hp,a.bag.cloud,b.bag.cloud,c.bag.cloud],[100,16,20,16]);
    assert.equal(a.duty,'builder');
  }
  for(const practice of ['solo','ally']){
    const m=game({practice,size:practice==='solo'?1:2});
    assert.ok(m.players.every(q=>!q.duty&&q.bag.cloud===16));
  }
});

for(const mapId of maps)for(const variant of ['classic','magic']){
  test(mapId+' '+variant+' | manual and quick walls use identical shells, costs and hit times on both teams',()=>{
    const m=game({mapId,variant});
    for(const p of m.players){
      const sign=Math.sign(p.x), x=22*sign;
      Object.assign(p,{x,z:-2});Object.assign(p.bag,{cloud:16,wood:18,stone:30});
      const manual={x,y:1,z:0};
      assert.ok(place(m,p,[manual],'cloud').ok);
      assert.equal(digTime(m,p,'cloud',manual),1500);
      Object.assign(p,{x:25*sign,z:-2});
      for(const [level,item] of materials.entries()){
        const plan=wrapPlan(m,p,item);
        assert.ok(plan.ok,plan.reason);
        const view=visibleGame(m,p),info=wrapStrength(view,view.me,item);
        assert.equal(info.total,[8,18,30][level]);
        assert.equal(info.needed,[7,18,30][level]);
        assert.equal(info.bedMs,[1500,2500,4000][level]);
        assert.equal(info.bridgeMs,[400,1200,2000][level]);
        assert.ok(buildAction(m,p,{type:'wrap',item,token:plan.token}).ok);
        assert.equal(info.held-p.bag[item],info.needed);
        assert.ok(layers[p.team][level].every(c=>digTime(m,p,item,c)===info.bedMs));
        assert.equal(wrapStrength(m,p,item).needed,0);
        if(!level){
          for(const c of [manual,plan.cells[0]])assert.ok(breakBlock(m,c).ok);
          assert.deepEqual(wrapStrength(m,p,item),{layer:1,filled:6,total:8,needed:2,held:8,bedMs:1500,bridgeMs:400});
          const patch=wrapPlan(m,p,item);
          assert.ok(buildAction(m,p,{type:'wrap',item,token:patch.token}).ok);
          assert.equal(digTime(m,p,'cloud',manual),1500);
          assert.equal(p.bag.cloud,6);
        }
      }
      for(let z=-4;z<=4;z++)for(const y of [1,2])assert.equal(m.blocks[key({x:BASES[p.team].x,y,z})],undefined);
      m.teams[p.team].bed=false;
      assert.equal(digTime(m,p,'cloud',manual),400);
    }
  });
}

test('one final rounding after tools, team haste and raider, never strengthen a reserved corridor or a bridge',()=>{
  const m=game({size:2,duties:['raider','']});
  const [a,b]=m.players;
  const times=(p,wall)=>materials.map((kind,i)=>digTime(m,p,kind,wall?layers.blue[i][0]:{x:18,y:0,z:0}));
  assert.deepEqual(times(a,false),[400,1100,1800]);
  assert.deepEqual(times(a,true),[1500,2500,4000]);
  assert.deepEqual(times(b,false),[400,1200,2000]);
  assert.equal(digTime(m,b,'wood',{x:26,y:1,z:0}),1200);
  a.pick=1;
  assert.deepEqual(times(a,true),[750,1250,2000]);
  m.teams.red.upgrades.haste=true;
  assert.deepEqual(times(a,true),[600,1000,1550]);
  assert.deepEqual(times(a,false),[150,450,700]);
  assert.deepEqual(times(b,false),[350,950,1550]);
  assert.equal(digTime(m,a,'bed',BASES.blue.beds[0]),2500);
  m.teams.blue.bed=false;
  assert.deepEqual(times(a,true),[150,450,700]);
});

test('20Hz mining resets on tool, target or terrain change; replacements and blasts invalidate existing work',()=>{
  const m=game({duties:['','raider']});
  const [a,b]=m.players;
  const cell={x:-22,y:1,z:0};
  Object.assign(b,{x:-20,z:0,yaw:Math.PI/2,pitch:-.46});
  Object.assign(a,{x:-22,z:-2});
  const dig=()=>advance(m,new Map([[b.id,readInput({yaw:b.yaw,pitch:b.pitch,dig:true})]]));
  assert.ok(place(m,a,[cell],'cloud').ok);
  dig();assert.equal(b.mining.duration,1500);
  for(let i=0;i<29;i++)dig();
  assert.equal(m.blocks[key(cell)],'cloud');
  dig();assert.equal(m.blocks[key(cell)],undefined);
  assert.ok(place(m,a,[cell],'cloud').ok);
  dig();b.pick=1;dig();
  assert.equal(b.mining.start,m.time);assert.equal(b.mining.duration,750);
  m.teams.red.bed=false;dig();
  assert.equal(b.mining.duration,200);assert.equal(b.mining.start,m.time);
  m.blocks[key(cell)]='wood';dig();assert.equal(b.mining.duration,550);
  assert.ok(blast(m,cell,'fireball').length);assert.equal(b.mining,null);
  m.teams.red.bed=true;m.blocks[key(cell)]='stone';dig();
  assert.equal(blast(m,cell,'fireball').length,0);
  assert.equal(b.mining.duration,2000);
  assert.ok(blast(m,cell,'tnt').length);
  assert.equal(b.mining,null);assert.equal(m.teams.red.bed,true);
});

test('guard at own live bed protects from enemies only, applies once before rounding; no protection outside base',()=>{
  for(const mapId of maps)for(const variant of ['classic','magic']){
    const m=game({mapId,variant,size:2,duties:['guard','','guard','guard']});
    const [a,b,c]=m.players;
    const hit=(kind,n=20)=>{a.hp=100;return damage(m,c,a,n,kind);};
    assert.equal(hit('melee'),18);assert.equal(hit('arrow'),18);
    assert.equal(hit('fireball'),20);assert.equal(hit('tnt'),20);
    assert.equal(hit('storm'),20);assert.equal(hit('void'),20);
    assert.equal(damage(m,b,a,20,'arrow'),0);
    assert.equal(damage(m,c,b,20,'melee'),20);
    assert.equal(damage(m,b,c,20,'melee'),18);
    a.armor=2;m.teams.red.upgrades.protection=true;
    assert.equal(hit('arrow',30),15);
    assert.equal(hit('melee',20),10);
    a.shieldUntil=200;assert.equal(hit('melee'),4);
    a.shieldUntil=0;a.armor=0;m.teams.red.upgrades.protection=false;
    a.x=-19.49;assert.equal(hit('melee'),20);
    a.x=26;assert.equal(hit('arrow'),20);
    a.x=-26;m.teams.red.bed=false;assert.equal(hit('arrow'),20);
    m.teams.red.bed=true;a.y=-1;assert.equal(hit('arrow'),20);
  }
});

test('rush warns both teams exactly 10 seconds ahead, freezes, resumes and never issues twice',()=>{
  for(const mapId of maps){
    const m=game({mapId});
    const [a,b]=m.players;
    Object.assign(a,{x:0,z:0});Object.assign(b,{x:0,z:0});
    tick(m,79950);assert.equal(rushHint(m),'');
    tick(m,80000);assert.deepEqual(m.rush,{number:1,due:90000,issued:false,added:0});
    for(const p of [a,b])assert.equal(rushHint({...visibleGame(m,p),rush:m.rush}),'中岛加矿 +2 绿宝石 · 10 秒');
    tick(m,89950);assert.match(rushHint(m),/1 秒/);
    m.paused=true;
    const frozen=structuredClone(m);
    assert.deepEqual(mineTick(m),[]);assert.deepEqual(m,frozen);
    const resumed=JSON.parse(JSON.stringify(m));resumed.paused=false;
    const drops=tick(resumed,90000);
    assert.equal(drops.length,3); // scheduled ore, then the two limited bonus units
    assert.deepEqual(drops.map(d=>d.id),[a.id,b.id,a.id]);
    assert.equal(resumed.rush.added,2);assert.ok(resumed.rush.issued);
    assert.equal(rushHint(resumed),'中岛加矿 +2 绿宝石');
    const replay=JSON.parse(JSON.stringify(resumed));
    assert.deepEqual(mineTick(replay),[]);
    assert.deepEqual(replay.players.map(p=>p.bag.emerald),[3,2]);
    tick(replay,92400);assert.equal(rushHint(replay),'');
    tick(replay,170000);assert.equal(replay.rush.number,2);
    tick(replay,180000);assert.deepEqual(replay.rush,{number:2,due:180000,issued:true,added:2});
    assert.equal(replay.players.reduce((n,p)=>n+p.bag.emerald,0),10);
    tick(replay,890000);assert.equal(rushHint(replay),'');
  }
});

test('rush shares capacity and queue with normal production; no pending overflow',()=>{
  for(const held of [2,3,4]){
    const m=game(),g=m.mines.find(g=>g.id==='center');
    g.count=held;g.nextAt=held===4?null:90000;
    tick(m,80000);tick(m,90000);
    assert.equal(g.count,4);assert.equal(g.nextAt,null);
    assert.equal(m.rush.added,held===2?1:0);
    m.players[1].x=0;m.players[1].z=0;
    tick(m,90050);
    assert.equal(m.players[1].bag.emerald,4);assert.equal(g.nextAt,120050);
    assert.equal(tick(m,90050).length,0);
    m.players[0].x=0;m.players[0].z=0;
    tick(m,170000);tick(m,180000);
    assert.equal(m.players[1].bag.emerald,8);
    assert.equal(m.players[0].bag.emerald,0);
  }
});

test('direct kills transfer only capped, rounded iron and gold; private/team chests and other resources stay isolated',()=>{
  for(const [iron,gold] of [[0,0],[1,1],[3,5],[31,7],[32,8],[253,59]]){
    const m=game({size:2});
    const [a,b,c,d]=m.players;
    stock(c,iron+3,gold+4);Object.assign(c,BASES.blue.shop);
    assert.ok(action(m,c,{type:'chest',item:'iron',origin:'store',target:'private',n:3,seq:1}).ok);
    assert.ok(action(m,c,{type:'chest',item:'gold',origin:'store',target:'team',n:4,seq:2}).ok);
    Object.assign(c,{sword:1,pick:1,bow:true,armor:2});c.bag.tnt=1;
    damage(m,a,c,200);resolve(m);
    const got=[Math.min(16,Math.floor(iron/2)),Math.min(4,Math.floor(gold/2)),0,0];
    assert.deepEqual(ores(a),got);
    assert.deepEqual(ores(c),[0,0,0,0]);
    assert.deepEqual(ores(b),[0,0,0,0]);assert.deepEqual(ores(d),[0,0,0,0]);
    assert.deepEqual([a.sword,a.pick,a.bow,a.armor,a.bag.tnt],[0,0,false,0,0]);
    assert.equal(c.chest.iron,3);assert.equal(m.teams.blue.chest.gold,4);
    assert.equal(a.kills,1);
    const other=visibleGame(m,c).players.find(q=>q.id===a.id);
    assert.ok(!Object.hasOwn(other,'loot')&&!Object.hasOwn(other,'bag'));
    const reloaded=JSON.parse(JSON.stringify(m));
    resolve(reloaded);reloaded.time=5000;resolve(reloaded);resolve(reloaded);
    assert.deepEqual(ores(reloaded.players[0]),got);
    assert.equal(reloaded.players[0].kills,1);
  }
});

test('void credit ends immediately after 10 s, ignores non-damaging shoves and never persists across lives',()=>{
  for(const ms of [9950,10000,10050]){
    const m=game(),[a,b]=m.players;
    stock(b);damage(m,a,b,10);b.y=-8.1;m.time=ms;resolve(m);
    assert.deepEqual(ores(a),ms<=10000?[6,3,0,0]:[0,0,0,0]);
    m.time+=5000;resolve(m);stock(b);b.y=-9;resolve(m);
    assert.deepEqual(ores(a),ms<=10000?[6,3,0,0]:[0,0,0,0]);
  }
  const m=game({variant:'magic'}),[a,b]=m.players;
  stock(b);b.x=a.x+1;b.z=a.z;
  assert.ok(cast(m,a,{visible:()=>true}).ok);
  b.y=-9;resolve(m);
  assert.deepEqual(ores(a),[0,0,0,0]);
});

test('same-tick mutual deaths never pay, independent of seat order; a surviving killer may earn two separate drops',()=>{
  for(const reverse of [false,true]){
    const m=game({size:2}),[a,b,c,d]=m.players;
    stock(a);stock(c);stock(d,45,20);
    damage(m,a,c,100);damage(m,c,a,100);
    damage(m,b,d,100);
    if(reverse)m.players.reverse();
    resolve(m);
    assert.ok(!a.loot&&!c.loot);assert.deepEqual(ores(a),[0,0,0,0]);assert.deepEqual(ores(c),[0,0,0,0]);
    assert.deepEqual(ores(b),[16,4,0,0]);assert.equal(b.kills,1);
    m.time=5000;resolve(m);
    assert.deepEqual(ores(a),[0,0,0,0]);assert.deepEqual(ores(c),[0,0,0,0]);
  }
  const m=game({size:2}),[a,,c,d]=m.players;
  stock(c);stock(d);damage(m,a,c,100);damage(m,a,d,100);resolve(m);
  assert.deepEqual(ores(a),[12,6,0,0]);assert.deepEqual(a.loot,{at:0,iron:12,gold:6});
});

test('self-damage, storm, quit, friendly fire, posthumous arrow and pre-respawn damage grant no ore',()=>{
  for(const cause of ['self','storm','exit','friendly','posthumous','newLife','forfeit']){
    const m=game({size:2}),[a,,c,d]=m.players;
    stock(c);damage(m,a,c,5);c.hp=5;
    switch(cause){
      case 'self':damage(m,c,c,5,'tnt');break;
      case 'storm':m.time=721000;damage(m,a,c,1);storm(m,()=>false,1000);break;
      case 'exit':quit(m,c);break;
      case 'friendly':assert.equal(damage(m,d,c,100),0);break;
      case 'posthumous':a.hp=0;resolve(m);damage(m,a,c,100,'arrow');break;
      case 'newLife':a.hp=0;resolve(m);m.time=5000;resolve(m);c.y=-9;break;
      case 'forfeit':quit(m,a);c.y=-9;break;
    }
    resolve(m);assert.deepEqual(ores(a),[0,0,0,0],cause);assert.deepEqual(ores(d),[0,0,0,0]);
    assert.ok(!a.loot,cause);
  }
});

test('persisted pre-drop, post-drop and post-kill checkpoints never double issue rewards',t=>{
  const dir=mkdtempSync(join(tmpdir(),'arcade-defense-'));
  let store=new ArcadeStore(dir);
  t.after(()=>{store.close();rmSync(dir,{recursive:true,force:true});});
  let m=game({duties:['builder','guard']});
  for(const p of m.players)p.id=store.seat('room',p.id).id;
  const reopen=()=>{
    store.save('room',m,{enter:true});store.close();
    store=new ArcadeStore(dir);m=store.load('room');assert.equal(m.id,'defense');
  };
  for(const p of m.players)Object.assign(p,{x:0,z:0});
  tick(m,80000);m.paused=true;reopen();
  assert.equal(rushHint(m),'中岛加矿 +2 绿宝石 · 10 秒');
  assert.deepEqual(mineTick(m),[]);
  m.paused=false;tick(m,90000);reopen();
  assert.deepEqual(mineTick(m),[]);
  assert.deepEqual(m.players.map(p=>p.bag.emerald),[3,2]);
  const [a,b]=m.players;
  stock(b,37,13);damage(m,a,b,200);resolve(m);reopen();
  resolve(m);assert.deepEqual(ores(m.players[0]),[16,4,0,3]);
  assert.deepEqual(ores(m.players[1]),[0,0,0,0]);
  assert.equal(m.players[0].bag.cloud,20);assert.equal(m.players[0].kills,1);
  assert.equal(m.players[1].duty,'guard');assert.equal(m.players[1].respawnAt,95000);
});

test('posthumous nonlethal projectile cannot pay the shooter after a revival',()=>{
  const m=game(),[a,b]=m.players;
  a.hp=0;resolve(m);stock(b);
  m.time=100;damage(m,a,b,20,'arrow');
  m.time=5000;resolve(m);
  b.y=-9;m.time=5050;resolve(m);
  assert.deepEqual(ores(a),[0,0,0,0]);
});

test('bot kit and loot use identical limits, hiding the totals from opponents',()=>{
  const m=game({practice:'solo'}),[p,bot]=m.players;
  assert.ok(bot.bot);assert.equal(bot.bag.cloud,16);
  stock(p,77,28);damage(m,bot,p,100);resolve(m);
  assert.deepEqual(ores(bot),[16,4,0,0]);
  assert.equal(visibleGame(m,p).players.find(q=>q.id===bot.id).loot,undefined);
  m.time=8000;resolve(m);
  damage(m,p,bot,100);resolve(m);
  assert.deepEqual(ores(p),[8,2,0,0]);assert.deepEqual(ores(bot),[0,0,0,0]);
});
