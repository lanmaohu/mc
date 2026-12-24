import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { digest } from '../scripts/server/accounts.js';
import { openAccounts, auditRooms, inventoryOf } from '../scripts/server/legacy.js';

const password = '一片蓝色的天空 下有很多绿色的树木';
function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'invite-'));
  const file = path.join(dir, 'room_default.json');
  const room = {
    profiles: { HYF: {name:'HYF', inventory:{apple:4}, armor:{head:'diamondHelmet'}, updatedAt:4321},
      HB:{name:'HB'}, ST:{name:'ST'} },
    personalScores: {HYF:102, Lost:8}, feiyuCompanions:{HYF:{}},
    beds:[{owner:'YESTERDAY'}], castle:{keyHolder:'HYF'}, blocks:[[4,1,2,3]]
  };
  fs.writeFileSync(file, JSON.stringify(room));
  fs.writeFileSync(path.join(dir,'room_other.json'), JSON.stringify(room));
  const a = openAccounts(dir);
  t.after(() => { if (a.db.isOpen) a.db.close(); fs.rmSync(dir,{recursive:true,force:true}); });
  function registration(username, invite = a.issue()) {
    return {username, password, code: invite.code, ...a.preview(invite.code)};
  }
  return {dir, file, room, a, registration};
}

test('invite rollback, single use, username collisions, restart and lost receipt', async t => {
  const {dir,a,registration} = fixture(t);
  const data = registration('User_A');
  await assert.rejects(a.register({...data, password:'abc'}));
  await assert.rejects(a.register({...data, preview:'wrong'}));
  a.db.exec("CREATE TRIGGER fail BEFORE INSERT ON bindings BEGIN SELECT RAISE(ABORT,'write'); END;");
  await assert.rejects(a.register(data));
  assert.equal(a.one('SELECT COUNT(*) AS n FROM accounts').n, 0);
  a.db.exec('DROP TRIGGER fail');
  const results = await Promise.allSettled([a.register(data),a.register({...data,username:'Other'})]);
  assert.equal(results.filter(r => r.status === 'fulfilled').length, 1);
  const name = results[0].status === 'fulfilled' ? data.username : 'Other';
  const repeat = registration(name.toLowerCase());
  await assert.rejects(a.register(repeat), /用户名/);
  assert.equal(a.preview(repeat.code).kind, 'new');
  a.db.close();
  const restarted = openAccounts(dir);
  try {
    const login = await restarted.login({username:name,password});
    assert.match(restarted.identity(digest(login.token)).owner, /^~[0-9A-F]{14}$/);
    await assert.rejects(restarted.register(data));
  } finally { restarted.db.close(); }
});

test('passwords use Unicode code point bounds and preserve the exact string', async t => {
  const {a,registration} = fixture(t);
  const accepted = [
    {username:'LeadingZero', password:'0004', variant:'4'},
    {username:'ChineseSpace', password:' 中文 ', variant:'中文'},
    {username:'NonBmp', password:'𠮷'.repeat(4)},
    {username:'LongPassword', password:'𠮷'.repeat(128), variant:'𠮷'.repeat(64)}
  ];
  for (const {username,password,variant} of accepted) {
    const data = {...registration(username),password};
    await a.register(data);
    const login = await a.login(data);
    assert.ok(a.identity(digest(login.token)));
    if (variant) await assert.rejects(a.login({username,password:variant}));
  }

  const invite = registration('BoundaryRetry');
  await assert.rejects(a.register({...invite,password:'𠮷'.repeat(3)}));
  assert.equal(a.preview(invite.code).kind,'new');
  await assert.rejects(a.register({...invite,password:'文'.repeat(129)}));
  assert.equal(a.preview(invite.code).kind,'new');
  const retried = {...invite,password:' 00中'};
  await a.register(retried);
  assert.ok((await a.login(retried)).token);
});

