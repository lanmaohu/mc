import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { createWorkshopModel } from '../scripts/server/workshopModel.js';
import { DEFAULT_RULES } from '../scripts/sky/workshopRules.js';
import { applyEdits, checkCards } from '../scripts/sky/workshopCards.js';

const config = {enabled:true, apiKey:'fake-only', provider:'deepseek', model:'deepseek-flash', dailyLimit:200};
const input = {
  owner:'owner-secret', requestId:'workshop-v2', rules:DEFAULT_RULES,cards:[],
  text:'每30秒随机一人变成巨人，血量翻倍，持续10秒。击杀后自己隐身10秒。床被拆后，失床一方全员加速20%，持续15秒。',
};
const giant = {event:'timer',every:30,target:'random',condition:'any',effect:'giant',seconds:10};
const veil = {event:'kill',target:'self',condition:'any',effect:'veil',seconds:10};
const speed = {event:'break',target:'lost',condition:'any',effect:'speed',amount:20,seconds:15};
const heal = {event:'timer',every:30,target:'all',condition:'any',effect:'heal',amount:10};
const bolt = {event:'timer',every:30,target:'random',condition:'any',effect:'lightning',amount:20};
const jump = {event:'respawn',target:'self',condition:'any',effect:'double',seconds:10};
const add = card=>({op:'add',card});
const remove = id=>({op:'remove',id});
const replace = (id,card)=>({op:'replace',card:{...card,id}});
const wire = (edits=[],changes=[],issues=[])=>JSON.stringify({changes,edits,issues});
const reply = (content,finish_reason='stop',extra={})=>Response.json({choices:[{finish_reason,message:{content,...extra}}]});

function run(t,fetch,overrides={}) {
  const db=new DatabaseSync(':memory:');
  t.after(()=>db.close());
  return {db,...createWorkshopModel(db,{...config,fetch,...overrides})};
}
function payload(edits) {
  return edits.map(({op,card:{id,...rest}})=>{
    assert.equal(op,'add');
    assert.match(id,/^[a-zA-Z0-9_-]{1,40}$/);
    return rest;
  });
}

test('V2-02/04 giant draft, short edit handles, only one changed field and no personal data', async t=>{
  const calls=[];
  const {suggest,db}=run(t,async(url,init)=>{
    assert.equal(url,'https://api.deepseek.com/chat/completions');
    assert.equal(init.redirect,'error');
    assert.doesNotMatch(init.body,/owner-secret|fake-only|room-secret|chat-secret|another-account|workshop-v2/);
    const b=JSON.parse(init.body);
    assert.equal(b.max_tokens,900);
    assert.deepEqual(b.thinking,{type:'disabled'});
    assert.deepEqual(b.response_format,{type:'json_object'});
    assert.deepEqual(b.messages.map(m=>m.role),['system','user']);
    assert.match(b.messages[0].content,/lightning/);
    calls.push(JSON.parse(b.messages[1].content));
    if (calls.length===1) return reply(wire([giant,veil,speed].map(add)));
    return reply(wire([replace('r1',{...giant,every:45})]));
  });
  const a=await suggest({...input,room:'room-secret',chat:'chat-secret',name:'another-account'});
  assert.equal(a.remaining,9);
  assert.deepEqual(a.patch,{});
  assert.deepEqual(a.issues,[]);
  assert.deepEqual(payload(a.edits),[giant,veil,speed]);
  assert.deepEqual(input.cards,[]);
  assert.deepEqual(calls[0],{text:input.text,rules:DEFAULT_RULES,cards:[]});
  const cards=applyEdits([],a.edits).cards;
  const text='只把巨人间隔改为45秒';
  const follow={...input,text,cards,requestId:'next-rule'};
  const b=await suggest(follow);
  assert.deepEqual(calls[1],{text,rules:DEFAULT_RULES,cards:cards.map((c,i)=>({...c,id:'r'+(i+1)}))});
  assert.deepEqual(b.edits,[replace(cards[0].id,{...giant,every:45})]);
  assert.deepEqual(applyEdits(cards,b.edits).cards,[{...cards[0],every:45},cards[1],cards[2]]);
  assert.equal(cards[0].every,30);
  const rows=db.prepare('SELECT * FROM workshop_generations').all();
  assert.equal(rows.length,2);
  assert.doesNotMatch(JSON.stringify(rows),/workshop-v2|巨人|随机|giant|fake-only|next-rule|bedMinute|room-secret/);
});

