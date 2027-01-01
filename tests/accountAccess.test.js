import assert from 'node:assert/strict';
import test from 'node:test';
import { EventEmitter } from 'node:events';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { openAccounts } from '../scripts/server/legacy.js';
import { attachMultiplayerWebSocket } from '../scripts/server/mpServerPlugin.js';

class Peer extends EventEmitter {
  frames = [];
  writable = true;
  write(chunk) {
    if (typeof chunk === 'string') return;
    const n = chunk[1] & 127;
    this.frames.push(JSON.parse(chunk.subarray(n === 127 ? 10 : n === 126 ? 4 : 2)));
  }
  latest(type) { return this.frames.filter(f => f.type === type).at(-1); }
  setNoDelay() {}
  end(reason) { this.reason = reason; this.writable = false; this.emit('close'); }
  destroy() { this.end(); }
  send(msg) {
    const body = Buffer.from(JSON.stringify(msg));
    const header = Buffer.alloc(body.length < 126 ? 2 : 4);
    header[0] = 0x81;
    header[1] = body.length < 126 ? body.length : 126;
    if (body.length >= 126) header.writeUInt16BE(body.length,2);
    this.emit('data',Buffer.concat([header,body]));
  }
}

async function fixture(t) {
  const saveDir = fs.mkdtempSync(path.join(os.tmpdir(),'game-auth-'));
  const file = path.join(saveDir,'room_default.json');
  const dormant = { name:'HB', inventory:{apple:9}, extra:{ original:true } };
  fs.writeFileSync(file, JSON.stringify({
    profiles:{ HYF:{ name:'HYF', inventory:{diamond:8,iron:7}, armor:{head:'diamondHelmet'}, weaponTier:1,health:85,updatedAt:1000 },HB:dormant },
    personalScores:{HYF:85,HB:3}, feiyuCompanions:{HYF:{hp:90,position:{x:3,y:1,z:8}}}
  }));
  const accounts = openAccounts(saveDir);
  const server = http.createServer((req,res) => {
    if (!service.handleHttpRequest(req,res)) res.writeHead(404).end();
  });
  const service = attachMultiplayerWebSocket(server,{saveDir});
  await new Promise(r => server.listen(0,'127.0.0.1',r));
  const host = '127.0.0.1:' + server.address().port;
  const origin = 'http://' + host;
  const peers = [];
  t.after(async () => {
    for (const p of peers) p.end();
    accounts.db.close();
    await new Promise(r => server.close(r));
    fs.rmSync(saveDir,{recursive:true,force:true});
  });
  async function client() {
    const jar = new Map();
    const cookie = () => [...jar].map(([k,v]) => k+'='+v).join('; ');
    let csrf;
    async function post(op, data, headers={}) {
      const response = await fetch(origin + '/api/' + (op === 'save-profile' ? op : 'account/'+op), {
        method:data?'POST':'GET', headers:{origin, cookie:cookie(),'X-MC-CSRF':csrf,...headers},
        body:data && JSON.stringify(data)
      });
      for (const c of response.headers.getSetCookie()) jar.set(...c.split(';')[0].split('='));
      const result = await response.json().catch(() => ({}));
      if (result.csrf) csrf = result.csrf;
      return {status:response.status, ...result};
    }
    const state = () => post('state');
    await state();
    return {
      post, state,
      async register(username,owner) {
        const {code} = accounts.issue({owner});
        const {preview} = await post('preview',{code});
        assert.equal((await post('register',{username,password,code,preview})).status,200);
        return (await state()).user;
      },
      connect(game, extra={}, source=origin) {
        const socket = new Peer();
        peers.push(socket);
        server.emit('upgrade',{url:'/mp-ws?room='+(game.room||'default'),
          headers:{origin:source,host,cookie:cookie(),'sec-websocket-key':'dGhlIHNhbXBsZSBub25jZQ=='}},socket,Buffer.alloc(0));
        socket.send({type:'join',worldModesSupported:true,name:game.owner,ticket:game.ticket,profileSaveSessions:true,
          armorSupported:true,retrySafeSaveSessions:true,...extra});
        return socket;
      },
      beacon(game,init,extra={}) {
        return post('save-profile',{room:game.room,name:game.owner,csrf,ticket:game.ticket,
          saveSession:init.saveSession,saveSequence:100,inventory:{iron:90},...extra});
      }
    };
  }
  return {accounts,client,file,dormant};
}
const password = 'only for a test game';
const role = {role:'wukong'};
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
async function waitForFrame(peer, type, after = 0, timeout = 4000) {
  const deadline = Date.now() + timeout;
  while (Date.now() <= deadline) {
    const frame = peer.frames.filter(item => item.type === type)[after];
    if (frame) return frame;
    await sleep(10);
  }
  assert.fail(`timed out waiting for ${type} frame ${after + 1}`);
}
test('HTTP, WS and leave saves enforce room, account, origin and session on both sides',async t => {
  const {client,file,dormant} = await fixture(t);
  const a = await client(), b = await client(), guest = await client();
  assert.equal((await guest.post('enter',role)).status,401);
  assert.equal((await guest.post('login',{}, {origin:'https://other.invalid'})).status,403);
  assert.equal((await guest.post('login',{}, {'X-MC-CSRF':'wrong'})).status,403);
  assert.equal((await a.register('old_user','HYF')).role,'wukong');
  assert.equal((await b.register('new_user')).role,null);
  const first = await a.post('enter',{...role,nickname:'队友甲'});
  const second = await b.post('enter',role);
  assert.match(guest.connect(first).reason,/403/);
  assert.match(a.connect({...first,room:'other'}).reason,/403/);
  assert.match(a.connect(first,{},'https://other.invalid').reason,/403/);
  assert.equal(b.connect(second,{name:'HYF'}).latest('init'),undefined);
  const left = a.connect(first);
  const init = left.latest('init');
  assert.equal(init.savedProfile.inventory.diamond,8);
  assert.equal(init.feiyu.personalScore,85);
  const right = b.connect(second);
  const other = right.latest('init');
  assert.equal(other.savedProfile,null);
  assert.equal(other.players[0].role,'wukong');
  assert.equal(other.players[0].displayName,'队友甲');
  assert.equal(left.latest('player_join').player.role,'wukong');
  for (const type of ['save_progress','request_profile','request_sync','reset_profile']) {
    right.send({ type, name:'HYF', saveSession:other.saveSession, saveSequence:1, manual:true });
  }
  assert.equal(right.latest('profile_data'),undefined);
  assert.equal(right.latest('sync_snapshot'),undefined);
  assert.equal(right.latest('profile_reset_ack'),undefined);
  assert.equal((await guest.beacon(first,init)).status,403);
  assert.equal((await b.beacon(first,init)).status,403);
  assert.equal((await a.beacon(first,init,{name:'HB'})).status,403);
  assert.equal((await a.beacon(first,init)).status,204);
  left.send({type:'request_sync',name:'HYF'});
  assert.equal(left.latest('sync_snapshot').savedProfile.inventory.iron,90);
  assert.deepEqual(JSON.parse(fs.readFileSync(file)).profiles.HB,dormant);
  const loggingOut = a.post('logout',{});
  const last = await waitForFrame(left,'account_save',0);
  left.send({type:'save_progress',name:'HYF',manual:true,handover:last.nonce,
    saveSession:init.saveSession,saveSequence:101,inventory:{iron:89},health:79});
  await loggingOut;
  assert.equal(JSON.parse(fs.readFileSync(file)).profiles.HYF.inventory.iron,89);
  assert.ok(left.latest('account_end'));
  assert.equal((await a.beacon(first,init)).status,403);
});
test('cancel leaves original live, confirmed transfer saves and rejects late writes, disconnected fallback needs explicit consent',async t => {
  const {client,file} = await fixture(t);
  const a = await client(), b = await client();
  await a.register('returning','HYF');
  const game = await a.post('enter',role);
  const old = a.connect(game);
  const init = old.latest('init');
  assert.equal((await b.post('login',{username:'returning',password})).status,200);
  await b.state();
  const {conflict,challenge} = await b.post('enter',role);
  assert.equal(conflict,'online');
  assert.equal(old.writable,true);
  const moved = b.post('enter',{role:'bajie',confirm:challenge});
  for (let i=0; i<100 && !old.latest('account_save'); i++) await new Promise(r=>setTimeout(r,10));
  old.send({type:'save_progress',name:'HYF',manual:true,handover:old.latest('account_save').nonce,
    saveSession:init.saveSession,saveSequence:1,inventory:{iron:24},health:79});
  const next = await moved;
  assert.equal(next.role,'bajie');
  assert.ok(old.latest('account_end'));
  const current = b.connect(next);
  assert.equal(current.latest('init').savedProfile.inventory.iron,24);
  assert.equal((await a.beacon(game,init)).status,403);
  old.send({type:'reset_profile',name:'HYF',saveSession:init.saveSession,saveSequence:9});
  current.end();
  const offline = await a.post('enter',role);
  assert.equal(offline.conflict,'offline');
  assert.equal((await a.post('enter',{...role,confirm:offline.challenge})).conflict,'offline');
  const recovered = await a.post('enter',{...role,confirm:offline.challenge,fallback:true});
  const back = a.connect(recovered);
  assert.equal(back.latest('init').savedProfile.inventory.iron,24);
  assert.equal(JSON.parse(fs.readFileSync(file)).profiles.HYF.armor.head,'diamondHelmet');
});
test('reset invalidates old browser, invitation checks are throttled, appearance update preserves ownership', async t => {
  const {client,accounts,file} = await fixture(t);
  const first = await client(), guest = await client();
  await first.register('old_user','HYF');
  const game = await first.post('enter',role);
  const socket = first.connect(game);
  const init = socket.latest('init');
  const identity = accounts.one('SELECT account FROM bindings WHERE owner=?','HYF');
  const before = JSON.parse(fs.readFileSync(file));
  assert.equal((await first.post('appearance',{role:'bajie',ticket:'stale'})).status,409);
  assert.equal((await first.post('appearance',{role:'shaseng',nickname:'另一个名字',ticket:game.ticket})).role,'shaseng');
  const after = JSON.parse(fs.readFileSync(file));
  for (const key of ['profiles','blocks','castle','feiyuCompanions','beds','personalScores']) {
    assert.deepEqual(before[key],after[key]);
  }
  const {code} = accounts.issue({reset:identity.account});
  assert.equal((await guest.post('preview',{code})).status,400);
  assert.equal((await guest.post('reset',{code,password:password+'new'})).status,200);
  assert.equal((await first.state()).user,null);
  assert.equal((await first.beacon(game,init)).status,403);
  assert.ok(socket.latest('account_end'));
  assert.equal((await guest.post('login',{username:'old_user',password})).status,401);
  assert.equal((await guest.post('login',{username:'old_user',password:password+'new',remember:true})).status,200);
  assert.equal((await guest.state()).user.nickname,'另一个名字');
  for (let i=0;i<20;i++) await guest.post('preview',{code:'invalid'});
  assert.equal((await guest.post('preview',{code:'invalid'})).status,429);
});

