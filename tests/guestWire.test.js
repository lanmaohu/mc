import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { duplexPair } from 'node:stream';
import { setTimeout as delay } from 'node:timers/promises';
import { openAccounts } from '../scripts/server/legacy.js';
import { blockCache } from '../scripts/server/roomBlocks.js';
import { DEFAULT_RULES } from '../scripts/sky/workshopRules.js';
import { getPlayCards } from '../scripts/worldWorkshop/playOptions.js';

import { privateRoomPath } from '../scripts/server/privateAccounts.js';
import { attachMultiplayerWebSocket } from '../scripts/server/mpServerPlugin.js';

const home = 'g_' + '1'.repeat(32), other = 'g_' + '2'.repeat(32);
const origin = 'http://localhost:3123';
const spawn = { x:96, y:26.25, z:96 };
const join = {type:'join',privateWorldV1:true,profileSaveSessions:true,retrySafeSaveSessions:true,
  worldModesSupported:true,combatSupported:true,worldRulesV2:true,...spawn};
const writerId = 'c'.repeat(32);
const wall = { x:110, y:27, z:96, blockId:3 };
const change = (sequence, edit=wall) => ({type:'block_changes',writerId,sequence,edits:[edit]});

async function until(read) {
  const deadline = Date.now()+4000;
  do {
    const value = read();
    if (value) return value;
    await delay(5);
  } while (Date.now()<deadline);
  assert.fail('No matching server response: '+read);
}

// Real node:http request parsing, upgrade and WS framing over two connected
// byte streams. No listening port, network access, or production save data.
function transport(t,server) {
  const streams = new Set();
  t.after(async () => {
    for (const s of streams) s.destroy();
    await new Promise(resolve => setImmediate(resolve));
    server.emit('close');
  });
  function request(url, {data,headers={},upgrade=false}={}) {
    return new Promise((resolve,reject) => {
      const req = http.request({
        host:'localhost', path:url, method:data ? 'POST' : 'GET',
        headers:{origin,host:'localhost:3123',connection:'close',...headers,...(upgrade ? {connection:'Upgrade',upgrade:'websocket',
          'sec-websocket-version':'13','sec-websocket-key':'dGhlIHNhbXBsZSBub25jZQ=='} : {})},
        createConnection() {
          const [local,remote] = duplexPair();
          for (const s of [local,remote]) {
            streams.add(s);
            s.setNoDelay = () => s;
            s.once('close',()=>streams.delete(s));
          }
          server.emit('connection',remote);
          return local;
        }
      });
      req.on('error',reject);
      req.on('response',res=>{
        let body='';
        res.setEncoding('utf8');
        res.on('data',part=>body+=part);
        res.on('end',()=>resolve({status:res.statusCode,headers:res.headers,body}));
      });
      req.on('upgrade',(res,socket,head)=>{
        assert.equal(res.headers['sec-websocket-accept'],'s3pPLMBiTxaQ9kYGzzhZRbK+xOo=');
        const frames=[];
        let input=Buffer.alloc(0);
        function receive(part) {
          input=Buffer.concat([input,part]);
          while(input.length>=2) {
            const n=input[1]&127, offset=n===127?10:n===126?4:2;
            if(input.length<offset)return;
            const length=offset===10?Number(input.readBigUInt64BE(2)):offset===4?input.readUInt16BE(2):n;
            if(input.length<offset+length)return;
            if((input[0]&15)===1)frames.push(JSON.parse(input.subarray(offset,offset+length).toString()));
            input=input.subarray(offset+length);
          }
        }
        receive(head);
        socket.on('data',receive);
        const send = msg => {
          const body=Buffer.from(JSON.stringify(msg));
          const header=Buffer.alloc(body.length<126?2:4);
          header[0]=0x81;
          header[1]=0x80|(header.length===2?body.length:126);
          if(header.length===4)header.writeUInt16BE(body.length,2);
          const mask=Buffer.from([11,12,13,14]);
          for(let i=0;i<body.length;i++)body[i]^=mask[i%4];
          socket.write(Buffer.concat([header,mask,body]));
        };
        const wait=(type,filter=()=>true)=>until(()=>frames.find(m=>m.type===type&&filter(m)));
        resolve({status:101,socket,frames,send,wait,close:()=>socket.end(Buffer.from([0x88,0x80,1,2,3,4]))});
      });
      req.end(data && JSON.stringify(data));
    });
  }
  return request;
}

