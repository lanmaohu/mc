import test from 'node:test';
import assert from 'node:assert/strict';
import {checkCard,checkCards,toRule,isShared,restriction,parseLocal,describeCard} from '../scripts/worldWorkshop/rules.js';
import {examples,v2Examples,openLibrary} from '../scripts/worldWorkshop/draft.js';

const [night,mine,build]=v2Examples.map(x=>parseLocal(x.text).cards);
const [weather,spawn,heal]=night;
const [drop]=mine;
function card(trigger,effect) {
  return {format:2,trigger,condition:'any',effect};
}

test('MW2-01/02 three editable samples round-trip without permission changes',()=>{
  assert.deepEqual([night.length,mine.length,build.length],[3,1,1]);
  assert.deepEqual(night.map(isShared),[true,true,false]);
  assert.equal(drop.effect.item,'iron');
  for (const c of [...night,drop,...build,...parseLocal(examples[0].text).cards]) {
    assert.deepEqual(parseLocal(describeCard(c)).cards,[c]);
    assert.equal(restriction(c,'solo'),'');
    assert.equal(restriction(c,'freeplay'),'');
    assert.equal(!!restriction(c,'survival'),isShared(c));
    const half={...toRule(c),condition:'half'};
    assert.deepEqual(parseLocal(describeCard(half)).cards,[checkCard(half)]);
  }
  const v1=parseLocal(examples[0].text).cards[0];
  assert.deepEqual(checkCard(toRule(v1)),v1);
  assert.equal(checkCards([v1,toRule(v1)]),null);
  assert.equal(checkCards([weather,{...weather,effect:{...weather.effect,phase:'clear'}}]),null);
  assert.match(restriction(card(heal.trigger,{kind:'heal',amount:15}),'survival'),/10/);
});

test('MW2-02 closed trigger/effect matrix, step limits and unknown field rejection',()=>{
  const every={kind:'every',interval:90};
  for(const [t,allowed] of [
    [every,'1110011'],[{kind:'night'},'1111011'],[{kind:'dawn'},'1111001'],
    [{kind:'hurt'},'1110000'],[heal.trigger,'1111101'],[drop.trigger,'1110111'],[build[0].trigger,'1110000']
  ]){
    const results=[{kind:'speed',percent:10,duration:1},{kind:'jump',percent:50,duration:30},
      {kind:'vision',duration:20},heal.effect,{...drop.effect,item:t.kind==='kill'?'stone':'iron'},
      spawn.effect,weather.effect].map(e=>Number(!!checkCard(card(t,e)))).join('');
    assert.equal(results,allowed);
  }
  const getter=Object.defineProperty({...spawn.effect},'amount',{get(){throw Error('invoked')}});
  for(const c of [{...heal,other:0},card(spawn.trigger,getter),
    card({...drop.trigger,count:0},drop.effect),card({...drop.trigger,count:51},drop.effect),
    card({...drop.trigger,target:'diamondOre'},drop.effect),card(drop.trigger,{...drop.effect,chance:51}),
    card(drop.trigger,{...drop.effect,item:'diamond'}),card(drop.trigger,{...drop.effect,amount:4}),
    card({...every,interval:60},weather.effect),card({...every,interval:25},spawn.effect),
    card(spawn.trigger,{...spawn.effect,mob:'castleKing'}),card(spawn.trigger,{...spawn.effect,amount:5}),
    card(heal.trigger,{kind:'heal',amount:11}),card(drop.trigger,{...drop.effect,script:'bad'}),
    card(heal.trigger,{kind:'speed',percent:20,duration:4,extra:false})]) assert.equal(checkCard(c),null);
  for(const text of ['每秒掉10个钻石','入夜时雷暴10秒。天亮时下雨15秒。','受伤时回血10点','每击杀1只怪，给队友回复10点生命','每挖3块天然铁矿，额外掉落1个铁矿'])
    assert.equal(parseLocal(text).cards.length,0);
});

test('MW2-01 first V2 save copies old works without overwriting, failed and concurrent writes stay isolated',()=>{
  const data=new Map(), store={getItem:k=>data.get(k)??null,setItem:(k,v)=>data.set(k,v)};
  const v1={name:'旧',cards:parseLocal(examples[0].text).cards,selected:[false,true]};
  const v2={name:'新',cards:night,selected:[true,true,false]};
  const read=()=>openLibrary('a',store);
  read().save(v1);
  const old=data.get('world-workshop:a'), stale=read();
  read().save(v2);
  assert.equal(data.get('world-workshop:a'),old);
  assert.deepEqual(read().works,[v2,v1]);
  assert.throws(()=>stale.remove('旧'));
  assert.deepEqual(openLibrary('b',store).works,[]);
  const raw=JSON.parse(data.get('world-workshop-v2:a'));
  raw.works.push({name:'坏',cards:[]});
  data.set('world-workshop-v2:a',JSON.stringify(raw));
  assert.equal(read().damagedCount,1);
  const badStore={...store,setItem(){throw Error('quota')}};
  assert.throws(()=>openLibrary('a',badStore).remove('旧'));
  assert.deepEqual(read().works,[v2,v1]);
});
