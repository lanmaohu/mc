import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { createWorkshopModel } from '../scripts/server/workshopModel.js';
import { DEFAULT_RULES } from '../scripts/sky/workshopRules.js';
import { applyEdits, freeChoices } from '../scripts/worldWorkshop/remixRules.js';
import { parseLocal, toRule } from '../scripts/worldWorkshop/rules.js';

const cave = parseLocal('每挖3块天然铁矿，100%概率额外掉落1个铁矿。每挖3块天然铁矿，生成1只暗影骨弓手。每击杀1只怪，回复10点生命。')
  .cards.map((card,i) => ({id:'r'+(i+1),card}));
const input = {
  owner:'private-account',requestId:'private-request',sessionId:'private-session',baseRevision:0,
  worldRulesV2:true,text:'每次来3只',rows:cave,nextId:4
};
const update = (id,patch) => ({op:'update',id,patch});
const three = update('r2',{effect:{amount:3}});
const vision = {op:'add',card:parseLocal('每挖3块天然煤矿，夜视20秒').cards[0]};
const reply = data => Response.json({choices:[{finish_reason:'stop',message:{
  content:typeof data === 'string' ? data : JSON.stringify(data)
}}]});
const config = {enabled:true,provider:'deepseek',model:'deepseek-flash',apiKey:'private-key',dailyLimit:200};
const invalidContext = [
  {reason:'target',mob:'constructor'},{reason:'target',mob:'boneArcher',amount:1},{reason:'vision',mob:'ironWarden'},
  {reason:'target',trigger:{kind:'night'}},{reason:'vision',trigger:{kind:'night'},duration:15},
  ...[null,{kind:'mine',count:0,target:'coalOre'},{kind:'every',interval:6},{kind:'use'},
    {kind:'night',effect:{kind:'heal',amount:5}}].map(trigger=>({reason:'vision',trigger})),
  {duration:15},{amount:2},{reason:'vision',amount:2},{reason:'target',duration:15},
  {reason:'amount',amount:3},{reason:'vision',duration:15,amount:2},{reason:'target',amount:1,extra:true},
  ...[0,31,1.5,'15',null].map(duration=>({reason:'vision',duration})),
  ...[0,4,1.5,'2',null].map(amount=>({reason:'target',amount}))
];
function make(t,fetch,options={}) {
  const db = new DatabaseSync(':memory:');
  t.after(()=>db.close());
  return {db,...createWorkshopModel(db,{...config,fetch,...options})};
}