function fixture(t,{original=false}={}) {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'guest-wire-'));
  const file=key=>privateRoomPath(dir,key);
  const read=(key=home)=>JSON.parse(fs.readFileSync(file(key),'utf8'));
  function create(key,extra={}) {
    fs.mkdirSync(path.dirname(file(key)),{recursive:true});
    fs.writeFileSync(file(key),JSON.stringify({version:1,worldMode:'survival',blocks:[],profiles:{},...extra}));
  }
  const grants=new Map(), players=new Map(), completed=[], held=new Set(), paused=new Set();
  const grant=(id,room,account,owner,host,guest=true)=>{
    const user={account,owner,room,host,guest,privateWorld:true,hasHome:host,hasOriginal:false,nickname:'玩家'+id,role:'steve'};
    grants.set(id,{user,lease:{ticket:'ticket-'+id}});
    return user;
  };
  // Only the external authorization contract is doubled. All room operations,
  // SQLite work libraries, disk writes and protocol handling are production code.
  const access={
    allow(req,room) {
      const g=grants.get(req.headers.cookie);
      return g?.user.room===room?g:null;
    },
    verify(p,m) {
      const g=p.grant;
      if(![...grants.values()].includes(g))return false;
      if(!p.joined)return m.type==='join'&&m.ticket===g.lease.ticket&&m.name===g.user.owner;
      return players.get(g.user.account)===p;
    },
    joined(p) {
      assert.equal(p.joined,true);
      players.set(p.grant.user.account,p);
    },
    complete(p,m,ok){ completed.push({p,m,ok}); },
    beacon(req,data) {
      const g=this.allow(req,data.room);
      return !!g&&data.name===g.user.owner&&data.ticket===g.lease.ticket&&data.csrf==='test';
    },
    disconnect(p) {
      if(players.get(p.grant.user.account)===p)players.delete(p.grant.user.account);
    },
    held:key=>held.has(key)||[...players.values()].some(p=>p.grant.user.room===key),
    paused:key=>paused.has(key),
    close(){}
  };
  const peerServer = http.createServer((req,res)=>{
    if(!service.handleHttpRequest(req,res))res.writeHead(404).end();
  });
  const service=attachMultiplayerWebSocket(peerServer,{saveDir:dir,
    ...(!original && {accessFactory:()=>access,defaultMode:'freeplay'})});
  const request=transport(t,peerServer);
  t.after(()=>fs.rmSync(dir,{force:true,recursive:true}));
  const connect=(cookie,key=home)=>request('/mp-ws?room='+key,{upgrade:true,headers:{cookie}});
  async function enter(id,extra={}) {
    const {user,lease}=grants.get(id);
    const p=await connect(id,user.room);
    assert.equal(p.status,101);
    p.send({...join,name:user.owner,ticket:lease.ticket,...extra});
    p.init=await p.wait('init');
    p.progress=(seq,iron,flags={})=>({type:'save_progress',name:user.owner,saveSession:p.init.saveSession,
      saveSequence:seq,inventory:{iron},position:spawn,...flags});
    p.save=(seq,iron,flags)=>p.send(p.progress(seq,iron,flags));
    p.ack=seq=>p.wait('save_ack',m=>m.saveSequence===seq);
    return p;
  }
  return {dir,file,read,create,grant,grants,players,completed,held,paused,enter,connect,request,service};
}

