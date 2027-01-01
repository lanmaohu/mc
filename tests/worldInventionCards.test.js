import test from 'node:test';
import assert from 'node:assert/strict';
import { WorldDraft, openLibrary } from '../scripts/worldWorkshop/draft.js';
import { inventionExamples } from '../scripts/worldWorkshop/inventions.js';
import {
  cardIssue, checkCard, checkCards, describeCard, isInvention, isShared, parseLocal, restriction, toRule,
} from '../scripts/worldWorkshop/rules.js';

function read(text) {
  const {cards,issues}=parseLocal(text);
  assert.deepEqual(issues,[],text);
  assert.equal(cards.length,1,text);
  return cards[0];
}
const [block,potion,combo]=inventionExamples.map(({text})=>read(text));
const change = (card,fields) => ({...card,effect:{...card.effect,...fields}});
const vision={kind:'vision',duration:10};
const damage={kind:'damage',amount:5};
const heal={kind:'heal',amount:10};

test('IN-1 · spoken growth, one contact and repeated phases depend on verbs, independent of the name',()=>{
  for (const name of ['仙人掌','极光刺','琥珀叶','晨霜果']) {
    const card=read('我现在在 AI 的创造工坊里面，能够增加'+name+'方块。它会过一段时间长出'+name+
      '，你离它一格或者挨着它，就会被扎一下，掉五滴血。过一段时间它就会凋谢，但再过一段时间，它也会再长出'+name+'。');
    assert.deepEqual(card,{format:2,trigger:{kind:'build',target:'sand',count:1},condition:'any',
      effect:{kind:'block',name,color:'#3DC876',shape:'plant',delay:10,duration:15,rest:10,radius:1,effects:[damage]}});
  }
  const ring=read('做一个叫霞影的紫色方块，用泥土当底座，圆环，三秒后激活，激活12秒，休眠7秒后再生，靠近两格回复十点生命，并获得夜视十秒。');
  assert.deepEqual(ring.trigger,{kind:'build',target:'dirt',count:1});
  assert.deepEqual(ring.effect,{kind:'block',name:'霞影',color:'#A05BF2',shape:'ring',
    delay:3,duration:12,rest:7,radius:2,effects:[heal,vision]});
  assert.equal(read('放石头长出浮光，靠近获得夜视').effect.name,'浮光');
  const seeded=read('每放置 1 块沙子，种下风铃草方块，10 秒后长成，成熟 15 秒后凋谢，10 秒后再生。靠近 1 格扣 5 点生命。');
  assert.equal(seeded.effect.name,'风铃草');
  assert.equal(seeded.effect.shape,'plant');
  assert.deepEqual(seeded.effect.effects,[damage]);
  const totem=read('创造一种方块，叫「潮光」，放置原木，青色石柱，3格内的玩家获得10秒的夜视');
  assert.equal(totem.effect.shape,'pillar');
  assert.deepEqual(totem.effect.effects,[vision]);
});

test('IN-1 · custom drinks and named rules combine different effects and gates',()=>{
  const tonic=read('做一瓶叫晨星的药水，红色长瓶，喝下回血10点、提速百分之二十持续5秒并跳高30%持续10秒，冷却9秒');
  assert.deepEqual(tonic.trigger,{kind:'use'});
  assert.deepEqual(tonic.effect,{kind:'potion',name:'晨星',shape:'tall',color:'#F45156',cooldown:9,effects:[
    heal,{kind:'speed',percent:20,duration:5},{kind:'jump',percent:30,duration:10}]});
  assert.equal(read('喝下蓝色银雾药水，回血并加速').effect.name,'银雾');
  const drink=read('每喝两瓶药水，夜里跳得更高');
  assert.deepEqual(drink.trigger,{kind:'drink',count:2});
  assert.equal(drink.condition,'night');
  const gate=read('玩法「风之歌」，每击败三只怪，若生命不高于一半，回复10点生命并获得夜视10秒');
  assert.deepEqual(gate.trigger,{kind:'kill',count:3,target:'any'});
  assert.equal(gate.condition,'half');
  assert.deepEqual(gate.effect,{kind:'combo',name:'风之歌',effects:[heal,vision]});
  const mixed=read('创建玩法「昼行」，仅在白天，每挖两块天然铁矿，加速４０％持续１１秒并恢复１５点生命。');
  assert.deepEqual(mixed.trigger,{kind:'mine',target:'ironOre',count:2});
  assert.equal(mixed.condition,'day');
});

test('IN-1/3 · descriptions preserve names, shapes, appearances, triggers, gates and timer extremes',()=>{
  const cards=[block,potion,combo];
  for (const target of ['stone','sand','tree','dirt']) {
    for (const shape of ['plant','crystal','cube','pillar','ring']) {
      cards.push({...change(block,{shape,color:'#fA01bc',name:'星河·a B_9-z',delay:60,duration:120,rest:60,
        radius:4,effects:[damage,vision]}),trigger:{kind:'build',target,count:1}});
    }
  }
  for (const shape of ['round','flask','tall']) cards.push(change(potion,{shape,cooldown:60}));
  for (const trigger of [{kind:'every',interval:5},{kind:'dawn'},{kind:'night'},{kind:'hurt'},
    {kind:'mine',target:'any',count:50},{kind:'build',target:'any',count:2},
    {kind:'drink',count:5},{kind:'kill',target:'ironWarden',count:20}]) {
    for (const condition of ['any','half','night','day']) cards.push({...combo,trigger,condition});
  }
  for (const card of cards) {
    assert.equal(isInvention(card),true);
    assert.equal(isShared(card),true);
    assert.equal(restriction(card,'solo'),'');
    assert.equal(restriction(card,'freeplay'),'');
    assert.match(restriction(card,'survival'),/生存房/);
    assert.deepEqual(read(describeCard(card)),card);
  }
});

