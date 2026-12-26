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