test('private joins use a survival snapshot, owner landing, isolated inventories and durable acknowledgements',async t=>{
  const f=fixture(t);
  f.create(home,{blocks:[[98,24,96,3],[98,25,96,0],[98,26,96,0]]});
  const original=path.join(f.dir,'room_'+home+'.json');
  fs.writeFileSync(original,'{"profiles":{"OLD":{"inventory":{"iron":99}}}}');
  const host=f.grant('a',home,1,'HOST',true);
  f.grant('b',home,2,'FRIEND',false);
  const a=await f.enter('a');
  assert.equal(a.init.worldMode,'survival');
  assert.equal(a.init.visitorSpawn,undefined);
  a.send(change(1));
  a.save(1,15);
  const ack=await a.ack(1);
  assert.equal(ack.manual,false);
  assert.equal(ack.ok,true);
  assert.equal(ack.saveSession,a.init.saveSession);
  assert.equal(f.read().savedAt,ack.savedAt);
  assert.equal(f.read().profiles.HOST.inventory.iron,15);
  await a.wait('block_changes_ack');
  const b=await f.enter('b');
  assert.equal(b.init.savedProfile,null);
  assert.deepEqual(b.init.visitorSpawn,{x:98,y:26.25,z:96});
  assert.ok(b.init.blocks.some(e=>e.x===wall.x && e.blockId===3));
  assert.equal(b.init.players[0].displayName,host.nickname);
  assert.equal(f.players.size,2);
  b.send(change(1,{...wall,x:111}));
  await a.wait('block_change',m=>m.x===111);
  b.save(1,4,{manual:true});
  assert.equal((await b.ack(1)).manual,true);
  assert.equal(f.read().profiles.FRIEND.inventory.iron,4);
  assert.equal(f.read().profiles.HOST.inventory.iron,15);
  // The same writer ID on another device cannot suppress a member's edits.
  assert.ok(f.read().blocks.some(([x])=>x===111));
  b.save(1,888);
  await until(()=>b.frames.filter(m=>m.type==='save_ack').length===2);
  assert.equal(f.read().profiles.FRIEND.inventory.iron,4);
  const beacon = (name,seq=2) => f.request('/api/save-profile',{headers:{cookie:'b'},
    data:{...b.progress(seq,9),name,room:home,ticket:'ticket-b',csrf:'test'}});
  assert.equal((await beacon('HOST')).status,403);
  assert.equal((await beacon('FRIEND')).status,204);
  assert.equal(f.read().profiles.FRIEND.inventory.iron,9);
  b.save(2,4);
  assert.equal((await b.ack(2)).ok,true);
  assert.equal(f.read().profiles.FRIEND.inventory.iron,9);
  b.close();
  await until(()=>!f.players.has(2));
  const back=await f.enter('b');
  assert.equal(back.init.visitorSpawn,undefined);
  assert.equal(back.init.savedProfile.inventory.iron,9);
  assert.equal((await beacon('FRIEND',99)).status,409);
  assert.equal(JSON.parse(fs.readFileSync(original)).profiles.OLD.inventory.iron,99);
});

test('bad room names, missing and corrupt files, old clients and unverified connections stay isolated',async t=>{
  const f=fixture(t);
  f.grant('a',home,1,'OWNER',true);
  assert.equal((await f.connect('a',home+'%2Fbad')).status,400);
  assert.equal((await f.connect('a',home+'&room=default')).status,400);
  assert.equal((await f.connect('a','a'.repeat(49))).status,400);
  assert.equal((await f.connect('a','default')).status,403);
  assert.equal((await f.connect('a')).status,503);
  assert.ok(!fs.existsSync(f.file(home)));
  for(const bad of ['{','{}','{"worldMode":"freeplay"}','{"worldMode":"survival","profiles":[]}',
      '{"worldMode":"survival","blocks":[null]}']) {
    f.create(home);
    fs.writeFileSync(f.file(home),bad);
    assert.equal((await f.connect('a')).status,503);
    assert.equal(fs.readFileSync(f.file(home),'utf8'),bad);
  }
  f.create(home);
  const old=await f.connect('a');
  old.send({...join,privateWorldV1:undefined,name:'OWNER',ticket:'ticket-a'});
  assert.match((await old.wait('account_end')).message,/新版/);
  assert.equal(f.players.size,0);
  const spy=await f.connect('a');
  const a=await f.enter('a');
  a.send(change(1));
  await a.wait('block_changes_ack');
  assert.deepEqual(spy.frames,[]);
  assert.equal(a.init.hostId,a.init.selfId);
  f.grants.delete('a');
  a.save(1,44,{manual:true});
  await a.wait('account_end');
  assert.equal(f.read().profiles.OWNER,undefined);
  assert.equal(fs.existsSync(path.join(f.dir,'room_default.json')),false);
});