test('IN-3 · copies are independent, mixed saves survive reload, conflicts never partially apply',()=>{
  const old=read('入夜时夜视10秒');
  const cards=[old,block,potion,combo,change(potion,{name:'  晨曦  '})];
  const expected=checkCards(cards);
  assert.equal(expected[4].effect.name,'晨曦');
  assert.deepEqual(parseLocal(expected.map(describeCard).join('')).cards,expected);
  for (const mutate of [toRule(potion),checkCard(potion),checkCards([potion])[0]]) {
    mutate.effect.effects[0].amount=5;
    mutate.effect.effects.pop();
    assert.equal(potion.effect.effects[0].amount,10);
    assert.equal(potion.effect.effects.length,2);
  }
  assert.equal(checkCards([potion,change(combo,{name:' '+potion.effect.name+' '})]),null);
  assert.equal(checkCards([block,change(block,{name:'新名字'})]),null);
  assert.equal(checkCards([potion,change(potion,{name:'二'}),change(potion,{name:'三'})]),null);
  const data=new Map(),storage={getItem:k=>data.get(k)??null,setItem:(k,v)=>data.set(k,v)};
  const library=()=>openLibrary('owner',storage);
  const draft=new WorldDraft();
  assert.ok(draft.append(cards,'林中奇遇'));
  assert.equal(draft.append([old]),false);
  assert.ok(draft.toggle(1));
  library().save(draft.current);
  assert.deepEqual(library().works[0].cards,expected);
  assert.equal(library().works[0].selected[1],false);
});

test('IN-4 · reject malformed fields and unsupported combinations before copying nested data',()=>{
  const fail=()=>assert.fail('read accessor');
  const accessor=Object.defineProperty({...vision},'duration',{get:fail});
  const invalid=[
    {...block,condition:'half'}, {...potion,condition:'night'}, {...combo,condition:'rain'},
    {...block,trigger:{...block.trigger,count:2}}, {...block,trigger:{...block.trigger,target:'any'}},
    {...potion,trigger:{kind:'drink',count:1}}, {...combo,trigger:{kind:'use'}},
    {...combo,trigger:{kind:'drink',count:6}}, {...combo,trigger:{kind:'drink',count:1,target:'all'}},
    {...read('入夜时下雨10秒'),condition:'night'},
    change(block,{shape:'flask'}),change(potion,{shape:'ring'}),change(combo,{cooldown:10}),
    change(potion,{effects:[damage]}),change(combo,{effects:[damage]}),
    change(potion,{cooldown:4}),change(potion,{cooldown:61}),
    change(block,{delay:61}),change(block,{delay:1.5}),change(block,{delay:-1}),
    change(block,{duration:1}),change(block,{rest:5}),change(block,{duration:121,rest:10}),
    change(block,{duration:1,rest:61}),change(block,{radius:0}),change(block,{radius:5}),
  ];
  for (const name of ['  ','<img>', 'a\nb', 'a\u202eb', '命'.repeat(17), {}, null]) invalid.push(change(block,{name}));
  for (const color of ['#FFF','#RRGGBB','url(abc)',12,'#abcd0011']) invalid.push(change(potion,{color}));
  for (const effects of [[],[heal,damage],[vision,vision],[damage,{...damage,amount:7}],new Array(1),
    [accessor],Object.defineProperty([vision],'0',{get:fail}),Object.assign([vision],{script:'x'}),
    [{...vision,extra:0}], [combo.effect], [{kind:'drop',item:'iron'}], [{kind:'drink'}],
    [{...damage,amount:0}], [{...damage,amount:21}], [{...heal,amount:9}],
    [{kind:'jump',duration:30,percent:33}], [{kind:'speed',duration:1,percent:'20'}],
    [{...vision,duration:31}], [heal,vision,...combo.effect.effects]]) invalid.push(change(block,{effects}));
  for (const card of invalid) {
    assert.ok(cardIssue(card));
    assert.equal(checkCard(card),null);
    assert.equal(checkCards([card]),null);
  }
});

test('IN-4 · no silent omission of illegal amounts, triggers, scripts, conditions or effects',()=>{
  for (const bad of [
    '方块「A」，靠近5格扣5点生命', '方块「A」，每放两块沙子，靠近1格扣5点生命',
    '每放2块沙子种下新月方块，靠近1格扣5点生命', '方块「A」，靠近2格扣99血',
    '药水「B」，喝下传送到城堡', '药水「B」，喝下回复10点生命且无限飞行',
    '玩法「C」，下雨时每喝一瓶药水获得夜视', '玩法「C」，每喝6瓶药水加速20%',
    '药水「B」，喝下加速33%持续5秒', '玩法「C」，每隔8秒获得夜视',
    '方块「A」，靠近1格每秒扣5点生命', '方块「A」，获得夜视并执行脚本',
    '药水「B」，回血5点，冷却10秒，冷却15秒', '玩法「C」，受伤时喝下一瓶药水',
  ]) {
    const result=parseLocal('入夜时夜视10秒。'+bad);
    assert.deepEqual(result.cards,[],bad);
    assert.ok(result.issues[0],bad);
  }
});
