import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createWorkshopModel } from '../scripts/server/workshopModel.js';
import { DEFAULT_RULES } from '../scripts/sky/workshopRules.js';

const request = {
  owner:'player-001', requestId:'abc', rules:DEFAULT_RULES,
  text:'5 分钟后床消失，第一分钟出宝箱，之后每分钟出一次，箭塔伤害翻倍。'
};
const example = {bedMinute:5,firstChestSec:60,chestIntervalSec:60,towerDamage:16};
const config = {enabled:true,apiKey:'test-only',model:'deepseek-flash',provider:'deepseek',dailyLimit:200};
const response = (content,finish_reason='stop') => Response.json({choices:[{message:{content},finish_reason}]});
const good = (patch=example) => response(JSON.stringify({changes:Object.entries(patch),issues:[]}));
function memory(t, fetch, opts={}) {
  const db = new DatabaseSync(':memory:');
  t.after(()=>db.close());
  return {db,...createWorkshopModel(db,{...config,fetch,...opts})};
}

test('SKY-02/09 structured Chinese suggestions, applied draft on follow-up and minimal outbound data', async t=>{
  const calls=[];
  const {status,suggest,db}=memory(t,async(url,init)=>{
    calls.push({url,init});
    return calls.length === 1 ? good() : good({towerDamage:12,bedMinute:5});
  });
  assert.deepEqual(status(request.owner), {enabled:true,remaining:10});
  assert.equal(calls.length,0);
  const a=await suggest({...request,room:'room-x',chat:'private-secret',name:'account-name',other:102});
  assert.deepEqual(a,{patch:example,issues:[],enabled:true,remaining:9});
  const {url,init}=calls[0], payload=JSON.parse(init.body);
  assert.equal(url, 'https://api.deepseek.com/chat/completions');
  assert.equal(init.redirect,'error');
  assert.equal(init.headers.Authorization,'Bearer test-only');
  assert.equal(payload.model,config.model);
  assert.deepEqual(payload.response_format,{type:'json_object'});
  assert.deepEqual(payload.messages.map(m=>m.role),['system','user']);
  assert.deepEqual(JSON.parse(payload.messages[1].content),{text:request.text,rules:request.rules});
  assert.doesNotMatch(init.body,/room-x|player-001|account-name|test-only|private-secret/);
  const rules={...request.rules,...a.patch};
  const follow={...request,requestId:'abc2',text:'把箭塔伤害改成 12，其他不动',rules};
  assert.deepEqual((await suggest(follow)).patch,{towerDamage:12});
  assert.deepEqual(JSON.parse(JSON.parse(calls[1].init.body).messages[1].content),{text:follow.text,rules});
  const rows=db.prepare('SELECT * FROM workshop_generations').all();
  assert.equal(rows.length,2);
  assert.doesNotMatch(JSON.stringify(rows),/宝箱|把箭塔|test-only|towerDamage|room-x|private-secret/);
});

test('SKY-03 partial acceptance never clamps an invalid value or invents a new mechanic', async t=>{
  const {suggest}=memory(t, async()=>response(JSON.stringify({
    changes:[['bedMinute',5],['towerDamage',99],['digMs',1750]], issues:['lightning','unclear']
  })));
  const result=await suggest({...request,text:'5 分钟消床，伤害 99，拆床1.75秒，再加落雷，其他看着办'});
  assert.deepEqual(result.patch,{bedMinute:5});
  assert.equal(result.issues.length,4);
  assert.match(result.issues.join('/'),/箭塔基础伤害.*16.*拆床.*0\.5.*落雷.*明确/);
});

