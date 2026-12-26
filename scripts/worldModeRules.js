const WORLD_MODES = new Set(['freeplay', 'survival']);
const MANUAL_ACTIONS = new Set(['night', 'day', 'mob', 'animal', 'debug']);

const SHARED_CAPABILITIES = Object.freeze({
  naturalDayNight: true,
  bedSleep: true,
  castle: true,
  spawnerBlocks: true,
  naturalMobs: true,
  naturalAnimals: true
});

const CAPABILITIES = Object.freeze({
  freeplay: Object.freeze({
    manual: true,
    night: true,
    day: true,
    mob: true,
    animal: true,
    debug: true,
    ...SHARED_CAPABILITIES
  }),
  survival: Object.freeze({
    manual: false,
    night: false,
    day: false,
    mob: false,
    animal: false,
    debug: false,
    ...SHARED_CAPABILITIES
  })
});

function requireWorldMode(mode, source) {
  if (typeof mode !== 'string' || !WORLD_MODES.has(mode)) {
    throw new TypeError(`${source} must be "freeplay" or "survival"`);
  }
  return mode;
}

function requireManualAction(action) {
  if (typeof action !== 'string' || !MANUAL_ACTIONS.has(action)) {
    throw new TypeError('manual action must be night, day, mob, animal, or debug');
  }
  return action;
}

/**
 * Parse the server-owned per-room mode environment value.
 *
 * A missing environment value is an empty configuration. Any supplied value
 * must be a JSON object whose values are recognized world modes.
 */
export function parseWorldModes(raw) {
  if (raw === undefined) return new Map();
  if (typeof raw !== 'string') {
    throw new TypeError('world modes configuration must be a JSON string');
  }

  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    throw new SyntaxError('world modes configuration is not valid JSON', { cause: error });
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new TypeError('world modes configuration must be a JSON object');
  }

  const modes = new Map();
  for (const [room, mode] of Object.entries(parsed)) {
    if (room.trim().length === 0) {
      throw new TypeError('world mode room names must not be empty');
    }
    modes.set(room, requireWorldMode(mode, `mode for room "${room}"`));
  }
  return modes;
}

/**
 * Resolve a room mode using server override, stored choice, then legacy/new
 * room defaults, in that order.
 */
export function resolveWorldMode(configuration = {}) {
  if (!configuration || typeof configuration !== 'object' || Array.isArray(configuration)) {
    throw new TypeError('world mode resolution requires an object');
  }

  const { exists, stored, override } = configuration;
  if (override !== undefined) return requireWorldMode(override, 'override');
  if (stored !== undefined) return requireWorldMode(stored, 'stored mode');
  if (exists === undefined) return 'survival';
  if (typeof exists !== 'boolean') {
    throw new TypeError('world existence must be a boolean');
  }

  // Existing saves predate room modes and keep their original free-play rules.
  return exists ? 'freeplay' : 'survival';
}

export function worldCapabilities(mode) {
  return CAPABILITIES[requireWorldMode(mode, 'world mode')];
}

/**
 * Decide whether one of the shared-world manual actions is available.
 *
 * Solo play always keeps manual actions. In a shared room, permission stays
 * closed until the online room mode is confirmed as free play.
 */
export function canManual(
  { mode, solo = false, ready = false } = {},
  action
) {
  requireManualAction(action);
  if (solo === true) return true;
  if (ready !== true) return false;

  return WORLD_MODES.has(mode) && worldCapabilities(mode)[action] === true;
}