test('failed final write leaves original lease usable, retry after disconnect resumes only that lease',async t => {
  const {client,file} = await fixture(t);
  const a=await client(), b=await client();
  await a.register('old_player','HYF');
  const game=await a.post('enter',role);
  const p=a.connect(game), init=p.latest('init');
  await b.post('login',{username:'old_player',password});
  await b.state();
  const {challenge}=await b.post('enter',role);
  const moved=b.post('enter',{...role,confirm:challenge});
  for (let i=0; i<100 && !p.latest('account_save'); i++) await new Promise(r=>setTimeout(r,10));
  fs.renameSync(file,file+'.previous');
  fs.mkdirSync(file);
  try {
    p.send({type:'save_progress',manual:true,handover:p.latest('account_save').nonce,
      name:'HYF',saveSession:init.saveSession,saveSequence:1,inventory:{iron:13}});
    assert.equal((await moved).status,409);
    assert.equal(p.latest('save_ack').ok,false);
    assert.equal(p.writable,true);
  } finally {
    fs.rmdirSync(file);
    fs.renameSync(file+'.previous',file);
  }
  p.send({type:'save_progress',manual:true,name:'HYF',saveSession:init.saveSession,saveSequence:2,inventory:{iron:25}});
  assert.ok(p.latest('save_ack').ok);
  p.end();
  const resumed=a.connect(game,{saveSession:init.saveSession}).latest('init');
  assert.equal(resumed.saveSessionResumed,true);
  assert.equal(resumed.savedProfile.inventory.iron,25);
  assert.equal(resumed.savedProfile.inventory.diamond,8);
});

