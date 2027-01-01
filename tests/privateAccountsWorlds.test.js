import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { EventEmitter } from 'node:events';
import { secret } from '../scripts/server/accounts.js';
import { openAccounts, auditRooms } from '../scripts/server/legacy.js';
import { privateRoomPath } from '../scripts/server/privateAccounts.js';
import { attachMultiplayerWebSocket } from '../scripts/server/mpServerPlugin.js';

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'guest-worlds-'));
  const a = openAccounts(dir);
  t.after(() => {
    if (a.db.isOpen) a.db.close();
    fs.rmSync(dir, {recursive:true,force:true});
  });
  const start = () => a.private.start(secret());
  const world = user => a.one('SELECT * FROM private_worlds WHERE host=?',user.account);
  return {dir, a, start, world, service:a.private};
}

test('strict private paths and survival saves are readable by the existing game loader and survive its first write', t => {
  const {a,dir,start,service} = fixture(t);
  const host = service.home(start());
  const {room, owner} = host;
  const file = privateRoomPath(dir, room);
  assert.match(room,/^g_[0-9a-f]{32}$/);
  assert.match(owner,/^~[0-9A-F]{14}$/);
  assert.equal(file, path.join(dir,'.private','room_' + room + '.json'));
  for (const key of [null, '', 'default', room.slice(1), room+'0', room.toUpperCase(), '../'+room, [room], room+'\n']) {
    assert.equal(privateRoomPath(dir,key),null);
    assert.throws(() => service.member(host,key));
  }
  assert.equal(fs.existsSync(path.join(dir,'room_'+room+'.json')), false);
  assert.deepEqual(auditRooms(dir), []);
  const initial = JSON.parse(fs.readFileSync(file));
  assert.equal(initial.version, 1);
  assert.equal(initial.worldMode, 'survival');
  assert.deepEqual(initial.profiles, {});

  // Exercise the actual loader without an HTTP listener. A neutral test key
  // keeps this file-format test independent of the online layer's routing.
  const loaderDir = path.join(dir,'loader');
  const roundTrip = path.join(loaderDir,'room_example.json');
  fs.mkdirSync(loaderDir);
  fs.copyFileSync(file,roundTrip);
  const server = new EventEmitter();
  const socket = new EventEmitter();
  const frames = [];
  Object.assign(socket,{
    writable:true, setNoDelay(){}, end(){ this.writable=false; this.emit('close'); }, destroy(){ this.end(); },
    write(chunk) {
      if (typeof chunk === 'string') return;
      const length = chunk[1] & 127;
      frames.push(JSON.parse(chunk.subarray(length === 127 ? 10 : length === 126 ? 4 : 2)));
    }
  });
  attachMultiplayerWebSocket(server, {saveDir:loaderDir, worldModes:'{}', accessFactory:() => null});
  try {
    server.emit('upgrade',{url:'/mp-ws?room=example',headers:{'sec-websocket-key':'dGhlIHNhbXBsZSBub25jZQ=='}},
      socket,Buffer.alloc(0));
    const body = Buffer.from(JSON.stringify({type:'join',name:owner,worldModesSupported:true,profileSaveSessions:true,privateWorldV1:true}));
    const head = body.length < 126 ? [0x81,body.length] : [0x81,126,0,body.length];
    socket.emit('data', Buffer.concat([Buffer.from(head), body]));
    const init = frames.find(message => message.type === 'init');
    assert.equal(init.worldMode,'survival');
    assert.equal(init.capabilities.manual,false);
    assert.equal(init.profileName,owner);
  } finally {
    socket.end();
    server.emit('close');
  }
  assert.ok(JSON.parse(fs.readFileSync(roundTrip)).profileSaveSessions[owner]);
  fs.copyFileSync(roundTrip,file);
  assert.equal(service.home(a.identity(host.token)).owner,owner);
});