test('SKY-03 malformed, arbitrary or truncated output rejects the entire suggestion',async t=>{
  const bad=[
    () => response('{"changes":[["bedMinute",5]],"issues":["<b>private</b>"]}'),
    () => response('{"changes":[["bedMinute",5],["action",99]],"issues":[]}'),
    () => response('{"changes":[["__proto__",5]],"issues":[]}'),
    () => response('{"changes":[["bedMinute",5],["bedMinute",6]],"issues":[]}'),
    () => response('{"changes":[],"issues":[],"changes":[["bedMinute",5]]}'),
    () => response('{"changes":[["bedMinute","5"]],"issues":[]}'),
    () => response('{"changes":[["bedMinute",5.00000000000000000001]],"issues":[]}'),
    () => response('{"changes":[["bedMinute",5]],"issues":[]}', 'length'),
    () => response('  '),
    () => response('not-json'),
    () => new Response(' '.repeat(33000)),
    () => new Response('private-token',{status:429})
  ];
  const {suggest}=memory(t,async()=>bad.shift()());
  while (bad.length) {
    const result=await suggest({...request,owner:bad.length});
    assert.ok(result.error);
    assert.equal(result.remaining,9);
    assert.deepEqual(result.patch,{});
    assert.deepEqual(result.issues,[]);
    assert.doesNotMatch(JSON.stringify(result),/private|__proto__|test-only/);
  }
});

test('SKY-03/09 invalid input, disabled AI, and pre-dispatch cancellation never consume calls',async t=>{
  let calls=0;
  const fetch=async()=>{calls++;return good();};
  const {suggest,status}=memory(t,fetch);
  for (const payload of [
    {text:''}, {text:'   '}, {text:'\u200B'}, {text:null}, {text:'猫'.repeat(201)},
    {text:'A'+'\u0301'.repeat(3000)}, {rules:{...DEFAULT_RULES,unrelated:'private'}},
    {rules:{...DEFAULT_RULES,digMs:1100}}, {requestId:''}, {requestId:1}, {signal:AbortSignal.abort()}
  ]) assert.ok((await suggest({...request,...payload})).error);
  for (const disabled of [{apiKey:''},{enabled:false},{model:''}]) {
    const offline=memory(t,fetch,disabled);
    assert.deepEqual(offline.status(request.owner),{enabled:false,remaining:10});
    assert.ok((await offline.suggest(request)).error);
  }
  assert.equal(status(request.owner).remaining,10);
  assert.equal(calls,0);
  assert.deepEqual((await suggest({...request,text:'👩‍🚀'.repeat(200)})).patch,example);
  assert.equal(calls,1);
});

test('SKY-03/09 timeouts and explicit abort stop slow responses, release slot and charge once',async t=>{
  let signal, late;
  const {suggest}=memory(t,(_url,init)=>{
    signal=init.signal;
    return new Promise(resolve=>{late=resolve;});
  }, {timeoutMs:15});
  const timed=await suggest(request);
  assert.ok(signal.aborted);
  assert.match(timed.error,/超时.*已计入/);
  late(good());
  assert.deepEqual(await suggest(request),timed);
  assert.equal(timed.remaining,9);
  const controller=new AbortController();
  const pending=suggest({...request,requestId:'cancel',signal:controller.signal});
  controller.abort();
  assert.match((await pending).error,/已取消/);
  assert.ok(signal.aborted);
  assert.equal((await pending).remaining,8);
  const failed=memory(t, async()=>{throw new Error('test-only');});
  const offline=await failed.suggest(request);
  assert.match(offline.error,/暂时不可用/);
  assert.doesNotMatch(offline.error,/test-only/);
  assert.deepEqual(await failed.suggest(request),offline);
});

test('SKY-03/09 concurrent rooms, restarts and retries use a single reservation per id',async t=>{
  const dir=mkdtempSync(path.join(tmpdir(),'sky-ai-')), file=path.join(dir,'test.sqlite');
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  let sent=0, done;
  const options={...config,fetch:()=>{sent++;return new Promise(resolve=>{done=resolve;});}};
  const first=new DatabaseSync(file), second=new DatabaseSync(file);
  t.after(()=>second.close());
  const one=createWorkshopModel(first,options), two=createWorkshopModel(second,options);
  const pending=one.suggest(request);
  const duplicate=one.suggest(request);
  assert.match((await one.suggest({...request,text:'再改'})).error,/已变更/);
  assert.match((await two.suggest({...request,requestId:'other'})).error,/稍候/);
  assert.ok((await two.suggest(request)).error);
  assert.equal(sent,1);
  done(good());
  assert.deepEqual(await pending,await duplicate);
  first.close();
  const restarted=createWorkshopModel(second,{...config,fetch:async()=>{sent++;return good();}});
  const old=await restarted.suggest(request);
  assert.match(old.error,/已提交/);
  assert.equal(old.remaining,9);
  assert.equal(sent,1);
  assert.equal((await restarted.suggest({...request,requestId:'next'})).remaining,8);
  assert.equal((await restarted.suggest({...request,owner:'someone-else'})).remaining,9);
  assert.equal(sent,3);
});