test('HO-1 busy online original can save after 1.6s while a third client is rejected', {timeout: 10000}, async t => {
  const {client} = await fixture(t);
  const a = await client(), b = await client(), c = await client();
  const username = 'busy_original';
  await a.register(username,'HYF');
  const game = await a.post('enter',role);
  const original = a.connect(game);
  const init = original.latest('init');
  assert.ok(init?.savedProfile);

  for (const client of [b,c]) {
    assert.equal((await client.post('login',{username,password})).status,200);
    await client.state();
  }
  const bEntry = await b.post('enter',role);
  assert.equal(bEntry.conflict,'online');
  const cEntry = await c.post('enter',role);
  assert.equal(cEntry.conflict,'online');

  const beforeSave = original.frames.filter(frame => frame.type === 'account_save').length;
  const moved = b.post('enter',{role:'bajie',confirm:bEntry.challenge});
  const handover = await waitForFrame(original,'account_save',beforeSave);
  const competing = await c.post('enter',{role:'shaseng',confirm:cEntry.challenge});
  assert.equal(competing.status,409);
  assert.equal(original.frames.filter(frame => frame.type === 'account_save').length,beforeSave + 1);

  let settled = false;
  moved.then(() => { settled = true; }, () => { settled = true; });
  await sleep(1600);
  assert.equal(settled,false,'transfer completed before the original had a chance to save');
  assert.equal(original.writable,true);
  assert.equal(original.latest('account_end'),undefined);

  original.send({
    type:'save_progress',name:'HYF',manual:true,handover:handover.nonce,
    saveSession:init.saveSession,saveSequence:1,inventory:{iron:41},health:66
  });
  assert.equal(original.latest('save_ack')?.ok,true);
  const next = await moved;
  assert.equal(next.status,200);
  assert.equal(next.role,'bajie');

  const current = b.connect(next);
  assert.equal(current.latest('init').savedProfile.inventory.iron,41);
  const lateAcks = original.frames.filter(frame => frame.type === 'save_ack').length;
  original.send({
    type:'save_progress',name:'HYF',manual:true,handover:handover.nonce,
    saveSession:init.saveSession,saveSequence:2,inventory:{iron:99}
  });
  current.send({type:'request_profile',name:'HYF'});
  assert.equal(current.latest('profile_data').profile.inventory.iron,41);
  assert.ok(original.frames.filter(frame => frame.type === 'save_ack').slice(lateAcks)
    .every(frame => frame.ok === false));
});