test('RM-03/05 six turns, grouped ore change, missing values and amount cap. Only anonymous data leaves the server', async t => {
  const calls = [], original = structuredClone(cave);
  const turns = [
    ['每次来 3 只',{ops:[three]}],
    ['换成亡灵巡逻兵',{ops:[update('r2',{effect:{mob:'patrolZombie'}})]}],
    ['把铁矿换成煤矿',{ops:[update('r2',{trigger:{target:'coalOre'}})]}],
    ['再加夜视',{ops:[vision]},'vision'],
    ['每挖 3 块天然煤矿，夜视 20 秒',{ops:[vision]}],
    ['去掉回血',{ops:[{op:'remove',id:'r3'}]}],
    ['每次来 10 只',{ops:[three]},'amount'],
    ['更难一点',{clarify:{reason:'difficulty'}},'difficulty']
  ];
  const {reviseWorld,db} = make(t,async (url,init)=>{
    calls.push({url,init});
    return reply(turns[calls.length-1][1]);
  });
  let rows = cave, nextId = 4, baseRevision = 0, context;
  for (const [i,[text,,reason]] of turns.entries()) {
    const request = {...input,text,rows,nextId,baseRevision,context,requestId:'private-request-'+i,
      name:'private-name',room:'private-room',chat:'private-history',save:'private-save'};
    const result = await reviseWorld(request);
    assert.equal(result.remaining,9-i);
    assert.equal(result.enabled,true);
    assert.equal(calls.length,i+1);
    assert.deepEqual(await reviseWorld(request),result);
    const {url,init} = calls[i], payload = JSON.parse(init.body);
    assert.equal(url,'https://api.deepseek.com/chat/completions');
    assert.equal(init.redirect,'error');
    assert.equal(payload.thinking.type,'disabled');
    assert.equal(payload.response_format.type,'json_object');
    assert.deepEqual(payload.messages.map(m=>m.role),['system','user']);
    assert.doesNotMatch(init.body,/private-|baseRevision|sessionId|requestId|nextId|selected/);
    assert.deepEqual(JSON.parse(payload.messages[1].content),{text,rows,...(context ? {context} : {})});
    if (reason) {
      assert.deepEqual(result,{clarify:{reason},remaining:9-i,enabled:true});
      context = result.clarify;
      continue;
    }
    const replay = applyEdits(rows,result.ops,nextId);
    assert.deepEqual(result,{ops:result.ops,rows:replay.rows,nextId:replay.nextId,remaining:9-i,enabled:true});
    rows = result.rows;
    nextId = result.nextId;
    baseRevision++;
    context = replay.changedIds.length===1 && rows.some(row=>row.id===replay.changedIds[0])
      ? {targetId:replay.changedIds[0]} : undefined;
    assert.equal(rows[1].card.effect.amount,3);
    assert.equal(rows[1].card.effect.mob,i===0?'boneArcher':'patrolZombie');
    if (i>=2) {
      assert.deepEqual(rows[0].card.effect,{kind:'drop',item:'coal',amount:1,chance:100});
      for (const row of rows.slice(0,2)) assert.deepEqual(row.card.trigger,{kind:'mine',target:'coalOre',count:3});
    }
    if (i<5) assert.deepEqual(rows[2],original[2]);
  }
  assert.deepEqual(rows.map(row=>row.id),['r1','r2','r4']);
  assert.deepEqual(rows[2].card,vision.card);
  assert.equal(nextId,5);
  assert.deepEqual(cave,original);
  const receipts = db.prepare('SELECT * FROM workshop_generations').all();
  assert.equal(receipts.length,8);
  assert.doesNotMatch(JSON.stringify(receipts),/每次|夜视|铁矿|patrolZombie|private-(?!account)/);
});

test('RM-03/05 do not accept plausible edits that contradict a specific request. Ask for ambiguous targets', async t => {
  const extra = {id:'r4',card:{...cave[1].card,trigger:{kind:'night'}}};
  const cases = [
    ['每次来3只',[update('r2',{trigger:{count:2}})]],
    ['换成亡灵巡逻兵',[update('r2',{effect:{mob:'patrolZombie',amount:2}})]],
    ['把铁矿换成煤矿',[update('r1',{trigger:{target:'coalOre'}}),three]],
    ['只改第2条的矿种',[update('r1',{trigger:{target:'coalOre'}})]],
    ['去掉回血',[{op:'remove',id:'r2'}]],
    ['挖煤矿额外掉落1个铁矿',[update('r1',{trigger:{target:'coalOre'}})]],
    ['挖煤矿，多掉一个铁矿',[update('r1',{trigger:{target:'coalOre'}})]],
    ['把铁矿换成煤矿，还是掉铁矿',[update('r1',{trigger:{target:'coalOre'}})]],
    ['把铁矿换成煤矿，还是掉一个铁矿',[update('r1',{trigger:{target:'coalOre'}})]],
    ['把铁矿换成煤矿，还是掉两块铁矿',[update('r1',{trigger:{target:'coalOre'}})]],
    ['把铁矿换成煤矿，奖励保持不变',[update('r1',{trigger:{target:'coalOre'}})]],
    ['把铁矿换成煤矿，别改掉落',[update('r1',{trigger:{target:'coalOre'}})]],
    ['把铁矿换成煤矿，不要改掉落',[update('r1',{trigger:{target:'coalOre'}})]],
    ['把铁矿换成煤矿，别改额外掉落',[update('r1',{trigger:{target:'coalOre'}})]],
    ['把铁矿换成煤矿，别改掉落概率',[update('r1',{trigger:{target:'coalOre'},effect:{chance:50}})]],
    ['挖铁矿掉钻石',[three]],
    ['挖煤矿掉1个苹果',[three]],
    ['每挖3块天然煤矿，夜视',[vision],'vision',cave,{trigger:vision.card.trigger}],
    ['每5秒夜视',[vision],'vision',cave,{trigger:{kind:'every',interval:5}}],
    ['夜视15秒',[vision],'vision',cave,{duration:15}],
    ['再加15秒的夜视',[{op:'add',card:parseLocal('入夜时夜视15秒').cards[0]}],'vision',cave,{duration:15}],
    ['每次来十只',[three],'amount'],
    ['把弓手改成10只',[three],'amount'],
    ['把暗影骨弓手改为十只',[three],'amount'],
    ['怪物数量改为10只',[three],'amount'],
    ['每次来3只，再来十一只',[three],'amount'],
    ['每次来3只，其他不动',[update('r1',{effect:{amount:2}})]],
    ['每次来３只',[three],'target',[...cave,extra],{amount:3}],
    ['每次来2只弓手',[update('r2',{effect:{amount:2}})],'target',[...cave,extra],{amount:2}],
    ['去掉刚加的夜视',[{op:'remove',id:'r1'}],'target'],
    ['每挖3块天然煤矿，夜视20秒',[{...vision,card:{...vision.card,effect:{kind:'vision',duration:10}}}]]
  ];
  let i = 0;
  const {reviseWorld} = make(t,async()=>reply({ops:cases[i++][1]}));
  for (const [text,,reason,rows=cave,known] of cases) {
    const result = await reviseWorld({...input,owner:i+1,text,rows});
    if (reason) assert.deepEqual(result.clarify,{reason,...known},text);
    else assert.ok(result.error,text);
    assert.equal(result.rows,undefined);
    assert.equal(result.ops,undefined);
  }
});

