import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { check } from './privateAccountRules.js';
import { auditRooms } from './legacy.js';
import { isPrivateRoom, verifyWorld } from './privateWorlds.js';

const mismatch = '快照不一致，禁止覆盖现有存档';
const accountPath = path.join('.accounts','accounts.sqlite');

function manifest(dir) {
  const entries = new Map();
  function visit(relative) {
    const file = path.join(dir,relative);
    const stat = fs.lstatSync(file);
    if (stat.isDirectory()) {
      entries.set(relative,'directory');
      for (const name of fs.readdirSync(file).sort()) visit(path.join(relative,name));
    } else {
      check(stat.isFile(),mismatch);
      entries.set(relative,createHash('sha256').update(fs.readFileSync(file)).digest('hex'));
    }
  }
  visit('');
  check(entries.has(accountPath),mismatch);
  return entries;
}
function match(left,right) {
  check(left.size === right.size,mismatch);
  for (const [file,hash] of left) check(hash === right.get(file),mismatch);
}
function validate(dir,entries) {
  const rooms = auditRooms(dir);
  check(rooms.every(row => !row.quarantine.length),mismatch);
  let databases = 0, privateRooms = 0;
  for (const file of entries.keys()) {
    if (!file.endsWith('.sqlite')) continue;
    // A read-only SQLite open may still create WAL sidecars. Validate
    // disposable copies, never the preserved snapshot or the source.
    const temp = fs.mkdtempSync(path.join(os.tmpdir(),'mc-verify-'));
    let db;
    try {
      const sample = path.join(temp,'snapshot.sqlite');
      for (const suffix of ['','-wal','-journal']) {
        if (entries.has(file+suffix)) fs.copyFileSync(path.join(dir,file+suffix),sample+suffix);
      }
      db = new DatabaseSync(sample);
      const result = db.prepare('PRAGMA integrity_check').all();
      check(result.length === 1 && result[0].integrity_check === 'ok' &&
        !db.prepare('PRAGMA foreign_key_check').get(),mismatch);
      databases++;
      if (file === accountPath) {
        const originals = new Map(rooms.map(row => [row.room,new Set(row.owners)]));
        for (const {room} of db.prepare('SELECT room FROM original_rooms').all()) {
          check(originals.has(room),mismatch);
        }
        for (const {room,owner} of db.prepare('SELECT room,owner FROM bindings WHERE legacy=1').all()) {
          check(originals.get(room)?.has(owner),mismatch);
        }
        for (const world of db.prepare('SELECT * FROM private_worlds').all()) {
          check(isPrivateRoom(world.room) && world.state === 'ready' && verifyWorld({db},dir,world),mismatch);
          privateRooms++;
        }
        const files = [...entries.keys()].filter(name => /^\.private\/room_.*\.json$/.test(name));
        check(files.length === privateRooms,mismatch);
      }
    } finally {
      db?.close();
      fs.rmSync(temp,{recursive:true,force:true});
    }
  }
  return {files:[...entries.values()].filter(v => v !== 'directory').length,
    databases,originalRooms:rooms.length,privateRooms};
}

export function verifyCold(source,destination) {
  check(fs.realpathSync(source) !== fs.realpathSync(destination),mismatch);
  const before = manifest(source);
  match(before,manifest(destination));
  const evidence = validate(destination,before);
  match(before,manifest(source));
  match(before,manifest(destination));
  return evidence;
}

// Always restore to a fresh location. An interrupted or invalid copy is
// evidence for the operator. Never clean it up or overwrite a running save.
export function copyCold(source,destination) {
  const original = fs.realpathSync(source);
  const target = path.join(fs.realpathSync(path.dirname(destination)),path.basename(destination));
  check(target !== original && !target.startsWith(original + path.sep),mismatch);
  const before = manifest(source);
  fs.mkdirSync(target,{mode:0o700});
  for (const [file,hash] of before) {
    if (!file) continue;
    const dest = path.join(target,file);
    if (hash === 'directory') fs.mkdirSync(dest,{mode:0o700});
    else fs.copyFileSync(path.join(source,file),dest,fs.constants.COPYFILE_EXCL);
  }
  match(before,manifest(source));
  return verifyCold(source,target);
}
