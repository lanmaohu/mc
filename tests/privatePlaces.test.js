import assert from 'node:assert/strict';
import test from 'node:test';
import { targetGuide } from '../scripts/rallyView.js';
import {
  changePlace,
  placeGuide,
  readPlaces,
} from '../scripts/privatePlaces.js';

const family = '👨‍👩‍👧‍👦';

test('readPlaces validates, sanitizes, deduplicates, and limits saved records', () => {
  const raw = [
    { id: 'home', x: 1, y: 2, z: 3, name: '  Cafe\u0301  ', extra: 'drop me' },
    { id: 'same-name', x: 9, y: 9, z: 9, name: 'Caf\u00e9' },
    { id: 'home', x: 8, y: 8, z: 8, name: 'Another' },
    { id: 'control', x: 4, y: 5, z: 6, name: '\tHome' },
    { id: 'invisible', x: 4, y: 5, z: 6, name: '\u200B' },
    { id: 'case-matters', x: 4, y: 5, z: 6, name: 'café' },
    { id: 'family', x: 4, y: 5, z: 6, name: family.repeat(12) },
    { id: 'too-many', x: 4, y: 5, z: 6, name: family.repeat(13) },
    { id: 'bad-position', x: Infinity, y: 5, z: 6, name: 'Nowhere' },
    { id: 'four', x: -1, y: 0, z: 2, name: 'Four' },
    { id: 'five', x: 7, y: 8, z: 9, name: 'Five' },
    { id: 'six', x: 10, y: 11, z: 12, name: 'Six' },
  ];
  const snapshot = structuredClone(raw);

  assert.deepEqual(readPlaces(raw), [
    { id: 'home', x: 1, y: 2, z: 3, name: 'Café' },
    { id: 'case-matters', x: 4, y: 5, z: 6, name: 'café' },
    { id: 'family', x: 4, y: 5, z: 6, name: family.repeat(12) },
    { id: 'four', x: -1, y: 0, z: 2, name: 'Four' },
    { id: 'five', x: 7, y: 8, z: 9, name: 'Five' },
  ]);
  assert.deepEqual(raw, snapshot);
  assert.deepEqual(readPlaces(null), []);
  assert.deepEqual(readPlaces({}), []);
});

test('changePlace adds normalized unique places and permits shared positions', () => {
  const first = changePlace([], {
    action: 'add',
    id: 'one',
    name: '  Family ' + family,
    position: { x: 1, y: 2, z: 3 },
  });
  assert.deepEqual(first, {
    places: [{ id: 'one', x: 1, y: 2, z: 3, name: `Family ${family}` }],
  });

  const second = changePlace(first.places, {
    action: 'add',
    id: 'two',
    name: 'Second',
    position: { x: 1, y: 2, z: 3 },
  });
  assert.deepEqual(second.places, [
    { id: 'one', x: 1, y: 2, z: 3, name: `Family ${family}` },
    { id: 'two', x: 1, y: 2, z: 3, name: 'Second' },
  ]);
  assert.equal(first.places.length, 1);

  assert.deepEqual(changePlace(first.places, {
    action: 'add',
    id: 'three',
    name: `  Family\u0020${family}  `,
    position: { x: 4, y: 5, z: 6 },
  }), { error: 'place_duplicate' });
  assert.deepEqual(changePlace(first.places, {
    action: 'add',
    id: 'one',
    name: 'Different',
    position: { x: 4, y: 5, z: 6 },
  }), { error: 'place_duplicate' });
});

test('place names reject controls, invisible text, blank values, and invalid grapheme lengths', () => {
  const invalidNames = [
    '\tHome',
    'Home\n',
    '   ',
    '\u200B',
    'A\u200BB',
    '\uFEFFHome',
    'A\u200D',
    family.repeat(13),
  ];

  for (const name of invalidNames) {
    assert.deepEqual(changePlace([], {
      action: 'add',
      id: 'place',
      name,
      position: { x: 0, y: 0, z: 0 },
    }), { error: 'place_name' }, JSON.stringify(name));
  }

  const familyResult = changePlace([], {
    action: 'add',
    id: 'family',
    name: family.repeat(12),
    position: { x: 0, y: 0, z: 0 },
  });
  assert.equal(familyResult.places[0].name, family.repeat(12));
});

