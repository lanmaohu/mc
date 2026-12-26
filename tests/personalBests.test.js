import test from 'node:test';
import assert from 'node:assert/strict';
import { compareRide, readBests } from '../scripts/snow/personalBests.js';

const ride = (overrides = {}) => ({
  finished: true,
  time: 12.345,
  speed: 42.6,
  gates: 0,
  jumps: 0,
  pads: 0,
  ...overrides
});

const zeros = () => ({ cs: 0, speed: 0, gates: 0, jumps: 0, pads: 0 });

test('readBests keeps only valid own records for supported groups', () => {
  const inherited = { bunny: { cs: 100, speed: 10, gates: 0, jumps: 0, pads: 0 } };
  const raw = Object.assign(Object.create(inherited), {
    slalom: { cs: 200, speed: 30, gates: 6, jumps: 0, pads: 0, extra: true },
    jump: { cs: 300, speed: 40, gates: 0, jumps: 3, pads: 0 },
    solo: { cs: 400, speed: 20, gates: 0, jumps: 0, pads: 2 },
    duo: { cs: 500, speed: 20, gates: 0, jumps: 0, pads: 1 },
    slide: { cs: 100, speed: 20, gates: 0, jumps: 0, pads: 0 }
  });

  assert.deepEqual(readBests(raw), {
    slalom: { cs: 200, speed: 30, gates: 6, jumps: 0, pads: 0 },
    jump: { cs: 300, speed: 40, gates: 0, jumps: 3, pads: 0 },
    solo: { cs: 400, speed: 20, gates: 0, jumps: 0, pads: 2 },
    duo: { cs: 500, speed: 20, gates: 0, jumps: 0, pads: 1 }
  });
});

test('readBests drops malformed records without throwing', () => {
  assert.deepEqual(readBests(null), {});
  assert.deepEqual(readBests([]), {});
  assert.deepEqual(readBests({
    bunny: { cs: 0, speed: 0, gates: 0, jumps: 0, pads: 0 },
    slalom: { cs: 100, speed: 20, gates: 1, jumps: 4, pads: 0 },
    jump: { cs: 100.5, speed: 20, gates: 0, jumps: 1, pads: 0 },
    solo: { cs: 100, speed: 20, gates: 0, jumps: 0, pads: 4 },
    duo: { cs: 100, speed: 201, gates: 0, jumps: 0, pads: 1 }
  }), {});
});

test('compareRide records a first finish using quantized values and zero unused counts', () => {
  const result = compareRide(null, 'bunny', ride({ gates: 1, jumps: 1, pads: 3 }));
  assert.deepEqual(result, {
    bests: {
      bunny: { cs: 1235, speed: 43, gates: 1, jumps: 1, pads: 0 }
    },
    first: true,
    current: { cs: 1235, speed: 43, gates: 1, jumps: 1, pads: 0 },
    delta: zeros()
  });
});

test('compareRide ignores equal results and never reports a negative improvement', () => {
  const previous = {
    bunny: { cs: 1200, speed: 40, gates: 0, jumps: 0, pads: 0 }
  };
  const equal = compareRide(previous, 'bunny', ride({ time: 12.004, speed: 40.4 }));
  assert.equal(equal.first, false);
  assert.deepEqual(equal.delta, zeros());
  assert.deepEqual(equal.bests.bunny, previous.bunny);

  const worse = compareRide(equal.bests, 'bunny', ride({ time: 13, speed: 39 }));
  assert.deepEqual(worse.delta, zeros());
  assert.deepEqual(worse.bests.bunny, previous.bunny);
  assert.deepEqual(previous.bunny, { cs: 1200, speed: 40, gates: 0, jumps: 0, pads: 0 });
});

test('compareRide independently keeps the best time, speed, and mode counter', () => {
  const previous = {
    slalom: { cs: 1500, speed: 50, gates: 4, jumps: 0, pads: 0 }
  };
  const result = compareRide(previous, 'slalom', ride({
    time: 14.126, speed: 48.4, gates: 6, jumps: 2, pads: 2
  }));
  assert.deepEqual(result.current, {
    cs: 1413, speed: 48, gates: 6, jumps: 2, pads: 0
  });
  assert.deepEqual(result.bests.slalom, {
    cs: 1413, speed: 50, gates: 6, jumps: 2, pads: 0
  });
  assert.deepEqual(result.delta, {
    cs: 87, speed: 0, gates: 2, jumps: 2, pads: 0
  });
});

test('compareRide separates every supported mode and preserves valid records', () => {
  const initial = {
    bunny: { cs: 1100, speed: 41, gates: 0, jumps: 0, pads: 0 },
    slalom: { cs: 1400, speed: 48, gates: 5, jumps: 0, pads: 0 },
    jump: { cs: 1700, speed: 52, gates: 0, jumps: 3, pads: 0 },
    solo: { cs: 1900, speed: 44, gates: 0, jumps: 0, pads: 2 },
    duo: { cs: 2000, speed: 46, gates: 0, jumps: 0, pads: 3 }
  };
  const jump = compareRide(initial, 'jump', ride({
    time: 16.2, speed: 51.8, gates: 0, jumps: 2, pads: 2
  }));
  assert.deepEqual(jump.bests, {
    ...initial,
    jump: { cs: 1620, speed: 52, gates: 0, jumps: 3, pads: 0 }
  });
  assert.deepEqual(jump.delta, { cs: 80, speed: 0, gates: 0, jumps: 0, pads: 0 });

  const duo = compareRide(jump.bests, 'duo', ride({
    time: 21, speed: 46, gates: 2, jumps: 3, pads: 2
  }));
  assert.deepEqual(duo.bests.duo, {
    cs: 2000, speed: 46, gates: 0, jumps: 0, pads: 3
  });
  assert.deepEqual(duo.delta, zeros());
});

test('compareRide rejects unfinished, invalid, and unsupported rides', () => {
  assert.equal(compareRide(null, 'bunny', ride({ finished: false })), null);
  assert.equal(compareRide(null, 'bunny', ride({ time: 0 })), null);
  assert.equal(compareRide(null, 'bunny', ride({ time: 0.001 })), null);
  assert.equal(compareRide(null, 'bunny', ride({ time: 3600.01 })), null);
  assert.equal(compareRide(null, 'bunny', ride({ speed: -1 })), null);
  assert.equal(compareRide(null, 'bunny', ride({ speed: 200.01 })), null);
  assert.equal(compareRide(null, 'slalom', ride({ gates: undefined })), null);
  assert.equal(compareRide(null, 'slalom', ride({ gates: 1.5 })), null);
  assert.equal(compareRide(null, 'solo', ride({ pads: 4 })), null);
  assert.equal(compareRide(null, 'slide', ride()), null);
  assert.equal(compareRide(null, 'toString', ride()), null);
});

test('compareRide accepts inclusive bounds and returns fresh records', () => {
  const result = compareRide(null, 'solo', ride({
    time: 3600, speed: 200, pads: 3
  }));
  assert.deepEqual(result.current, {
    cs: 360000, speed: 200, gates: 0, jumps: 0, pads: 3
  });
  assert.notEqual(result.current, result.bests.solo);

  const raw = {
    duo: { cs: 360000, speed: 0, gates: 0, jumps: 0, pads: 0 }
  };
  const updated = compareRide(raw, 'duo', ride({ time: 1, speed: 0, pads: 0 }));
  assert.notEqual(updated.bests, raw);
  assert.notEqual(updated.bests.duo, raw.duo);
});
