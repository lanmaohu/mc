import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { createWorkshopModel } from '../scripts/server/workshopModel.js';
import { worldInstructions, worldInstructionsV2, worldInstructionsInventions, worldSuggestions } from '../scripts/server/worldWorkshopModel.js';
import { inventionExamples } from '../scripts/worldWorkshop/inventions.js';
import { parseLocal } from '../scripts/worldWorkshop/rules.js';

const [block,potion,combo]=inventionExamples.map(({text})=>parseLocal(text).cards[0]);
const input={owner:'private-owner',requestId:'make-1',worldRulesV2:true,worldInventions:true,
  text:'做瓶叫琉璃月的药水，用紫色锥瓶装，喝了恢复十五点生命，25秒才能再喝。',cards:[block]};
const invented={format:2,trigger:{kind:'use'},condition:'any',
  effect:{kind:'potion',name:'琉璃月',color:'#8C38BD',shape:'flask',cooldown:25,effects:[{kind:'heal',amount:15}]}};

function fixture(t, data) {
  const db=new DatabaseSync(':memory:');
  t.after(()=>db.close());
  const requests=[];
  const model=createWorkshopModel(db,{enabled:true,provider:'deepseek',model:'deepseek-flash',apiKey:'fixture-only',
    fetch:async (_,init)=>{
      const {messages}=JSON.parse(init.body);
      requests.push({prompt:messages[0].content,draft:JSON.parse(messages[1].content)});
      return Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify(data)}}]});
    }});
  return {...model,requests};
}

test('IN-1/4 · only upgraded clients can send custom drafts or receive the new model schema',async t=>{
  const {suggestWorld,requests}=fixture(t,{cards:[invented],issues:[]});
  const result=await suggestWorld({...input,name:'private-room',chat:'private-chat'});
  assert.deepEqual(result,{enabled:true,remaining:9,cards:[invented],issues:[]});
  assert.equal(requests[0].prompt,worldInstructionsInventions);
  assert.deepEqual(requests[0].draft,{text:input.text,cards:[block]});
  assert.doesNotMatch(JSON.stringify(requests),/private-|fixture-only/);
  for (const card of [block,potion,combo]) assert.ok(requests[0].prompt.includes(JSON.stringify(card)));
  result.cards[0].effect.effects[0].amount=5;
  assert.deepEqual((await suggestWorld(input)).cards,[invented]);
  assert.equal(requests.length,1);
  for (const [worldRulesV2,worldInventions] of [[false,true],[true,false],[true,undefined],[true,1]]) {
    const requestId='old-'+requests.length;
    const old={...input,requestId,worldRulesV2,worldInventions};
    const n=requests.length;
    assert.ok((await suggestWorld(old)).error);
    assert.equal(requests.length,n);
    const response=await suggestWorld({...old,cards:[]});
    assert.ok(response.error);
    assert.equal(response.cards,undefined);
    assert.equal(requests.at(-1).prompt,worldRulesV2?worldInstructionsV2:worldInstructions);
  }
});

test('IN-4 · provider fields are untrusted, even inside a nested list',async t=>{
  const bad={...invented,effect:{...invented.effect,effects:[{kind:'heal',amount:10,script:'unsafe'}]}};
  const {suggestWorld}=fixture(t,{cards:[bad],issues:[]});
  const answer=await suggestWorld(input);
  assert.ok(answer.error);
  assert.equal(answer.cards,undefined);
  assert.doesNotMatch(JSON.stringify(answer),/unsafe|fixture-only/);
  for (const effects of [[{kind:'damage',amount:3}],[{kind:'vision',duration:100}],[{kind:'potion'}]]) {
    const card={...invented,effect:{...invented.effect,effects}};
    assert.equal(worldSuggestions({cards:[card],issues:[]},[],true,true),null);
  }
  assert.equal(worldSuggestions({cards:[invented],issues:['model text']},[],true,true),null);
  assert.equal(worldSuggestions({cards:[],issues:['timing']},[],true),null);
  const partial=worldSuggestions({cards:[invented],issues:['timing']},[],true,true);
  assert.deepEqual(partial.cards,[invented]);
  assert.match(partial.issues[0],/冷却/);
});

test('IN-3/4 · AI additions respect limits across the draft and the proposed batch',()=>{
  const suggest=(cards,draft)=>worldSuggestions({cards,issues:[]},draft,true,true);
  const other={...invented,effect:{...invented.effect,name:'黄昏露'}};
  for (const [cards,draft,why] of [
    [[invented],[invented],/重名/],
    [[invented],[potion,other],/两瓶/],
    [[{...block,effect:{...block.effect,name:'石屋'}}],[block],/底材/],
    [[invented,combo],[block,potion,...parseLocal('入夜时夜视5秒。天亮时回血10点。').cards],/5/],
  ]) {
    const result=suggest(cards,draft);
    assert.deepEqual(result.cards,[]);
    assert.match(result.issues[0],why);
  }
});