test('RM-03/05 changing the named mob on one row inherits its count and trigger', async t => {
  const rows = applyEdits(cave,[three]).rows, before = structuredClone(rows);
  const mob = 'patrolZombie', swap = update('r2',{effect:{mob}});
  const reset = update('r2',{effect:{mob,amount:1}});
  const outputs = [reset,update('r2',{effect:{mob},trigger:{count:1}}),swap,reset,swap];
  const {reviseWorld} = make(t,async()=>reply({ops:[outputs.shift()]}));
  const send = (text='只把第2条的弓手换成亡灵巡逻兵') => reviseWorld({...input,rows,requestId:'swap-'+outputs.length,text});
  for (let i=0;i<2;i++) assert.match((await send()).error,/冲突/);
  assert.deepEqual((await send()).rows,applyEdits(rows,[swap]).rows);
  const keep = '把弓手换成亡灵巡逻兵，数量不变';
  assert.match((await send(keep)).error,/冲突/);
  assert.deepEqual((await send(keep)).rows,applyEdits(rows,[swap]).rows);
  const mixed = [...rows,{id:'r8',card:{...rows[1].card,trigger:{kind:'night'},effect:{kind:'spawn',mob,amount:1}}}];
  const two = update('r2',{effect:{amount:2}});
  outputs.push(update('r8',{effect:{amount:2}}),two);
  const countArchers = () => reviseWorld({...input,rows:mixed,requestId:'archers-'+outputs.length,text:'每次来2只弓手'});
  assert.match((await countArchers()).error,/冲突/);
  assert.deepEqual((await countArchers()).rows,applyEdits(mixed,[two]).rows);
  assert.deepEqual(rows,before);
});

