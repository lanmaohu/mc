import { WEAPON_TIERS } from './weaponTiers.js';

const SAVE_PREFIX = 'mc-first-night:';
const GUIDE_TEXT = [
  '挖材料，准备 3 个原木',
  '放一道完整的木门',
  '天黑前用墙和门挡住怪物'
];

const WEAPON_NOTICE = '材料够了，可在制作台升级一阶武器';
const FIST_NOTICE = '材料够了，可在制作台制作拳头方块';
const FIRST_TIER_COST = WEAPON_TIERS[1].cost;

function readRecord(storage, key) {
  let saved;
  try {
    saved = JSON.parse(storage?.getItem(key) ?? 'null');
  } catch {
    saved = null;
  }
  return {
    step: saved?.step === 2 || saved?.step === 3 ? saved.step : 1,
    finished: saved?.finished === true,
    weaponHintSeen: saved?.weaponHintSeen === true,
    fistHintSeen: saved?.fistHintSeen === true
  };
}

export class FirstNightGuide {
  #storage;
  #records = new Map();
  #key;
  #record;
  #materials;

  constructor({ storage } = {}) {
    this.#storage = storage;
  }

  update({ ready, worldKey, profileKey, dayCount, isNight, inventory, weaponTier }) {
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

    const record = this.#record;
    const previousMaterials = this.#materials;
    this.#materials = {
      weapon: inventory.coal >= FIRST_TIER_COST && inventory.iron >= FIRST_TIER_COST,
      fist: inventory.stone >= 4 && inventory.tree >= 2
    };

    const notices = [];
    const changes = {};
    if (!record.finished && (dayCount > 1 || isNight)) {
      changes.finished = true;
    } else if (!record.finished && record.step === 1 && (inventory.tree >= 3 || inventory.door > 0)) {
      changes.step = 2;
    }
    if (previousMaterials && !previousMaterials.weapon && this.#materials.weapon &&
        !record.weaponHintSeen && (weaponTier ?? 0) < 1) {
      notices.push(WEAPON_NOTICE);
      changes.weaponHintSeen = true;
    }
    if (previousMaterials && !previousMaterials.fist && this.#materials.fist && !record.fistHintSeen) {
      notices.push(FIST_NOTICE);
      changes.fistHintSeen = true;
    }
    if (Object.keys(changes).length > 0) this.#save(changes);

    const guide = record.finished ? null : { step: record.step, text: GUIDE_TEXT[record.step - 1] };
    return { guide, notices };
  }

  skip() {
    if (!this.#materials || this.#record.finished) return false;
    this.#save({ finished: true });
    return true;
  }

  recordDoorPlaced() {
    if (!this.#materials || this.#record.finished || this.#record.step === 3) return false;
    this.#save({ step: 3 });
    return true;
  }

  #save(changes) {
    Object.assign(this.#record, changes);
    try {
      this.#storage?.setItem(this.#key, JSON.stringify(this.#record));
    } catch {
      // Keep the current guide usable even if this browser blocks persistence.
    }
  }
}