test('HO-2 unanswered online save reports timeout after 12s without allowing fallback takeover', {timeout: 30000}, async t => {
  const {client} = await fixture(t);
  const a = await client(), b = await client();
  const username = 'timeout_original';
  await a.register(username,'HYF');
  const game = await a.post('enter',role);
  const original = a.connect(game);
  await b.post('login',{username,password});
  await b.state();
  const entry = await b.post('enter',role);
  assert.equal(entry.conflict,'online');

  const beforeSave = original.frames.filter(frame => frame.type === 'account_save').length;
  const startedAt = Date.now();
  const timed = b.post('enter',{...role,confirm:entry.challenge});
  await waitForFrame(original,'account_save',beforeSave);
  const result = await timed;
  const elapsed = Date.now() - startedAt;
  assert.equal(result.status,200);
  assert.equal(result.conflict,'timeout');
  assert.ok(elapsed >= 11500,`online save timed out after only ${elapsed}ms`);
  assert.equal(result.ticket,undefined);
  assert.equal(original.writable,true);
  assert.equal(original.latest('account_end'),undefined);

  const expired = original.latest('account_save').nonce;
  assert.equal(original.latest('account_resume').nonce,expired);
  original.send({type:'save_progress',manual:true,handover:expired,name:'HYF',
    saveSession:original.latest('init').saveSession,saveSequence:99,inventory:{iron:99}});
  assert.equal(original.latest('save_ack'),undefined);
  assert.equal(original.writable,true);
  const stale = await b.post('enter',{role:'bajie',confirm:entry.challenge,fallback:true});
  assert.equal(stale.status,200);
  assert.equal(stale.conflict,'online');
  assert.equal(stale.ticket,undefined);
  assert.ok(stale.challenge);
  assert.notEqual(stale.challenge,entry.challenge);

  original.send({
    type:'save_progress',name:'HYF',manual:true,
    saveSession:original.latest('init').saveSession,saveSequence:1,inventory:{iron:37}
  });
  assert.equal(original.latest('save_ack')?.ok,true);
  assert.equal(original.writable,true);

  const savesBeforeRetry = original.frames.filter(frame => frame.type === 'account_save').length;
  const moved = b.post('enter',{role:'bajie',confirm:stale.challenge});
  const handover = await waitForFrame(original,'account_save',savesBeforeRetry);
  original.send({
    type:'save_progress',name:'HYF',manual:true,handover:handover.nonce,
    saveSession:original.latest('init').saveSession,saveSequence:2,inventory:{iron:45}
  });
  const next = await moved;
  assert.equal(next.status,200);
  assert.equal(next.role,'bajie');
  assert.equal(b.connect(next).latest('init').savedProfile.inventory.iron,45);
});

