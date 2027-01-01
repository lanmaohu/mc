import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { createWorkshopModel } from '../scripts/server/workshopModel.js';
import { inventionExamples } from '../scripts/worldWorkshop/inventions.js';
import { applyEdits, freeChoices } from '../scripts/worldWorkshop/remixRules.js';
import { parseLocal } from '../scripts/worldWorkshop/rules.js';

const [block,potion,combo] = inventionExamples.map(({text}) => parseLocal(text).cards[0]);
const heal = parseLocal('天亮时回血10点').cards[0];
const rows = [block,potion,combo,heal].map((card,i) => ({id:'r'+(i+5),card}));
const update = (id,patch) => ({op:'update',id,patch});
const ordinary = update('r8',{effect:{amount:15}});
const remove = {op:'remove',id:'r6'};
function fixture(t) {
  const db = new DatabaseSync(':memory:');
  t.after(()=>db.close());
  const calls = [];
  let response, id = 0;
  const model = createWorkshopModel(db,{provider:'deepseek',model:'deepseek-flash',apiKey:'fixture',enabled:true,dailyLimit:200,
    fetch:async (_,init) => {
      calls.push(JSON.parse(init.body).messages);
      return Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify(response)}}]});
    }});
  const send = (text,ops,options={}) => {
    response = {ops};
    return model.reviseWorld({owner:1,requestId:'turn-'+(++id),sessionId:'private',baseRevision:0,nextId:9,
      worldRulesV2:true,worldInventions:true,rows,text,...options});
  };
  return {calls,send};
}

test('revise requires negotiated inventions before spending quota and never creates them',async t=>{
  const {calls,send} = fixture(t);
  for (const worldInventions of [undefined,false,1,'true']) {
    const result = await send('修改回血',[ordinary],{worldInventions});
    assert.ok(result.error);
    assert.equal(result.remaining,10);
  }
  assert.equal(calls.length,0);
  for (const worldInventions of [true,false]) {
    const result = await send('加条规则',[{op:'add',card:block}],{worldInventions,rows:[rows[3]]});
    assert.ok(result.error);
    assert.equal(result.rows,undefined);
  }
  assert.deepEqual((await send('改回血',[ordinary],{worldInventions:false,rows:[rows[3]]})).ops,[ordinary]);
});

test('mixed revisions preserve private card data locally and send only editable parameters',async t=>{
  const {calls,send} = fixture(t);
  const result = await send('第四条回血改为15点',[ordinary]);
  assert.deepEqual(result.rows.slice(0,3),rows.slice(0,3));
  assert.equal(result.rows[3].card.effect.amount,15);
  const draft = JSON.parse(calls[0][1].content);
  assert.deepEqual(draft.rows[1],{id:'r6',card:{format:2,trigger:{kind:'use'},condition:'any',effect:{kind:'potion',cooldown:8}}});
  assert.deepEqual(draft.rows[2].card.effect,{kind:'combo'});
  const ops = [update('r6',{effect:{cooldown:20}})];
  const timed = await send('流星冷却改成20秒',ops);
  assert.deepEqual(timed.rows,applyEdits(rows,ops,9).rows);
  assert.deepEqual(timed.rows[1].card.effect,{...potion.effect,cooldown:20});
  assert.equal(JSON.parse(calls[1][1].content).text,'第2条冷却改成20秒');
  assert.doesNotMatch(JSON.stringify(calls),/水晶塔|流星|逐风|#278CFF|private|crystal/);
  assert.ok(!freeChoices(rows).some(choice=>choice.ops.some(op=>op.id==='r5' && op.patch?.effect?.duration)));
});

test('existing inventions support block cycles, trigger edits and deletion with shared validation',async t=>{
  const {send} = fixture(t);
  const cycle = {delay:10,duration:25,rest:12,radius:4};
  const ops = [update('r5',{effect:cycle,trigger:{target:'sand'}}),update('r7',{trigger:{count:3},condition:'night'}),remove];
  const result = await send('调整方块和组合触发并删除药水',ops);
  assert.deepEqual(result.rows.map(row=>row.id),['r5','r7','r8']);
  assert.deepEqual(result.rows[0].card.effect,{...block.effect,...cycle});
  assert.equal(result.rows[0].card.trigger.target,'sand');
  assert.deepEqual(result.rows[1].card,{...combo,trigger:{kind:'drink',count:3},condition:'night'});
  for (const effect of [{delay:61},{duration:15},{rest:10},{radius:5}])
    assert.ok(applyEdits(rows,[update('r5',{effect})]).issue);
  assert.ok(applyEdits(rows,[update('r6',{effect:{cooldown:4}})]).issue);
});

test('revise rejects unauthorized replacement, renaming and nested changes atomically',async t=>{
  const {send} = fixture(t);
  const before = structuredClone(rows);
  for (const ops of [
    [ordinary,update('r6',{effect:{name:'新名字'}})],
    [update('r6',{effect:{kind:'vision',duration:10},trigger:{kind:'night'}})],
    [update('r6',{effect:{...block.effect},trigger:block.trigger})],
    [update('r6',{effect:{cooldown:10,script:'bad'}})],
    [update('r6',{effect:{effects:[{kind:'heal',amount:5}]}})],
    [remove,{op:'add',card:parseLocal('入夜时夜视10秒').cards[0]}],
    [update('r8',{effect:potion.effect,trigger:potion.trigger})]
  ]) {
    const result = await send('调整规则',ops);
    assert.ok(result.error);
    assert.equal(result.rows,undefined);
    assert.ok(applyEdits(rows,ops).issue);
  }
  assert.deepEqual(rows,before);
});

test('existing potion may repeat its own type when just changing cooldown', async t => {
  const {send} = fixture(t);
  const result = await send('把流星的冷却改为12秒，其他不变', [
    update('r6', {effect: {kind:'potion', cooldown:12}})
  ]);
  assert.deepEqual(result.rows[1].card, {...potion,effect:{...potion.effect,cooldown:12}});
  assert.ok(applyEdits(rows,[update('r6',{effect:{kind:'vision',duration:12}})]).issue);
});

test('vision follow-up distinguishes a known duration from a known trigger in model instructions', async t => {
  const {calls,send} = fixture(t);
  const card = parseLocal('每挖3块天然铁矿，夜视15秒').cards[0];
  const rows = [{id:'r1', card:heal}];
  for (const [text,known,hint] of [
    ['每挖3块天然铁矿', {duration:15}, '持续时间是 15 秒'],
    ['15秒', {trigger:card.trigger}, JSON.stringify(card.trigger)]
  ]) {
    const result = await send(text, [{op:'add',card}], {rows, context:{reason:'vision', ...known}});
    assert.deepEqual(result.rows.at(-1).card,card);
    assert.ok(calls.at(-1)[0].content.includes(hint));
    assert.ok(!calls.at(-1)[0].content.includes(text + '。如果'));
  }
});
