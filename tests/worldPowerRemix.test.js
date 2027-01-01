import assert from 'node:assert/strict';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { createWorkshopModel } from '../scripts/server/workshopModel.js';
import { remixRequest, remixSuggestions } from '../scripts/server/worldRemixModel.js';
import { applyEdits, freeChoices } from '../scripts/worldWorkshop/remixRules.js';
import { parseLocal } from '../scripts/worldWorkshop/rules.js';

const examples = [
  '方块「微光星洞」，放置泥土，紫色圆环，靠近两格向前传送7格并回复10点生命。',
  '药水「蔚蓝晴空」，青色长瓶，喝下变成兔子12秒并获得夜视9秒，冷却15秒。',
  '玩法「晨雾」，受伤时时间倒流4秒并加速25%持续6秒。'
];
const rows = examples.map((text,i) => ({id:'r'+(i+5),card:parseLocal(text).cards[0]}));
const input = {owner:'private-owner',sessionId:'private-id',baseRevision:0,nextId:8,rows,
  worldRulesV2:true,worldInventions:true,worldPowers:true};
const edit = (id,powers) => ({op:'update',id,patch:{effect:{powers}}});
const portal = edit('r5',{teleport:{distance:8}});
const cat = edit('r6',{transform:{form:'cat',duration:10}});
const rewind = edit('r7',{rewind:{seconds:3}});
const fixture = t => {
  const db=new DatabaseSync(':memory:');
  t.after(()=>db.close());
  const calls=[];
  let answer, turn=0;
  const model = createWorkshopModel(db,{enabled:true,provider:'deepseek',model:'deepseek-flash',
    apiKey:'fixture',dailyLimit:200,fetch:async (_,init)=>{
      calls.push(JSON.parse(init.body).messages);
      return Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify(answer)}}]});
    }});
  return {calls,send(text,ops,options={}){
    answer={ops};
    return model.reviseWorld({...input,text,requestId:'q'+(++turn),...options});
  }};
};

test('WP-4 new revision requests expose only editable parameters after capability negotiation',async t=>{
  const {calls,send}=fixture(t);
  for (const caps of [{worldRulesV2:false},{worldInventions:false},...['true',1,false,undefined].map(worldPowers=>({worldPowers}))]) {
    const output=await send('传送改8格',[portal],caps);
    assert.ok(output.error);
    assert.equal(output.remaining,10);
  }
  assert.equal(calls.length,0);
  const revised = await send('把微光星洞的传送距离改成8格',[portal]);
  assert.deepEqual(revised.ops,[portal]);
  assert.equal(revised.remaining,9);
  const [system,body]=calls[0];
  assert.match(system.content,/effect\.powers/);
  assert.doesNotMatch(body.content,/微光星洞|蔚蓝晴空|晨雾|private-|color|shape|ring|tall|effects|heal|vision|speed/);
  const draft=JSON.parse(body.content);
  assert.equal(draft.text,'把第1条的传送距离改成8格');
  assert.deepEqual(draft.rows.map(row=>row.card.effect.powers),[
    {teleport:{distance:7}},{transform:{form:'rabbit',duration:12}},{rewind:{seconds:4}}
  ]);
  assert.deepEqual(revised.rows,applyEdits(rows,[portal],8).rows);
});

test('WP-4 consecutive natural edits retain names, appearance, unrelated effects and original copies',async t=>{
  const {send}=fixture(t);
  const original=structuredClone(rows);
  let current=rows;
  const turns=[
    ['把第一条的传送距离改成8格，别的保持不变',portal],
    ['把第二条药水的变身换成猫，持续10秒，保留夜视',cat],
    ['倒流改三秒',rewind],
    ['猫换成狼',edit('r6',{transform:{form:'wolf'}})],
    ['狼改兔子十秒',edit('r6',{transform:{form:'rabbit',duration:10}})],
    ['变身时长改为二十秒',edit('r6',{transform:{duration:20}})],
    ['倒流改4秒',edit('r7',{rewind:{seconds:4}})]
  ];
  for (const [baseRevision,[text,op]] of turns.entries()) {
    const answer=await send(text,[op],{rows:current,baseRevision});
    assert.deepEqual(answer.ops,[op],text);
    assert.deepEqual(answer.rows,applyEdits(current,[op],8).rows);
    current=answer.rows;
  }
  const expected=structuredClone(original);
  expected[0].card.effect.effects[0].distance=8;
  expected[1].card.effect.effects[0].duration=20;
  assert.deepEqual(current,expected);
  assert.deepEqual(rows,original);
});

test('WP-4 existing power edits are partial, type-safe, atomic and replayable by the client',()=>{
  const fail=()=>assert.fail('unexpected accessor');
  const original=structuredClone(rows);
  for (const powers of [
    {},[],null,{speed:{percent:15}},{transform:{form:'wolf'}},{rewind:{seconds:2}},
    {teleport:{}},{teleport:{distance:'7'}},{teleport:{distance:0}},{teleport:{distance:13}},
    {teleport:{distance:6,target:'guest'}},{teleport:{distance:6,kind:'rewind'}},
    {teleport:Object.defineProperty({},'distance',{get:fail,enumerable:true})},
    Object.defineProperty({},'teleport',{get:fail,enumerable:true}),
    Object.defineProperty({teleport:{distance:6}},'hidden',{value:1}),
    {teleport:{distance:6},vision:{duration:30}},
  ]) {
    assert.ok(applyEdits(rows,[cat,edit('r5',powers)],8).issue);
  }
  for (const op of [edit('r6',{transform:{form:'dragon'}}),edit('r6',{transform:{duration:31}}),
    edit('r7',{rewind:{seconds:11}}),edit('r7',{rewind:{seconds:4,revive:true}})]) {
    assert.ok(applyEdits(rows,[portal,op],8).issue);
  }
  const offered=freeChoices(rows).filter(choice=>choice.ops.some(op=>op.patch?.effect?.powers));
  assert.deepEqual(offered.map(choice=>choice.ops[0].id),['r5','r6','r7']);
  for (const choice of offered) assert.ok(applyEdits(rows,choice.ops,8).rows);
  assert.deepEqual(rows,original);
});

test('WP-2/4 plausible edits may not clamp a value, change a different field or silently retarget',()=>{
  for (const [text,ops] of [
    ['传送改8格',[cat]],['传送改8格',[portal,rewind]],['传送改13格',[portal]],
    ['第一条传送改8格',[edit('r5',{teleport:{distance:9}})]],
    ['兔子改猫10秒',[edit('r6',{transform:{form:'cat'}})]],
    ['变身改成猫',[cat]],['倒流改11秒',[rewind]],
  ]) {
    const result=remixSuggestions({ops},remixRequest(input,text));
    assert.ok(result.error,text);
    assert.equal(result.rows,undefined);
  }
  const extra={id:'r9',card:parseLocal('受伤后向前传送两格').cards[0]};
  const ambiguous=remixRequest({...input,rows:[...rows,extra]},'传送改8格');
  assert.deepEqual(remixSuggestions({ops:[portal]},ambiguous),{clarify:{reason:'target'}});
});