test('allocation skips pre-existing old and private filenames and outstanding room reservations', t => {
  const {dir,a,start,service} = fixture(t);
  const guest = start();
  const invite = a.issue();
  const collided = [];
  fs.mkdirSync(path.join(dir,'.private'));
  const original = fs.lstatSync;
  // Materialize a collision when the allocator checks each proposed random key.
  const mock = t.mock.method(fs,'lstatSync',(file,...args) => {
    const match = /^room_(g_[a-f0-9]{32})\.json$/.exec(path.basename(file));
    if (match && path.dirname(file) === dir && collided.length < 3) {
      const room = match[1];
      if (collided.length === 0) fs.writeFileSync(file,'{"profiles":{"OLD":{}}}',{flag:'wx'});
      if (collided.length === 1) fs.writeFileSync(privateRoomPath(dir,room),'dormant',{flag:'wx'});
      if (collided.length === 2) a.run('UPDATE codes SET room=? WHERE id=?',room,invite.id);
      collided.push(room);
    }
    return original(file,...args);
  });
  const host = service.home(guest);
  mock.mock.restore();
  assert.equal(collided.length,3);
  assert.ok(!collided.includes(host.room));
  assert.equal(fs.readFileSync(path.join(dir,'room_'+collided[0]+'.json'),'utf8'),'{"profiles":{"OLD":{}}}');
  assert.equal(fs.readFileSync(privateRoomPath(dir,collided[1]),'utf8'),'dormant');
  assert.equal(a.one('SELECT room FROM codes WHERE id=?',invite.id).room,collided[2]);
  assert.equal(a.one('SELECT COUNT(*) AS n FROM private_worlds').n,1);
  for (const room of collided) assert.throws(() => service.member(host,room));
});

test('room-specific ownership and nicknames remain independent, and forged or inactive contexts cannot edit', t => {
  const {a,dir,start,service} = fixture(t);
  const home = service.home(start());
  const player = start();
  const host = service.choose(home,{nickname:player.nickname, role:'wukong'});
  const visitor = service.member(player,home.room);
  assert.notEqual(visitor.nickname,host.nickname);
  assert.equal(visitor.host,false);
  assert.equal(visitor.hasHome,false);
  const other = service.home(visitor);
  assert.equal(other.host,true);
  assert.equal(other.nickname,player.nickname);
  assert.notEqual(other.room,visitor.room);
  assert.notEqual(other.owner,visitor.owner);
  const chosen = service.choose(visitor,{nickname:'friend_1',role:'bajie'});
  assert.equal(chosen.hasHome,true);
  assert.equal(chosen.owner,visitor.owner);
  assert.equal(service.member(host,home.room).host,true);
  assert.equal(service.member(other,host.room).role,'bajie');
  assert.equal(a.identity(player.token).role,'steve');
  assert.equal(a.identity(player.token).nickname,other.nickname);
  assert.throws(() => service.choose(host,{nickname:'FRIEND_1',role:'steve'}),/昵称/);
  assert.throws(() => service.choose(host,{nickname:'x!',role:'steve'}),/2–16/);
  assert.throws(() => service.choose(host,{role:'unknown'}),/角色/);
  assert.throws(() => service.choose({...visitor,owner:host.owner},{role:'steve'}));
  assert.throws(() => service.choose({...visitor,room:other.room},{role:'steve'}));
  assert.throws(() => service.home({...visitor,account:host.account}));
  assert.throws(() => service.member({...visitor,token:host.token},other.room));
  assert.equal(service.choose(other,{nickname:'FRIEND_1'}).nickname,'FRIEND_1');
  assert.equal(service.member(player,host.room).nickname, 'friend_1');
  assert.equal(a.identity(host.token).role,'wukong');
  const unregistered = 'g_'+'0'.repeat(32);
  const mystery = privateRoomPath(dir, unregistered);
  fs.writeFileSync(mystery, 'unrelated', {flag:'wx'});
  assert.throws(() => service.member(player,unregistered));
  assert.equal(fs.readFileSync(mystery,'utf8'),'unrelated');
  assert.equal(a.one('SELECT COUNT(*) AS n FROM private_members').n,3);
  a.disable(host.account);
  assert.throws(() => service.member(player,host.room));
  assert.throws(() => service.choose(visitor,{role:'steve'}));
  assert.equal(service.home(other).owner,other.owner);
});

