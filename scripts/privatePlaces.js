import { targetGuide } from './rallyView.js';

const MAX_PLACES = 5;
const MAX_NAME_GRAPHEMES = 12;
const CONTROL_CHARACTER = /[\p{Cc}\p{Cs}\p{Zl}\p{Zp}]/u;
const FORMAT_CHARACTER = /\p{Cf}/u;
const VISIBLE_CHARACTER = /[\p{L}\p{N}\p{P}\p{S}]/u;
const SPACE_GRAPHEME = /^\p{Zs}+$/u;
const PICTOGRAPHIC = /\p{Extended_Pictographic}/u;
const graphemeSegmenter = new Intl.Segmenter('zh', { granularity: 'grapheme' });

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isValidId(id) {
  return typeof id === 'string' && id.trim().length > 0;
}

function isValidPosition(position) {
  return isObject(position) &&
    Number.isFinite(position.x) &&
    Number.isFinite(position.y) &&
    Number.isFinite(position.z);
}

function hasForbiddenFormat(raw) {
  for (const character of raw) {
    if (!FORMAT_CHARACTER.test(character) || character === '\u200D') continue;
    const codePoint = character.codePointAt(0);
    if (codePoint >= 0xE0020 && codePoint <= 0xE007F) continue;
    return true;
  }
  return false;
}

function isVisibleGrapheme(grapheme) {
  if (SPACE_GRAPHEME.test(grapheme)) return true;
  if (!VISIBLE_CHARACTER.test(grapheme)) return false;

  const pieces = grapheme.split('\u200D');
  if (pieces.length > 1 && pieces.some(piece => !PICTOGRAPHIC.test(piece))) return false;

  for (const character of grapheme) {
    if (!FORMAT_CHARACTER.test(character) || character === '\u200D') continue;
    const codePoint = character.codePointAt(0);
    if ((codePoint < 0xE0020 || codePoint > 0xE007F) || !PICTOGRAPHIC.test(grapheme)) {
      return false;
    }
  }
  return true;
}

function normalizePlaceName(raw) {
  if (typeof raw !== 'string' || raw.length > 512 || CONTROL_CHARACTER.test(raw) || hasForbiddenFormat(raw)) return null;

  const name = raw.trim().normalize('NFC');
  if (!name) return null;

  const graphemes = Array.from(graphemeSegmenter.segment(name), part => part.segment);
  if (graphemes.length < 1 || graphemes.length > MAX_NAME_GRAPHEMES) return null;
  if (graphemes.some(grapheme => !isVisibleGrapheme(grapheme))) return null;
  return name;
}

function readPlace(raw) {
  if (!isObject(raw) || !isValidId(raw.id) || !isValidPosition(raw)) return null;
  const name = normalizePlaceName(raw.name);
  if (name === null) return null;

  return {
    id: raw.id,
    x: raw.x,
    y: raw.y,
    z: raw.z,
    name,
  };
}

export function readPlaces(raw) {
  if (!Array.isArray(raw)) return [];

  const places = [];
  const ids = new Set();
  const names = new Set();

  for (const candidate of raw) {
    const place = readPlace(candidate);
    if (place === null || ids.has(place.id) || names.has(place.name)) continue;

    ids.add(place.id);
    names.add(place.name);
    places.push(place);
    if (places.length === MAX_PLACES) break;
  }
  return places;
}

export function changePlace(raw, operation) {
  if (!isObject(operation) || !['add', 'rename', 'delete'].includes(operation.action)) {
    return { error: 'place_invalid' };
  }
  if (!isValidId(operation.id)) return { error: 'place_invalid' };

  const places = readPlaces(raw);
  const index = places.findIndex(place => place.id === operation.id);

  if (operation.action === 'delete') {
    if (index === -1) return { error: 'place_missing' };
    return { places: places.filter((_, placeIndex) => placeIndex !== index) };
  }

  const name = normalizePlaceName(operation.name);
  if (name === null) return { error: 'place_name' };

  if (operation.action === 'rename') {
    if (index === -1) return { error: 'place_missing' };
    if (places.some((place, placeIndex) => placeIndex !== index && place.name === name)) {
      return { error: 'place_duplicate' };
    }

    return {
      places: places.map((place, placeIndex) => (
        placeIndex === index ? { ...place, name } : place
      )),
    };
  }

  if (!isValidPosition(operation.position)) return { error: 'place_invalid' };
  if (index !== -1 || places.some(place => place.name === name)) {
    return { error: 'place_duplicate' };
  }
  if (places.length >= MAX_PLACES) return { error: 'place_full' };

  return {
    places: [
      ...places,
      {
        id: operation.id,
        x: operation.position.x,
        y: operation.position.y,
        z: operation.position.z,
        name,
      },
    ],
  };
}

export function placeGuide(places, id, position, yaw) {
  const place = readPlaces(places).find(candidate => candidate.id === id);
  if (!place) return null;
  return targetGuide(position, yaw, place);
}
