import assert from 'node:assert/strict';
import {test} from 'node:test';
import {DatabaseSync} from 'node:sqlite';
import {createWorkshopModel} from '../scripts/server/workshopModel.js';
import {parseLocal,toRule} from '../scripts/worldWorkshop/rules.js';
import {v2Examples} from '../scripts/worldWorkshop/draft.js';

function make(t) {
  const db=new DatabaseSync(':memory:');
  t.after(()=>db.close());
  const bodies=[];
  const model=createWorkshopModel(db,{enabled:true,provider:'deepseek',model:'deepseek-flash',
    apiKey:'test-only',fetch:async(url,init)=>{
      const body=JSON.parse(init.body);
      bodies.push(body);
      const {text}=JSON.parse(body.messages[1].content);
      const cards=parseLocal(text).cards.map(toRule);
      if (text==='bad') cards.push({...toRule(parseLocal(v2Examples[2].text).cards[0]),extra:'wrong'});
      return Response.json({choices:[{message:{content:JSON.stringify({cards,issues:[]})},finish_reason:'stop'}]});
    }});
  return {...model,bodies};
}
test('MW2-02 three demos match offline, private authenticated drafts and retry quota', async t=>{
  const {suggestWorld,bodies}=make(t);
  for (const [i,{text}] of v2Examples.entries()){
    const input={owner:'private-account',requestId:'v2-'+i,worldRulesV2:true,text,cards:[],name:'private-name',chat:'private-chat'};
    const got=await suggestWorld(input);
    assert.deepEqual(got.cards,parseLocal(text).cards);
    assert.equal(got.remaining,9-i);
    assert.deepEqual(await suggestWorld(input),got);
    assert.match(bodies[i].messages[0].content,/patrolZombie/);
    assert.doesNotMatch(JSON.stringify(bodies[i]),/private-/);
  }
  assert.equal(bodies.length,3);
});
test('MW2-02 old sessions cannot receive new cards. Invalid fields, double weather and duplicate requests fail closed',async t=>{
  const {suggestWorld,bodies}=make(t);
  const start={owner:1,text:v2Examples[0].text,cards:[],requestId:'one'};
  assert.ok((await suggestWorld(start)).error);
  assert.ok((await suggestWorld({...start,worldRulesV2:true})).error);
  assert.ok((await suggestWorld({...start,cards:parseLocal(start.text).cards,requestId:'two'})).error);
  assert.equal(bodies.length,1);
  assert.ok((await suggestWorld({...start,worldRulesV2:true,text:'bad',requestId:'bad'})).error);
  const old=parseLocal('天亮时下雨15秒。').cards;
  const double=await suggestWorld({...start,worldRulesV2:true,cards:old,requestId:'three'});
  assert.deepEqual(double.cards,[]);
  assert.match(double.issues[0],/天气/);
});
