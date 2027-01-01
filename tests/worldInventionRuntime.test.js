import test from 'node:test';
import assert from 'node:assert/strict';
import {WorldRules} from '../scripts/worldWorkshop/runtime.js';
import {WorldDraft, openLibrary} from '../scripts/worldWorkshop/draft.js';
import {parseLocal} from '../scripts/worldWorkshop/rules.js';

const day = {night:false,health:40,maxHealth:100};
const night = {...day,night:true};
const drink = {kind:'drink',count:2};
const jump = {kind:'jump',percent:40,duration:3};
const vision = {kind:'vision',duration:7};
const speed = {kind:'speed',percent:15,duration:2};
const bottle = {format:2,trigger:{kind:'use'},condition:'any',effect:{
  kind:'potion',name:'星沙露',shape:'flask',color:'#2D95CA',cooldown:5,effects:[speed,{kind:'heal',amount:5}]
}};
const trail = {format:2,trigger:drink,condition:'night',effect:{kind:'combo',name:'观星步',effects:[jump,vision]}};

test('IN-2 two independent bottle slots, night gate, count, mixed durations, owner limits and stop', () => {
  let now = 0;
  const applied = [], limits = {};
  const options = {limits,now:()=>now,apply(e){ applied.push(e); return {ok:true}; }};
  const rules = new WorldRules(options);
  const other = {...bottle,effect:{...bottle.effect,name:'花酿',effects:[vision]}};
  assert.equal(rules.start([trail],night),false);
  const cards = [trail, bottle, other];
  assert.ok(rules.start(cards,day));
  assert.deepEqual(rules.state().potions.map(p => [p.index,p.remaining]),[[1,0],[2,0]]);
  for (const i of ['1',0,3,-1,1.5]) assert.equal(rules.drink(i,day),false);
  assert.ok(rules.drink(1,day));
  assert.equal(rules.drink(1,night),false);
  assert.equal(rules.state().progress[0].count,1);
  assert.ok(rules.drink(2,day));
  assert.equal(rules.state().progress[0].count,0);
  assert.ok(!rules.state().effects.some(b=>b.effect==='jump'));
  assert.equal(applied.length,1);
  rules.stop();
  assert.equal(rules.state().potions,undefined);
  assert.deepEqual(rules.state().effects,[]);
  assert.equal(rules.drink(1,day),false);
  const restarted = new WorldRules(options);
  assert.ok(restarted.start(cards,night));
  now=4999;
  assert.equal(restarted.state().potions[0].remaining,1);
  assert.equal(restarted.drink(1,night),false);
  now=5000;
  assert.ok(restarted.drink(1,night));
  assert.ok(restarted.drink(2,night));
  assert.deepEqual(applied,[{kind:'heal',amount:5},{kind:'heal',amount:5}]);
  assert.deepEqual(restarted.state().effects.map(b=>b.effect).sort(),['jump','speed','vision']);
  restarted.tick(3,night);
  assert.deepEqual(restarted.state().effects,[{effect:'vision',remaining:4,percent:0}]);
  restarted.tick(4,night);
  assert.deepEqual(restarted.state().effects,[]);
});

test('IN-2 one drink resolves all conditions first, takes the best simultaneous heal and never loops', () => {
  const calls=[];
  const rules=new WorldRules({apply(effect){calls.push(effect);return {ok:true};}});
  const card={...trail,condition:'half',trigger:{...drink,count:1},
    effect:{...trail.effect,effects:[{kind:'heal',amount:20},vision]}};
  assert.ok(rules.start([card,bottle],day));
  assert.equal(rules.drink(1,{...day,health:0}),false);
  assert.ok(rules.drink(1,day));
  assert.deepEqual(calls,[{kind:'heal',amount:20}]);
  assert.match(rules.state().results[0].message,/观星步/);
  assert.match(rules.state().results[1].message,/星沙露/);
  assert.equal(rules.state().effects.length,2);
});

test('IN-2 independent gameplay counts real events once and respects conditions', () => {
  const rules=new WorldRules();
  const build={...trail,trigger:{kind:'build',target:'dirt',count:2},condition:'day'};
  const event={kind:'build',source:'manual',target:'dirt',x:1,y:15,z:2,id:1};
  assert.ok(rules.start([build],day));
  assert.ok(rules.event(event,day));
  assert.equal(rules.event(event,day),false);
  assert.deepEqual(rules.state().effects,[]);
  assert.ok(rules.event({...event,x:2,id:2},day));
  assert.deepEqual(rules.state().effects.map(e=>e.effect),['jump','vision']);
});

test('IN-3 mixed drafts preserve nested data and selection across reload, edit, undo and deletion', () => {
  const map=new Map();
  const storage={getItem:key=>map.get(key)??null,setItem:(key,value)=>map.set(key,value)};
  const library=()=>openLibrary('author',storage);
  const old={name:'早期作品', cards:parseLocal('天亮时夜视 20 秒').cards,selected:[true]};
  library().save(old);
  const draft=new WorldDraft();
  const additions=structuredClone([bottle,trail]);
  assert.ok(draft.append(additions,'星空'));
  additions[0].effect.effects[0].percent=50;
  assert.equal(draft.current.cards[0].effect.effects[0].percent,15);
  draft.toggle(1);
  library().save(draft.current);
  const reopened=library();
  assert.deepEqual(reopened.works,[draft.current,old]);
  assert.ok(draft.edit(0,{...bottle,effect:{...bottle.effect, name:'湖光'}}));
  assert.equal(draft.playable()[0].effect.name,'湖光');
  draft.undo();
  assert.deepEqual(draft.current,reopened.works[0]);
  assert.ok(draft.append(parseLocal('每10秒加速20%持续4秒；入夜时夜视20秒；受伤时跳得更高25%持续5秒').cards));
  assert.equal(draft.current.cards.length,5);
  assert.equal(draft.append(old.cards),false);
  reopened.remove('星空');
  assert.deepEqual(library().works,[old]);
});
