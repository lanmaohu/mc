import fs from 'node:fs';
import path from 'node:path';
import { ARMOR_ITEMS } from '../armorRules.js';
import { Accounts, check, fold, digest } from './accounts.js';
import { getSkinType } from '../roles.js';

export { privateRoomPath } from './privateAccounts.js';

export function inventoryOf(saveDir, room) {
  check(typeof room === 'string' && /^[A-Za-z0-9_-]{1,48}$/.test(room), '房间名无效');
  const file = path.join(saveDir, 'room_' + room + '.json');
  const stat = fs.lstatSync(file, {throwIfNoEntry:false});
  check(!stat || stat.isFile(), '房间文件异常');
  const raw = stat ? fs.readFileSync(file, 'utf8') : '{}';
  const data = JSON.parse(raw);
  check(data && typeof data === 'object' && !Array.isArray(data), '房间文件异常');
  check(data.profiles === undefined || (data.profiles && typeof data.profiles === 'object' &&
    !Array.isArray(data.profiles)), '房间存档异常，请联系管理员');
  const profiles = new Map(), aliases = new Map(), conflicts = new Set(), references = new Set();
  const keyOf = value => String(value).trim().toUpperCase().slice(0, 16);
  function reserve(value, owner) {
    const name = fold(value);
    if (!aliases.has(name)) aliases.set(name, new Set());
    aliases.get(name).add(owner);
    if (aliases.get(name).size > 1) for (const id of aliases.get(name)) conflicts.add(id);
  }
  for (const [key, value] of Object.entries(data.profiles ?? {})) {
    const owner = keyOf(key);
    const name = typeof value?.name === 'string' && value.name.trim() ? value.name.trim() : key;
    if (!owner || key.length > 16 || name.length > 16 || profiles.has(owner) ||
        !value || typeof value !== 'object' || Array.isArray(value) || keyOf(name) !== owner ||
        /[\p{Cc}\p{Cf}]/u.test(name)) conflicts.add(owner);
    reserve(key, owner);
    reserve(name, owner);
    const armor = Object.values(value?.armor ?? {}).map(id => ARMOR_ITEMS.find(i => i.key === id)?.name).filter(Boolean);
    profiles.set(owner, { name, role: getSkinType(name), armor, savedAt: Number(value?.updatedAt) || null });
  }
  function reference(key) {
    if (typeof key !== 'string' || !key.trim()) return;
    references.add(keyOf(key));
    reserve(key, keyOf(key));
  }
  for (const map of [data.profileSaveSessions, data.personalScores, data.feiyuCompanions, data.feiyuPurchaseReceipts]) {
    for (const id of Object.keys(map ?? {})) reference(id);
  }
  function scan(value) {
    if (!value || typeof value !== 'object') return;
    for (const [key, child] of Object.entries(value)) {
      if (/^(owner|ownerKey|holder|keyHolder|actor|authorKey|attackerProfileKey|profileKey)$/.test(key)) reference(child);
      else if (child && typeof child === 'object') scan(child);
    }
  }
  scan(data);
  return {
    room, exists:!!stat, sha256: digest(raw), profiles, conflicts,
    orphaned: [...references].filter(id => !profiles.has(id)),
    reserved(alias, except) { return [...(aliases.get(alias) ?? [])].some(id => id !== except); },
    lookup(owner) {
      check(profiles.has(owner) && !conflicts.has(owner), '找不到唯一的原存档，请联系管理员');
      return profiles.get(owner);
    }
  };
}

export function openAccounts(dir) {
  return new Accounts(path.join(dir, '.accounts'), room => inventoryOf(dir, room));
}

export function auditRooms(dir) {
  return fs.readdirSync(dir).filter(f => /^room_.*\.json$/.test(f)).sort().map(file => {
    const result = inventoryOf(dir, file.slice(5, -5));
    return {
      room: result.room, sha256: result.sha256, owners: [...result.profiles.keys()],
      quarantine: [...result.conflicts], orphaned: result.orphaned
    };
  });
}
