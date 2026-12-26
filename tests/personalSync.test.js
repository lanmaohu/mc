import assert from 'node:assert/strict';
import test from 'node:test';

import {
  decodePersonal,
  encodePersonal,
} from '../scripts/personalSync.js';

test('encodePersonal sends version 0 on first sync and preserves other fields', () => {
  const personal = { version: 0, best: 12 };
  const state = {
    profile: { name: '甲' },
    personal,
    untouched: 'same',
  };
  const encoded = encodePersonal(state, undefined);

  assert.deepEqual(encoded, {
    profile: { name: '甲' },
    personal,
    untouched: 'same',
    pv: 0,
  });
  assert.notEqual(encoded, state);
  assert.equal(encoded.profile, state.profile);
  assert.equal(encoded.personal, personal);
  assert.equal('pv' in state, false);
});

test('encodePersonal uses -1 and explicit null for an empty record', () => {
  for (const personal of [undefined, null]) {
    const state = { personal, profile: '甲' };
    const encoded = encodePersonal(state, undefined);

    assert.deepEqual(encoded, { personal: null, profile: '甲', pv: -1 });
    assert.equal(state.personal, personal);
  }
});

test('encodePersonal omits personal when a non-full version is unchanged', () => {
  const state = {
    profile: '甲',
    personal: { version: 0, best: 12 },
  };
  const encoded = encodePersonal(state, 0);

  assert.deepEqual(encoded, { profile: '甲', pv: 0 });
  assert.equal('personal' in encoded, false);
  assert.deepEqual(state.personal, { version: 0, best: 12 });

  const emptyState = { profile: '甲', personal: null };
  assert.deepEqual(encodePersonal(emptyState, -1), {
    profile: '甲',
    pv: -1,
  });
});

test('encodePersonal includes personal on a full send with an unchanged version', () => {
  const personal = { version: 0, best: 12 };
  const encoded = encodePersonal(
    { personal, profile: '甲' },
    0,
    true,
  );

  assert.deepEqual(encoded, {
    personal,
    profile: '甲',
    pv: 0,
  });
});

test('encodePersonal includes changed data and a changed empty record', () => {
  assert.deepEqual(
    encodePersonal(
      { personal: { version: 1, best: 14 }, profile: '甲' },
      0,
    ),
    {
      personal: { version: 1, best: 14 },
      profile: '甲',
      pv: 1,
    },
  );
  assert.deepEqual(
    encodePersonal({ personal: null, profile: '甲' }, 1),
    {
      personal: null,
      profile: '甲',
      pv: -1,
    },
  );
});

test('decodePersonal accepts a complete version 0 packet and strips pv', () => {
  const personal = { version: 0, best: 12 };
  const packet = { personal, profile: '甲', pv: 0 };
  const decoded = decodePersonal(packet, undefined);

  assert.deepEqual(decoded, { personal, profile: '甲' });
  assert.equal('pv' in decoded, false);
  assert.equal(decoded.personal, personal);
  assert.deepEqual(packet, { personal, profile: '甲', pv: 0 });
});

test('decodePersonal clears a record only for an explicit null at version -1', () => {
  const packet = { personal: null, profile: '甲', pv: -1 };
  const decoded = decodePersonal(packet, { personal: { version: 0 } });

  assert.deepEqual(decoded, { personal: null, profile: '甲' });
  assert.deepEqual(packet, { personal: null, profile: '甲', pv: -1 });
  assert.equal(
    decodePersonal({ personal: null, pv: 0 }, undefined),
    null,
  );
});

test('decodePersonal reuses personal data for a duplicate omitted packet', () => {
  const previousState = {
    personal: { version: 0, best: 12 },
    profile: '甲',
    pv: 0,
  };
  const duplicate = { profile: '甲', pv: 0 };
  const decoded = decodePersonal(duplicate, previousState);

  assert.deepEqual(decoded, {
    personal: { version: 0, best: 12 },
    profile: '甲',
  });
  assert.equal(decoded.personal, previousState.personal);
  assert.equal('pv' in decoded, false);
  assert.equal('personal' in duplicate, false);
});

test('decodePersonal can reuse data from an already decoded snapshot', () => {
  const previousState = {
    personal: { version: 2, best: 20 },
    profile: '甲',
  };
  const decoded = decodePersonal({ profile: '甲', pv: 2 }, previousState);

  assert.deepEqual(decoded, {
    personal: previousState.personal,
    profile: '甲',
  });
  assert.equal(decoded.personal, previousState.personal);
  assert.equal(
    decodePersonal({ profile: '甲', pv: 1 }, previousState),
    null,
  );
});

test('decodePersonal reuses -1 only when prior empty state exists', () => {
  const duplicate = { profile: '甲', pv: -1 };

  for (const previousState of [
    {},
    { personal: null },
    { personal: null, pv: -1 },
    { pv: -1 },
  ]) {
    assert.deepEqual(decodePersonal(duplicate, previousState), {
      personal: null,
      profile: '甲',
    });
  }

  assert.equal(decodePersonal(duplicate, undefined), null);
  assert.equal(
    decodePersonal(duplicate, {
      personal: { version: 0, best: 12 },
      pv: 0,
    }),
    null,
  );
});

test('decodePersonal requires a full packet after an account switch', () => {
  const oldAccountState = {
    personal: { version: 3, owner: '旧号' },
    profile: '旧号',
    pv: 3,
  };

  // The caller clears previousState when switching accounts.
  assert.equal(decodePersonal({ profile: '新号', pv: 3 }, undefined), null);
  assert.equal(
    decodePersonal({ profile: '新号', pv: 0 }, oldAccountState),
    null,
  );
  assert.equal(
    decodePersonal(
      { personal: { version: 4, owner: '新号' }, profile: '新号', pv: 4 },
      oldAccountState,
    ).personal.version,
    4,
  );
});

test('decodePersonal returns old-format snapshots unchanged', () => {
  const oldState = {
    personal: { version: 0, best: 12 },
    profile: '甲',
  };

  assert.equal(decodePersonal(oldState, undefined), oldState);
  assert.equal('pv' in decodePersonal(oldState, undefined), false);
});

test('new-format packets cannot carry mismatched versions', () => {
  assert.equal(
    decodePersonal(
      { personal: { version: 0, best: 12 }, pv: 1 },
      undefined,
    ),
    null,
  );
  assert.equal(
    decodePersonal({ personal: { version: 0 }, pv: -1 }, undefined),
    null,
  );
  assert.equal(
    decodePersonal(
      { profile: '甲', pv: 1 },
      { personal: { version: 0, best: 12 }, pv: 0 },
    ),
    null,
  );
});

test('encodePersonal and decodePersonal do not mutate their inputs', () => {
  const state = Object.freeze({
    personal: Object.freeze({ version: 0, best: 12 }),
    profile: Object.freeze({ name: '甲' }),
  });
  const previousState = Object.freeze({
    personal: Object.freeze({ version: 0, best: 12 }),
    profile: Object.freeze({ name: '甲' }),
    pv: 0,
  });
  const encoded = encodePersonal(state, 0);
  const decoded = decodePersonal({ profile: state.profile, pv: 0 }, previousState);

  assert.deepEqual(encoded, { profile: state.profile, pv: 0 });
  assert.deepEqual(decoded, {
    personal: previousState.personal,
    profile: previousState.profile,
  });
  assert.equal('personal' in state, true);
  assert.equal('pv' in previousState, true);
});