test('RM-03/05 vision clarification preserves the duration through free choices, trigger-only replies and removal', async t => {
  const known = {reason:'vision',duration:15};
  const add = {op:'add',card:parseLocal('每挖3块天然煤矿，夜视15秒').cards[0]};
  const ask = {clarify:{reason:'vision'}};
  const outputs = [ask,{ops:[vision]},{ops:[vision]},{ops:[add]},ask,ask];
  const contexts = [];
  const {reviseWorld} = make(t,async(_url,init)=>{
    contexts.push(JSON.parse(JSON.parse(init.body).messages[1].content).context);
    return reply(outputs.shift());
  });
  const send = (text,context,rows=cave) => reviseWorld({...input,text,context,rows,requestId:'vision-'+outputs.length});
  const first = await send('再加夜视，持续15秒');
  assert.deepEqual(first.clarify,known);
  assert.equal(first.rows,undefined);
  const choices = freeChoices(cave,first.clarify);
  assert.ok(choices.length);
  for (const {ops} of choices) assert.equal(toRule(ops[0].card).effect.duration,15);
  assert.match((await send('每挖3块天然煤矿',first.clarify)).error,/冲突/);
  assert.match((await send('挖煤时触发',first.clarify)).error,/冲突/);
  const added = await send('每挖3块天然煤矿',first.clarify);
  assert.deepEqual(added.rows,applyEdits(cave,[add]).rows);
  assert.deepEqual(contexts.slice(1),[known,known,known]);
  for (const context of [{targetId:'r4'},undefined]) {
    const removed = await send('去掉刚加的夜视',context,added.rows);
    assert.deepEqual(removed.ops,[{op:'remove',id:'r4'}]);
    assert.deepEqual(removed.rows,cave);
  }
});

test('RM-03/05 ambiguous spawn keeps the amount, selects by row position and changes only that amount', async t => {
  const rows = [cave[1],{id:'r8',card:{...cave[1].card,trigger:{kind:'night'}}}];
  const known = {reason:'target',amount:2}, two = update('r8',{effect:{amount:2}});
  const outputs = [three,update('r8',{effect:{amount:3}}),update('r2',{effect:{amount:2}}),
    update('r8',{effect:{amount:2,mob:'patrolZombie'}}),update('r8',{effect:{amount:3}}),two];
  const contexts = [];
  const {reviseWorld} = make(t,async(_url,init)=>{
    contexts.push(JSON.parse(JSON.parse(init.body).messages[1].content).context);
    return reply({ops:[outputs.shift()]});
  });
  const send = (text,context) => reviseWorld({...input,text,context,rows,requestId:'spawn-'+outputs.length});
  const first = await send('每次来2只');
  assert.deepEqual(first.clarify,known);
  assert.equal(first.rows,undefined);
  assert.deepEqual(freeChoices(rows,first.clarify).map(c=>c.ops),[[update('r2',{effect:{amount:2}})],[two]]);
  for (let i=0;i<3;i++) assert.match((await send('第二条',first.clarify)).error,/冲突/);
  assert.match((await send('入夜时生成的',first.clarify)).error,/冲突/);
  const selected = await send('第二条',first.clarify);
  assert.deepEqual(selected.ops,[two]);
  assert.deepEqual(selected.rows,applyEdits(rows,[two]).rows);
  assert.deepEqual(contexts.slice(1),[known,known,known,known,known]);
});

test('RM-03/05 an explicit spawn count overrides the pending amount when selecting a row', async t => {
  const rows = [cave[1],{id:'r8',card:{...applyEdits(cave,[update('r2',{effect:{amount:2}})]).rows[1].card,trigger:{kind:'night'}}}];
  const one = update('r8',{effect:{amount:1}});
  const outputs = [{ops:[three]},{clarify:{reason:'target'}},{clarify:{reason:'amount'}},{ops:[three]},
    {ops:[update('r8',{effect:{amount:3}})]},{ops:[one]},{clarify:{reason:'target'}},{ops:[three]}];
  const {reviseWorld} = make(t,async()=>reply(outputs.shift()));
  const send = (text,context) => reviseWorld({...input,text,context,rows,requestId:'override-'+outputs.length});
  const {clarify} = await send('每次来2只');
  assert.deepEqual(clarify,{reason:'target',amount:2});
  assert.deepEqual((await send('第2条是什么',clarify)).clarify,clarify);
  const excessive = await send('把第2条改成10只',clarify);
  assert.deepEqual(excessive.clarify,{reason:'amount',targetId:'r8'});
  assert.deepEqual((await send('第二条，改成10只',clarify)).clarify,excessive.clarify);
  assert.deepEqual(freeChoices(rows,excessive.clarify).map(c=>c.ops),[[update('r8',{effect:{amount:3}})]]);
  assert.equal(excessive.rows,undefined);
  assert.match((await send('把第2条改成1只',clarify)).error,/冲突/);
  assert.deepEqual((await send('把第2条改成1只',clarify)).rows,applyEdits(rows,[one]).rows);
  assert.deepEqual((await send('第二条，改成1只',clarify)).ops,[one]);
  const full = applyEdits(rows,[update('r8',{effect:{amount:3}})]).rows;
  const capped = await reviseWorld({...input,rows:full,text:'第二条，改成10只',context:clarify});
  assert.match(capped.error,/上限/);
  assert.equal(capped.clarify,undefined);
});

