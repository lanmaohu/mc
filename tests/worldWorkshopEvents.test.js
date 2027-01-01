import assert from 'node:assert/strict';
import test from 'node:test';
import { terrainBlocks as blocks } from '../scripts/voxelTerrain.js';
import { blockEvent, killEvent } from '../scripts/worldWorkshop/events.js';
import { WorldRules } from '../scripts/worldWorkshop/runtime.js';

const day = {night:false, health:65, maxHealth:100};
const night = {...day, night:true};
const ore = {x:0, y:2, z:3, before:blocks.ironOre.id, after:0, natural:blocks.ironOre.id, edited:false, action:'pickaxe'};
const mine = id => blockEvent({...ore, x:id, id});
const build = (id, x=id) => blockEvent({id, x, y:-1, z:0, before:0, after:blocks.stone.id, action:'place'});
const kill = (id, source='natural', target='patrolZombie') => killEvent({id, source, target, x:0.5, y:1, z:2});
const rule = (trigger, effect, condition='any') => ({format:2, trigger, condition, effect});
const kills = (count=1, target='any') => ({kind:'kill', target, count});
const heal = amount => ({kind:'heal', amount});
const weather = {kind:'weather', phase:'storm', duration:20};
const spawn = {kind:'spawn', mob:'patrolZombie', amount:3};
const jump = {kind:'jump', percent:30, duration:8};
const iron = {kind:'drop', item:'iron', amount:1, chance:50};
const tower = rule({kind:'build', target:'stone', count:10}, jump);
const treasure = rule({kind:'mine', target:'ironOre', count:3}, iron);
const defense = [rule({kind:'night'},weather),rule({kind:'night'},spawn),rule(kills(),heal(10))];

function session(cards, options={}) {
  const applied = [];
  const engine = new WorldRules({
    apply(effect,event,index) {
      applied.push({effect, event, index});
      return {ok:true};
    },
    ...options
  });
  assert.ok(engine.start(cards,day));
  return {applied,engine};
}

test('MW2-03 · only confirmed ordinary kills, day-night edges and one settlement per card', () => {
  const {engine, applied} = session(defense);
  engine.tick(1,night);
  engine.tick(29,night);
  assert.deepEqual(applied.map(a => a.effect), [weather,spawn]);
  assert.deepEqual(applied.map(a => a.index), [0,1]);
  for (const target of ['castleKing','largeCastleKing','player','pig','__proto__']) {
    assert.equal(kill(4,'natural',target),null);
  }
  assert.equal(kill(4,'assist'),null);
  assert.equal(engine.event(kill(5,'workshop'),night),true);
  assert.equal(engine.event(kill(5),night),false);
  assert.equal(applied.length,3);
  assert.equal(night.health+applied[2].effect.amount,75);
  assert.match(engine.state().notice,/10/);
  engine.tick(4,night);
  assert.equal(engine.state().notice,undefined);
  assert.equal(engine.state().results.length,3);
  engine.stop();
  assert.deepEqual(engine.state(),{running:false,next:null,effects:[]});
  assert.equal(engine.event(kill(6),day),false);
});

test('MW2-03 · strongest eligible heal only, clipped to actual maximum, no gain when dead or full', () => {
  const cards = [rule(kills(),heal(10)),rule(kills(1,'patrolZombie'),heal(20),'half')];
  const {engine,applied} = session(cards, {now:()=>0});
  engine.event(kill(0),{...day,health:100});
  assert.equal(applied.length,0);
  engine.event(kill(1),{...day,health:195,maxHealth:200});
  assert.equal(applied.length,1);
  assert.equal(applied[0].effect.amount+195,200);
  assert.equal(engine.state().results.length,2);
  assert.equal(engine.event(kill(2),{...day,health:0}),false);
  assert.equal(engine.state().running,false);
  const second = session(cards);
  second.engine.event(kill(3),{...day,health:100,maxHealth:200});
  assert.deepEqual(second.applied.map(a=>a.effect),[heal(20)]);
  assert.equal(second.applied[0].index,1);
  assert.match(second.engine.state().results[0].message,/最高/);
});

test('MW2-03 · owner limits debit only actual successful heals and persist after changing works', () => {
  const limits = {};
  let time=0;
  const now=()=>time;
  const responses=[{ok:false}, {ok:true,amount:15}];
  const cards=[rule(kills(),heal(20))];
  const first=session(cards,{limits,now,apply:()=>responses.shift()});
  first.engine.event(kill(1),day);
  first.engine.event(kill(2),day);
  assert.equal(responses.length,0);
  first.engine.stop();
  const {engine,applied}=session(cards,{limits,now});
  assert.equal(engine.event(kill(2),day),false);
  for (time of [1999,2000,4000,6000,8000,59999,60000]) engine.event(kill(time),day);
  assert.deepEqual(applied.map(a=>a.effect.amount),[20,20,5,15]);
});

test('MW2-04 · only manual removal of unedited natural ore produces a mining event', () => {
  for (const invalid of [
    {edited:true}, {edited:undefined}, {action:'tnt'}, {action:'place'}, {action:undefined},
    {after:blocks.tree.id}, {before:0}, {natural:blocks.coalOre.id}, {x:0.1}, {id:''},
    {before:blocks.stone.id,natural:blocks.stone.id}
  ]) assert.equal(blockEvent({id:1,...ore,...invalid}),null);
  for (const target of ['coalOre','ironOre','diamondOre']) {
    const id=blocks[target].id;
    assert.deepEqual(blockEvent({...ore, id, before:id,natural:id}),{id,x:0,y:2,z:3,kind:'mine',source:'natural',target});
  }
});