test('SKY-09 Beijing day boundaries, per-account 10 and global 200 requests',async t=>{
  let calls=0,now=Date.parse('2026-01-01T15:59:59.999Z');
  const {suggest,status}=memory(t,async()=>{calls++;return good();},{now:()=>now});
  for(let owner=1;owner<=20;owner++) {
    for(let i=0;i<10;i++) {
      const result=await suggest({...request,owner,requestId:'req'+i});
      assert.equal(result.remaining,9-i);
      assert.deepEqual(result.patch,example);
    }
    assert.match((await suggest({...request,owner})).error,/已用完/);
  }
  assert.equal(calls,200);
  assert.equal(status('new').remaining,0);
  assert.match((await suggest({...request,owner:'new'})).error,/已用完/);
  assert.equal(calls,200);
  now++;
  assert.equal(status(2).remaining,10);
  assert.equal((await suggest({...request,owner:2})).remaining,9);
  assert.equal(calls,201);
});

test('SKY-09 OpenAI chat completions JSON, store disabled, no cross-provider fallback',async t=>{
  const calls=[];
  const fetch=async(url,init)=>{
    const payload=JSON.parse(init.body);
    calls.push(url);
    assert.equal(url,'https://api.openai.com/v1/chat/completions');
    assert.equal(init.redirect,'error');
    assert.equal(init.headers.Authorization,'Bearer test-only');
    assert.equal(payload.model,'gpt-4.1-mini');
    assert.deepEqual(payload.response_format,{type:'json_object'});
    assert.equal(payload.store,false);
    assert.equal(payload.max_completion_tokens,384);
    assert.equal(payload.max_tokens,undefined);
    assert.equal(payload.thinking,undefined);
    return calls.length === 1 ? good() : new Response('test-only',{status:401});
  };
  const opts={provider:'openai',model:'gpt-4.1-mini'};
  const {suggest}=memory(t,fetch,opts);
  assert.deepEqual((await suggest(request)).patch,example);
  const failure=await suggest({...request,requestId:'unauthorized'});
  assert.match(failure.error,/暂时不可用/);
  assert.doesNotMatch(JSON.stringify(failure),/test-only/);
  for (const wrong of [
    {provider:'deepseek'},{provider:'openai',model:'deepseek-flash'},
    {provider:'__proto__'},{provider:''},{provider:'https://example.org'}
  ]) {
    const disabled=memory(t,fetch,{...opts,...wrong});
    assert.deepEqual(disabled.status(request.owner),{enabled:false,remaining:10});
    assert.ok((await disabled.suggest(request)).error);
  }
  assert.equal(calls.length,2);
});

test('SKY-09 independently pausing the daily budget does not spend or erase a receipt', async t=>{
  let now = 0, calls = 0;
  const fetch = async()=>{calls++;return good();};
  const {db,suggest}=memory(t,fetch,{now:()=>now});
  const paused=createWorkshopModel(db,{...config,fetch,now:()=>now,dailyLimit:'0'});
  assert.deepEqual(paused.status(request.owner),{enabled:true,remaining:0});
  assert.match((await paused.suggest(request)).error,/用完/);
  assert.equal(calls,0);
  assert.equal((await suggest(request)).remaining,9);
  now=61000;
  assert.match((await suggest(request)).error,/已提交/);
  assert.equal(calls,1);
});