test('RM-03/05 selecting an archer only changes its species, and a duration completes the specified trigger', async t => {
  const rows = [cave[1],{id:'r8',card:{...cave[1].card,trigger:{kind:'night'}}}];
  const mob = 'patrolZombie', swap = update('r8',{effect:{mob}});
  const known = {reason:'vision',trigger:vision.card.trigger};
  const ask = {clarify:{reason:'target'}};
  const outputs = [ask,{ops:[update('r8',{effect:{mob,amount:2}})]},{ops:[swap]},ask,
    {ops:[{op:'add',card:parseLocal('入夜时夜视15秒').cards[0]}]},ask];
  const contexts = [];
  const {reviseWorld} = make(t,async(_url,init)=>{
    contexts.push(JSON.parse(JSON.parse(init.body).messages[1].content).context);
    return reply(outputs.shift());
  });
  const send = (text,context) => reviseWorld({...input,rows,text,context,requestId:'follow-'+outputs.length});
  const {clarify} = await send('把弓手换成亡灵巡逻兵，数量不变');
  assert.deepEqual(clarify,{reason:'target',mob});
  assert.match((await send('第二条',clarify)).error,/冲突/);
  assert.deepEqual((await send('第二条',clarify)).ops,[swap]);
  assert.deepEqual((await send('每挖3块天然煤矿，夜视')).clarify,known);
  assert.match((await send('15秒',known)).error,/冲突/);
  assert.deepEqual((await send('15秒',known)).rows.at(-1).card,parseLocal('每挖3块天然煤矿，夜视15秒').cards[0]);
  assert.deepEqual(contexts,[undefined,clarify,clarify,undefined,known,known]);
});

test('RM-03/05 valid clarification fields survive transport and bind the retry fingerprint', async t => {
  const values = [{reason:'vision',duration:1},{reason:'vision',duration:30,targetId:'r1'},
    {reason:'target',amount:1},{reason:'target',amount:3,targetId:'r2'}];
  const {reviseWorld} = make(t,async(_url,init)=>{
    const {context} = JSON.parse(JSON.parse(init.body).messages[1].content);
    return reply({clarify:context});
  });
  for (const [i,context] of values.entries()) {
    const req = {...input,requestId:'bounds-'+i,text:'再问一下',context};
    assert.deepEqual((await reviseWorld(req)).clarify,context);
    const changed = context.duration ? {duration:15} : {amount:2};
    assert.match((await reviseWorld({...req,context:{...context,...changed}})).error,/变更/);
  }
});

test('RM-03 explicit single-row ore change, a kill count above three and other multi-rule edits remain possible', async t => {
  const cases = [
    ['只把第2条的铁矿换成煤矿',[update('r2',{trigger:{target:'coalOre'}})]],
    ['只把第2条的铁矿换成煤矿，掉落不变',[update('r2',{trigger:{target:'coalOre'}})]],
    ['把铁矿换成煤矿，奖励也跟着换',[update('r1',{trigger:{target:'coalOre'}}),update('r2',{trigger:{target:'coalOre'}})]],
    ['把铁矿换成煤矿，别改掉落概率',[update('r1',{trigger:{target:'coalOre'}}),update('r2',{trigger:{target:'coalOre'}})]],
    ['改成每击杀10只怪回复5点生命',[update('r3',{trigger:{count:10},effect:{amount:5}})]],
    ['额外掉落改为2个铁矿，弓手增加到3只',[update('r1',{effect:{amount:2}}),three]]
  ];
  let i=0;
  const {reviseWorld} = make(t,async()=>reply({ops:cases[i++][1]}));
  for (const [text,ops] of cases) {
    const result = await reviseWorld({...input,text,requestId:'other-'+i});
    assert.deepEqual(result.rows,applyEdits(cave,ops).rows,text);
  }
});