test('new visitors follow the owner after simulator migration and never spawn in an excluded plot',async t=>{
  const f=fixture(t);
  f.create(home,{blocks:[[152,24,96,13],[148,24,96,3],[148,25,96,0],[148,26,96,0]],
    homes:{version:1,revision:1,receipts:[],plots:[{id:'plot',owner:'HOST',name:'小院',x:196,y:24.5,z:96,
      members:[],people:[],box:{}}]}});
  f.grant('a',home,1,'HOST',true);
  f.grant('b',home,2,'SIMULATOR',false);
  f.grant('c',home,3,'NEW',false);
  f.grant('d',home,4,'VISITOR',false);
  const first=await f.enter('a');
  const friend=await f.enter('b');
  first.close();
  await until(()=>!f.players.has(1));
  const owner=await f.enter('a',{x:150});
  assert.equal(owner.init.hostId,friend.init.selfId);
  const visitor=await f.enter('c');
  assert.deepEqual(visitor.init.visitorSpawn,{x:148,y:26.25,z:96});
  owner.send({type:'player_update',...spawn,x:196,isActive:true});
  await visitor.wait('player_state',m=>m.player.id===owner.init.selfId&&m.player.x===196);
  assert.equal((await f.enter('d')).init.visitorSpawn,undefined);
});

test('failed writes never confirm a handover, retry retains edits, held rooms freeze and expire cleanly',async t=>{
  const f=fixture(t);
  f.create(home);
  f.grant('a',home,1,'HOST',true);
  f.grant('b',home,2,'VISITOR',false);
  const a=await f.enter('a'), b=await f.enter('b');
  a.save(1,2,{manual:true});
  await a.ack(1);
  const file=f.file(home);
  fs.renameSync(file,file+'.held');
  a.send(change(1));
  a.save(2,6);
  const failed=await a.ack(2);
  assert.equal(failed.ok,false);
  assert.equal(failed.savedAt,null);
  a.save(3,10,{manual:true,handover:'switch'});
  assert.equal((await a.ack(3)).ok,false);
  assert.equal(f.completed[0].ok,false);
  assert.equal(a.frames.some(m=>m.type==='block_changes_ack'),false);
  assert.ok(!fs.existsSync(file));
  fs.renameSync(file+'.held',file);
  a.save(3,10,{manual:true,handover:'retry'});
  assert.ok((await a.wait('save_ack',m=>m.saveSequence===3&&m.ok)).savedAt);
  assert.equal(f.completed.at(-1).ok,true);
  await a.wait('block_changes_ack');
  f.held.add(home);
  f.paused.add(home);
  a.close();
  await until(()=>!f.players.has(1));
  b.send(change(2,{...wall,x:116}));
  await delay(400);
  f.service.flushAll();
  assert.ok(!f.read().blocks.some(([x])=>x===116));
  f.paused.clear();
  const returned=await f.enter('a',{saveSession:a.init.saveSession});
  assert.equal(returned.init.saveSessionResumed,true);
  assert.equal(returned.init.savedProfile.inventory.iron,10);
  assert.equal(returned.init.hostId,b.init.selfId);
  b.send(change(2,{...wall,x:116}));
  await b.wait('block_changes_ack',m=>m.sequence===2);
  b.save(1,7,{manual:true,leave:true});
  assert.ok((await b.ack(1)).ok);
  assert.ok(f.completed.at(-1).m.leave);
  b.close();
  returned.close();
  await until(()=>!f.players.size);
  await delay(200);
  if (process.env.MC_BLOCK_CACHE !== '0') assert.ok(blockCache.bytes>0);
  f.held.clear();
  await delay(250);
  assert.equal(blockCache.bytes,0);
  fs.rmSync(file);
  assert.equal((await f.connect('a')).status,503);
});

