import assert from 'node:assert/strict';
import test from 'node:test';
import { RoomBlocks, createBlockCache, snapshotBlocks } from '../scripts/server/roomBlocks.js';
import { SIGN_BLOCK_ID, FIST_BLOCK_ID } from '../scripts/inventoryModel.js';

function check(cache, room, hit, commit = true) {
  const plan = cache.prepare(room);
  assert.equal(plan.hit, hit);
  const payload = { version:1, text:'地毯 "blocks":𝔄\n', blocks:plan.snapshot,
    profiles:{ a:{ inventory:{ arrow:7 }, optional:undefined } }, extra:room.extra };
  const encoded = plan.encode(payload);
  const reference = Buffer.from(JSON.stringify({ ...payload, blocks:snapshotBlocks(room.blockChanges) }));
  assert.ok(reference.equals(encoded));
  if (commit) plan.commit();
}
test('bytes match a full snapshot for empty, Unicode, metadata, overwrite, rollback, clear and whole-map replacement', () => {
  const cache = createBlockCache();
  const blocks = new RoomBlocks(), room = { blockChanges:blocks };
  check(cache, room, false);
  check(cache, room, true);
  const sign = { x:1, y:8, z:2, blockId:SIGN_BLOCK_ID, signId:'s', text:'中文 "引号"\n🧪' };
  const fist = { ...sign, blockId:FIST_BLOCK_ID, fist:{ ownerKey:'A' } };
  for (const edit of [sign, { ...sign, text:'新内容' }, fist, { ...fist, fist:{ ownerKey:'B' } },
    { x:1, y:8, z:2, blockId:5, doorBase:7 }]) {
    blocks.set('1', edit);
    check(cache, room, false);
    room.extra = { receipt:blocks.revision };
    check(cache, room, true);
  }
  room.blockChanges = new RoomBlocks(blocks);
  room.blockChanges.set('1',sign);
  check(cache, room, false, false);
  cache.discard(room);
  room.blockChanges = blocks;
  check(cache, room, false);
  blocks.delete('1');
  check(cache, room, false);
  blocks.set('2',sign);
  check(cache, room, false);
  blocks.clear();
  check(cache, room, false);
  check(cache, room, true);
});

test('bounded cache rejects untracked maps, isolates rooms, evicts and supports opt-out', () => {
  const cache = createBlockCache(3);
  const a = { blockChanges:new RoomBlocks() }, b = { blockChanges:new RoomBlocks() };
  check(cache,a,false);
  check(cache,b,false);
  check(cache,a,false);
  check(cache,a,true);
  assert.equal(cache.bytes,2);
  a.blockChanges.set('cell',{x:1,y:8,z:2,blockId:3});
  check(cache,a,false);
  check(cache,a,false);
  assert.equal(cache.bytes,0);
  for (const [store, room] of [[createBlockCache(0), b],[createBlockCache(),{ blockChanges:new Map() }]]) {
    check(store,room,false);
    check(store,room,false);
    assert.equal(store.bytes,0);
  }
});
