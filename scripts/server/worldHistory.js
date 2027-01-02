import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { check, fold } from './privateAccountRules.js';
import { inventoryOf, openAccounts } from './legacy.js';
import { isOriginalRoom } from './privateWorlds.js';
import { installDirectory, registerMember, registerWorld, recovery } from './worldDirectory.js';
import { copyCold, verifyCold } from './worldSnapshot.js';

const mismatch = '绑定清单、存档或房主不一致，请停写核实';
const database = dir => path.join(dir,'.accounts','accounts.sqlite');

function bindings(db,room) {
  check(isOriginalRoom(room),mismatch);
  return db.prepare(`SELECT b.account,b.owner,a.username,a.disabled,
    (SELECT COUNT(*) FROM bindings b2 WHERE b2.account=b.account) AS originals,
    (SELECT COUNT(*) FROM private_identities i WHERE i.account=b.account) AS identities
    FROM bindings b JOIN accounts a ON a.id=b.account WHERE b.room=?`).all(room);
}

// Offline only. Compare the full operator-supplied roster against unique
// existing account IDs and profile keys. No login names are saved in the map.
function inspect(db,inventory,plan) {
  const {room,name,host,members} = plan;
  check(inventory.exists && !inventory.conflicts.size && inventory.room === room,recovery,503);
  check(typeof name === 'string' && name.trim().length > 0 && name.length <= 48 &&
    !/[\p{Cc}\p{Cf}]/u.test(name) && Array.isArray(members),mismatch);
  const rows = bindings(db,room);
  check(rows.length === members.length && rows.some(m => m.account === host),mismatch);
  for (const row of rows) {
    check(!row.disabled && row.originals === 1 && !row.identities &&
      members.some(m => m.account === row.account && m.owner === row.owner),mismatch);
    inventory.lookup(row.owner);
  }
  if (plan.sha256 !== undefined) check(plan.sha256 === inventory.sha256,mismatch);
  return rows;
}

export function historyPlan(dir,{room,name,hostOwner,members}) {
  const db = new DatabaseSync(database(dir),{readOnly:true});
  try {
    const rows = bindings(db,room);
    const inventory = inventoryOf(dir,room);
    check(Array.isArray(members) && members.length === rows.length,mismatch);
    const mapped = members.map(({owner,username}) => {
      const row = rows.find(r => r.owner === owner);
      check(row && (username === undefined || (typeof username === 'string' && fold(username) === row.username)),mismatch);
      return {owner,account:row.account};
    });
    const plan = {room,name,host:mapped.find(m => m.owner === hostOwner)?.account,
      members:mapped,sha256:inventory.sha256};
    inspect(db,inventory,plan);
    return plan;
  } finally { db.close(); }
}

export function migrateHistory(a, plan) {
  return a.atomic(() => {
    const {room,name,host} = plan;
    const inventory = a.catalog(room);
    const rows = inspect(a.db,inventory,plan);
    installDirectory(a);
    const world = registerWorld(a,room,name,null);
    check(world.host == null || (world.host === host && world.name === name),mismatch);
    if (world.host == null) {
      check(a.run('UPDATE world_directory SET host=?,name=? WHERE worldId=? AND host IS NULL',
        host,name,world.worldId).changes,mismatch);
    }
    for (const row of rows) registerMember(a,world,row);
    check(a.one('SELECT 1 FROM world_members WHERE worldId=? AND account=? AND revoked=0',
      world.worldId,host),mismatch);
    a.run('INSERT OR IGNORE INTO original_rooms(room) VALUES(?)',room);
    check(a.catalog(room).sha256 === inventory.sha256,mismatch);
    return {verified:rows.length,unchanged:true};
  });
}

function main([action,dir,file,out]) {
  check(dir && file && path.isAbsolute(dir) && path.isAbsolute(file),'请使用绝对路径');
  if (action === 'copy') return copyCold(dir,file);
  if (action === 'verify') return verifyCold(dir,file);
  check(fs.lstatSync(database(dir)).isFile(),recovery);
  const input = JSON.parse(fs.readFileSync(file,'utf8'));
  if (action === 'plan') {
    check(out && path.isAbsolute(out),'指定独立清单路径');
    const plan = historyPlan(dir,input);
    fs.writeFileSync(out,JSON.stringify(plan),{flag:'wx',mode:0o600,flush:true});
    return {verified:plan.members.length};
  }
  check(action === 'migrate' && typeof input.sha256 === 'string','请先核实迁移清单');
  const a = openAccounts(dir);
  try { return migrateHistory(a,input); }
  finally { a.db.close(); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { console.log(JSON.stringify(main(process.argv.slice(2)))); }
  catch {
    console.error('未通过检查。保留现场，核对停写状态、路径、权限、快照和绑定清单。');
    process.exitCode = 1;
  }
}
