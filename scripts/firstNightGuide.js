import { WEAPON_TIERS } from './weaponTiers.js';

const SAVE_PREFIX = 'mc-first-night:';
const NIGHT_TEXT = '先找掩体，天亮再继续';
const REMOTE_STATUSES = new Set(['active', 'skipped', 'completed']);
const FIRST_TIER_COST = WEAPON_TIERS[1].cost;

const WEAPON_NOTICE = '材料够了，可在制作台升级一阶武器';
const FIST_NOTICE = '材料够了，可在制作台制作拳头方块';

function readRecord(storage, key) {
  let raw;
  let saved;
  try {
    raw = storage?.getItem(key) ?? null;
    saved = JSON.parse(raw ?? 'null');
  } catch {
    saved = null;
  }

  const stored = saved !== null && typeof saved === 'object' && !Array.isArray(saved);
  let status = stored && REMOTE_STATUSES.has(saved.status) ? saved.status : null;
  let guideRecorded = status !== null;

  // Builds before guide states were split stored "finished" for both skipping
  // and closing the old guide, and "step 3" after the player placed a door.
  if (stored && status === null) {
    if (saved.finished === true) {
      status = saved.step === 3 ? 'completed' : 'skipped';
      guideRecorded = true;
    } else if (saved.step === 3) {
      status = 'completed';
      guideRecorded = true;
    } else if (saved.step === 1 || saved.step === 2) {
      status = 'active';
      guideRecorded = true;
    }
  }

  return {
    status,
    guideRecorded,
    weaponHintSeen: stored && saved.weaponHintSeen === true,
    fistHintSeen: stored && saved.fistHintSeen === true
  };
}

function makeGuide(inventory, isNight) {
  if (isNight) return { step: 0, text: NIGHT_TEXT };
  if (Number(inventory.door) > 0) return { step: 3, text: '直接放置木门' };

  const rawLogs = Number(inventory.tree);
  const logs = Number.isFinite(rawLogs) ? Math.max(0, rawLogs) : 0;
  if (logs >= 3) return { step: 2, text: '制作木门' };
  return { step: 1, text: `采集原木 ${logs}/3` };
}

export class FirstNightGuide {
  #storage;
  #records = new Map();
  #key;
  #record;
  #materials;
  #remoteMode = false;
  #remoteStatus = null;

  constructor({ storage } = {}) {
    this.#storage = storage;
  }

  update({ ready, worldKey, profileKey, dayCount, isNight, inventory, weaponTier, status, existingProfile } = {}) {
    if (!ready || !worldKey || !profileKey || !inventory || !Number.isInteger(dayCount) || dayCount < 1) {
      this.#materials = null;
      return { guide: null, notices: [] };
    }

    const key = SAVE_PREFIX + JSON.stringify([worldKey, profileKey]);
    if (key !== this.#key) {
      this.#key = key;
      this.#record = this.#records.get(key) ?? readRecord(this.#storage, key);
      this.#records.set(key, this.#record);
      this.#materials = null;
    }

    this.#remoteMode = REMOTE_STATUSES.has(status);
    this.#remoteStatus = this.#remoteMode ? status : null;
    const record = this.#record;
    let dirty = false;

    if (!this.#remoteMode && !record.guideRecorded) {
      // A returning player without a guide record opted out in older builds.
      // A brand-new profile starts active and writes this state only once.
      record.status = existingProfile === true ? 'skipped' : 'active';
      record.guideRecorded = true;
      dirty = true;
    }

    const previousMaterials = this.#materials;
    this.#materials = {
      weapon: inventory.coal >= FIRST_TIER_COST && inventory.iron >= FIRST_TIER_COST,
      fist: inventory.stone >= 4 && inventory.tree >= 2
    };

    const notices = [];
    if (previousMaterials && !previousMaterials.weapon && this.#materials.weapon &&
        !record.weaponHintSeen && (weaponTier ?? 0) < 1) {
      notices.push(WEAPON_NOTICE);
      record.weaponHintSeen = true;
      dirty = true;
    }
    if (previousMaterials && !previousMaterials.fist && this.#materials.fist && !record.fistHintSeen) {
      notices.push(FIST_NOTICE);
      record.fistHintSeen = true;
      dirty = true;
    }
    if (dirty) this.#save();

    const guideStatus = this.#remoteMode ? this.#remoteStatus : record.status;
    return {
      guide: guideStatus === 'active' ? makeGuide(inventory, isNight) : null,
      notices
    };
  }

  skip() {
    if (!this.#canChangeStandaloneGuide() || this.#record.status !== 'active') return false;
    this.#record.status = 'skipped';
    this.#save();
    return true;
  }

  replay() {
    if (!this.#canChangeStandaloneGuide() || this.#record.status === 'active') return false;
    this.#record.status = 'active';
    this.#record.guideRecorded = true;
    this.#save();
    return true;
  }

  recordDoorPlaced() {
    if (!this.#canChangeStandaloneGuide() || this.#record.status !== 'active') return false;
    this.#record.status = 'completed';
    this.#save();
    return true;
  }

  #canChangeStandaloneGuide() {
    return !this.#remoteMode && this.#materials != null && this.#record !== undefined;
  }

  #save() {
    const saved = {};
    if (this.#record.guideRecorded) saved.status = this.#record.status;
    if (this.#record.weaponHintSeen) saved.weaponHintSeen = true;
    if (this.#record.fistHintSeen) saved.fistHintSeen = true;
    try {
      this.#storage?.setItem(this.#key, JSON.stringify(saved));
    } catch {
      // Keep the current guide usable even if this browser blocks persistence.
    }
  }
}
