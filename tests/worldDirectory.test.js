import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openAccounts } from '../scripts/server/legacy.js';
import { secret } from '../scripts/server/accounts.js';
import { openWorldDirectory } from '../scripts/server/worldDirectory.js';

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'directory-'));
  const a = openAccounts(dir);
  t.after(() => { a.db.close(); fs.rmSync(dir,{recursive:true,force:true}); });
  const guest = () => a.private.start(secret());
  const host = a.private.home(guest()), visitor = a.private.member(guest(),host.room);
  const directory = openWorldDirectory(a,dir);
  const [card] = directory.list(host).created;
  return {a,dir,host,visitor,guest,directory,card,row:directory.world(card.worldId)};
}

test('directory only enrols hosts, never prior visitors or same-name guests', t => {
  const {a,host,visitor,guest,directory:d,row,card} = fixture(t);
  const other = guest();
  a.run('UPDATE private_identities SET nickname=? WHERE account=?',host.nickname,other.account);
  assert.deepEqual(d.list(),{created:[],joined:[]});
  assert.deepEqual(d.lobby(),[{worldId:card.worldId,name:card.name}]);
  assert.equal(d.resolve(card.worldId).room,host.room);
  assert.equal(d.resolve(host.room),null);
  for (const person of [visitor,other]) {
    assert.deepEqual(d.list(person),{created:[],joined:[]});
    assert.throws(() => d.stage(d.current(person),row),/编辑资格/);
    assert.equal(d.active(d.stage(d.current(person),row,true)),false);
  }
  assert.throws(() => d.list({...visitor,account:host.account}),/登录/);
  const user = d.stage(d.current(host),row);
  assert.ok(user.host && d.active(user));
  assert.ok(!d.active({...user,room:'default'}));
  assert.ok(!d.active({...user,host:false}));
  assert.ok(!d.active({...user,owner:visitor.owner}));
  a.disable(host.account);
  assert.ok(!d.active(user));
  assert.deepEqual(d.lobby(),[]);
  assert.equal(d.resolve(card.worldId),null);
});

test('a staged appearance is committed with membership, grants are scoped by room and epoch', t => {
  const {a,directory:d,row,guest} = fixture(t);
  const person = a.private.home(guest());
  const before = a.one('SELECT COUNT(*) AS n FROM private_members').n;
  const pending = d.stage(person,row,true);
  assert.equal(a.one('SELECT COUNT(*) AS n FROM private_members').n,before);
  assert.throws(() => d.choose(pending,{nickname:'冒名'}));
  const user = a.atomic(() => d.grant(pending,row));
  assert.ok(!user.host && d.active(user));
  assert.equal(a.one('SELECT COUNT(*) AS n FROM private_members').n,before+1);
  assert.throws(() => d.choose(user,{nickname:row.hostName}),/昵称/);
  const changed = d.choose(user,{nickname:'玩家甲',role:'wukong'});
  assert.equal(changed.role,'wukong');
  assert.equal(d.stage(d.current(person),row).nickname,'玩家甲');
  assert.notEqual(person.owner,user.owner);
  assert.equal(d.list(person).created.length,1);
  assert.equal(d.list(person).joined.length,1);
  a.run('UPDATE world_members SET revoked=1,epoch=epoch+1 WHERE worldId=? AND account=?',row.worldId,person.account);
  assert.ok(!d.active(user));
  assert.deepEqual(d.list(person).joined,[]);
  const again = a.atomic(() => d.grant(d.stage(person,row,true),row));
  assert.equal(again.owner,user.owner);
  assert.ok(d.active(again) && !d.active(user));
  a.logout(person.token);
  assert.ok(!d.active(again));
});