test('HO-3 disconnect and reconnect invalidate prior challenges and reject late original writes', {timeout: 30000}, async t => {
  const {client} = await fixture(t);
  const a = await client(), b = await client();
  const username = 'reconnect_user';
  await a.register(username,'HYF');
  const game = await a.post('enter',role);
  const first = a.connect(game);
  const firstInit = first.latest('init');
  assert.ok(firstInit?.savedProfile);
  await b.post('login',{username,password});
  await b.state();
  const onlineEntry = await b.post('enter',role);
  assert.equal(onlineEntry.conflict,'online');

  first.end();
  await sleep(20);
  const staleOnline = await b.post('enter',{
    role:'bajie',confirm:onlineEntry.challenge,fallback:true
  });
  assert.equal(staleOnline.status,200);
  assert.equal(staleOnline.conflict,'offline');
  assert.equal(staleOnline.ticket,undefined);
  assert.ok(staleOnline.challenge);
  assert.notEqual(staleOnline.challenge,onlineEntry.challenge);

  const reconnected = a.connect(game);
  const resumed = reconnected.latest('init');
  assert.ok(resumed?.savedProfile);
  const staleOffline = await b.post('enter',{
    role:'shaseng',confirm:staleOnline.challenge,fallback:true
  });
  assert.equal(staleOffline.status,200);
  assert.equal(staleOffline.conflict,'online');
  assert.equal(staleOffline.ticket,undefined);
  assert.ok(staleOffline.challenge);
  assert.notEqual(staleOffline.challenge,staleOnline.challenge);

  reconnected.send({
    type:'save_progress',name:'HYF',manual:true,
    saveSession:resumed.saveSession,saveSequence:1,inventory:{iron:33}
  });
  assert.equal(reconnected.latest('save_ack')?.ok,true);
  assert.equal(reconnected.writable,true);

  const savesBeforeMove = reconnected.frames.filter(frame => frame.type === 'account_save').length;
  const moved = b.post('enter',{role:'bajie',confirm:staleOffline.challenge});
  const handover = await waitForFrame(reconnected,'account_save',savesBeforeMove);
  reconnected.send({
    type:'save_progress',name:'HYF',manual:true,handover:handover.nonce,
    saveSession:resumed.saveSession,saveSequence:2,inventory:{iron:47}
  });
  const next = await moved;
  assert.equal(next.status,200);
  assert.equal(next.role,'bajie');
  assert.ok(reconnected.latest('account_end'));
  assert.equal(reconnected.writable,false);
  const current = b.connect(next);
  assert.equal(current.latest('init').savedProfile.inventory.iron,47);

  const lateAcks = reconnected.frames.filter(frame => frame.type === 'save_ack').length;
  reconnected.send({
    type:'save_progress',name:'HYF',manual:true,
    saveSession:resumed.saveSession,saveSequence:3,inventory:{iron:255}
  });
  assert.equal((await a.beacon(game,resumed,{inventory:{iron:255}})).status,403);
  await sleep(20);
  current.send({type:'request_profile',name:'HYF'});
  const latest = current.latest('profile_data').profile;
  assert.equal(latest.inventory.iron,47);
  assert.equal(latest.inventory.diamond,8);
  assert.ok(reconnected.frames.filter(frame => frame.type === 'save_ack').slice(lateAcks)
    .every(frame => frame.ok === false));
});