test('RM-03/05 other edits, legacy cards, stable IDs, five-row changes and atomic rejection', async t => {
  const legacy = parseLocal('受伤时加速20%持续6秒。入夜时夜视15秒。').cards;
  const full = [...cave,...legacy.map((card,i)=>({id:'r'+(i+4),card}))];
  const outputs = [
    {ops:[update('r4',{effect:{percent:35},condition:'half'})]},
    {ops:[{op:'remove',id:'r5'}]}, {ops:[vision]},
    {ops:[{op:'add',card:cave[0].card}]}, {ops:[{op:'remove',id:'r1'}]},
    {ops:[three,update('r1',{effect:{chance:23}})]},
    {clarify:{reason:'target',targetId:'r2'}}, {issue:'unsupported'}, {ops:[vision]}
  ];
  const {reviseWorld} = make(t,async()=>reply(outputs.shift()));
  const send = (text,rows=full,context) => reviseWorld({...input,text,requestId:'turn-'+outputs.length,rows,nextId:11,context});
  const changed = await send('第四条改成半血时跑快35%');
  assert.deepEqual(toRule(changed.rows[3].card),{...toRule(legacy[0]),condition:'half',effect:{kind:'speed',percent:35,duration:6}});
  assert.deepEqual(changed.rows[4],full[4]);
  const removed = await send('去掉刚加的夜视',full,{targetId:'r5'});
  assert.deepEqual(removed.rows,full.slice(0,4));
  assert.match((await send('再加一条规则')).error,/5/);
  assert.match((await send('重复添加',cave)).error,/重复/);
  assert.match((await send('删除第一条',cave.slice(0,1))).error,/保留/);
  assert.match((await send('改数量和概率',cave)).error,/概率/);
  assert.deepEqual((await send('改改怪物')).clarify,{reason:'target',targetId:'r2'});
  assert.match((await send('给我新地图')).error,/不支持/);
  const added = await send('新加挖煤时的照明',removed.rows);
  assert.equal(added.rows.at(-1).id,'r11');
  assert.equal(added.nextId,12);
});

test('RM-05 input envelope, context, grapheme and byte boundaries are checked before spending', async t => {
  let calls = 0;
  const {reviseWorld} = make(t,async()=>{ calls++; return reply({ops:[three]}); });
  for (const bad of [
    {owner:0},{worldRulesV2:false},{requestId:'bad id'},{sessionId:' '},{sessionId:'a'.repeat(129)},
    {baseRevision:-1},{baseRevision:1.5},{nextId:0},{nextId:Number.MAX_SAFE_INTEGER+1},
    {text:'\u200b'},{text:'a'.repeat(201)},{text:'A'+'\u0301'.repeat(2048)},{text:'\u0000a'},{text:'\ud800'},
    {rows:[]},{rows:[cave[0],cave[0]]},{rows:[{...cave[1],selected:false}]},
    {rows:[{id:'r1',card:{...cave[0].card,name:'secret'}}]},
    ...[null,[],{reason:'other'},{targetId:'r9'},{message:'text'},{reason:'amount',name:'secret'}].map(context=>({context})),
    ...invalidContext.map(context=>({context})),
    {signal:AbortSignal.abort()}
  ]) {
    const result = await reviseWorld({...input,...bad});
    assert.ok(result.error);
    assert.equal(result.remaining,10);
  }
  assert.equal(calls,0);
  assert.equal((await reviseWorld({...input,text:'👩‍🚀'.repeat(200)})).remaining,9);
  assert.equal((await reviseWorld({...input,requestId:'bytes',text:'AB'+'\u0301'.repeat(2047)})).remaining,8);
  assert.equal(calls,2);
});