test('legacy registration and reset share password rules and revoke old credentials', async t => {
  const {a,registration} = fixture(t);
  const legacy = registration('LegacyUser',a.issue({owner:'HYF'}));
  await assert.rejects(a.register({...legacy,password:'abc'}));
  await assert.rejects(a.register({...legacy,password:'文'.repeat(129)}));
  assert.equal(a.preview(legacy.code).kind,'legacy');
  const oldPassword = ' 00中';
  await a.register({...legacy,password:oldPassword});
  const oldLogin = await a.login({username:legacy.username,password:oldPassword});
  const user = a.identity(digest(oldLogin.token));

  const reset = a.issue({reset:user.account});
  await assert.rejects(a.reset({code:reset.code,password:'abc'}));
  await assert.rejects(a.reset({code:reset.code,password:'文'.repeat(129)}));
  const newPassword = ' 0中𠮷';
  await a.reset({code:reset.code,password:newPassword});

  assert.equal(a.identity(digest(oldLogin.token)),undefined);
  await assert.rejects(a.login({username:legacy.username,password:oldPassword}));
  const fresh = await a.login({username:legacy.username,password:newPassword});
  assert.ok(a.identity(digest(fresh.token)));
  await assert.rejects(a.login({username:legacy.username,password:'0中𠮷'}));

  const maxReset = a.issue({reset:user.account});
  const maxPassword = '𠮷'.repeat(128);
  await a.reset({code:maxReset.code,password:maxPassword});
  assert.ok((await a.login({username:legacy.username,password:maxPassword})).token);
  await assert.rejects(a.login({username:legacy.username,password:'𠮷'.repeat(64)}));
});

test('original save preview, reservation, two codes one owner, missing record and protected partial references', async t => {
  const {dir,file,a,registration} = fixture(t);
  const before = auditRooms(dir);
  assert.deepEqual(before[0].orphaned.sort(), ['LOST','YESTERDAY']);
  const wrong = registration('hyf');
  await assert.rejects(a.register(wrong), /昵称/);
  await assert.rejects(a.register({...wrong,nickname:'lost'}), /昵称/);
  const x = a.issue({owner:'HYF'});
  const data = registration('原玩家', x);
  assert.deepEqual(data.summary,{name:'HYF',role:'wukong',armor:['钻石头盔'],savedAt:4321});
  const y = a.issue({owner:'HYF'});
  assert.throws(() => a.preview(x.code));
  const real = registration('老玩家', y);
  const {token} = await a.register(real);
  const user = a.choose(digest(token), {nickname:'新昵称',role:'shaseng'});
  assert.equal(user.owner,'HYF');
  assert.equal(user.role,'shaseng');
  assert.throws(() => a.issue({owner:'HYF'}));
  assert.throws(() => a.issue({owner:'LOST'}));
  assert.ok(a.issue({room:'other', owner:'HYF'}).id);
  assert.deepEqual(auditRooms(dir),before);
  fs.writeFileSync(file, JSON.stringify({profiles:{HYF:{},hyf:{}}}));
  assert.throws(() => inventoryOf(dir,'default').lookup('HYF'));
  fs.writeFileSync(file, '{}');
  assert.throws(() => a.choose(digest(token), {role:'steve'}));
});

test('session expiry, reset, revocation, disable keep ownership, cold restore', async t => {
  const {dir,a,registration} = fixture(t);
  let time = 100000;
  a.now = () => time;
  const old = a.issue();
  a.revoke(old.id);
  assert.throws(() => a.preview(old.code));
  const expired = a.issue({replace:old.id});
  time += 7*86400000;
  assert.throws(() => a.preview(expired.code));
  const data = registration('玩家二');
  const initial = await a.register(data);
  const remembered = await a.login({...data,remember:true});
  time += 43200000;
  assert.equal(a.identity(digest(initial.token)), undefined);
  const user = a.identity(digest(remembered.token));
  const past = a.issue({reset:user.account});
  time += 900000;
  await assert.rejects(a.reset({code:past.code,password}));
  const reset = a.issue({reset:user.account});
  const request = {code:reset.code,password:password+'新'};
  await a.reset(request);
  await assert.rejects(a.reset(request));
  assert.equal(a.identity(digest(remembered.token)),undefined);
  await assert.rejects(a.login(data));
  const fresh = await a.login({...data,password:request.password,remember:true});
  time += 30*86400000;
  assert.equal(a.identity(digest(fresh.token)),undefined);
  a.disable(user.account);
  await assert.rejects(a.login({...data,password:request.password}));
  const before = auditRooms(dir);
  a.db.close();
  const copy = dir + '-restored';
  t.after(() => fs.rmSync(copy,{recursive:true,force:true}));
  fs.cpSync(dir,copy,{recursive:true});
  const restored = openAccounts(copy);
  try {
    assert.deepEqual(auditRooms(copy),before);
    assert.equal(restored.one('SELECT owner FROM bindings').owner,user.owner);
    assert.equal(restored.one('PRAGMA integrity_check').integrity_check,'ok');
  } finally { restored.db.close(); }
});