test('continuous edits cannot push back the autosave deadline, and an empty dirty room retries before release',async t=>{
  const f=fixture(t);
  f.create(home);
  f.grant('a',home,1,'HOST',true);
  const p=await f.enter('a');
  let seq=1;
  p.save(seq,seq);
  const timer=setInterval(()=>{seq++;p.save(seq,seq);},40);
  let first;
  try {
    first=await p.ack(1);
  } finally {
    clearInterval(timer);
  }
  assert.ok(first.ok);
  assert.ok(seq>1);
  const last=await p.ack(seq);
  assert.ok(last.savedAt>=first.savedAt);
  assert.equal(f.read().profiles.HOST.inventory.iron,seq);
  const file=f.file(home);
  fs.renameSync(file,file+'.held');
  p.send(change(1));
  p.save(++seq,71);
  assert.equal((await p.ack(seq)).ok,false);
  p.close();
  await until(()=>!f.players.size);
  fs.renameSync(file+'.held',file);
  await until(()=>f.read().profiles.HOST.inventory.iron===71);
  assert.ok(f.read().blocks.some(([x])=>x===wall.x));
  await until(()=>blockCache.bytes===0);
  const back=await f.enter('a');
  assert.equal(back.init.savedProfile.inventory.iron,71);
  assert.ok(back.init.blocks.some(e=>e.x===wall.x));
});

