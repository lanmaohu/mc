import assert from 'node:assert/strict';
import test from 'node:test';
import { ArcadeStore } from '../scripts/server/arcadeStore.js';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { digest } from '../scripts/server/accounts.js';
import { openAccounts } from '../scripts/server/legacy.js';
import { openWorldDirectory } from '../scripts/server/worldDirectory.js';
import { historyPlan, migrateHistory } from '../scripts/server/worldHistory.js';
import { copyCold, verifyCold } from '../scripts/server/worldSnapshot.js';

async function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(),'history-')), dir = path.join(root,'live');
  const a = openAccounts(dir);
  t.after(() => { if (a.db.isOpen) a.db.close(); fs.rmSync(root,{recursive:true,force:true}); });
  const file = path.join(dir,'room_default.json');
  const profiles = Object.fromEntries(['HB','HYF','ST','RESERVED'].map((name,i) =>
    [name,{name,health:10+i,armor:{},inventory:{iron:31+i},position:{x:i+7},untouched:[1,2]}]));
  const original = JSON.stringify({profiles,personalScores:{HB:7},worldMode:'survival',
    homes:{owner:'ST'},beds:[{owner:'HYF'}],blocks:[[10,1,4,8]],feiyuCompanions:{HYF:{hp:90}}},null,2);
  fs.writeFileSync(file,original);
  fs.writeFileSync(path.join(dir,'room_other.json'),original);
  const members = ['HB','HYF','ST'].map(owner => ({owner,username:'id_'+owner}));
  const roster = {room:'default',name:'HB 的世界',hostOwner:'HB',members};
  const users = [];
  for (const {owner,username} of members) {
    const {code} = a.issue({owner});
    const login = await a.register({username,password:'0004',code,...a.preview(code)});
    users.push(a.identity(digest(login.token)));
  }
  const home = a.private.home(users[0]);
  const plan = historyPlan(dir,roster);
  return {root,a,dir,file,original,users,home,roster,plan};
}

test('original bindings are verified before assigning a host and do not use the private home slot', async t => {
  const {a,dir,file,original,users,home,plan} = await fixture(t);
  const before = a.db.prepare('SELECT * FROM bindings ORDER BY account').all();
  const d = openWorldDirectory(a,dir);
  assert.equal(d.lobby().length,1);
  assert.equal(d.list(users[0]).joined.length,1);
  assert.equal(migrateHistory(a,plan).verified,3);
  const [host,...editors] = users;
  assert.equal(d.list(host).created.length,2);
  assert.equal(a.private.home(host).room,home.room);
  const worldId = d.lobby().find(m => m.name === plan.name).worldId;
  assert.ok(d.resolve(worldId).listed);
  assert.equal(d.stage(host,d.world(worldId)).host,true);
  for (const user of editors) {
    assert.equal(d.list(user).joined[0].worldId,worldId);
    const target = d.stage(user,d.world(worldId));
    assert.equal(target.owner,user.owner);
    assert.equal(target.role,user.role);
    assert.ok(!target.host && d.active(target));
  }
  a.run('UPDATE world_directory SET listed=0 WHERE worldId=?',worldId);
  a.run('UPDATE world_members SET revoked=1 WHERE worldId=? AND account=?',worldId,editors[0].account);
  migrateHistory(a,plan);
  assert.equal(d.resolve(worldId),null);
  assert.deepEqual(d.list(editors[0]).joined,[]);
  assert.equal(fs.readFileSync(file,'utf8'),original);
  assert.equal(fs.readFileSync(path.join(dir,'room_other.json'),'utf8'),original);
  assert.deepEqual(a.db.prepare('SELECT * FROM bindings ORDER BY account').all(),before);
});

test('mismatched identity, missing map, changed file and interrupted migration stop without partial grants', async t => {
  const {a,dir,file,original,roster,plan} = await fixture(t);
  const impostor = structuredClone(roster);
  impostor.members[0].username = roster.members[1].username;
  assert.throws(() => historyPlan(dir,impostor));
  assert.throws(() => migrateHistory(a,{...plan,host:999}));
  assert.throws(() => migrateHistory(a,{...plan,members:plan.members.slice(0,2)}));
  fs.writeFileSync(file,original+' ');
  assert.throws(() => migrateHistory(a,plan));
  fs.unlinkSync(file);
  assert.throws(() => migrateHistory(a,plan));
  assert.ok(!fs.existsSync(file));
  fs.writeFileSync(file,original);
  a.db.exec(`CREATE TRIGGER fail_registration BEFORE INSERT ON original_rooms
    BEGIN SELECT RAISE(ABORT,'interrupted'); END;`);
  assert.throws(() => migrateHistory(a,plan),/interrupted/);
  assert.equal(a.one("SELECT 1 FROM sqlite_master WHERE name='world_directory'"),undefined);
  assert.equal(fs.readFileSync(file,'utf8'),original);
});

test('cold snapshots restore only to new locations and detect newer writes without overlaying them', async t => {
  const {root,a,dir,plan,original} = await fixture(t);
  a.db.close();
  const arcade = new ArcadeStore(dir);
  arcade.seat('default','HB');
  arcade.close();
  const backup = path.join(root,'backup'), restore = path.join(root,'restore');
  const result = copyCold(dir,backup);
  assert.equal(result.privateRooms,1);
  assert.ok(result.databases>=2);
  assert.equal(result.originalRooms,2);
  assert.deepEqual(copyCold(backup,restore),result);
  assert.throws(() => copyCold(dir,backup));
  assert.throws(() => copyCold(dir,path.join(dir,'nested')));
  const restored = openAccounts(restore);
  try { migrateHistory(restored,plan); }
  finally { restored.db.close(); }
  const file = path.join(restore,'room_default.json');
  assert.equal(fs.readFileSync(file,'utf8'),original);
  fs.writeFileSync(file,original+' ');
  assert.throws(() => verifyCold(backup,restore));
  assert.throws(() => copyCold(backup,restore));
  assert.equal(fs.readFileSync(file,'utf8'),original+' ');
  assert.deepEqual(verifyCold(dir,backup),result);
});
