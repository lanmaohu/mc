import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { createWorkshopModel } from '../scripts/server/workshopModel.js';
import { worldInstructionsInventions, worldInstructionsPowers, worldSuggestions } from '../scripts/server/worldWorkshopModel.js';
import { parseLocal } from '../scripts/worldWorkshop/rules.js';

const input={owner:'owner',requestId:'power',cards:[],text:'做瓶向前传送6格、变身为狼8秒的药水',
  worldRulesV2:true,worldInventions:true,worldPowers:true};
const proposal=parseLocal(input.text);
const [card]=proposal.cards;
const [teleport,transform]=card.effect.effects;
const rewind={kind:'rewind',seconds:5};

test('WP-1/3 · negotiated prompts, cached responses and ineligible drafts remain isolated', async t=>{
  const db=new DatabaseSync(':memory:');
  t.after(()=>db.close());
  const prompts=[];
  const {suggestWorld}=createWorkshopModel(db,{enabled:true,provider:'deepseek',model:'deepseek-flash',
    apiKey:'fixture',fetch:async (_,init)=>{
      prompts.push(JSON.parse(init.body).messages[0].content);
      return Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify(proposal)}}]});
    }});
  const result=await suggestWorld(input);
  assert.deepEqual(result.cards,proposal.cards);
  assert.equal(prompts[0],worldInstructionsPowers);
  assert.doesNotMatch(prompts[0],/禁止.*召唤、传送/);
  for (const kind of ['teleport','transform','rewind']) assert.ok(prompts[0].includes('"kind":"'+kind+'"'));
  result.cards[0].effect.effects[0].distance=9;
  assert.deepEqual((await suggestWorld(input)).cards,proposal.cards);
  assert.ok((await suggestWorld({...input,worldPowers:false})).error);
  assert.equal(prompts.length,1);
  for (const capability of [false,undefined,'true',1]) {
    const n=prompts.length;
    const legacy={...input,requestId:'old-'+n,worldPowers:capability};
    assert.ok((await suggestWorld({...legacy,cards:[card]})).error);
    assert.equal(prompts.length,n);
    const response=await suggestWorld(legacy);
    assert.ok(response.error);
    assert.equal(response.cards,undefined);
    assert.equal(prompts[n],worldInstructionsInventions);
    assert.doesNotMatch(prompts[n],/"kind":"(?:teleport|transform|rewind)"/);
  }
});

test('WP-2/3 · model validation rechecks every sub-effect and exposes only known issue labels', ()=>{
  const issue={cards:[],issues:['teleport','transform','rewind','powerConflict']};
  for (const flags of [[false,true,true],[true,false,true],[true,true,false],[true,true,1]]) {
    assert.equal(worldSuggestions(proposal,[],...flags),null);
    assert.equal(worldSuggestions({cards:[],issues:[]},[card],...flags),null);
    assert.equal(worldSuggestions(issue,[],...flags),null);
  }
  const read=data=>worldSuggestions(data,[],true,true,true);
  const messages=read(issue).issues;
  assert.match(messages[0],/1–12/);
  assert.match(messages[1],/狼.*兔子.*猫/);
  assert.match(messages[2],/不能复活/);
  assert.match(messages[3],/倒流不能搭配/);
  assert.equal(read({cards:[],issues:['arbitrary prose']}),null);
  for (const effects of [
    [{...teleport,distance:13}],[{...transform,form:'bird'}],[{...rewind,seconds:40}],
    [teleport,rewind],[{...teleport,target:'other'}],[transform,{...rewind,script:'run'}]
  ]) {
    assert.equal(read({cards:[{...card,effect:{...card.effect,effects}}],issues:[]}),null);
  }
  const data={cards:[{...card,effect:{...card.effect,effects:[rewind,transform]}}],issues:[]};
  assert.deepEqual(read(data),data);
});