test('RM-05 strict proposal schema rejects unknown fields, tags, duplicate keys and mixed outcomes without model prose', async t => {
  const outputs = [
    {ops:[]},{ops:[three],clarify:{reason:'target'}},{ops:[three],rows:cave},{ops:[three],nextId:99},
    {ops:[three,three]},{ops:[{...three,id:'r99'}]},{ops:[{...vision,id:'r4'}]},
    {ops:[update('r2',{effect:{amount:2,script:'hidden-text'}})]},{ops:[{op:'start'}]},
    {ops:[{op:'update',id:'r2',path:'hidden-text',patch:{effect:{amount:3}}}]},
    {ops:[{op:'add',card:{...vision.card,url:'https://hidden-text'}}]},
    {clarify:{reason:'vision',targetId:'r99'}},{clarify:{reason:'hidden-text'}},{clarify:{reason:'vision',message:'hidden-text'}},
    ...invalidContext.map(clarify=>({clarify})),
    {issue:'__proto__'},{error:'hidden-text'},'not json',
    JSON.stringify({ops:[three]}).replace('"amount":3','"amount":3.00000000000000000001'),
    JSON.stringify({ops:[three]}).replace('"amount":3','"amount":1,"amount":3')
  ];
  const {reviseWorld} = make(t,async()=>reply(outputs.shift()));
  while (outputs.length) {
    const result = await reviseWorld({...input,owner:outputs.length,text:'调整规则'});
    assert.deepEqual(Object.keys(result).sort(),['enabled','error','remaining']);
    assert.doesNotMatch(result.error,/hidden-text|private-|__proto__/);
  }
});

test('RM-05/07 pending and cached retries bind scope, action and version. All workshops share quota and receipts', async t => {
  let now=0,finish,calls=0;
  const {reviseWorld,suggestWorld,suggest,db} = make(t,async()=>{
    if (++calls===1) return new Promise(resolve=>{finish=resolve;});
    return calls===2 ? reply({cards:[],issues:['unclear']}) : reply({changes:[],issues:[]});
  },{now:()=>now,dailyLimit:3});
  const a=reviseWorld(input), b=reviseWorld(structuredClone(input));
  for (const changed of [{sessionId:'another'},{baseRevision:1},{nextId:6},{rows:cave.slice(0,2)},
    {text:'再来一只'},{context:{targetId:'r1'}}])
    assert.match((await reviseWorld({...input,...changed})).error,/变更/);
  assert.match((await suggestWorld({...input,cards:[]})).error,/变更/);
  assert.match((await reviseWorld({...input,requestId:'other'})).error,/稍候/);
  finish(reply({ops:[three]}));
  const result = await a;
  assert.deepEqual(await b,result);
  result.rows.length=0;
  assert.equal((await reviseWorld(input)).rows.length,3);
  assert.equal(calls,1);
  now=60000;
  assert.match((await reviseWorld(input)).error,/已提交/);
  assert.match((await createWorkshopModel(db,{...config,now:()=>now,fetch:()=>assert.fail()}).reviseWorld(input)).error,/已提交/);
  assert.equal((await suggestWorld({...input,requestId:'world',cards:[]})).remaining,1);
  assert.equal((await suggest({...input,requestId:'sky',rules:DEFAULT_RULES})).remaining,0);
  assert.match((await reviseWorld({...input,requestId:'excess'})).error,/用完/);
  assert.equal(calls,3);
});

test('RM-05/07 timeout and abort release the slot. Out-of-order responses cannot replace a cached failure', async t => {
  const pending=[];
  const {reviseWorld} = make(t,(_url,{signal})=>new Promise(resolve=>pending.push({resolve,signal})),{timeoutMs:20});
  const timeout = await reviseWorld(input);
  assert.match(timeout.error,/超时/);
  assert.ok(pending[0].signal.aborted);
  const controller = new AbortController();
  const aborted = reviseWorld({...input,requestId:'stop',signal:controller.signal});
  controller.abort();
  assert.match((await aborted).error,/取消/);
  assert.ok(pending[1].signal.aborted);
  const latest = reviseWorld({...input,requestId:'latest',baseRevision:2});
  pending[2].resolve(reply({ops:[three]}));
  assert.equal((await latest).remaining,7);
  pending[1].resolve(reply({ops:[three]}));
  pending[0].resolve(reply({ops:[three]}));
  assert.deepEqual(await reviseWorld(input),{...timeout,remaining:7});
});