test('guest workshops stay free, binding keeps friends online, rooms isolate works and share the paid cap',async t=>{
  for(const [key,value] of Object.entries({WORKSHOP_API_KEY:'local-test',WORKSHOP_PROVIDER:'openai',
    WORKSHOP_MODEL:'gpt-test',WORKSHOP_AI_ENABLED:'1',WORKSHOP_AI_DAILY_LIMIT:'2',MC_ARCADE:'on'})){
    const old=process.env[key];
    t.after(()=>{if(old===undefined)delete process.env[key];else process.env[key]=old;});
    process.env[key]=value;
  }
  let calls=0;
  t.mock.method(globalThis,'fetch',async ()=>{
    calls++;
    return Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify(
      calls===1?{cards:[],issues:['unsupported']}:{changes:[['bedMinute',5]],issues:[]})}}]});
  });
  const f=fixture(t);
  f.create(home);
  f.create(other);
  const user=f.grant('a',home,1,'HOST',true);
  f.grant('b',home,2,'FRIEND',false,false);
  const caps={arcadeV1:true,arcadeV2:true,arcadeP4:true,workshopV1:true};
  const a=await f.enter('a',caps), b=await f.enter('b',caps);
  const update={type:'player_update',isActive:true,hp:90,...spawn};
  a.send(update);
  b.send(update);
  let next=0;
  const ask=(p,sky,action,fields={})=>{
    const requestId='request-'+(++next);
    p.send({type:sky?'arcade':'world_workshop',op:'workshop',action,requestId,
      ...fields,owner:99,account:99,guest:false});
    return p.wait(sky?'arcade':'world_workshop',m=>m.requestId===requestId);
  };
  const suggest={cards:[],text:'天黑时夜视20秒'};
  const sky={text:'五分钟后消床',rules:DEFAULT_RULES};
  assert.equal((await ask(a,false,'status')).enabled,false);
  assert.match((await ask(a,false,'suggest',suggest)).error,/游客/);
  assert.match((await ask(a,false,'revise',{sessionId:'edit',baseRevision:1})).error,/游客/);
  assert.match((await ask(a,true,'suggest',sky)).error,/游客/);
  const restricted=await ask(a,false,'start',{name:'风暴',cards:getPlayCards('storm')});
  assert.ok(restricted.message);
  assert.equal(restricted.ownRun,null);
  const saved=await ask(a,true,'save',{name:'守护',version:0,rules:DEFAULT_RULES});
  assert.ok(saved.savedId);
  assert.equal(saved.enabled,false);
  assert.equal((await ask(b,true,'list')).works.length,0);
  assert.equal(calls,0);
  // The access layer upgrades the same user record in-place after a flush.
  a.save(1,4,{manual:true});
  await a.ack(1);
  user.guest=false;
  assert.equal((await ask(a,true,'list')).works[0].id,saved.savedId);
  assert.equal((await ask(a,false,'suggest',suggest)).remaining,1);
  assert.equal((await ask(a,true,'suggest',sky)).remaining,0);
  assert.match((await ask(b,false,'suggest',suggest)).error,/用完/);
  assert.equal(calls,2);
  b.send(change(1));
  await a.wait('block_change',m=>m.x===wall.x);
  assert.equal(f.players.get(1).id,a.init.selfId);
  assert.equal(f.players.get(2).id,b.init.selfId);
  user.guest=true;
  assert.match((await ask(a,true,'suggest',sky)).error,/游客/);
  assert.equal(calls,2);
  a.close();
  await until(()=>!f.players.has(1));
  f.grant('a',other,1,'HOST',true,false);
  const c=await f.enter('a',caps);
  assert.equal(c.init.savedProfile,null);
  assert.ok(!c.init.blocks.some(m=>m.x===wall.x));
  assert.deepEqual((await ask(c,true,'list')).works,[]);
  assert.ok((await ask(c,true,'delete',{id:saved.savedId,version:1})).error);
});

test('real original-account HTTP registration, CSRF, ticket, upgrade, leave and stale beacon',async t=>{
  const f=fixture(t,{original:true});
  const store=openAccounts(f.dir);
  const {code}=store.issue();
  store.db.close();
  const jar=new Map();
  const cookies=()=>[...jar].map(([k,v])=>k+'='+v).join('; ');
  let csrf;
  async function api(action,data) {
    const res=await f.request('/api/account/'+action,{data,headers:{cookie:cookies(),'X-MC-CSRF':csrf??''}});
    for(const cookie of res.headers['set-cookie']??[])jar.set(...cookie.split(';')[0].split('='));
    assert.equal(res.status,200,res.body);
    const result=JSON.parse(res.body);
    if(result.csrf)csrf=result.csrf;
    return result;
  }
  await api('state');
  const {preview}=await api('preview',{code});
  await api('register',{username:'original',password:'0012345',code,preview});
  await api('state');
  const game=await api('enter',{role:'steve'});
  assert.equal(game.room,'default');
  assert.equal((await f.connect(cookies(),home)).status,403);
  const peer=await f.connect(cookies(),game.room);
  peer.send({...join,privateWorldV1:undefined,name:game.owner,ticket:game.ticket});
  const init=await peer.wait('init');
  const payload={type:'save_progress',manual:true,name:game.owner,saveSequence:1,saveSession:init.saveSession,
    inventory:{iron:21},leave:true};
  peer.send(payload);
  assert.equal((await peer.wait('save_ack')).ok,true);
  await peer.wait('account_left');
  assert.equal((await f.request('/api/save-profile',{headers:{cookie:cookies()},
    data:{...payload,room:'default',ticket:game.ticket,csrf,saveSequence:2,inventory:{iron:99}}})).status,403);
  const raw=JSON.parse(fs.readFileSync(path.join(f.dir,'room_default.json'),'utf8'));
  assert.equal(raw.profiles[game.owner].inventory.iron,21);
});
