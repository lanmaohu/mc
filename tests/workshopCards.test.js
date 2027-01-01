import test from 'node:test';
import assert from 'node:assert/strict';
import {cardError, cardsError, checkCards, applyEdits, newCardId, cardText, cardTimes,
  EFFECTS, TARGETS, CONDITIONS} from '../scripts/sky/workshopCards.js';

const base={id:'r1', event:'timer', every:30, target:'random', condition:'any', effect:'giant', seconds:10};
test('V2-01/04: all supported event, target, condition and effect combinations have an unambiguous summary',()=>{
  assert.deepEqual(checkCards([]),[]);
  assert.deepEqual(cardTimes(base),[30,60,90]);
  let count=0;
  for(const [event,targets] of Object.entries(TARGETS))for(const target of targets)
    for(const condition of CONDITIONS)for(const [effect,spec] of Object.entries(EFFECTS)){
      const c={id:newCardId(),event,target,condition,effect};
      if(event==='timer')c.every=120;
      if(spec.amount)c.amount=spec.amount[1];
      if(spec.seconds)c.seconds=spec.seconds[1];
      if(effect==='lightning'&&(event!=='timer'||target!=='random')){
        assert.equal(checkCards([c]),null);continue;
      }
      assert.equal(cardError(c),'');
      assert.deepEqual(checkCards([c]),[c]);
      assert.doesNotMatch(cardText(c),/undefined|NaN/);
      assert.equal(cardTimes(c).length,event==='timer'?3:0);
      count++;
    }
  assert.equal(count,276);
});
test('V2-03: invalid fields, prototype keys, ranges and overlapping timers never silently change meaning',()=>{
  for(const patch of [{id:''},{every:14},{every:121},{every:19},{every:'15'},{seconds:9.5},
      {seconds:4},{seconds:16},{every:15,seconds:15},{condition:undefined},{condition:'hp30'},
      {effect:'constructor'},{event:'__proto__'},{target:'team'},{target:'red'},{amount:10},
      {effect:'speed',amount:19},{effect:'speed',amount:35},{effect:'veil',seconds:11},
      {effect:'double',seconds:21},{run:'ok'}])
    assert.equal(checkCards([{...base,...patch}]),null,JSON.stringify(patch));
  const wrong={...base};delete wrong.condition;
  for(const list of [[wrong],null,{},[null],new Array(1),[Object.defineProperty({...base},'id',{get(){throw Error();}})]])
    assert.equal(checkCards(list),null);
  const bolt={...base,effect:'lightning',amount:20};delete bolt.seconds;
  assert.match(cardsError([bolt,{...bolt,id:'b',every:45}]),/落雷/);
  assert.ok(cardError({...bolt,amount:22}));
  assert.match(cardsError([base,{...base,id:'x',seconds:8}]),/相同/);
});
test('V2-03: stable IDs, canonical order and atomic replacement at the five-card limit',()=>{
  const five=[0,1,2,3,4].map(i=>({...base,id:'r'+i,every:30+i*5}));
  const add={op:'add',card:{...base,id:'r6',every:90}}, remove={op:'remove',id:'r1'};
  const replace={op:'replace',card:{...five[0],every:55}};
  const edited=applyEdits(five,[add,remove,replace]).cards;
  assert.deepEqual(edited.map(c=>c.id),['r0','r2','r3','r4','r6']);
  assert.equal(edited[0].every,55);
  assert.equal(five[0].every,30);
  for(const edits of [[add],[remove,remove],[replace,replace],[{op:'remove',id:'other'}],[{...remove,extra:0}]])
    assert.ok(applyEdits(five,edits).error);
  assert.equal(JSON.stringify(checkCards([Object.fromEntries(Object.entries(base).reverse())])),JSON.stringify(checkCards([base])));
});
