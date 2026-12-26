import assert from 'node:assert/strict';
import test from 'node:test';
import {QuestWorld, siegeRoute} from '../scripts/questWorld.js';

const site = {x:0,z:0,baseY:10};
const clock = {timeOfDay:0.59,dayCount:4};
const night = {timeOfDay:0.6,dayCount:4};
const dawn = {timeOfDay:0,dayCount:5};
const read = (x,y,z) => y === 10 ? 3 : 0;
function setup(options = {}) {
  let now = 0;
  const game = new QuestWorld({clock, read, now:()=>now, persist:()=>true, ...options});
  const player = {x:0,y:12,z:12,alive:true,name:'A'};
  const actors = new Map([['A',player],['B',{...player,name:'B',hidden:true}]]);
  game.updateContext(site,actors);
  const join = key => game.command(key,{action:'join',round:game.round()});
  join('A');
  return {game, join, actors, player, step(c = night, skip = '') {now += 100;game.tick(c,skip);}};
}

test('A1/A2 anonymous roles and no locations, late join and contribution with no duplicate kills',()=>{
  const {game,step,join} = setup();
  join('A');step();join('B');
  const state = game.snapshot('A');
  assert.deepEqual(state.roster,[{name:'A',role:''},{name:'匿名队友',role:''}]);
  const mob = state.event.mobs[0].id;
  assert.ok(game.hit('A',mob,20)); assert.ok(game.hit('B',mob,30)); assert.ok(!game.hit('A',mob,20));
  step(dawn);
  assert.equal(game.snapshot('A').report.assists,1);
  assert.equal(game.snapshot('B').report.kills,1);
  assert.equal(game.snapshot('A').won,true);
  assert.equal(game.snapshot('B').won,true);
  assert.equal(game.snapshot('A').event,null);
});

test('A3 three advancing waves break the flag, one round per night and no spectator entities',()=>{
  const {game,step,join} = setup();
  for (let i=0;i<295;i++) {
    step({...night,timeOfDay:0.6+0.4*i/300});
    assert.equal(game.snapshot('B').event,null);
  }
  assert.equal(game.snapshot('A').report.outcome,'loss');
  assert.equal(game.mobs.size,0);
  join('A');step(clock,'manual');step();
  assert.equal(game.run,null);
  assert.equal(game.snapshot('A').won,false);
});

test('A3 skips, full exits, no attendance and obstructed gates never grant victory',()=>{
  for (const cause of ['sleep','manual']) {
    const {game,step} = setup();step();step(dawn,cause);
    assert.equal(game.snapshot('A').report.reason,cause);assert.equal(game.snapshot('A').won,false);
  }
  const {game,step,player} = setup();
  player.x=100;step();assert.equal(game.run,null);assert.match(game.message,/无人/);
  assert.equal(siegeRoute(site,(x,y,z)=> z === 20 ? 3 : read(x,y,z)),null);
  const blocked = setup();blocked.step();
  blocked.game.read=(x,y,z)=> z === 21 ? 3 : read(x,y,z);
  blocked.step();assert.equal(blocked.game.snapshot('A').report.reason,'blocked');
  const exit=setup();exit.step();
  exit.game.command('A',{action:'leave',round:exit.game.round()});
  assert.equal(exit.game.snapshot('A').report.reason,'left');
});

test('A4/A5 committed outcomes survive takeover, failures retry without replaying settlement',()=>{
  const saves=[];
  let ok=true;
  const {game,step,actors,player} = setup({persist:data=>{if(ok)saves.push(structuredClone(data));return ok;}});
  step();actors.delete('A');step();actors.set('A',{...player});
  for(let i=0;i<59;i++) step();
  ok=false;step(dawn);
  assert.equal(game.snapshot('A').failed,true);
  assert.equal(game.snapshot('A').won,false);
  ok=true;game.retry();game.retry();step(dawn);
  assert.equal(saves.length,2);
  const restored=setup({data:saves.at(-1)}).game;
  assert.equal(restored.snapshot('A').won,true);
  assert.equal(restored.snapshot('A').report.guardSec,6);
  assert.equal(restored.snapshot('B').report,undefined);
});

test('A3 start gate, death, return grace and late arrival use current coordinates',()=>{
  for(const [z,alive,start] of [[27,true,true],[27.01,true,false],[12,false,false]]) {
    const {game,player,step} = setup();
    Object.assign(player,{z,alive});step();
    assert.equal(!!game.run,start);
    if (!start) assert.match(game.message,/改约下一夜/);
  }
  const {game,step,player,join,actors}=setup();step();
  actors.get('B').z=28;join('B');assert.equal(game.targets('B').length,0);
  actors.get('B').z=27;assert.equal(game.targets('B').length,1);
  for (const p of actors.values()) p.alive=false;
  for (let i=0;i<95;i++) step({...night,timeOfDay:0.6+i/750});
  assert.equal(game.run.state.wave,2);
  player.alive=true;step({...night,timeOfDay:0.728});
  assert.equal(game.run.state.absentSince,null);
  player.alive=false;
  for (let i=0;i<101;i++) step({...night,timeOfDay:0.73+i/750});
  assert.equal(game.snapshot('A').report.reason,'empty');
});

test('A3 avoid obstructed floor and relocate flag, no route means stop with explanation',()=>{
  const route=siegeRoute(site,(x,y,z)=> x===0 && [18,12].includes(z) ? 3 : read(x,y,z));
  assert.notEqual(route.at(-1).x,0);
  assert.ok(!route.some(p=>p.x===0 && p.z===18));
  const {game,step}=setup({read:(x,y,z)=>z===19?3:read(x,y,z)});
  step();assert.equal(game.run,null);assert.match(game.message,/挡住/);
});

test('A4 grant boundary and private saved record survive reload, late results do not count',()=>{
  for(const [ticks,x,alive,win] of [[49,5,true,false],[50,5,true,true],[55,5.01,true,false],[52,4,false,false]]) {
    const {game,player,step}=setup();
    player.x=x;
    step();
    const id=game.run.id;
    for(let i=1;i<ticks;i++) step();
    player.alive=alive;
    const savedTime=game.run.stats.get('A').guardMs;
    player.x=6;
    step(dawn);
    const state=game.snapshot('A');
    assert.equal(state.report.guardSec,Math.floor(savedTime/1000));
    assert.equal(state.won,win);
    assert.equal(game.snapshot('B').report,undefined);
    assert.equal(game.command('A',{action:'join',round:id}),'stale');
    game.finish('win','dawn');
    const restored=setup({data:JSON.parse(JSON.stringify(game.data))}).game;
    assert.equal(restored.snapshot('A').won,win);
    assert.deepEqual(restored.snapshot('A').report,state.report);
    assert.equal(restored.snapshot('B').won,false);
  }
});

test('A4 assist expires after 10 seconds, repeated snapshots and repeated hits do not multiply it',()=>{
  for(const elapsed of [10000,10001]){
    let now=0;
    const {game,step,join}=setup({now:()=>now});step();join('B');
    const id=[...game.mobs.keys()][0];
    game.hit('A',id,5);game.hit('A',id,5);
    now=elapsed;game.hit('B',id,30);game.hit('B',id,30);step(dawn);
    const first=game.snapshot('A');
    assert.equal(first.report.assists,elapsed===10000?1:0);
    assert.equal(first.won,elapsed===10000);
    assert.equal(game.snapshot('B').report.kills,1);
    assert.deepEqual(game.snapshot('A'),first);
  }
});
