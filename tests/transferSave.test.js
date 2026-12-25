import assert from 'node:assert/strict';
import test from 'node:test';
import { transferSave } from '../scripts/transferSave.js';

test('transfer waits for pending receipts and sends exactly one current snapshot', t => {
  t.mock.timers.enable({apis:['setTimeout']});
  let busy = true, arrows = 2;
  const log = [];
  const move = transferSave({
    send: nonce => {
      if (busy) return false;
      log.push([nonce, arrows]);
      return true;
    },
    lock: () => log.push('lock'),
    unlock: () => log.push('unlock'),
    lost: () => assert.fail('deadline leaked')
  });
  move.start('A');
  move.start('A');
  t.mock.timers.tick(1600);
  assert.deepEqual(log, ['lock']);
  busy = false;
  arrows--;
  t.mock.timers.tick(100);
  move.stop('old');
  move.start('A');
  t.mock.timers.tick(1000);
  move.stop('A');
  t.mock.timers.tick(20000);
  assert.deepEqual(log, ['lock', ['A',1], 'unlock']);
});

test('resume or disconnect cancels polling and stale deadlines cannot close a new session', t => {
  t.mock.timers.enable({apis:['setTimeout']});
  const log = [];
  const move = transferSave({
    send: nonce => { log.push(nonce); return false; },
    lock: () => log.push('lock'),
    unlock: () => log.push('unlock'),
    lost: () => log.push('closed')
  });
  move.start('old');
  move.stop('old');
  t.mock.timers.tick(20000);
  assert.deepEqual(log, ['lock','old','unlock']);
  move.start('new');
  move.stop('old');
  t.mock.timers.tick(15100);
  assert.deepEqual(log.slice(-2), ['unlock','closed']);
  const count = log.length;
  t.mock.timers.tick(5000);
  assert.equal(log.length,count);
});