test('MW2-04 · one attempt per threshold, a miss, a failed condition and replay all consume the right turn', () => {
  let rolls=0;
  const {engine}=session([treasure,rule({kind:'mine',target:'any',count:2},jump,'half')], {
    apply(effect, event, index) {
      assert.deepEqual(effect,iron);
      assert.equal(index,0);
      assert.equal(event.id,++rolls*3);
      return rolls===1 ? {ok:false,message:'未抽中'} : {ok:true,message:'多掉落 1 个铁矿'};
    }
  });
  for (const id of [1,2]) assert.ok(engine.event(mine(id),day));
  assert.match(engine.state().notice,/生命高于/);
  assert.deepEqual(engine.state().progress[0],{label:'天然铁矿',count:2,total:3});
  assert.equal(engine.event(mine(2),day),false);
  const low={...day,health:50};
  engine.event(mine(3),low);
  assert.equal(rolls,1);
  assert.deepEqual(engine.state().effects,[]);
  assert.equal(engine.state().progress[0].count,0);
  assert.match(engine.state().notice,/未抽中/);
  engine.event(mine(4),low);
  assert.deepEqual(engine.state().effects,[{effect:'jump',percent:30,remaining:8}]);
  engine.event(mine(5),day);
  engine.event(mine(6),day);
  assert.equal(rolls,2);
  assert.deepEqual(engine.state().progress.map(p=>p.count),[0,0]);
  assert.match(engine.state().results[0].message,/1 个铁矿/);
});

test('MW2-04 · workshop and spawner kills cannot advance drops or weather, normal kills can', () => {
  const reward = {...iron,item:'coal'};
  const {engine,applied}=session([rule(kills(2),weather),rule(kills(2),reward),rule(kills(2),jump)]);
  for(const [id,source] of ['other','workshop'].entries()) engine.event(kill(id,source),day);
  assert.deepEqual(engine.state().progress.map(p=>p.count),[0,0,0]);
  assert.equal(engine.state().effects[0].effect,'jump');
  engine.event(kill(2,'natural','wingBomber'),day);
  assert.deepEqual(engine.state().progress.map(p=>p.count),[1,1,1]);
  engine.event(kill(3,'natural','arrowWraith'),day);
  assert.deepEqual(applied.map(a=>a.effect),[weather,reward]);
});

test('MW2-05 · one count per accepted placement, shared by matching cards, 10 per 10s, 60s per coordinate', () => {
  let time=0;
  const limits = {};
  const options={limits,now:()=>time};
  const {engine}=session([tower,rule({kind:'build',target:'any',count:5},{kind:'vision',duration:10})],options);
  const edit={id:1,x:0,y:0,z:0,before:0,after:3,action:'place'};
  for(const bad of [{action:'repair'},{before:3},{after:blocks.torch.id},{after:0},{after:blocks.ironOre.id}]) {
    assert.equal(blockEvent({...edit,...bad}),null);
  }
  assert.equal(engine.event(null,day),false);
  for(let i=1;i<=9;i++) assert.ok(engine.event(build(i),day));
  assert.deepEqual(engine.state().progress.map(p=>p.count),[9,4]);
  assert.equal(engine.event(build(10,1),day),false);
  assert.match(engine.state().notice,/同一位置/);
  assert.ok(engine.event(build(11),day));
  assert.deepEqual(engine.state().effects.map(e=>e.effect),['jump','vision']);
  engine.tick(8,day);
  assert.deepEqual(engine.state().effects.map(e=>e.effect),['vision']);
  const other=session([tower],options).engine;
  time=9999;
  assert.equal(other.event(build(12),day),false);
  assert.match(other.state().notice,/10 秒/);
  time=10000;
  assert.equal(other.event(build(12),day),false);
  assert.ok(other.event(build(13),day));
  time=59999;
  assert.equal(other.event(build(14,1),day),false);
  time=60000;
  assert.ok(other.event(build(15,1),day));
  assert.equal(other.state().progress[0].count,2);
  assert.ok(session([tower]).engine.event(build(15,1),day));
});

test('MW2-06 · survival rejects room effects and oversized heals atomically, with distinct 3s / 30 point limits', () => {
  let time=0;
  const {engine,applied}=session([defense[2]],{mode:'survival', now:()=>time});
  for(const card of [defense[0], defense[1], treasure,rule(kills(),heal(15))]) {
    assert.equal(engine.start([card],day),false);
  }
  for (time of [0,2999,3000,6000,9000,59999,60000]) engine.event(kill(time),day);
  assert.equal(applied.length,4);
  assert.ok(applied.every(a=>a.effect.amount===10));
});

test('MW2-09 · initial dark, paused edges and missed time do not queue storms or waves', () => {
  const {engine,applied}=session([rule({kind:'every',interval:30},spawn),rule({kind:'night'},weather)]);
  engine.sync(night);
  engine.tick(29.9,night);
  assert.equal(applied.length,0);
  engine.tick(0.1,night);
  engine.tick(121,night);
  assert.equal(applied.length,2);
  assert.notEqual(applied[0].event.id,applied[1].event.id);
  assert.equal(engine.state().next,29);
  engine.tick(1,day);
  engine.tick(1,night);
  assert.equal(applied[2].effect.kind,'weather');
  engine.tick(1,{...day,health:0});
  assert.equal(engine.state().running,false);
});
