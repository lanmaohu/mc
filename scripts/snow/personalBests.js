const GROUP_COUNTS = {
  bunny: ['gates', 'jumps'],
  slalom: ['gates', 'jumps'],
  jump: ['gates', 'jumps'],
  solo: ['pads'],
  duo: ['pads']
};

const COUNT_LIMITS = { gates: 6, jumps: 3, pads: 3 };
const GROUPS = Object.keys(GROUP_COUNTS);
const hasOwn = (value, key) => Object.prototype.hasOwnProperty.call(value, key);
const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const zeroDelta = () => ({ cs: 0, speed: 0, gates: 0, jumps: 0, pads: 0 });

function validCount(key, value) {
  return Number.isInteger(value) && value >= 0 && value <= COUNT_LIMITS[key];
}

function readRecord(raw, group) {
  if (!isObject(raw) ||
    !hasOwn(raw, 'cs') || !hasOwn(raw, 'speed') ||
    !hasOwn(raw, 'gates') || !hasOwn(raw, 'jumps') || !hasOwn(raw, 'pads')) {
    return null;
  }
  if (!Number.isInteger(raw.cs) || raw.cs <= 0 || raw.cs > 360000 ||
    !Number.isInteger(raw.speed) || raw.speed < 0 || raw.speed > 200 ||
    !validCount('gates', raw.gates) || !validCount('jumps', raw.jumps) ||
    !validCount('pads', raw.pads)) {
    return null;
  }
  for (const key of ['gates', 'jumps', 'pads']) {
    if (raw[key] !== 0 && !GROUP_COUNTS[group].includes(key)) return null;
  }
  return {
    cs: raw.cs,
    speed: raw.speed,
    gates: raw.gates,
    jumps: raw.jumps,
    pads: raw.pads
  };
}

export function readBests(raw) {
  if (!isObject(raw)) return {};
  const bests = {};
  for (const group of GROUPS) {
    if (!hasOwn(raw, group)) continue;
    const record = readRecord(raw[group], group);
    if (record) bests[group] = record;
  }
  return bests;
}

function quantizeRide(group, result) {
  if (!isObject(result) || result.finished !== true ||
    !Number.isFinite(result.time) || result.time <= 0 || result.time > 3600 ||
    !Number.isFinite(result.speed) || result.speed < 0 || result.speed > 200) {
    return null;
  }

  const record = {
    cs: Math.round(result.time * 100),
    speed: Math.round(result.speed),
    gates: 0,
    jumps: 0,
    pads: 0
  };
  if (!Number.isInteger(record.cs) || record.cs <= 0 || record.cs > 360000) return null;

  for (const key of GROUP_COUNTS[group]) {
    if (!validCount(key, result[key])) return null;
    record[key] = result[key];
  }
  return record;
}

export function compareRide(raw, group, result) {
  if (!hasOwn(GROUP_COUNTS, group)) return null;
  const current = quantizeRide(group, result);
  if (!current) return null;

  const bests = readBests(raw);
  const previous = bests[group];
  const delta = zeroDelta();
  if (!previous) {
    bests[group] = { ...current };
    return { bests, first: true, current, delta };
  }

  delta.cs = Math.max(0, previous.cs - current.cs);
  delta.speed = Math.max(0, current.speed - previous.speed);
  delta.gates = Math.max(0, current.gates - previous.gates);
  delta.jumps = Math.max(0, current.jumps - previous.jumps);
  delta.pads = Math.max(0, current.pads - previous.pads);
  bests[group] = {
    cs: Math.min(previous.cs, current.cs),
    speed: Math.max(previous.speed, current.speed),
    gates: Math.max(previous.gates, current.gates),
    jumps: Math.max(previous.jumps, current.jumps),
    pads: Math.max(previous.pads, current.pads)
  };
  return { bests, first: false, current, delta };
}