test('V2-02 compact base changes, all three samples and a full five-card draft',async t=>{
  const all = [giant,veil,speed,bolt,jump];
  const low={...heal,every:20,condition:'hp50',amount:15};
  const mix={...veil,seconds:5};
  const changes={bedMinute:5,digMs:1500,firstChestSec:60,chestIntervalSec:60,towerIntervalMs:2500,towerDamage:10};
  const cases=[
    ['5分钟消床，击杀者隐身5秒',[mix],{bedMinute:5}],
    ['每30秒随机选一人脚下落雷，基础伤害20点。复活者获得10秒二段跳。',[bolt,jump],{}],
    ['每20秒，所有生命不高于50%的玩家回复15点。床被拆后，失床方全员加速20%持续15秒。',[low,speed],{}],
    ['五条卡片与六项基础设置',all,changes],
  ];
  let content;
  const {suggest}=run(t,async()=>reply(content));
  for(const [i,[text,cards,patch]] of cases.entries()){
    content=wire(cards.map(add),Object.entries(patch));
    const result=await suggest({...input,text,requestId:'mix-'+i});
    assert.deepEqual(result.patch,patch);
    assert.deepEqual(payload(result.edits),cards);
    assert.ok(applyEdits([],result.edits).cards);
  }
});

test('V2-03 partial acceptance keeps independent rules, no clamping or dropping conditions',async t=>{
  const cases=[
    [wire([{...veil,seconds:99},heal].map(add),[],['map']),/隐身.*10.*地图/],
    [wire([{...heal,condition:undefined},heal].map(add)),/条件/],
    [wire([{...speed,amount:23},heal].map(add)),/加速/],
    [wire([{...giant,every:15,seconds:15},heal].map(add)),/间隔/],
    [wire([{...bolt,target:'all'},heal].map(add)),/落雷/],
    [wire([{...veil,every:30},heal].map(add)),/多余/],
    [wire([{...jump,target:'player-secret'},heal].map(add)),/目标/],
    [wire([{...veil,extra:'print(secret)'},heal].map(add)),/多余/],
    [wire([{...veil,id:'forged'},heal].map(add)),/编号/],
    [wire([{...veil,seconds:'5'},heal].map(add)),/时长/],
    [wire([add(giant),add(heal)]).replace('"seconds":10','"seconds":10.00000000000000000001'),/时长/],
    [wire([null,add(heal)]),/新增/],
    [wire([remove('unseen'),add(heal)]),/修改或删除/],
    [wire([add(heal)],[['towerDamage',99]],['target','duration','condition']),/箭塔.*生效.*持续.*残血/],
  ];
  let content;
  const {suggest}=run(t,async()=>reply(content));
  for (const [i,[body,why]] of cases.entries()){
    content=body;
    const result=await suggest({...input,owner:i+1,text:'击杀者隐身99秒，每30秒全员回血10点，再换张地图'});
    assert.deepEqual(result.patch,{});
    assert.deepEqual(payload(result.edits),[heal]);
    assert.match(result.issues.join(' '),why);
    assert.doesNotMatch(JSON.stringify(result),/secret|forged|unseen/);
  }
});