test('a failed membership reservation rolls back, a failed file write retries the original owner after restart', t => {
  const {a, dir, start, service, world} = fixture(t);
  const user = start();
  a.db.exec("CREATE TRIGGER fail BEFORE INSERT ON private_members BEGIN SELECT RAISE(ABORT,'no member'); END;");
  assert.throws(() => service.home(user), /no member/);
  assert.equal(world(user),undefined);
  assert.equal(fs.existsSync(path.join(dir,'.private')),false);
  a.db.exec('DROP TRIGGER fail');
  const mock = t.mock.method(fs,'linkSync',() => { throw Error('disk full'); });
  assert.throws(() => service.home(user), /disk full/);
  mock.mock.restore();
  const reserved = world(user);
  assert.equal(reserved.state,'creating');
  const member = a.one('SELECT owner FROM private_members WHERE account=?',user.account);
  assert.equal(a.identity(user.token).room,null);
  assert.throws(() => service.member(start(),reserved.room));
  assert.deepEqual(fs.readdirSync(path.join(dir,'.private')),[]);
  a.db.close();
  const b = openAccounts(dir);
  try {
    const host = b.private.home(b.identity(user.token));
    assert.equal(host.room,reserved.room);
    assert.equal(host.owner,member.owner);
    assert.equal(b.one('SELECT state FROM private_worlds').state,'ready');
    assert.equal(b.one('SELECT COUNT(*) AS n FROM private_worlds').n,1);
  } finally { b.db.close(); }
});

test('crash after atomic publication resumes the exact reservation without rewriting the initial file', t => {
  const {a,dir,start,service,world} = fixture(t);
  const user = start();
  a.db.exec(`CREATE TRIGGER fail BEFORE UPDATE OF state ON private_worlds WHEN NEW.state='ready'
    BEGIN SELECT RAISE(ABORT,'interrupted'); END;`);
  assert.throws(() => service.home(user), /interrupted/);
  const reservation = world(user);
  assert.equal(reservation.state,'creating');
  const file = privateRoomPath(dir,reservation.room);
  const before = fs.statSync(file);
  a.db.exec('DROP TRIGGER fail');
  a.db.close();
  const b = openAccounts(dir);
  try {
    assert.equal(b.private.home(user).room,reservation.room);
    assert.equal(fs.statSync(file).ino,before.ino);
    assert.equal(fs.statSync(file).mtimeMs,before.mtimeMs);
    assert.equal(b.one('SELECT COUNT(*) AS n FROM private_members').n,1);
  } finally { b.db.close(); }
});

test('a racing file, even valid JSON, is preserved and cannot be adopted by a reserved room', t => {
  const {dir,start,service,world} = fixture(t);
  const user = start();
  const unrelated = JSON.stringify({version:1,worldMode:'survival',profiles:{}});
  const link = fs.linkSync;
  const mock = t.mock.method(fs,'linkSync',(temp,file) => {
    fs.writeFileSync(file,unrelated,{flag:'wx'});
    link(temp,file);
  });
  assert.throws(() => service.home(user),/暂时不可用/);
  mock.mock.restore();
  const reservation = world(user);
  assert.equal(reservation.state,'recovery');
  assert.throws(() => service.home(user));
  assert.equal(fs.readFileSync(privateRoomPath(dir,reservation.room),'utf8'),unrelated);
  assert.equal(world(user).room,reservation.room);
});

test('missing or damaged ready saves and conflicting original files are quarantined without replacement', t => {
  const {a,dir,start,service,world} = fixture(t);
  const visitor = start();
  for (const problem of ['missing','malformed','wrongMode','unknownOwner','original','symlink']) {
    const host = service.home(start());
    const file = privateRoomPath(dir,host.room);
    const old = path.join(dir,'room_' + host.room + '.json');
    if (problem === 'missing') fs.unlinkSync(file);
    if (problem === 'malformed') fs.writeFileSync(file,'{');
    if (problem === 'wrongMode') fs.writeFileSync(file,JSON.stringify({version:1,worldMode:'freeplay',profiles:{}}));
    if (problem === 'unknownOwner') fs.writeFileSync(file,JSON.stringify({version:1,worldMode:'survival',profiles:{LOST:{}}}));
    if (problem === 'original') fs.writeFileSync(old,'{"profiles":{"OLD":{"name":"old"}}}');
    if (problem === 'symlink') {
      fs.renameSync(file,file+'.saved');
      fs.symlinkSync(file+'.saved',file);
    }
    const before = fs.existsSync(file) && fs.readFileSync(file);
    assert.throws(() => service.member(visitor,host.room),/暂时不可用/);
    assert.throws(() => service.home(host),/暂时不可用/);
    assert.equal(world(host).state,'recovery');
    assert.equal(a.identity(host.token).room,null);
    assert.equal(a.one('SELECT COUNT(*) AS n FROM private_members WHERE room=?',host.room).n,1);
    assert.deepEqual(fs.existsSync(file) && fs.readFileSync(file),before);
    if (problem === 'original') assert.equal(fs.readFileSync(old,'utf8'),'{"profiles":{"OLD":{"name":"old"}}}');
  }
  assert.equal(service.home(visitor).host,true);
});
