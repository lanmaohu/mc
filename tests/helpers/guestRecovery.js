import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { auditRooms } from '../../scripts/server/legacy.js';

// Synthetic, intentionally different saves for one owner key in two rooms.
// The unknown fields catch destructive normalization of a dormant profile.
export function seedLegacy(dir) {
  const dormant = {
    name: 'HB', updatedAt: 1700000000000, inventory: { apple: 5, iron: 8 },
    armor: { head: 'ironHelmet' }, hotbar: ['stone', 'apple'], activeSlot: 2,
    position: { x: 12, y: 22, z: 13 }, health: 69, weaponTier: 2, bowTier: 1,
    potionEffects: { invisibilityPotion: 1700000000123 }, extension: { untouched: true }
  };
  const original = {
    profiles: { HYF: { ...dormant, name: 'HYF', inventory: { iron: 37, diamond: 6 } }, HB: dormant },
    blocks: [[160, 25, 160, 3]], personalScores: { HYF: 81, HB: 13 },
    feiyuCompanions: { HYF: { hp: 90, position: { x: 3, y: 1, z: 8 } } }
  };
  const inactive = {
    ...original, profiles: { HYF: { ...dormant, name: 'HYF', inventory: { iron: 91 } } },
    personalScores: { HYF: 9, ORPHAN: 1 }, beds: [{ owner: 'HYF' }],
    homes: { lands: [{ owner: 'HYF' }] }, blocks: [[200, 25, 201, 3]]
  };
  const file = path.join(dir, 'room_default.json');
  const other = path.join(dir, 'room_inactive.json');
  fs.writeFileSync(file, JSON.stringify(original));
  fs.writeFileSync(other, JSON.stringify(inactive));
  const untouched = fs.readFileSync(other);
  return {
    file, dormant,
    check() {
      assert.deepEqual(fs.readFileSync(other), untouched, 'inactive room bytes changed');
      assert.deepEqual(JSON.parse(fs.readFileSync(file)).profiles.HB, dormant);
    }
  };
}

export function manifest(dir) {
  const entries = {};
  function visit(folder) {
    for (const item of fs.readdirSync(folder, { withFileTypes: true })) {
      const file = path.join(folder, item.name);
      if (item.isDirectory()) visit(file);
      else {
        assert.ok(item.isFile(), 'cold copy must not follow links or special files');
        entries[path.relative(dir, file)] = createHash('sha256').update(fs.readFileSync(file)).digest('hex');
      }
    }
  }
  visit(dir);
  return entries;
}

// Call only after closing the server and all admin connections. Never overlay a live tree.
export function coldRestore(source) {
  const backup = source + '-backup', restored = source + '-restored';
  const hashes = manifest(source);
  assert.ok(hashes['.accounts/accounts.sqlite']);
  const rooms = auditRooms(source);
  for (const [from, to] of [[source, backup], [backup, restored]]) {
    assert.ok(!fs.existsSync(to));
    fs.cpSync(from, to, { recursive: true, force: false, errorOnExist: true });
    assert.deepEqual(manifest(to), hashes);
  }
  assert.deepEqual(manifest(source), hashes, 'writers still active during backup');
  assert.deepEqual(auditRooms(restored), rooms);
  const files = Object.keys(hashes);
  const databases = files.filter(file => file.endsWith('.sqlite'));
  for (const file of databases) {
    const db = new DatabaseSync(path.join(restored, file), { readOnly: true });
    try {
      assert.deepEqual(db.prepare('PRAGMA integrity_check').all().map(row => row.integrity_check), ['ok']);
      assert.equal(db.prepare('PRAGMA foreign_key_check').all().length, 0);
    } finally { db.close(); }
  }
  for (const file of files.filter(name => /(^|\/)room_.*\.json$/.test(name))) {
    assert.ok(JSON.parse(fs.readFileSync(path.join(restored, file))).profiles);
  }
  return {
    restored,
    evidence: { sha256Matched: files.length, sqliteChecked: databases.length, originalRooms: rooms.length,
      privateRooms: files.filter(name => name.startsWith('.private/room_')).length }
  };
}