test('V2-03 delete, replace, conflicts and over-capacity stay selectable only as valid sets',async t=>{
  const cards=checkCards([giant,veil,speed,bolt,jump].map((card,i)=>({...card,id:'local-'+i})));
  let content;
  const {suggest}=run(t,async()=>reply(content));
  async function preview(id,edits) {
    content=wire(edits);
    return suggest({...input,requestId:'review-'+id,cards});
  }
  const offered=await preview(1,[add(heal),remove('r2')]);
  assert.equal(offered.edits.length,2);
  assert.deepEqual(offered.edits[1],remove('local-1'));
  assert.match(applyEdits(cards,[offered.edits[0]]).error,/5/);
  const applied=applyEdits(cards,offered.edits).cards;
  assert.equal(applied.length,5);
  assert.equal(applied[4].effect,'heal');
  assert.equal(cards[1].effect,'veil');

  const conflict=await preview(2,[replace('r1',{...giant,every:40}),remove('r1'),remove('r2')]);
  assert.deepEqual(conflict.edits,[remove('local-1')]);
  assert.match(conflict.issues.join(''),/不同要求/);
  const noChange=await preview(3,[replace('r1',giant)]);
  assert.deepEqual(noChange.edits,[]);
  assert.match(noChange.issues.join(''),/没有可应用/);
  const invalid=await preview(4,[replace('r1',{every:35}),remove('local-1'),{...remove('r3'),extra:42}]);
  assert.deepEqual(invalid.edits,[]);
  assert.equal(invalid.issues.length,3);
  const duplicate=await preview(5,[add(heal),add({...heal,amount:15})]);
  assert.match(applyEdits([],duplicate.edits).error,/相同/);
});

test('V2-03 reject malformed envelopes, duplicate keys, unknown issue text and truncated output',async t=>{
  const ok=wire([add(giant)]);
  const bad=[
    reply('null'),reply('not JSON'),reply('{"changes":[],"issues":[]}'),
    reply(ok.slice(0,-1)+',"cmd":"untrusted"}'),
    reply(ok.replace('"edits":','"edits":[],"edits":')),
    reply(ok.replace('"condition":','"condition":"hp50","condi\\u0074ion":')),
    reply(wire([add(veil)],[],['arbitrary text'])),
    reply(wire([add(veil)],[],['__proto__'])),
    reply(wire([add(veil)],[['__proto__',5]])),
    reply(wire(new Array(11).fill(add(veil)))),
    reply(ok,'length'),reply(ok,'stop',{tool_calls:[{}]}),
    reply(ok+' '.repeat(9000)),new Response('x'.repeat(33000)),
  ];
  const {suggest}=run(t,async()=>bad.shift());
  while (bad.length) {
    const result=await suggest({...input,owner:bad.length});
    assert.ok(result.error);
    assert.equal(result.remaining,9);
    assert.ok(!result.edits?.length);
    assert.deepEqual(result.patch,{});
    assert.deepEqual(result.issues,[]);
    assert.doesNotMatch(result.error,/untrusted|arbitrary|proto/);
  }
});

test('V2-04 invalid or private drafts consume nothing, receipts bind both the protocol and the original IDs',async t=>{
  let calls=0;
  const {suggest,status}=run(t,async()=>{calls++;return reply(wire([add(jump)]));});
  const valid={...veil,id:'stable'};
  for (const cards of [null,false,{},[veil],[{...valid,owner:'hidden'}],[valid,valid],[{...valid,condition:'none'}]]) {
    const result=await suggest({...input,cards});
    assert.ok(result.error);
    assert.equal(result.remaining,10);
  }
  assert.equal(calls,0);
  const req={...input,cards:[valid]};
  const [a,b]=await Promise.all([suggest(req),suggest(req)]);
  assert.deepEqual(a,b);
  assert.equal(a.remaining,9);
  a.edits[0].card.seconds=99;
  assert.equal((await suggest(req)).edits[0].card.seconds,10);
  for (const cards of [undefined,[],[{...valid,id:'changed'}],[{...valid,seconds:5}]]) {
    assert.match((await suggest({...req,cards})).error,/草稿已变更/);
  }
  assert.equal(status(req.owner).remaining,9);
  assert.equal(calls,1);
});

test('V2-04 V1 and V2 share daily limits; a late model response cannot replace the timeout',async t=>{
  let calls=0,late;
  const {suggest}=run(t,async()=>{
    calls++;
    if (calls===1) return reply('{"changes":[["bedMinute",5]],"issues":[]}');
    return new Promise(resolve=>{late=resolve;});
  },{timeoutMs:15,dailyLimit:2});
  assert.equal((await suggest({...input,cards:undefined,requestId:'old'})).remaining,1);
  const result=await suggest(input);
  assert.match(result.error,/超时/);
  assert.equal(result.remaining,0);
  late(reply(wire([add(giant)])));
  assert.deepEqual(await suggest(input),result);
  assert.match((await suggest({...input,requestId:'new'})).error,/用完/);
  assert.equal(calls,2);
});
