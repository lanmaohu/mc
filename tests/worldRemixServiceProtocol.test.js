import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createWorldWorkshop } from '../scripts/server/worldWorkshop.js';
import { parseLocal } from '../scripts/worldWorkshop/rules.js';

const card = parseLocal('入夜时生成1只暗影骨弓手').cards[0];
const request = {
  type:'world_workshop',action:'revise',requestId:'first',sessionId:'game.001',baseRevision:7,
  text:'每次来3只',rows:[{id:'r8',card}],nextId:12
};
const ops = [{op:'update',id:'r8',patch:{effect:{amount:3}}}];
const response = (data={ops}) => Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify(data)}}]});
const player = (account=1) => ({grant:{user:{account,room:'private-room'}},joined:true,worldRulesV2:true,socket:[]});
const yes = () => true;

function fixture(t, fetch, enabled=true) {
  const saveDir=mkdtempSync(join(tmpdir(),'remix-'));
  const config = {WORKSHOP_PROVIDER:'deepseek',WORKSHOP_MODEL:'deepseek-flash',WORKSHOP_API_KEY:'private-key',
    WORKSHOP_AI_ENABLED:enabled?'1':'0',WORKSHOP_AI_DAILY_LIMIT:'200'};
  for (const [key,value] of Object.entries(config)) {
    const old = process.env[key];
    t.after(()=>{ if (old===undefined) delete process.env[key]; else process.env[key]=old; });
    process.env[key]=value;
  }
  t.mock.method(globalThis,'fetch',fetch);
  const service = createWorldWorkshop({saveDir,sendJson:(socket,data)=>socket.push(data)});
  t.after(()=>{ service.close(); rmSync(saveDir,{recursive:true,force:true}); });
  return service;
}

test('RM-03/07 only V2 status advertises revise. Authentication, version, action and account stay server controlled',async t=>{
  const calls=[];
  const {handle}=fixture(t,async (_url,init)=>{
    calls.push(init);
    if (calls.length===2) return response({clarify:{reason:'vision'}});
    if (calls.length===3) return response({cards:[card],issues:[]});
    return response();
  });
  const a=player(), b=player(2);
  async function ask(p,fields,canUse=yes,loggedIn=yes) {
    await handle(p,{...request,...fields},canUse,loggedIn);
    return p.socket.pop();
  }
  const status={type:'world_workshop',action:'status',requestId:'status',enabled:true,remaining:10};
  a.worldRulesV2=false;
  assert.deepEqual(await ask(a,status),status);
  assert.match((await ask(a,{worldRulesV2:true})).error,/不支持/);
  a.worldRulesV2=true;
  assert.deepEqual(await ask(a,status),{...status,reviseV1:true});
  assert.match((await ask(a,{},yes,()=>false)).error,/登录/);
  assert.match((await ask(a,{},()=>false)).error,/主世界/);
  assert.match((await ask(a,{baseRevision:-1})).error,/版本/);
  assert.equal(calls.length,0);
  const result=await ask(a,{owner:2,account:2,chat:'private-history',name:'private-name',worldRulesV2:false});
  const envelope={type:request.type,action:'revise',requestId:'first',sessionId:'game.001',baseRevision:7,enabled:true};
  assert.deepEqual(result,{...envelope,remaining:9,ops,nextId:12,
    rows:[{id:'r8',card:{...card,effect:{...card.effect,amount:3}}}]});
  assert.doesNotMatch(calls[0].body,/private-|game\.001/);
  assert.deepEqual(await ask(a,{}),result);
  assert.deepEqual(b.socket,[]);
  assert.equal((await ask(b,status)).remaining,10);
  assert.equal((await ask(a,status)).remaining,9);
  const changed=await ask(a,{baseRevision:8});
  assert.match(changed.error,/变更/);
  assert.deepEqual(changed,{...envelope,baseRevision:8,remaining:9,error:changed.error});
  assert.deepEqual(await ask(a,{requestId:'next',baseRevision:8,text:'再加夜视'}),
    {...envelope,requestId:'next',baseRevision:8,remaining:8,clarify:{reason:'vision'}});
  assert.deepEqual(await ask(a,{action:'suggest',requestId:'append',cards:[],text:'入夜时生成1只暗影骨弓手'}),
    {type:request.type,action:'suggest',requestId:'append',enabled:true,remaining:7,cards:[card],issues:[]});
  assert.equal(calls.length,3);
});

test('RM-05 pending duplicates, changed content, busy and disconnect keep exactly one receipt',async t=>{
  const pending=[];
  const {handle,remove}=fixture(t,(_url,{signal})=>new Promise(resolve=>pending.push({signal,resolve})));
  const a=player();
  const first=handle(a,request,yes,yes);
  await handle(a,structuredClone(request),yes,yes);
  assert.deepEqual(a.socket,[]);
  await handle(a,{...request,text:'每次来2只'},yes,yes);
  assert.match(a.socket.pop().error,/变更/);
  await handle(a,{...request,baseRevision:8,requestId:'second'},yes,yes);
  const busy=a.socket.pop();
  assert.match(busy.error,/稍候/);
  assert.equal(busy.baseRevision,8);
  assert.equal(pending.length,1);
  remove(a);
  await first;
  assert.ok(pending[0].signal.aborted);
  const reconnected=player();
  const second=handle(reconnected,{...request,baseRevision:8,requestId:'second'},yes,yes);
  pending[1].resolve(response());
  await second;
  pending[0].resolve(response());
  await handle(reconnected,request,yes,yes);
  assert.deepEqual(a.socket,[]);
  assert.equal(reconnected.socket[0].requestId,'second');
  assert.equal(reconnected.socket[0].remaining,8);
  assert.match(reconnected.socket[1].error,/取消/);
  assert.equal(reconnected.socket[1].remaining,8);
  assert.equal(pending.length,2);
});

test('RM-07 no late delivery after login, socket, account, room or eligibility changes, or shutdown',async t=>{
  const pending=[];
  const {handle,close}=fixture(t,(_url,{signal})=>new Promise(resolve=>pending.push({signal,resolve})));
  for (const change of [
    p=>{p.loggedOut=true;},p=>{p.joined=false;},p=>{p.inGame=true;},p=>{p.grant.user.account=9;},
    p=>{p.grant.user.room='other';},p=>{p.socket=[];},p=>{p.worldRulesV2=false;},()=>close()
  ]) {
    const a=player(), original=a.socket;
    const task=handle(a,{...request,requestId:'pending-'+pending.length},()=>!a.inGame,()=>!a.loggedOut);
    change(a);
    pending.at(-1).resolve(response());
    await task;
    assert.deepEqual(original,[]);
    assert.deepEqual(a.socket,[]);
  }
  assert.equal(pending.length,8);
  assert.ok(pending.at(-1).signal.aborted);
});

test('RM-07 AI disabled still reports protocol support and never dispatches',async t=>{
  const {handle}=fixture(t,()=>assert.fail(),false);
  const a=player();
  await handle(a,{...request,action:'status'},yes,yes);
  assert.equal(a.socket[0].reviseV1,true);
  assert.equal(a.socket[0].enabled,false);
  await handle(a,request,yes,yes);
  assert.match(a.socket[1].error,/未开放/);
  assert.equal(a.socket[1].remaining,10);
});