test('NG-3 active, skipped and completed guide follow only the authenticated room owner', async t => {
  const {client,file} = await fixture(t);
  const a = await client(), b = await client();
  await a.register('first_play');
  await b.register('legacy_guide','HYF');
  const game = await a.post('enter',role);
  const host = a.connect(game,{roomDoorActions:true});
  const legacy = b.connect(await b.post('enter',role));
  const init = host.latest('init');
  assert.equal(init.guideStatus,'active');
  assert.equal(legacy.latest('init').guideStatus,'skipped');
  const guides = () => JSON.parse(fs.readFileSync(file)).guides.entries;
  host.send({type:'guide_action',action:'completed'});
  assert.equal(host.latest('guide_state'),undefined);
  host.send({type:'guide_action',action:'skip'});
  assert.equal(guides()[game.owner],'skipped');
  legacy.send({type:'guide_action',action:'replay',owner:game.owner});
  assert.equal(guides().HYF,'active');
  assert.equal(guides()[game.owner],'skipped');
  host.send({type:'guide_action',action:'replay'});
  assert.equal(guides()[game.owner],'active');
  host.send({type:'player_update',x:32,y:22.25,z:32});
  for (const ok of [false,true]) {
    const requestId = ok ? 'placed' : 'blocked';
    host.send({type:'door_action',requestId,action:'place',doorPosition:{x:32,y:21,z:35},
      position:{x:32,y:22.25,z:32},inventory:{door:1},saveSequence:ok ? 2 : 1,saveSession:init.saveSession});
    const check = host.latest('door_place_check');
    assert.equal(check?.requestId,requestId);
    host.send({type:'door_place_result',targetId:check.targetId,requestId,ok});
    assert.equal(host.latest('door_result')?.ok,ok);
    assert.equal(guides()[game.owner],ok ? 'completed' : 'active');
    assert.equal(guides().HYF,'active');
  }
  assert.equal(host.latest('guide_state').status,'completed');
  const saved = JSON.parse(fs.readFileSync(file));
  assert.equal(saved.profiles[game.owner].inventory.door,0);
  assert.equal(saved.blocks.filter(cell => cell[3] === 17).length,2);
  assert.equal((await a.post('appearance',{role:'bajie',nickname:'换角色',ticket:game.ticket})).status,200);
  host.end();
  assert.equal(a.connect(game,{saveSession:init.saveSession}).latest('init').guideStatus,'completed');
});

test('Tang Seng can be selected, remembered and changed live without changing save ownership', async t => {
  const {client} = await fixture(t);
  const a = await client(), b = await client();
  await a.register('pilgrim','HYF');
  await b.register('companion');
  const game = await a.post('enter',{role:'tangseng'});
  assert.equal(game.role,'tangseng');
  const left = a.connect(game);
  const right = b.connect(await b.post('enter',role));
  assert.equal(right.latest('init').players[0].role,'tangseng');
  assert.equal((await a.state()).user.role,'tangseng');
  for (const id of ['shaseng','tangseng']) {
    const appearance = await a.post('appearance',{role:id,ticket:game.ticket});
    assert.equal(appearance.role,id);
    assert.equal(right.latest('player_state').player.role,id);
  }
  left.send({type:'request_sync',name:'HYF'});
  const profile = left.latest('sync_snapshot').savedProfile;
  assert.equal(profile.inventory.diamond,8);
  assert.equal(profile.armor.head,'diamondHelmet');
  assert.equal(profile.weaponTier,1);
  assert.equal(profile.health,85);
});