test('changePlace reports invalid records and refuses a sixth place without overwriting', () => {
  const places = Array.from({ length: 5 }, (_, index) => ({
    id: `p${index}`,
    x: index,
    y: 0,
    z: 0,
    name: `Place ${index}`,
  }));
  const snapshot = structuredClone(places);

  assert.deepEqual(changePlace(places, {
    action: 'add',
    id: 'six',
    name: 'Six',
    position: { x: 5, y: 5, z: 5 },
  }), { error: 'place_full' });
  for (const operation of [
    null,
    {},
    { action: 'move', id: 'p0', position: { x: 0, y: 0, z: 0 } },
    { action: 'add', id: ' ', name: 'Bad', position: { x: 0, y: 0, z: 0 } },
    { action: 'add', id: 'bad-position', name: 'Bad', position: { x: '0', y: 0, z: 0 } },
  ]) {
    assert.deepEqual(changePlace(places, operation), { error: 'place_invalid' });
  }
  assert.deepEqual(places, snapshot);
});

test('rename and delete keep IDs and positions immutable and reject missing places', () => {
  const places = [
    { id: 'one', x: 1, y: 2, z: 3, name: 'One' },
    { id: 'two', x: 4, y: 5, z: 6, name: 'Two' },
  ];
  const snapshot = structuredClone(places);

  const renamed = changePlace(places, {
    action: 'rename',
    id: 'one',
    name: '  Renamed  ',
    position: { x: 'ignored', y: 0, z: 0 },
  });
  assert.deepEqual(renamed, {
    places: [
      { id: 'one', x: 1, y: 2, z: 3, name: 'Renamed' },
      { id: 'two', x: 4, y: 5, z: 6, name: 'Two' },
    ],
  });
  assert.deepEqual(changePlace(places, {
    action: 'rename',
    id: 'one',
    name: 'One',
  }).places, places);
  assert.deepEqual(changePlace(places, {
    action: 'rename',
    id: 'one',
    name: 'Two',
  }), { error: 'place_duplicate' });
  assert.deepEqual(changePlace(places, {
    action: 'rename',
    id: 'missing',
    name: 'Missing',
  }), { error: 'place_missing' });
  assert.deepEqual(changePlace(places, {
    action: 'rename',
    id: 'one',
    name: '\u200B',
  }), { error: 'place_name' });

  assert.deepEqual(changePlace(places, {
    action: 'delete',
    id: 'one',
  }), {
    places: [{ id: 'two', x: 4, y: 5, z: 6, name: 'Two' }],
  });
  assert.deepEqual(changePlace(places, {
    action: 'delete',
    id: 'missing',
  }), { error: 'place_missing' });
  assert.deepEqual(places, snapshot);
});

test('placeGuide reuses targetGuide and returns null for missing or invalid targets', () => {
  const places = [{ id: 'camp', x: 10, y: 7, z: -5, name: 'Camp' }];
  const position = { x: 0, y: 8, z: 0 };

  assert.deepEqual(
    placeGuide(places, 'camp', position, 0),
    targetGuide(position, 0, { x: 10, y: 7, z: -5 }),
  );
  assert.deepEqual(
    placeGuide(places, 'camp', position, Math.PI / 2),
    targetGuide(position, Math.PI / 2, { x: 10, y: 7, z: -5 }),
  );
  assert.equal(placeGuide(places, 'missing', position, 0), null);
  assert.equal(placeGuide(places, 'camp', { x: NaN, y: 0, z: 0 }, 0), null);
  assert.equal(placeGuide(places, 'camp', position, NaN), null);
  assert.equal(placeGuide([{ ...places[0], name: '\u200B' }], 'camp', position, 0), null);
});
