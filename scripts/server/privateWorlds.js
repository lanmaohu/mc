import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { parseWorldModes } from '../worldModeRules.js';
import { check } from './privateAccountRules.js';

export const isPrivateRoom = room => typeof room === 'string' && /^g_[a-f0-9]{32}$/.test(room);
export const isOriginalRoom = room => typeof room === 'string' && /^[a-zA-Z0-9_-]{1,48}$/.test(room) &&
  !isPrivateRoom(room.toLowerCase());

// This is a path formatter, never proof of registration or permission to load.
export function privateRoomPath(saveDir, room) {
  return isPrivateRoom(room) ? path.resolve(saveDir, '.private', 'room_' + room + '.json') : null;
}

const stat = file => fs.lstatSync(file, { throwIfNoEntry: false });
const originalPath = (dir, room) => path.join(dir, 'room_' + room + '.json');

export function allocateRoom(accounts, dir) {
  const configured = parseWorldModes(process.env.MC_WORLD_MODES);
  const directory = stat(path.join(dir, '.private'));
  check(!directory || directory.isDirectory(), '私人世界目录不可用，请联系管理员', 503);
  for (let attempt = 0; attempt < 16; attempt++) {
    const room = 'g_' + randomBytes(16).toString('hex');
    if (configured.has(room) || stat(originalPath(dir, room)) || stat(privateRoomPath(dir, room))) continue;
    if (!accounts.one(`SELECT 1 FROM private_worlds WHERE room=?
      UNION ALL SELECT 1 FROM bindings WHERE room=? COLLATE NOCASE
      UNION ALL SELECT 1 FROM codes WHERE room=? COLLATE NOCASE
      UNION ALL SELECT 1 FROM original_rooms WHERE room=? COLLATE NOCASE`, room, room, room, room)) return room;
  }
  check(false, '暂时无法创建私人世界，请稍后再试', 503);
}

// The normal room writer replaces a previous save. Creation must instead publish a
// complete file only if the destination is absent, even if another writer raced us.
function install(file, contents) {
  const temp = file + '.tmp.' + randomBytes(16).toString('hex');
  const fd = fs.openSync(temp, 'wx', 0o600);
  try {
    try {
      fs.writeFileSync(fd, contents);
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    try { fs.linkSync(temp, file); }
    catch (error) { if (error.code !== 'EEXIST') throw error; }
  } finally {
    fs.unlinkSync(temp);
  }
}

const record = value => value && typeof value === 'object' && !Array.isArray(value);

// A creating world can only adopt its own exact initial payload after a crash.
// A ready world must never be recreated, even if its file has disappeared.
export function verifyWorld(accounts, dir, world) {
  const file = privateRoomPath(dir, world.room);
  if (!file || stat(originalPath(dir, world.room))) return false;
  const creating = world.state === 'creating';
  const directory = path.dirname(file);
  if (creating) fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  if (!stat(directory)?.isDirectory()) return false;

  const initial = creating && JSON.stringify({version:1, worldMode:'survival', profiles:{}, privateCreation:world.creation});
  if (creating && !stat(file)) install(file, initial);
  if (!stat(file)?.isFile()) return false;
  const raw = fs.readFileSync(file, 'utf8');
  if (creating) return raw === initial;
  let data;
  try { data = JSON.parse(raw); }
  catch { return false; }
  if (data?.version !== 1 || data.worldMode !== 'survival' || !record(data.profiles) ||
      (data.privateCreation !== undefined && data.privateCreation !== world.creation)) return false;
  // Normal room saves omit the creation marker. Never adopt unidentified progress
  // under a fresh member, or normalize two different keys into the same owner.
  const owners = Object.keys(data.profiles);
  if (!owners.length) return true;
  const registered = new Set(accounts.db.prepare('SELECT owner FROM private_members WHERE room=?')
    .all(world.room).map(row => row.owner));
  return owners.every(id => registered.has(id) && record(data.profiles[id]));
}
