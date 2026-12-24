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
        socket.send({type:'join',name:game.owner,ticket:game.ticket,profileSaveSessions:true,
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
  await a.post('logout',{});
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
