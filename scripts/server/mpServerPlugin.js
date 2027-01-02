import { BASE_HEALTH, readMaxHealth } from '../healthRules.js';
import { BEDROCK_Y, BEDROCK_ID } from '../worldBounds.js';
import { roomTeam } from './roomTeam.js';
import { lineAction } from './roomLine.js';
import { rallyRequest, rallySpot } from './roomRally.js';
import { inPark, protectedSnowCell } from '../snow/layout.js';
import { parseWorldModes, resolveWorldMode, worldCapabilities } from '../worldModeRules.js';
import { resetClock, acceptHeartbeat } from './worldClock.js';
import { RoomBlocks, blockCache } from './roomBlocks.js';
import { accountAccess } from './accountAccess.js';
import { privateRoomPath } from './privateAccounts.js';
import { openAccounts } from './legacy.js';
import { armorAppearance } from '../armorAppearance.js';
import { terrainBlocks } from '../voxelTerrain.js';
import { ARMOR_ITEM_KEYS, DIAMOND_ARMOR, normalizeArmor } from '../armorRules.js';
import { createArmorActions, readArmorReceipt } from './armorActions.js';
import { readArrowCraftCount, reconcileArrowCraftMaterials } from '../bowFlight.js';
import { BOW_SLOT } from '../rangedCombatRules.js';
import { createRoomCombat, readCombatReceipt } from './roomCombat.js';
import { createCommunity, readHomes, landAt, reservedForHome } from './community.js';
import { canBuild } from '../landRules.js';
import { createRoomArena, readRoomArena, visibleArenaBlock } from './roomArena.js';
import { openArcade } from './roomArcade.js';
import { createRuleLimits, createWorldRuleSession } from './worldRuleSession.js';
import { readWorldRewardReceipt } from './worldRewardPickup.js';
import { createRoomEncounters } from './worldEncounters.js';
import { isWorkshopMob } from '../worldWorkshop/encounters.js';
import { createWorldWorkshop } from './worldWorkshop.js';
import { createFeiyuAiService } from './feiyuAiModel.js';
import { createFeiyuGatherServer } from './feiyuGatherServer.js';
import { FEIYU_LANDMARK_SITES } from '../feiyuLandmarkLayout.js';
import { validWorkshopId } from './worldRemixModel.js';
import { roomQuests } from './roomQuests.js';
import { createRoomSleds } from './roomSleds.js';
import { preserveLayout } from '../wonders/terrain.js';
import { struckWood } from '../wonders/storm.js';
import { atSpring } from '../wonders/rules.js';
import { naturalBlockId, naturalWonders } from './combatTerrain.js';
import { NOTICE_MAX_LENGTH, readNoticeState } from '../noticeRules.js';
import { createRoomNotice } from './roomNotice.js';
import { ARENA_LEAF_ID, arenaInReach, arenaBlockId, arenaCanAffect, arenaCanEdit, arenaProtects } from '../arenaRules.js';
import { CARPET_BLOCK_ID, carpetHealing, isCarpetSupport, isStandingOnCarpet } from '../carpetRules.js';
import { isSolidBlockId } from '../voxelTerrain.js';
import { createSalvageActions } from './salvageActions.js';
import { appendSalvageLedger, readSalvageLedger, reconcileSalvageInventory } from '../salvageLedger.js';
import crypto from 'node:crypto';
import { reserveNightVanguard } from '../nightPacing.js';
import fs from 'node:fs';
import path from 'node:path';
import { installFeiyuLandmarks } from './feiyuLandmarkInstall.js';
import { createRoomLargeCastle, readLargeCastle, visibleLargeCastleBlock } from './largeCastleRoom.js';
import { LARGE_CASTLE_KING_ID, LARGE_CASTLE_KING_TYPE, LARGE_CASTLE_SPAWNER_ID } from '../largeCastleLayout.js';
import { LARGE_CASTLE_SPAWN_LIMIT } from '../largeCastleSpawn.js';
import { createBedActions } from './bedActions.js';
import { isBedBlock } from '../bedBlocks.js';
import { readBedState } from '../bedState.js';
import { createDoorActions, readDoorBase, readDoorDrops, readDoorReceipt } from './doorActions.js';
import { readDoorCollected } from '../doorRules.js';
import { writeRoomSaveAtomic } from './roomSaveFile.js';
import { createRoomPollution } from './pollutionActions.js';
import { createMonsterBlockActions, visibleMonsterBlock } from './monsterBlockActions.js';
import { MONSTER_BLOCK_ID } from '../monsterBlockItems.js';
import { isMonsterBlockRequestId, readMonsterBlockLedger, monsterBlockLedgerDelta } from '../monsterBlockTransactions.js';
import { pollutionLedgerDelta, readPollutionLedger, readPollutionState, isPollutionRequestId } from '../pollutionState.js';
import { ANIMAL_RULES } from '../animalDefinitions.js';
import { AssistLedger } from '../assistScore.js';
import { MOB_TYPES } from '../mobs/mobRegistry.js';
import { buildCastleLayout, CASTLE_GUARD_TYPES, isCastleSite } from '../castleBuilder.js';
import { BLOCK_EDIT_BATCH_SIZE, blockEditKey, isBlockBatchId, isBlockEdit } from '../multiplayer/blockEdits.js';
import { WeatherSchedule, pickLightningSpot } from '../weatherSchedule.js';
import { FIST_RANGE, isFistOwner } from '../fistRules.js';
import { POTION_KEYS, readPotionEffects, directAttackDamage, hasAttackPotion } from '../potions.js';
import { THROW_KEYS } from '../throwPotions.js';
import { SIGN_BLOCK_ID, FIST_BLOCK_ID, THUNDERWOOD_ID, INVENTORY_KEYS, normalizeHotbar, HOTBAR_KEYS } from '../inventoryModel.js';
import {
  igniteTntState, isTntCoordinate, prepareTntDetonation, readTntCollected,
  readTntState, readTntDamage, reconcileTntCollected, TNT_BLOCK_ID, TNT_DROP_LIFETIME_MS, TNT_DROP_REACH
} from '../tntState.js';
import { BOW_TIERS, readBowTier, readWeaponTier, WEAPON_TIERS } from '../weaponTiers.js';
import {
  expireFeiyuMode,
  FEIYU_GUARD_RANGE,
  FEIYU_REACH,
  harmFeiyu,
  purchaseFeiyuMode,
  readFeiyuCompanion,
  readFeiyuPosition,
  summonFeiyu
} from '../feiyuState.js';
import {
  claimWildlifeDrop,
  createWildlifeState,
  killWildlifeAnimal,
  moveWildlife,
  pruneWildlifeDrops,
  readWildlifeHealing,
  refillWildlife,
  spawnWildlifeNow
} from '../wildlifeState.js';
import {
  addCastleRewards,
  claimCastleKey,
  createCastleState,
  getCastleGuardSlot,
  markCastleGenerated,
  markCastleGuardsSpawned,
  markCastleKingDead,
  reconcileCastleInventory,
  recoverCastleKey,
  releaseCastleKey,
  setCastleGuardHealth,
  tryOpenCastleChest
} from '../castleState.js';

const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const PLAYER_HEIGHT = 1.75;
const WEATHER_TICK_MS = 100;
const WEATHER_MAX_STEP_MS = 250;
const WEATHER_PLAYER_TIMEOUT_MS = 2000;
const BLOCK_SAVE_DELAY_MS = 350;
const PLACEMENT_REQUEST_TIMEOUT_MS = 3000;
const FEIYU_RETRY_DELAY_MS = 1000;
const PURCHASE_RECEIPT_LIMIT = 64;
const RECENT_MOB_EVENT_LIMIT = 4096;
const FALLBACK_COLORS = [0x10b981, 0xf59e0b, 0x8b5cf6, 0x06b6d4];
const visibleBed = (block, player) => isBedBlock(block.blockId) && !player?.bedsSupported
  ? { ...block, blockId: 3 } : block;

const NEW_INVENTORY_KEYS = ['grass', 'leaves', 'snow', 'fist', 'pollution', 'monsterBlock', 'bed', 'carpet', 'sign', 'cactus',
  'peachLeaves', 'glowstone', 'thunderwood', ...THROW_KEYS, ...POTION_KEYS];

function pickColorForName(name, fallbackIndex = 0) {
  const upper = String(name ?? '').trim().toUpperCase();
  if (upper === 'HB') return 0x2563eb;
  if (upper === 'HYF') return 0xe11d48;
  return FALLBACK_COLORS[fallbackIndex % FALLBACK_COLORS.length];
}

function normalizeProfileKey(name) {
  return String(name ?? '').trim().toUpperCase().slice(0, 16) || 'PLAYER';
}

function validRoomKey(key) {
  return typeof key === 'string' && /^[a-zA-Z0-9_-]{1,48}$/.test(key);
}

function roomStorage(saveDir, key) {
  if (!validRoomKey(key)) throw new Error('房间名无效');
  const file = privateRoomPath(saveDir, key);
  return { file: file ?? path.join(saveDir, `room_${key}.json`), privateWorld: !!file };
}

// A registered world is created by the identity layer. Never replace a missing,
// externally changed or malformed file with the in-memory defaults.
function worldFileStamp(file) {
  const stat = fs.lstatSync(file);
  if (!stat.isFile()) throw new Error('世界存档不可用');
  return [stat.dev,stat.ino,stat.size,stat.mtimeMs].join(':');
}

function checkWorldFile(room) {
  if (room && (room.privateWorld || room.guardOriginal)) {
    const current = room.fileStamp === null && !fs.existsSync(room.file) ? null : worldFileStamp(room.file);
    if (current !== room.fileStamp) throw new Error('世界存档已变更，暂停读写');
  }
  return room;
}

function readRoomFile({file, privateWorld}) {
  const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
  const record = v => v && typeof v === 'object' && !Array.isArray(v);
  if (!record(raw)) throw new Error('房间存档格式错误');
  if (privateWorld && (raw.worldMode !== 'survival' ||
      (raw.version !== undefined && raw.version !== 1) ||
      (raw.blocks !== undefined && !Array.isArray(raw.blocks)) ||
      ['profiles','profileSaveSessions','blockEditSequences'].some(k => raw[k] !== undefined && !record(raw[k])) ||
      Object.entries(raw.profiles ?? {}).some(([key,p]) => !record(p) || !key || key.length > 16 ||
        (p.name !== undefined && normalizeProfileKey(p.name) !== normalizeProfileKey(key)) ||
        (p.inventory !== undefined && !record(p.inventory))))) {
    throw new Error('私人世界存档格式错误');
  }
  return raw;
}

function saveSessionTokenHash(token) {
  if (typeof token !== 'string' || !token || token.length > 64) return null;
  return crypto.createHash('sha256').update(token).digest('hex');
}

function isRequestId(value) {
  return typeof value === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(value);
}

function isMobId(value) {
  return typeof value === 'string' && /^[a-zA-Z0-9_-]{1,80}$/.test(value);
}

function isScoredMobId(value) {
  return isMobId(value) || (Number.isSafeInteger(value) && value >= 0);
}

function rememberEvent(set, id) {
  if (set.has(id)) return false;
  set.add(id);
  if (set.size > RECENT_MOB_EVENT_LIMIT) set.delete(set.values().next().value);
  return true;
}

function appendReceipt(receipts, requestId) {
  return [...(receipts ?? []), requestId].slice(-PURCHASE_RECEIPT_LIMIT);
}

function isValidPlacement(candidate, request, minDistance, maxDistance) {
  if (!readFeiyuPosition(candidate)) return false;
  const { position, yaw, height } = request;
  const dx = candidate.x - position.x;
  const dz = candidate.z - position.z;
  const forward = dx * Math.sin(yaw) + dz * Math.cos(yaw);
  const lateral = dx * Math.cos(yaw) - dz * Math.sin(yaw);
  return candidate.y === Math.floor(position.y - height) + 0.5 &&
    candidate.y >= 0.5 && candidate.y < 32 &&
    forward >= minDistance - 0.01 && forward <= maxDistance + 0.01 && Math.abs(lateral) <= 0.01;
}

function sanitizeProfileData(raw, fallbackName = '') {
  const cleanName =
    String(raw?.name || fallbackName || '').trim().slice(0, 16) || '玩家';
  const inventory = {};
  const rawInv = raw?.inventory && typeof raw.inventory === 'object' ? raw.inventory : {};
  for (const key of INVENTORY_KEYS) {
    const val = Number(rawInv[key]);
    inventory[key] = Number.isFinite(val) && val >= 0 ? Math.floor(val) : 0;
  }

  const maxHealth = readMaxHealth(raw?.maxHealth);
  const rawHp = Number(raw?.health);
  const health = Number.isFinite(rawHp) && rawHp > 0 ? Math.max(1, Math.min(maxHealth, Math.round(rawHp))) : maxHealth;
  const rawSlot = Number(raw?.activeSlot);
  const activeSlot = Number.isInteger(rawSlot) && rawSlot >= 0 && rawSlot <= BOW_SLOT ? rawSlot : 0;

  let position = null;
  if (raw?.position && typeof raw.position === 'object') {
    const px = Number(raw.position.x);
    const py = Number(raw.position.y);
    const pz = Number(raw.position.z);
    if (
      Number.isFinite(px) &&
      Number.isFinite(py) &&
      Number.isFinite(pz) &&
      py > BEDROCK_Y &&
      py <= 128
    ) {
      position = {
        x: Number(px.toFixed(2)),
        y: Number(py.toFixed(2)),
        z: Number(pz.toFixed(2))
      };
    }
  }

  const rawUpdated = Number(raw?.updatedAt);
  const updatedAt = Number.isFinite(rawUpdated) && rawUpdated > 0 ? rawUpdated : Date.now();
  const weaponTier = readWeaponTier(raw);

  return {
    name: cleanName,
    inventory,
    arrowCraftCount: readArrowCraftCount(raw?.arrowCraftCount),
    salvageLedger: readSalvageLedger(raw?.salvageLedger),
    armor: normalizeArmor(raw?.armor),
    tntCollected: readTntCollected(raw?.tntCollected),
    wildlifeHealing: readWildlifeHealing(raw?.wildlifeHealing),
    doorCollected: readDoorCollected(raw?.doorCollected),
    pollutionLedger: readPollutionLedger(raw?.pollutionLedger),
    monsterBlockLedger: readMonsterBlockLedger(raw?.monsterBlockLedger),
    castleRewardId: typeof raw?.castleRewardId === 'string' && raw.castleRewardId.length <= 64 ? raw.castleRewardId : null,
    offlineCastleRewardId: typeof raw?.offlineCastleRewardId === 'string' &&
      raw.offlineCastleRewardId.length <= 64 ? raw.offlineCastleRewardId : null,
    weaponTier,
    bowTier: readBowTier(raw),
    potionEffects: readPotionEffects(raw?.potionEffects),
    isWeaponAwakened: weaponTier > 0,
    hotbar: normalizeHotbar(raw?.hotbar),
    health, maxHealth,
    pvpDeath: typeof raw?.pvpDeath === 'string' ? raw.pvpDeath.slice(0, 16) : null,
    activeSlot,
    position,
    updatedAt
  };
}

function reconcileSavedCastleInventory(room, profileKey, progress, payload) {
  const previous = room.profiles.get(profileKey);
  return reconcileCastleInventory(progress, {
    ...previous,
    inventory: { ...previous?.inventory, castleKey: room.castle.keyHolder === profileKey ? 1 : 0 }
  }, { legacy: !Object.hasOwn(payload, 'castleRewardId') });
}

function loadRoomFromDisk(storage, override) {
  let worldMode;
  const blockChanges = new RoomBlocks();
  const blockEditSequences = new Map();
  const profileSaveSessions = new Map();
  const guides = new Map();
  const profiles = new Map();
  const originals = new Map();
  const personalScores = new Map();
  const feiyuCompanions = new Map();
  const feiyuPurchaseReceipts = new Map();
  const scoredMobIds = new Set();
  let dayNight = { timeOfDay: 0.0, dayCount: 1 };
  let sharedScore = { kills: 0, score: 0 };
  let wildlife = createWildlifeState();
  let castle = createCastleState();
  let quests;
  let largeCastle = null;
  let arena = null;
  let homes = readHomes();
  let notice = readNoticeState();
  let tnt = readTntState();
  let beds = readBedState();
  let doorDrops = [];
  let pollution = readPollutionState();
  let savedAt = null;
  let feiyuLandmarksVersion;
  let castleGuardDirty = false;

  try {
    if (!storage.privateWorld && !fs.existsSync(storage.file)) {
      return {
        worldMode: resolveWorldMode({ exists: false, override }),
        blockChanges, blockEditSequences, profileSaveSessions, guides, profiles, originals, dayNight, sharedScore, wildlife, castle,
        personalScores, feiyuCompanions, feiyuPurchaseReceipts, scoredMobIds, savedAt, tnt, doorDrops, pollution, largeCastle, beds, arena, notice, homes, quests
      };
    }
    const raw = readRoomFile(storage);
    worldMode = storage.privateWorld ? 'survival' : resolveWorldMode({ exists: true, stored: raw.worldMode, override });
    if (typeof raw?.feiyuLandmarksVersion === 'string') feiyuLandmarksVersion = raw.feiyuLandmarksVersion;
    wildlife = createWildlifeState(raw?.wildlife);
    castle = createCastleState(raw?.castle);
    quests = raw.quests;
    largeCastle = readLargeCastle(raw?.largeCastle);
    arena = readRoomArena(raw?.arena);
    homes = readHomes(raw?.homes);
    notice = readNoticeState(raw?.notice);
    castleGuardDirty = castle.generated && !Array.isArray(raw?.castle?.guardHealth);
    tnt = readTntState(raw?.tnt);
    beds = readBedState(raw?.beds, { restore: true });
    doorDrops = readDoorDrops(raw?.doorDrops);
    pollution = readPollutionState(raw?.pollution);
    for (const [writerId, sequence] of Object.entries(raw?.blockEditSequences ?? {})) {
      if (isBlockBatchId({ writerId, sequence })) blockEditSequences.set(writerId, sequence);
      else if (storage.privateWorld) throw new Error('方块批次存档损坏');
    }
    if (raw?.guides?.version === 1) {
      for (const [owner, status] of Object.entries(raw.guides.entries ?? {})) {
        if (['active', 'skipped', 'completed'].includes(status)) guides.set(owner, status);
      }
    }
    for (const [profileKey, session] of Object.entries(raw?.profileSaveSessions ?? {})) {
      if (profileKey !== normalizeProfileKey(profileKey) || typeof session?.tokenHash !== 'string' ||
          !/^[0-9a-f]{64}$/.test(session.tokenHash) ||
          !Number.isSafeInteger(session.savedSequence) || session.savedSequence < 0) {
        if (storage.privateWorld) throw new Error('个人保存序号损坏');
        continue;
      }
      const { tokenHash, savedSequence, weaponUpgradeReceipt } = session;
      const loaded = { profileKey, tokenHash, savedSequence };
      if (storage.privateWorld && savedSequence > 0 && session.progressSequence === savedSequence)
        loaded.progressSequence = savedSequence;
      loaded.combatReceipt = readCombatReceipt(session.combatReceipt, savedSequence);
      const bedReceipt = session.bedReceipt;
      if (bedReceipt && typeof bedReceipt.id === 'string' && bedReceipt.id.length <= 64 &&
          ['place', 'break'].includes(bedReceipt.action) && Number.isSafeInteger(bedReceipt.sequence) &&
          bedReceipt.sequence > 0 && bedReceipt.sequence <= savedSequence &&
          Number.isSafeInteger(bedReceipt.count) && bedReceipt.count >= 0) loaded.bedReceipt = bedReceipt;
      if (isRequestId(weaponUpgradeReceipt?.requestId) &&
          Number.isSafeInteger(weaponUpgradeReceipt.saveSequence) &&
          weaponUpgradeReceipt.saveSequence > 0 && weaponUpgradeReceipt.saveSequence <= savedSequence &&
          Number.isInteger(weaponUpgradeReceipt.weaponTier) &&
          weaponUpgradeReceipt.weaponTier > 0 && weaponUpgradeReceipt.weaponTier < WEAPON_TIERS.length) {
        loaded.weaponUpgradeReceipt = weaponUpgradeReceipt;
      }
      loaded.worldRewardReceipt = readWorldRewardReceipt(session.worldRewardReceipt, savedSequence);
      loaded.doorReceipt = readDoorReceipt(session.doorReceipt, savedSequence);
      const receipt = session.pollutionReceipt;
      if (isPollutionRequestId(receipt?.id) && Number.isSafeInteger(receipt.sequence) &&
          receipt.sequence > 0 && receipt.sequence <= savedSequence) loaded.pollutionReceipt = receipt;
      const monsterBlockReceipt = session.monsterBlockReceipt;
      if (isMonsterBlockRequestId(monsterBlockReceipt?.id) && Number.isSafeInteger(monsterBlockReceipt.sequence) &&
          monsterBlockReceipt.sequence > 0 && monsterBlockReceipt.sequence <= savedSequence) {
        loaded.monsterBlockReceipt = monsterBlockReceipt;
      }
      const craft = session.craftReceipt;
      if (isRequestId(craft?.id) && Number.isSafeInteger(craft.sequence) && craft.sequence > 0 &&
          craft.sequence <= savedSequence && INVENTORY_KEYS.includes(craft.key) &&
          Number.isSafeInteger(craft.quantity) && craft.quantity > 0) loaded.craftReceipt = craft;
      const salvage = session.salvageReceipt;
      if (isRequestId(salvage?.id) && Number.isSafeInteger(salvage.sequence) &&
          salvage.sequence > 0 && salvage.sequence <= savedSequence &&
          INVENTORY_KEYS.includes(salvage.key) && Number.isSafeInteger(salvage.quantity) && salvage.quantity > 0) {
        loaded.salvageReceipt = salvage;
      }
      const line=session.lineReceipt;
      if (isRequestId(line?.id) && Number.isSafeInteger(line.sequence) && line.sequence>0 &&
          line.sequence<=savedSequence) loaded.lineReceipt={id:line.id,sequence:line.sequence};
      loaded.armorReceipt = readArmorReceipt(session.armorReceipt, savedSequence);
      profileSaveSessions.set(profileKey, loaded);
    }
    if (Array.isArray(raw?.blocks)) {
      for (const item of raw.blocks) {
        let bx, by, bz, blockId, metadata;
        if (Array.isArray(item) && item.length >= 4) {
          [bx, by, bz, blockId, metadata] = item;
        } else if (item && typeof item === 'object') {
          metadata = item.fist;
          bx = item.x;
          by = item.y;
          bz = item.z;
          blockId = item.blockId;
        }
        if (storage.privateWorld && (![bx,by,bz,blockId].every(Number.isSafeInteger) ||
            by <= BEDROCK_Y || blockId === BEDROCK_ID)) throw new Error('私人世界方块存档损坏');
        bx = Math.round(Number(bx));
        by = Math.round(Number(by));
        bz = Math.round(Number(bz));
        blockId = Number(blockId);
        if (
          Number.isFinite(bx) &&
          Number.isFinite(by) && by > BEDROCK_Y &&
          Number.isFinite(bz) &&
          Number.isFinite(blockId) && blockId !== BEDROCK_ID
        ) {
          const block = { x: bx, y: by, z: bz, blockId };
          if (blockId===52 && (metadata??item).struck===true) block.struck=true;
          if (blockId === SIGN_BLOCK_ID) {
            const sign = metadata ?? item;
            block.signId = isRequestId(sign.signId) ? sign.signId : crypto.randomUUID();
            block.text = typeof sign.text === 'string' ? Array.from(sign.text).slice(0, NOTICE_MAX_LENGTH).join('') : '';
          }
          if (blockId === FIST_BLOCK_ID) {
            block.fist = {
              epoch: crypto.randomUUID(),
              ...(isFistOwner(metadata?.ownerKey) ? {
                ownerKey: metadata.ownerKey, claimId: crypto.randomUUID()
              } : {})
            };
          }
          const doorBase = readDoorBase(block, metadata ?? item);
          if (doorBase !== undefined) {
            block.doorBase = doorBase;
            const axis = (metadata ?? item).doorAxis;
            if (axis === 'x' || axis === 'z') block.doorAxis = axis;
          }
          blockChanges.set(blockEditKey(block), block);
        }
      }
    }

    blockChanges.wildPreserve = preserveLayout(raw,blockChanges);
    if (raw?.profiles && typeof raw.profiles === 'object') {
      for (const [k, v] of Object.entries(raw.profiles)) {
        const key = normalizeProfileKey(k);
        if (profiles.has(key)) throw Error('重复的归属键，请先核对存档');
        profiles.set(key, sanitizeProfileData(v, k));
        originals.set(key, { key: k, data: v, snapshot: JSON.stringify(profiles.get(key)) });
      }
    }

    if (raw?.dayNight && typeof raw.dayNight === 'object') {
      const tod = Number(raw.dayNight.timeOfDay);
      const dc = Number(raw.dayNight.dayCount);
      if (Number.isFinite(tod) && Number.isFinite(dc)) {
        dayNight = { timeOfDay: tod, dayCount: Math.max(1, Math.floor(dc)) };
        if (Number.isSafeInteger(raw.dayNight.vanguardDay) && raw.dayNight.vanguardDay > 0) {
          dayNight.vanguardDay = raw.dayNight.vanguardDay;
        }
      }
    }

    if (raw?.sharedScore && typeof raw.sharedScore === 'object') {
      const kills = Number(raw.sharedScore.kills);
      const score = Number(raw.sharedScore.score);
      sharedScore = {
        kills: Number.isFinite(kills) && kills >= 0 ? Math.floor(kills) : 0,
        score: Number.isFinite(score) && score >= 0 ? Math.floor(score) : 0
      };
    }

    for (const [ownerKey, points] of Object.entries(raw?.personalScores ?? {})) {
      if (ownerKey === normalizeProfileKey(ownerKey) && Number.isSafeInteger(points) && points >= 0) {
        personalScores.set(ownerKey, points);
      }
    }
    for (const [ownerKey, saved] of Object.entries(raw?.feiyuCompanions ?? {})) {
      const companion = readFeiyuCompanion(saved);
      if (ownerKey === normalizeProfileKey(ownerKey) && companion) feiyuCompanions.set(ownerKey, companion);
    }
    for (const [ownerKey, ids] of Object.entries(raw?.feiyuPurchaseReceipts ?? {})) {
      if (ownerKey === normalizeProfileKey(ownerKey) && Array.isArray(ids)) {
        feiyuPurchaseReceipts.set(ownerKey, ids.filter(isRequestId).slice(-PURCHASE_RECEIPT_LIMIT));
      }
    }
    if (Array.isArray(raw?.scoredMobIds)) {
      for (const id of raw.scoredMobIds) {
        if (isScoredMobId(id)) rememberEvent(scoredMobIds, id);
      }
    }

    if (Number.isFinite(Number(raw?.savedAt))) {
      savedAt = Number(raw.savedAt);
    }
  } catch (err) {
    throw new Error('无法读取房间，已停止写入', { cause: err });
  }

  if (castle.generated && !castle.chestOpened && isCastleSite(castle)) {
    const layout = buildCastleLayout(castle);
    if (!layout.blocks.some((edit) => blockChanges.has(blockEditKey(edit)))) {
      for (const { id, ...edit } of layout.blocks) {
        blockChanges.set(blockEditKey(edit), { ...edit, blockId: id });
      }
    }
  }
  const legacyHolder = [...profiles].find(([, profile]) => profile.inventory.castleKey > 0)?.[0];
  recoverCastleKey(castle, legacyHolder);
  if (castle.keyHolder && !profiles.has(castle.keyHolder)) releaseCastleKey(castle, castle.keyHolder);
  for (const [profileKey, profile] of profiles) {
    profile.inventory.castleKey = castle.keyHolder === profileKey ? 1 : 0;
  }
  return {
    worldMode, blockChanges, blockEditSequences, profileSaveSessions, guides, profiles, originals, dayNight, sharedScore, wildlife, castle,
    personalScores, feiyuCompanions, feiyuPurchaseReceipts, scoredMobIds, savedAt, feiyuLandmarksVersion, castleGuardDirty, tnt, doorDrops, pollution, largeCastle, beds, arena, notice, homes, quests
  };
}

function addMobScores(scores, { mobId, scoreValue, ownerKey, assists }) {
  if (mobId !== undefined) rememberEvent(scores.scoredMobIds, mobId);
  scores.sharedScore.kills += 1;
  scores.sharedScore.score += scoreValue;
  if (ownerKey) {
    scores.personalScores.set(ownerKey, (scores.personalScores.get(ownerKey) ?? 0) + scoreValue);
  }
  for (const { ownerKey: assistantKey, points } of assists) {
    scores.personalScores.set(assistantKey, (scores.personalScores.get(assistantKey) ?? 0) + points);
  }
}

function persistRoomNow(saveDir, room, scores = room) {
  if (!room) return null;
  if (room.saveTimer) {
    clearTimeout(room.saveTimer);
    room.saveTimer = null;
  }

  try {
    fs.mkdirSync(saveDir, { recursive: true });
    const filePath = room.file;
    checkWorldFile(room);
    const started = room.saveMetrics && performance.now();
    const prepared = blockCache.prepare(room);
    const savedAt = Date.now();
    const payload = {
      version: 1,
      savedAt,
      worldMode: room.worldMode,
      wildVersion: 2,
      wildPreserve: room.blockChanges.wildPreserve,
      feiyuLandmarksVersion: room.feiyuLandmarksVersion,
      dayNight: room.dayNight,
      sharedScore: scores.sharedScore,
      personalScores: Object.fromEntries(scores.personalScores),
      feiyuCompanions: Object.fromEntries(room.feiyuCompanions),
      feiyuPurchaseReceipts: Object.fromEntries(room.feiyuPurchaseReceipts),
      scoredMobIds: [...scores.scoredMobIds],
      wildlife: room.wildlife,
      castle: room.castle,
      largeCastle: room.largeCastle,
      arena: room.arena,
      notice: room.notice, homes: room.homes,
      quests: room.quests,
      tnt: room.tnt,
      beds: room.beds,
      doorDrops: readDoorDrops(room.doorDrops),
      pollution: room.pollution,
      blocks: prepared.snapshot,
      blockEditSequences: Object.fromEntries(room.blockEditSequences),
      guides: {version: 1, entries: Object.fromEntries(room.guides)},
      profileSaveSessions: Object.fromEntries(room.profileSaveSessions),
      profiles: Object.fromEntries([...room.profiles].map(([key, value]) => {
        value=room.team?.outside(key,value)??value;
        const original = room.originals.get(key);
        if (!original) return [key, value];
        // Keep dormant legacy records byte-for-field, including unknown extension data.
        if (JSON.stringify(value) === original.snapshot) return [original.key, original.data];
        return [original.key, { ...original.data, ...value }];
      }))
    };
    const built = room.saveMetrics && performance.now();
    const encoded = prepared.encode(payload);
    const serialized = room.saveMetrics && performance.now();
    writeRoomSaveAtomic(filePath, encoded);
    if (room.privateWorld || room.guardOriginal) room.fileStamp = worldFileStamp(filePath);
    prepared.commit();
    if (room.saveMetrics) {
      // Optional local benchmark observer. A failing observer must not roll back a committed action.
      try {
        room.saveMetrics({ build: built - started, encode: serialized - built,
          write: performance.now() - serialized, bytes: encoded.length, hit: prepared.hit, cacheBytes: blockCache.bytes });
      } catch { /* ignore instrumentation errors */ }
    }
    room.savedAt = savedAt;
    room.confirmedTimes = new Map(Object.entries(payload.profiles).map(([key,p]) => [normalizeProfileKey(key),p.updatedAt]));
    room.dirty = false;
    return savedAt;
  } catch (err) {
    blockCache.discard(room);
    room.dirty = true;
    console.error(`[MP-SAVE] 写入房间存档失败 (${room.key}):`, err.message);
    return null;
  }
}

function encodeWsFrame(opcode, payloadBuffer) {
  const len = payloadBuffer.length;
  let header;
  if (len < 126) {
    header = Buffer.allocUnsafe(2);
    header[0] = 0x80 | opcode;
    header[1] = len;
  } else if (len < 65536) {
    header = Buffer.allocUnsafe(4);
    header[0] = 0x80 | opcode;
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.allocUnsafe(10);
    header[0] = 0x80 | opcode;
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }
  return Buffer.concat([header, payloadBuffer]);
}

function sendJson(socket, payload) {
  if (!socket || socket.destroyed || !socket.writable) return;
  try {
    const data = Buffer.from(JSON.stringify(payload), 'utf8');
    socket.write(encodeWsFrame(0x1, data));
  } catch {
    // 忽略连接断开时的写入异常
  }
}

function visibleEditedBlock(block, player) {
  if (block.blockId === SIGN_BLOCK_ID && !player?.signsSupported) {
    return { x: block.x, y: block.y, z: block.z, blockId: terrainBlocks.tree.id };
  }
  return visibleArenaBlock(visibleMonsterBlock(
    visibleLargeCastleBlock(visibleBed(block, player), player?.largeCastleSupported),
    player?.monsterBlocksSupported
  ), player?.arenaSupported, player?.carpetSupported);
}

function authoritativeEdit(room, cell) {
  return room.blockChanges.get(blockEditKey(cell)) ?? {
    x: cell.x, y: cell.y, z: cell.z,
    blockId: arenaBlockId(room.arena?.site, cell.x, cell.y, cell.z) ?? naturalBlockId(cell.x, cell.y, cell.z, room.blockChanges.wildPreserve)
  };
}

function acknowledgeBlockBatch(room, socket, { writerId, sequence, edits, denied }, player) {
  const corrected = [];
  for (const edit of edits) {
    const accepted = visibleEditedBlock(authoritativeEdit(room, edit), player);
    if (accepted.blockId !== edit.blockId || accepted.blockId === SIGN_BLOCK_ID) corrected.push(accepted);
  }
  sendJson(socket, { type: 'block_changes_ack', writerId, sequence, ...(denied?.length ? { denied } : {}), edits: corrected });
}

function weatherSnapshot(weather) {
  return weather ? { ...weather.schedule.snapshot(), rainbowMs:weather.schedule.rainbowMs, running: weather.running } : null;
}

/**
 * 挂载零依赖 WebSocket 多人联机与云端持久化存档服务于给定的 HTTP Server
 * @param {import('node:http').Server} httpServer
 * @param {{ saveDir?: string, installFeiyuLandmarks?: boolean, combatNow?: () => number }} [options]
 */
export function attachMultiplayerWebSocket(httpServer, options = {}) {
  if (!httpServer) return null;

  const saveDir =
    options.saveDir || process.env.MC_SAVE_DIR || path.resolve(process.cwd(), 'saves');
  // The operator enables this during a maintenance window before this process accepts room edits.
  if (options.installFeiyuLandmarks === true) {
    const { status, version, blockCount } = installFeiyuLandmarks(saveDir);
    console.log(`[FEIYU-LANDMARKS] ${version}: ${status} (${blockCount} block edits)`);
  }
  const modes = parseWorldModes(options.worldModes ?? process.env.MC_WORLD_MODES);
  for (const key of modes.keys()) {
    if (!validRoomKey(key)) throw new Error('Invalid room key in MC_WORLD_MODES');
  }
  const rooms = new Map();
  const ruleLimits = createRuleLimits();
  const worldWorkshop = createWorldWorkshop({ saveDir, sendJson });
  const feiyuAi = createFeiyuAiService({ saveDir, sendJson });
  let nextPlayerSeq = 1;
  const savedTime = user => {
    if (!user?.room || !user.owner) return null;
    const room = rooms.get(user.room);
    if (room) return room.confirmedTimes.get(user.owner) ?? null;
    const storage = roomStorage(saveDir, user.room);
    if (!storage.privateWorld && !fs.existsSync(storage.file)) return null;
    const entries = Object.entries(readRoomFile(storage).profiles ?? {});
    return entries.find(([k]) => normalizeProfileKey(k) === user.owner)?.[1]?.updatedAt ?? null;
  };
  const access = options.accessFactory ? options.accessFactory() :
    accountAccess(openAccounts(saveDir), sendJson, savedTime, {saveDir,getRoom:key=>{
      const room = checkWorldFile(rooms.get(key));
      // Until the write is acknowledged, use the last committed snapshot.
      return room?.dirty || room?.saveTimer || room?.blockSaveTimer || room?.blockAcks.length ? undefined : room;
    }});
  const held = room => room.privateWorld && !!access?.held?.(room.key);
  const paused = room => room.privateWorld && !!access?.paused?.(room.key) && (room.players.size > 0 || held(room));
  let closing = false;

  const ownsProfile = (room, player, profileKey) => player.joined &&
    room.players.get(player.id) === player &&
    player.saveSession?.profileKey === profileKey &&
    room.profileSaveSessions.get(profileKey) === player.saveSession;

  const acceptsSaveSequence = (session, sequence) => sequence === undefined ||
    (Number.isSafeInteger(sequence) && sequence > session.savedSequence);

  const ownsProfileWrite = (room, player, profileKey, payload) => ownsProfile(room, player, profileKey) &&
    (!player.usesSaveSessions || (payload.saveSession === player.saveSessionToken &&
      Number.isSafeInteger(payload.saveSequence)));

  const readProfileForSave = (room, profileKey, payload, name) => {
    const previous = room.profiles.get(profileKey);
    const inventory = { ...payload.inventory, arrow: previous?.inventory?.arrow ?? 0 };
    inventory.diamond = previous?.inventory.diamond ?? 0;
    // Keep legacy iron gear on first import. Diamond items come from room transactions.
    if (previous) {
      for (const key of ARMOR_ITEM_KEYS) inventory[key] = previous.inventory[key];
    } else {
      for (const item of DIAMOND_ARMOR) inventory[item.key] = 0;
    }
    for (const key of NEW_INVENTORY_KEYS) {
      if (previous && !Object.hasOwn(inventory, key)) inventory[key] = previous.inventory[key];
    }
    const legacyAwakened = !Object.hasOwn(payload, 'weaponTier') && payload.isWeaponAwakened === true;
    const weaponTier = previous
      ? Math.max(readWeaponTier(previous), Number(legacyAwakened))
      : readWeaponTier(payload);
    const progress = sanitizeProfileData({
      ...payload, name, inventory, maxHealth: previous?.maxHealth, weaponTier, bowTier: readBowTier(previous),
      potionEffects: payload.potionEffects ?? previous?.potionEffects,
      hotbar: payload.hotbar ?? previous?.hotbar
    }, name);
    const salvageLedger = readSalvageLedger(previous?.salvageLedger);
    const salvagePatch = reconcileSalvageInventory(progress.inventory,
      payload.salvageLedger ? readSalvageLedger(payload.salvageLedger) : null, salvageLedger);
    delete salvagePatch.arrow;
    delete salvagePatch.diamond;
    for (const key of ARMOR_ITEM_KEYS) delete salvagePatch[key];
    if (previous) progress.armor = previous.armor;
    else {
      for (const item of DIAMOND_ARMOR) {
        if (progress.armor[item.slot] === item.key) progress.armor[item.slot] = null;
      }
    }
    Object.assign(progress.inventory, salvagePatch);
    progress.salvageLedger = salvageLedger;
    progress.arrowCraftCount = previous?.arrowCraftCount ?? 0;
    if (Object.hasOwn(payload, 'arrowCraftCount')) {
      Object.assign(progress.inventory, reconcileArrowCraftMaterials(
        progress.inventory, payload.arrowCraftCount, progress.arrowCraftCount
      ));
    }
    progress.pvpDeath = previous?.pvpDeath ?? null;
    if (progress.pvpDeath) progress.potionEffects = {};
    const combatOwner = [...room.players.values()].find(p => p.combatSupported && ownsProfile(room, p, profileKey));
    if (combatOwner?.arenaHotbar) {
      progress.hotbar = combatOwner.arenaHotbar;
      progress.potionEffects = readPotionEffects(previous?.potionEffects);
    }
    if (combatOwner && (combatOwner.pvpDead || payload.combatVersion !== combatOwner.combatVersion)) {
      progress.health = previous?.health ?? combatOwner.maxHp;
    }
    const healing = previous?.wildlifeHealing ?? 0;
    if (Object.hasOwn(payload, 'wildlifeHealing')) {
      progress.health = Math.min(progress.maxHealth, progress.health + Math.max(0, healing - progress.wildlifeHealing));
    }
    progress.wildlifeHealing = healing;
    const doors = previous?.doorCollected ?? 0;
    if (Object.hasOwn(payload, 'doorCollected')) {
      progress.inventory.door += Math.max(0, doors - progress.doorCollected);
    }
    progress.doorCollected = doors;
    const pollutionLedger = readPollutionLedger(previous?.pollutionLedger);
    if (payload.pollutionLedger) {
      progress.inventory.pollution = Math.max(0, progress.inventory.pollution +
        pollutionLedgerDelta(pollutionLedger, progress.pollutionLedger));
    }
    progress.pollutionLedger = pollutionLedger;
    const monsterBlockLedger = readMonsterBlockLedger(previous?.monsterBlockLedger);
    if (payload.monsterBlockLedger) {
      progress.inventory.monsterBlock = Math.max(0, progress.inventory.monsterBlock +
        monsterBlockLedgerDelta(monsterBlockLedger, progress.monsterBlockLedger));
    }
    progress.monsterBlockLedger = monsterBlockLedger;
    return reconcileTntCollected(
      reconcileSavedCastleInventory(room, profileKey, progress, payload),
      previous?.tntCollected ?? {}
    );
  };

  const applyProfileSave = (room, profileKey, session, payload, fallbackName) => {
    if (!acceptsSaveSequence(session, payload.saveSequence)) return null;
    const sanitized = readProfileForSave(room, profileKey, payload, fallbackName);
    room.profiles.set(profileKey, sanitized);
    if (payload.saveSequence !== undefined) session.savedSequence = payload.saveSequence;
    if (room.privateWorld) {
      sanitized.updatedAt = Date.now();
      session.progressSequence = session.savedSequence;
    }
    return sanitized;
  };

  const scheduleRoomSave = (room, delayMs = 2500) => {
    if (!room) return;
    room.dirty = true;
    if (closing) return;
    // A second edit may bring the deadline forward, never postpone the first one.
    const due = performance.now() + delayMs;
    if (room.saveTimer && room.saveDue <= due) return;
    clearTimeout(room.saveTimer);
    room.saveDue = due;
    room.saveTimer = setTimeout(() => {
      saveRoom(room);
    }, delayMs);
    if (typeof room.saveTimer.unref === 'function') {
      room.saveTimer.unref();
    }
  };

  const releaseRoom = room => {
    clearTimeout(room.saveTimer);
    clearTimeout(room.blockSaveTimer);
    room.arcade?.close();
    room.worldRules?.close();
    room.sleds?.close();
    blockCache.discard(room);
    ruleLimits.release(room.key);
    rooms.delete(room.key);
  };

  const unloadEmpty = room => {
    if (closing || room.key === 'default' || room.players.size || room.connecting.size ||
        room.dirty || room.saveTimer || room.blockAcks.length || room.pendingMobSettlements.size ||
        room.arcade?.active || held(room) || rooms.get(room.key) !== room) return;
    const game = room.questRuntime?.game;
    if (game?.pending || (!room.privateWorld && (game?.run || game?.escort.run))) return;
    releaseRoom(room);
  };

  const writerKey = (owner, id) => crypto.createHash('sha256').update(owner + ':' + id).digest('hex').slice(0,32);

  function coversEdits(room, owner, payload) {
    if (!payload.privateProgress) return true;
    const fence = payload.blockFence;
    if (!room.privateWorld || payload.room !== room.key || !fence || typeof fence !== 'object' ||
        Array.isArray(fence) || Object.keys(fence).length > 64) return false;
    return Object.entries(fence).every(([writerId, sequence]) => isBlockBatchId({ writerId, sequence }) &&
      room.blockEditSequences.get(writerKey(owner, writerId)) >= sequence);
  }

  const saveAck = (room, player, {manual, saveSequence, saveSession, blockFence}, savedAt, reason) => {
    if (player.removed || (room.privateWorld && (player.saveSessionToken !== saveSession ||
        !ownsProfile(room,player,player.grant.user.owner)))) return;
    sendJson(player.socket, {
      type: 'save_ack', manual: !!manual, ok: savedAt != null, savedAt,
      ...(room.privateWorld ? {room:room.key, blockFence:savedAt ? blockFence : undefined, reason} : {}),
      saveSession, saveSequence, profileName: player.name, blockCount: room.blockChanges.size
    });
  };

  const saveRoom = (room, additionalSettlements = []) => {
    const settlements = [...room.pendingMobSettlements.values(), ...additionalSettlements];
    const scores = settlements.length ? {
      sharedScore: { ...room.sharedScore },
      personalScores: new Map(room.personalScores),
      scoredMobIds: new Set(room.scoredMobIds)
    } : room;
    for (const { kill } of settlements) addMobScores(scores, kill);
    // Mark first creation before letting a successful save escape. A new
    // original created by a regular code must never fall back to a blank map.
    if (!room.privateWorld && !room.recorded && access?.recordOriginal) {
      try { access.recordOriginal(room.key); room.recorded = true; }
      catch { scheduleRoomSave(room, 2000); return null; }
    }
    const savedAt = persistRoomNow(saveDir, room, scores);
    const pending = room.profileAcks.splice(0);
    if (savedAt === null) {
      scheduleRoomSave(room, room.privateWorld ? 2000 : 10000);
    } else {
      if (settlements.length) {
        Object.assign(room, scores);
        room.pendingMobSettlements.clear();
        for (const { announce } of settlements) announce();
      }
      if (room.castleGuardDirty) {
        room.castleGuardDirty = false;
        for (const player of room.players.values()) {
          if (player.joined) sendJson(player.socket, { type: 'castle_state', castle: room.castle });
        }
      }
      clearTimeout(room.blockSaveTimer);
      room.blockSaveTimer = null;
      for (const { socket, batch, player } of room.blockAcks.splice(0)) {
        acknowledgeBlockBatch(room, socket, batch, player);
        for (const {runId,change,edit} of batch.workshop ?? []) {
          // Later writes to a contested cell supersede the uncommitted edit.
          if (room.blockChanges.get(blockEditKey(edit)) === edit)
            room.worldRules.block(player,runId,change);
        }
      }
      unloadEmpty(room);
    }
    for (const ack of pending) saveAck(room, ack.player, ack, savedAt);
    return savedAt;
  };

  const flushAll = () => {
    for (const room of rooms.values()) {
      room.arcade?.flush();
      if (room.dirty || room.saveTimer) {
        saveRoom(room);
      }
    }
  };

  const formatRoomSummary = (room) => {
    if (access) return `[MP-ROOM] count=${room.players.size}`;
    const list = Array.from(room.players.values()).map(
      (p) =>
        `${p.name || p.id}(${p.ip || '?'})@${p.x.toFixed(1)},${p.y.toFixed(1)},${p.z.toFixed(1)}`
    );
    return `[MP-ROOM:${room.key}] host=${room.hostId || '-'} count=${room.players.size} players=[${list.join(' | ')}]`;
  };

  const getActiveOwnerKey = (room, player) => {
    const ownerKey = player?.saveSession?.profileKey;
    return ownerKey && ownsProfile(room, player, ownerKey) ? ownerKey : null;
  };

  const activeOwners = (room) => new Map([...room.players.values()].flatMap((player) => {
    const ownerKey = getActiveOwnerKey(room, player);
    return ownerKey ? [[ownerKey, player]] : [];
  }));

  const visibleCompanions = (room, owners = activeOwners(room)) => [...owners.keys()].flatMap((ownerKey) => {
    const companion = expireFeiyuMode(room.feiyuCompanions.get(ownerKey));
    return companion ? [{ ownerKey, ...companion }] : [];
  });

  const feiyuSnapshot = (room, player, companions = visibleCompanions(room)) => {
    const ownerKey = getActiveOwnerKey(room, player);
    return { ownerKey, personalScore: room.personalScores.get(ownerKey) ?? 0, companions };
  };

  const publishFeiyu = (room) => {
    const owners = activeOwners(room);
    const companions = visibleCompanions(room, owners);
    for (const player of owners.values()) {
      sendJson(player.socket, { type: 'feiyu_state', ...feiyuSnapshot(room, player, companions) });
    }
  };

  const placementKey = (kind, targetId, requestId) => kind === 'animal_spawn'
    ? `${kind}:${targetId}:${requestId}`
    : `${kind}:${targetId}`;

  const sendPlacementResult = (player, request, result) => {
    if (!player || request.automatic) return;
    const { kind, requestId } = request;
    if (kind === 'animal_spawn') {
      sendJson(player.socket, { type: 'animal_spawn_result', requestId, ...result });
    } else {
      sendJson(player.socket, { type: 'feiyu_result', action: 'summon', requestId, ...result });
    }
  };

  const finishPlacement = (room, request, result) => {
    const target = room.players.get(request.targetId);
    if (!request.automatic && getActiveOwnerKey(room, target) === request.ownerKey) {
      target.placementResults.set(`${request.kind}:${request.requestId}`, result);
      if (target.placementResults.size > PURCHASE_RECEIPT_LIMIT) {
        target.placementResults.delete(target.placementResults.keys().next().value);
      }
      sendPlacementResult(target, request, result);
    }
  };

  const requestPlacement = (room, kind, target, requestId, { automatic = false, now = Date.now() } = {}) => {
    const ownerKey = getActiveOwnerKey(room, target);
    const request = { kind, targetId: target.id, requestId, ownerKey, automatic };
    const respond = (reason) => sendPlacementResult(target, request, { ok: false, reason });
    const host = room.players.get(room.hostId);
    if (!ownerKey || !target.isActive || target.isDead || !host?.joined) return respond('not_ready');
    const receipt = target.placementResults.get(`${kind}:${requestId}`);
    if (receipt && !automatic) return sendPlacementResult(target, request, receipt);

    const pendingKey = placementKey(kind, target.id, requestId);
    const existing = room.placementRequests.get(pendingKey);
    if (existing) {
      if (existing.requestId !== requestId) respond('busy');
      return;
    }
    if (kind === 'feiyu_summon' && room.feiyuCompanions.get(ownerKey)?.respawnAt > now) {
      return respond('cooldown');
    }
    const position = { x: target.x, y: target.y, z: target.z };
    const { yaw } = target;
    const height = PLAYER_HEIGHT;
    Object.assign(request, { position, yaw, height, hostId: host.id, expiresAt: now + PLACEMENT_REQUEST_TIMEOUT_MS });
    room.placementRequests.set(pendingKey, request);
    sendJson(host.socket, { type: `${kind}_check`, requestId, targetId: target.id, position, height, yaw });
  };

  const updateFeiyuTimers = (room, now) => {
    for (const [key, request] of room.placementRequests) {
      if (request.expiresAt <= now || request.hostId !== room.hostId) {
        room.placementRequests.delete(key);
        finishPlacement(room, request, { ok: false, reason: 'not_ready' });
      }
    }

    let changed = false;
    for (const [ownerKey, player] of activeOwners(room)) {
      const companion = room.feiyuCompanions.get(ownerKey);
      if (!companion) continue;
      const next = expireFeiyuMode(companion, now);
      if (next !== companion) {
        room.feiyuCompanions.set(ownerKey, next);
        changed = true;
      }
      if (next.hp > 0 || next.respawnAt > now || !player.isActive || player.isDead) continue;
      if (now < (player.nextFeiyuRespawnTryAt ?? 0) || room.placementRequests.has(placementKey('feiyu_summon', player.id))) continue;
      player.nextFeiyuRespawnTryAt = now + FEIYU_RETRY_DELAY_MS;
      requestPlacement(room, 'feiyu_summon', player, `respawn-${now}`, { automatic: true, now });
    }
    if (changed) {
      scheduleRoomSave(room);
      publishFeiyu(room);
    }
  };

  const logInterval = setInterval(() => {
    for (const room of rooms.values()) {
      if (room.players.size > 0) {
        console.log(formatRoomSummary(room));
      }
    }
  }, 3000);
  if (typeof logInterval.unref === 'function') {
    logInterval.unref();
  }

  const updateCarpetHealing = (room, player, now) => {
    const standing = player.isActive && !player.isDead && !player.pvpDead &&
      now - player.weatherUpdatedAt <= WEATHER_PLAYER_TIMEOUT_MS &&
      isStandingOnCarpet((x, y, z) => room.blockChanges.get(blockEditKey({ x, y, z }))?.blockId,
        player, PLAYER_HEIGHT);
    if (!standing) {
      player.carpetMs = 0;
      player.carpetCheckedAt = null;
      return;
    }
    const elapsed = player.carpetCheckedAt === null ? 0 : now - (player.carpetCheckedAt ?? now);
    const healing = carpetHealing(player.carpetMs ?? 0, elapsed, true);
    player.carpetMs = healing.remainingMs;
    player.carpetCheckedAt = now;
    if (healing.points) room.combatRuntime?.healPlayer(player, healing.points);
  };

  let lastWeatherTick = performance.now();
  const weatherInterval = setInterval(() => {
    const now = performance.now();
    const elapsed = now - lastWeatherTick;
    lastWeatherTick = now;
    ruleLimits.prune();

    for (const room of rooms.values()) {
      if (room.privateWorld) {
        // A held seat can expire without another socket event. Keep storage
        // retries independent of simulation while the owner is away.
        if (!room.players.size && !held(room) && !room.arcade?.active) {
          if (!room.saveTimer) room.questRuntime?.game.retry();
          unloadEmpty(room);
          continue;
        }
        if (paused(room)) {
          room.frozenAt ??= now;
          continue;
        }
        if (room.frozenAt != null) {
          room.frozenMs += now - room.frozenAt;
          room.frozenAt = null;
          resetClock(room);
          room.largeCastleRuntime?.resetClock();
          for (const p of room.players.values()) {
            p.carpetCheckedAt = p.springSince = null;
          }
        }
      }
      updateFeiyuTimers(room, Date.now());
      room.bedRuntime?.tick(Date.now());
      room.team?.tick();
      room.combatRuntime?.tick();
      room.questRuntime?.tick();
      for (const player of room.players.values()) {
        if(player.joined && player.isActive && player.weatherActive && !player.isDead &&
          player.hp<player.maxHp && now-player.weatherUpdatedAt<=WEATHER_PLAYER_TIMEOUT_MS &&
          Math.hypot(player.x-(32*Math.floor(player.x/32)+16),player.z-(32*Math.floor(player.z/32)+16))<2.5 &&
          atSpring(naturalWonders(Math.round(player.x),Math.round(player.z),room.blockChanges.wildPreserve),
              player,(x,y,z)=>authoritativeEdit(room,{x,y,z}).blockId)){
          player.springSince??=now;
          if(now-player.springSince>=1000){
            room.combatRuntime?.healPlayer(player,3);
            player.springSince=now;
          }
        } else player.springSince=null;
        if (!player.carpetSupported || !player.joined) continue;
        updateCarpetHealing(room, player, now);
      }
      const previousOverride = room.weather?.schedule.workshopActive;
      room.worldRules?.tick();
      const weather = room.weather;
      if (!weather) continue;

      const active = Array.from(room.players.values()).filter((player) =>
        player.joined && player.weatherActive && !player.isDead &&
        now - player.weatherUpdatedAt <= WEATHER_PLAYER_TIMEOUT_MS
      );
      const wasRunning = weather.running;
      weather.running = active.length > 0 || !!weather.schedule.workshopActive;
      let changed = wasRunning !== weather.running;
      let impact = null;

      if (wasRunning && weather.running && previousOverride === weather.schedule.workshopActive) {
        const result = weather.schedule.advance(Math.min(elapsed, WEATHER_MAX_STEP_MS), () => {
          if (!active.length) return null;
          const target = active[weather.nextTarget % active.length];
          weather.nextTarget += 1;
          return pickLightningSpot(target);
        });
        changed = result.changed || elapsed > WEATHER_MAX_STEP_MS;
        impact = result.impact;
      }

      room.encounters?.tick();
      if (!changed && !impact) continue;
      const tree=impact && struckWood(impact,(x,y,z)=>authoritativeEdit(room,{x,y,z}).blockId,
        (x,y,z)=>!reservedForHome(room,x,z) && !room.blockChanges.has(blockEditKey({x,y,z})) && !arenaProtects(room.arena?.site,x,y,z));
      if(tree){
        tree.struck=true;
        room.blockChanges.set(blockEditKey(tree),tree);
        scheduleRoomSave(room);
      }
      const update = { type: 'weather_sync', weather: weatherSnapshot(weather) };
      for (const player of room.players.values()) {
        if (!player.joined) continue;
        if(tree) sendJson(player.socket,{type:'block_change',...tree});
        if (impact) sendJson(player.socket, { type: 'weather_impact', impact });
        sendJson(player.socket, update);
      }
    }
  }, WEATHER_TICK_MS);
  weatherInterval.unref();

  const onSigTerm = () => flushAll();
  const onSigInt = () => flushAll();
  process.once('SIGTERM', onSigTerm);
  process.once('SIGINT', onSigInt);

  httpServer.once('close', () => {
    closing = true;
    worldWorkshop.close();
    feiyuAi.close();
    clearInterval(logInterval);
    clearInterval(weatherInterval);
    process.removeListener('SIGTERM', onSigTerm);
    process.removeListener('SIGINT', onSigInt);
    flushAll();
    for (const room of rooms.values()) releaseRoom(room);
    access?.close();
  });

  const getRoom = (key, { existingOnly = false, storage = roomStorage(saveDir,key) } = {}) => {
    let room = rooms.get(key);
    if (!storage.privateWorld && !fs.existsSync(storage.file)) access?.checkOriginal?.(key);
    checkWorldFile(room);
    if (!room) {
      if (existingOnly && !fs.existsSync(storage.file)) return null;
      const guardOriginal = !storage.privateWorld && access?.worldsEnabled;
      const fileStamp = storage.privateWorld || (guardOriginal && fs.existsSync(storage.file)) ?
        worldFileStamp(storage.file) : null;
      const loaded = loadRoomFromDisk(storage, modes.get(key) ?? options.defaultMode);
      room = {
        key, ...storage, fileStamp, guardOriginal, frozenMs: 0,
        connecting: new Set(), profileAcks: [],
        worldMode: loaded.worldMode,
        capabilities: worldCapabilities(loaded.worldMode),
        saveMetrics: options.saveMetrics,
        players: new Map(),
        blockChanges: loaded.blockChanges,
        feiyuLandmarksVersion: loaded.feiyuLandmarksVersion,
        blockEditSequences: loaded.blockEditSequences,
        blockSaveTimer: null,
        blockAcks: [],
        profileSaveSessions: loaded.profileSaveSessions,
        guides: loaded.guides,
        profiles: loaded.profiles, originals: loaded.originals,
        confirmedTimes: new Map([...loaded.originals].map(([k,v]) => [k,v.data?.updatedAt])),
        dayNight: loaded.dayNight,
        weather: null,
        sharedScore: loaded.sharedScore,
        personalScores: loaded.personalScores,
        feiyuCompanions: loaded.feiyuCompanions,
        feiyuPurchaseReceipts: loaded.feiyuPurchaseReceipts,
        scoredMobIds: loaded.scoredMobIds,
        recentAssistHits: new AssistLedger(),
        pendingMobSettlements: new Map(),
        mobHitEvents: new Set(),
        retiredFistClaims: new Map(),
        placementRequests: new Map(),
        wildlife: loaded.wildlife,
        castle: loaded.castle,
        largeCastle: loaded.largeCastle,
        arena: loaded.arena,
        notice: loaded.notice, homes: loaded.homes,
        quests: loaded.quests,
        largeCastleNextSearch: 0,
        castleGuardDirty: loaded.castleGuardDirty,
        tnt: loaded.tnt,
        beds: loaded.beds,
        doorDrops: loaded.doorDrops,
        pollution: loaded.pollution,
        savedAt: loaded.savedAt,
        dirty: false,
        saveTimer: null,
        hostId: null
      };
      rooms.set(key, room);
      if (room.castleGuardDirty) scheduleRoomSave(room);
    }
    return room;
  };

  const serializePlayer = (room, p) => ({
    workshopForm: p.workshopForm ?? null,
    id: p.id,
    name: p.name,
    displayName: p.displayName,
    guardian: Boolean(!p.isCrouching &&
      !(room.profiles.get(getActiveOwnerKey(room,p))?.potionEffects?.invisibilityPotion > Date.now()) &&
      room.questRuntime?.game.record(getActiveOwnerKey(room,p)).title),
    role: p.grant?.user.role,
    color: p.color,
    armorAppearance: armorAppearance(room.profiles.get(getActiveOwnerKey(room, p))?.armor),
    x: p.x,
    y: p.y,
    z: p.z,
    yaw: p.yaw,
    pitch: p.pitch,
    slot: p.slot,
    combatSupported: Boolean(p.combatSupported),
    hp: p.hp,
    maxHp: p.maxHp,
    isDead: p.isDead,
    isActive: p.isActive,
    isInvisible: !p.isDead && room.profiles.get(getActiveOwnerKey(room, p))?.potionEffects?.invisibilityPotion > Date.now(),
    isCrouching: Boolean(p.isCrouching && p.isActive && !p.isDead),
    snowRide: p.isDead ? null : p.snowRide ?? null,
    sledSeat: p.sledSeat ?? undefined,
    sledOffer: p.sledOffer ?? undefined,
    swingSeq: p.swingSeq,
    heldItemKey: p.heldItemKey,
    teamDamage: Boolean(p.arenaInside || p.teamDamage),
    weaponTier: p.weaponTier ?? 0,
    weaponAwakened: (p.weaponTier ?? 0) > 0
  });

  const createRoomHandlers = (room) => {
    const simulationNow = (clock = () => performance.now()) => () =>
      clock() - room.frozenMs - (room.frozenAt == null ? 0 : performance.now() - room.frozenAt);
    const worldRuleNow = simulationNow(options.worldRuleNow ?? Date.now);
    const broadcast = (payload, excludeId = null, joinedOnly = false) => {
      for (const [pid, client] of room.players.entries()) {
        if (pid !== excludeId && (!joinedOnly || client.joined)) {
          if (payload.type === 'bed_state' && !client.bedsSupported) {
            for (const block of payload.edits ?? []) sendJson(client.socket, { type: 'block_change', ...visibleBed(block, client) });
          } else sendJson(client.socket, payload);
        }
      }
    };

    const arena = room.arenaRuntime ??= createRoomArena({ room, isReserved:(x,y,z)=>reservedForHome(room,x,z), sendJson, broadcast, saveRoom, naturalBlockId:(x,y,z)=>naturalBlockId(x,y,z,room.blockChanges.wildPreserve) });
    const inventoryContext = {
      room, sendJson, saveRoom: () => saveRoom(room),
      activeOwner: (player) => getActiveOwnerKey(room, player),
      ownsProfileWrite: (player, key, payload) => ownsProfileWrite(room, player, key, payload),
      readProfileForSave: (key, payload, name) => readProfileForSave(room, key, payload, name)
    };
    const quests = room.questRuntime ??= roomQuests({
      ...inventoryContext, now: simulationNow(options.questNow),
      read: (x,y,z) => authoritativeEdit(room,{x,y,z}).blockId
    });
    const notice = createRoomNotice({ room, sendJson, saveRoom, activeOwner: inventoryContext.activeOwner });
    const salvage = createSalvageActions(inventoryContext);
    const publishPlayer = player => broadcast({ type: 'player_state', player: serializePlayer(room, player) }, player.id);
    const sleds = room.sleds ??= createRoomSleds({ sendJson, publishPlayer, height: PLAYER_HEIGHT, tandem:quests.tandem,
      paused: () => paused(room), now: simulationNow() });
    const armorAction = createArmorActions({
      publishArmor: publishPlayer,
      inArena: player => arena.inArena(player) || team.duelPlayer(player),
      publishHealth: (player, vitality) => combat.upgradeHealth(player, vitality),
      ...inventoryContext,
      canMine: (player, cell, round) => canEdit(player, cell, round) &&
        authoritativeEdit(room, cell).blockId === terrainBlocks.diamondOre.id,
      publishMine(edit,player) {
        publishBlockChange(edit);
        const run = room.worldRules.current(player);
        if (run) room.worldRules.block(player,run.runId,{...edit,id:'diamond:'+blockEditKey(edit),
          before:terrainBlocks.diamondOre.id,natural:terrainBlocks.diamondOre.id,edited:false,after:0,action:'pickaxe'});
      }
    });
    const largeCastle = room.largeCastleRuntime ??= createRoomLargeCastle({
      room, sendJson, saveRoom, now: simulationNow(options.largeCastleNow)
    });
    const team=room.team??=roomTeam({...inventoryContext,arena,now:simulationNow(options.teamNow ?? Date.now),
      read:(x,y,z)=>authoritativeEdit(room,{x,y,z}).blockId});
    const community = room.community ??= createCommunity({
      ...inventoryContext,
      read:(x,y,z)=>authoritativeEdit(room,{x,y,z}).blockId,
      blocked:(p,key)=>p.isDead || p.sledSeat || p.snowRide || arena.inArena(p) || team.duelPlayer(p) ||
        room.beds.beds.some(b=>b.sleeper?.actor===key) || p.grant?.lease?.ending || p.grant?.lease?.finish
    });
    const canEdit = (player, { x, y, z }, round) => y > BEDROCK_Y &&
      canBuild(landAt(room,{x,z}),inventoryContext.activeOwner(player)) && team.canEdit(player,{x,y,z}) && !protectedSnowCell(x, y, z) && arena.canEdit(player, x, y, z, round);
    const canAffect = (cell, origin) => cell.y > BEDROCK_Y && !landAt(room,cell) && !protectedSnowCell(cell.x, cell.y, cell.z) && arenaCanAffect(room.arena?.site, origin, cell);
    const beds = room.bedRuntime ??= createBedActions({ room, sendJson, broadcast, saveRoom, ownsProfileWrite,
      readProfileForSave, canEdit, isProtected:cell=>!!landAt(room,cell) });
    const feiyuGather = room.feiyuGather ??= createFeiyuGatherServer({
      room, sendJson, saveRoom, activeOwners, getActiveOwnerKey, ownsProfile, readProfileForSave,
      broadcast: payload => broadcast(payload, null, true),
      naturalBlockId, naturalWonders, landAt, inPark, protectedSnowCell, arenaProtects,
      isCastleSite, FEIYU_LANDMARK_SITES, appendSalvageLedger, blockEditKey, publishFeiyu,
      isRestricted: player => arena.inArena(player) || team.duelPlayer(player)
    });
    const doors = createDoorActions({ room, sendJson, saveRoom, readProfileForSave, ownsProfile, ownsProfileWrite, canEdit });
    const pollution = createRoomPollution({ room, sendJson, broadcast, saveRoom, ownsProfileWrite, readProfileForSave,
      canEdit, canSpread: canAffect });
    const monsterBlocks = createMonsterBlockActions({ room, sendJson, saveRoom, ownsProfileWrite, readProfileForSave, canEdit });
    const combat = room.combatRuntime ??= createRoomCombat({
      room, sendJson, broadcast, arena, now: simulationNow(options.combatNow),
      saveRoom: () => saveRoom(room),
      activeOwner: (player) => getActiveOwnerKey(room, player),
      ownsProfileWrite: (player, key, payload) => ownsProfileWrite(room, player, key, payload),
      readProfileForSave: (key, payload, name) => readProfileForSave(room, key, payload, name),
      publishScores: () => publishFeiyu(room),
      publishPlayer
    });
    const limits = ruleLimits.forRoom(room.key);
    room.encounters ??= createRoomEncounters(room, {
      onRewind: p => room.worldRules.syncHealth(p),
      sendJson, publishPlayer, limits:limits.encounters, now:worldRuleNow, random:options.worldRuleRandom,
      weatherChanged: () => broadcast({ type:'weather_sync', weather:weatherSnapshot(room.weather) })
    });
    const inWorld = p => !!access && !!p.grant && p.joined && !p.workshopSelecting && !p.removed && !p.inGame &&
      !p.arcLock && !p.arcReturning && !p.snowRide && !arena.inArena(p) && !team.duelPlayer(p) &&
      !p.grant.lease?.ending && !p.grant.lease?.finish && getActiveOwnerKey(room,p) === p.grant.user.owner;
    const worldRules = room.worldRules ??= createWorldRuleSession(inventoryContext,{
      canStay:inWorld,limits,now:worldRuleNow,random:options.worldRuleRandom
    });
    const combatSnapshot = (player) => player.combatSupported ? {
      version: player.combatVersion, hp: player.hp, maxHp: player.maxHp, dead: player.pvpDead,
      enabled: Boolean(player.teamDamage), arenaInside: arena.inArena(player),
      source: room.profiles.get(player.saveSession?.profileKey)?.pvpDeath,
      receipt: player.saveSession?.combatReceipt
    } : undefined;
    const pollutionSnapshot = () => ({ jobs: room.pollution.jobs, serverNow: Date.now() });

    const announceMobKill = ({ mobId, workshopVictim, workshopRun, config, scoreValue, ownerKey, fistOwnerKey, attackerId, attackerName, assists, serverResolved = false }) => {
      const owners = activeOwners(room);
      const attacker = owners.get(ownerKey);
      const fistHeal = fistOwnerKey && attacker && attacker.id === attackerId && !attacker.isDead && attacker.hp > 0
        ? config.healOnKill ?? 0 : 0;
      if (fistHeal) attacker.hp = Math.min(attacker.maxHp, attacker.hp + fistHeal);
      broadcast({
        type: 'mob_killed',
        mobId,
        mobName: config.name,
        scoreValue,
        ...(serverResolved ? { serverResolved } : {}),
        healOnKill: fistOwnerKey ? 0 : config.healOnKill ?? 0,
        ...(fistOwnerKey ? { fistOwnerKey, fistHeal, fistHealedPlayerId: attacker?.id } : {}),
        kills: room.sharedScore.kills,
        score: room.sharedScore.score,
        attackerName
      });
      if (workshopRun) worldRules.kill(attacker,workshopVictim,workshopRun);
      if (attacker) sendJson(attacker.socket, { type: 'feiyu_state', ...feiyuSnapshot(room, attacker) });
      for (const { ownerKey: assistantKey, points } of assists) {
        const assistant = owners.get(assistantKey);
        if (!assistant) continue;
        sendJson(assistant.socket, { type: 'feiyu_state', ...feiyuSnapshot(room, assistant) });
        sendJson(assistant.socket, { type: 'mob_assist_awarded', mobId, points });
      }
    };

    const retireFistClaim = (key, fist) => {
      if (!fist?.claimId) return;
      room.retiredFistClaims.set(fist.claimId, {
        key, ownerKey: fist.ownerKey, expires: Date.now() + 3000
      });
      if (room.retiredFistClaims.size > 128) {
        room.retiredFistClaims.delete(room.retiredFistClaims.keys().next().value);
      }
    };

    const publishBlockChange = (block, fromId, excludeId) => {
      for (const peer of room.players.values()) {
        if (peer.id === excludeId) continue;
        sendJson(peer.socket, { type: 'block_change', ...visibleEditedBlock(block, peer), fromId });
      }
    };

    // Block edits may be batched after a slot switch. Check the whole entry
    // layout, not the latest selected slot. Special blocks use their own actions.
    const extraBlocks = { sign: SIGN_BLOCK_ID, tnt: TNT_BLOCK_ID, carpet: CARPET_BLOCK_ID,
      fist: FIST_BLOCK_ID, thunderwood: THUNDERWOOD_ID };
    const applyBlockChange = (block, player, excludeSource, arenaRound) => {
      const key = blockEditKey(block);
      const previous = room.blockChanges.get(key);
      const placingCarpet = block.blockId === CARPET_BLOCK_ID;
      const editingCarpet = placingCarpet || previous?.blockId === CARPET_BLOCK_ID;
      const offBar = player.arenaHotbar && block.blockId !== 0 &&
        !player.arenaHotbar.some(item => (terrainBlocks[item]?.id ?? extraBlocks[item]) === block.blockId);
      if (offBar || block.blockId === BEDROCK_ID || block.blockId === terrainBlocks.diamondOre.id || block.blockId === ARENA_LEAF_ID || !canEdit(player, block, arenaRound) ||
          (editingCarpet && !player.carpetSupported) ||
          (placingCarpet && !isCarpetSupport(authoritativeEdit(room, { ...block, y: block.y - 1 }).blockId, isSolidBlockId))) {
        if (!excludeSource) sendJson(player.socket, {
          type: 'block_change', ...visibleEditedBlock(authoritativeEdit(room, block), player)
        });
        return;
      }
      if (isBedBlock(block.blockId) || isBedBlock(previous?.blockId)) {
        if (previous) sendJson(player.socket, { type: 'block_change', ...visibleBed(previous, player) });
        return;
      }
      if (block.blockId === LARGE_CASTLE_SPAWNER_ID || block.blockId === MONSTER_BLOCK_ID ||
          previous?.blockId === MONSTER_BLOCK_ID ||
          (previous?.blockId === LARGE_CASTLE_SPAWNER_ID && player.monsterBlocksSupported)) {
        if (!excludeSource && previous) sendJson(player.socket, {
          type: 'block_change', ...visibleMonsterBlock(
            visibleLargeCastleBlock(previous, player.largeCastleSupported), player.monsterBlocksSupported
          )
        });
        return;
      }
      if (block.blockId === SIGN_BLOCK_ID) {
        block.signId = crypto.randomUUID();
        block.text = '';
      }
      if (block.blockId === FIST_BLOCK_ID) block.fist = { epoch: crypto.randomUUID() };
      if (!previous && block.blockId===0 && player.questsSupported && !player.isDead &&
          Math.hypot(block.x-player.x,block.y-player.y,block.z-player.z)<4.2 &&
          naturalBlockId(block.x,block.y,block.z,room.blockChanges.wildPreserve)===51) {
        quests.minedLucky(player);
      }
      room.blockChanges.set(key, block);
      // A new accepted edit is a fresh placement even if the outbox merged a
      // removal and a replacement into a single entry with the original ID.
      if (previous?.fist || block.fist) {
        retireFistClaim(key, previous?.fist);
        broadcast({ type: 'fist_state', block });
      }
      publishBlockChange(block, player.id, excludeSource ? player.id : null);
      beds.edit(block);

      const above = { x: block.x, y: block.y + 1, z: block.z, blockId: 0 };
      const carpetKey = blockEditKey(above);
      if (!isCarpetSupport(block.blockId, isSolidBlockId) && room.blockChanges.get(carpetKey)?.blockId === CARPET_BLOCK_ID) {
        room.blockChanges.set(carpetKey, above);
        publishBlockChange(above);
      }
    };

    const tntSnapshot = (player) => {
      const owner = player.saveSession?.profileKey;
      return {
        serverNow: Date.now(),
        fuses: room.tnt.fuses,
        effects: room.tnt.effects,
        drops: room.tnt.drops.filter(drop => drop.owner === owner && drop.expiresAt > Date.now() &&
          (player.carpetSupported || drop.type !== 'carpet')),
        collected: room.profiles.get(owner)?.tntCollected ?? {}
      };
    };

    const publishTnt = () => {
      for (const player of room.players.values()) {
        if (player.joined) sendJson(player.socket, { type: 'tnt_state', tnt: tntSnapshot(player) });
      }
    };

    const commitTnt = (next, edits = [], guardUpdate, owner) => {
      if (edits.length && owner) {
        const changes = new Map(edits.map(edit => [blockEditKey(edit), edit]));
        const drops = [];
        for (const edit of edits) {
          const carpet = { x: edit.x, y: edit.y + 1, z: edit.z, blockId: 0 };
          const key = blockEditKey(carpet);
          if (changes.has(key) || arenaProtects(room.arena?.site, carpet.x, carpet.y, carpet.z) ||
              room.blockChanges.get(key)?.blockId !== CARPET_BLOCK_ID) continue;
          changes.set(key, carpet);
          let floor = edit.y - 1;
          for (; floor > 0; floor--) {
            const cell = { ...carpet, y: floor };
            const id = (changes.get(blockEditKey(cell)) ?? authoritativeEdit(room, cell)).blockId;
            if (isCarpetSupport(id, isSolidBlockId)) break;
          }
          drops.push({ id: crypto.randomUUID(), owner, type: 'carpet', x: carpet.x, y: floor + 0.72,
            z: carpet.z, expiresAt: Date.now() + TNT_DROP_LIFETIME_MS });
        }
        if (drops.length) {
          edits = [...changes.values()];
          next = { ...next, drops: [...next.drops, ...drops] };
        }
      }
      const previousTnt = room.tnt;
      const previousCastle = room.castle;
      const previousGuardDirty = room.castleGuardDirty;
      if (guardUpdate) {
        room.castle = guardUpdate.castle;
        room.castleGuardDirty = true;
      }
      const previousEdits = new Map();
      for (const edit of edits) {
        const key = blockEditKey(edit);
        previousEdits.set(key, room.blockChanges.get(key));
        room.blockChanges.set(key, edit);
      }
      room.tnt = next;
      if (saveRoom(room, guardUpdate?.settlements) === null) {
        room.tnt = previousTnt;
        room.castle = previousCastle;
        room.castleGuardDirty = previousGuardDirty;
        for (const [key, previous] of previousEdits) {
          if (previous) room.blockChanges.set(key, previous);
          else room.blockChanges.delete(key);
        }
        return false;
      }
      for (const [key, previous] of previousEdits) {
        if (!previous?.fist) continue;
        retireFistClaim(key, previous.fist);
        broadcast({ type: 'fist_state', block: room.blockChanges.get(key) });
      }
      if (edits.length) broadcast({ type: 'tnt_blocks', edits });
      for (const edit of edits) beds.edit(edit);
      publishTnt();
      return true;
    };

    const igniteRoomTnt = (player, { requestId, cell, arenaRound }) => {
      const owner = getActiveOwnerKey(room, player);
      if (!owner || !player.isActive || player.isDead || !isRequestId(requestId)) return;
      const result = (ok) => sendJson(player.socket, { type: 'tnt_ignite_result', requestId, ok });
      const id = requestId;
      if (room.tnt.ignitions.some(record => record.id === id && record.owner === owner)) return result(true);
      if (!isTntCoordinate(cell) || !canEdit(player, cell, arenaRound) ||
          Math.hypot(player.x - cell.x, player.y - cell.y, player.z - cell.z) > 5.1 ||
          room.blockChanges.get(blockEditKey(cell))?.blockId !== TNT_BLOCK_ID) return result(false);
      const next = igniteTntState(room.tnt, id, cell, owner, Date.now());
      if (!next) return result(false);
      const hadProfile = room.profiles.has(owner);
      if (!hadProfile) room.profiles.set(owner, sanitizeProfileData(null, player.name));
      const ok = commitTnt(next, [{ x: cell.x, y: cell.y, z: cell.z, blockId: 0 }], undefined, owner);
      if (!ok && !hadProfile) room.profiles.delete(owner);
      result(ok);
    };

    const stageTntGuardDamage = (fuse, hits) => {
      const castle = createCastleState(room.castle);
      const settlements = [];
      const liveHits = [];
      let changed = false;
      for (const hit of hits) {
        const slot = getCastleGuardSlot(castle, hit.id);
        if (slot === null) {
          liveHits.push(hit);
          continue;
        }
        const remaining = Math.max(0, Math.min(castle.guardHealth[slot], hit.hp) - hit.damage);
        if (!setCastleGuardHealth(castle, slot, remaining)) continue;
        changed = true;
        if (remaining > 0 || room.scoredMobIds.has(hit.id) || room.pendingMobSettlements.has(hit.id)) continue;
        const config = MOB_TYPES[CASTLE_GUARD_TYPES[slot]];
        const scoreValue = config.scoreValue ?? 25;
        const attacker = activeOwners(room).get(fuse.owner);
        const now = performance.now();
        const kill = {
          workshopVictim:{id:hit.id,typeKey:config.id,workshopSource:'other'},
          workshopRun:attacker && worldRules.current(attacker)?.runId,
          mobId: hit.id, ownerKey: fuse.owner, config, scoreValue, serverResolved: true,
          attackerId: attacker?.id, attackerName: attacker?.displayName ?? attacker?.name ?? room.profiles.get(fuse.owner)?.name ?? fuse.owner,
          assists: room.recentAssistHits.preview(hit.id, fuse.owner, scoreValue, now)
        };
        settlements.push({ kill, announce: () => {
          room.recentAssistHits.settle(hit.id, fuse.owner, scoreValue, now);
          announceMobKill(kill);
        } });
      }
      return { liveHits, guardUpdate: changed ? { castle, settlements } : undefined };
    };

    const detonateRoomTnt = (player, { id, cells, loot, hits }) => {
      if (!player.joined || player.id !== room.hostId || room.tnt.effects.length) return;
      const fuse = room.tnt.fuses.find(candidate => candidate.id === id);
      if (!fuse) return;
      if (!Array.isArray(cells) || cells.some(cell => {
        if (!cell) return true;
        const edit = room.blockChanges.get(blockEditKey(cell));
        return edit && visibleEditedBlock(edit, player).blockId !== cell.blockId;
      })) return;
      const terrain = player.carpetSupported ? cells : cells.map(cell => {
        const edit = room.blockChanges.get(blockEditKey(cell));
        return edit?.blockId === CARPET_BLOCK_ID ? { ...cell, blockId: CARPET_BLOCK_ID } : cell;
      });
      const blast = prepareTntDetonation(room.tnt, fuse, terrain, loot, crypto.randomUUID, Date.now(),
        cell => !canAffect(cell, fuse));
      if (!blast) return;
      const { liveHits, guardUpdate } = stageTntGuardDamage(fuse, readTntDamage(hits));
      if (liveHits.length) blast.state.effects = [{ fuse, hits: liveHits, hostId: player.id }];
      if (commitTnt(blast.state, blast.edits, guardUpdate, fuse.owner)) {
        broadcast({ type: 'tnt_exploded', fuse, hostId: player.id, ownerId: activeOwners(room).get(fuse.owner)?.id });
      }
    };

    const pickUpTntDrop = (player, id) => {
      const owner = getActiveOwnerKey(room, player);
      if (!owner || !player.isActive || player.isDead) return;
      const drop = room.tnt.drops.find(item => item.id === id && item.owner === owner && item.expiresAt > Date.now() &&
        (player.carpetSupported || item.type !== 'carpet'));
      if (!drop || Math.hypot(player.x - drop.x, player.y - 0.95 - drop.y, player.z - drop.z) > TNT_DROP_REACH) return;

      const previous = room.profiles.get(owner);
      const profile = sanitizeProfileData(previous, player.name);
      const collected = { ...profile.tntCollected, [drop.type]: (profile.tntCollected[drop.type] ?? 0) + 1 };
      room.profiles.set(owner, reconcileTntCollected(profile, collected));
      if (!commitTnt({ ...room.tnt, drops: room.tnt.drops.filter(item => item !== drop) })) {
        if (previous) room.profiles.set(owner, previous);
        else room.profiles.delete(owner);
      }
    };

    const publishWildlife = () => {
      broadcast({ type: 'wildlife_state', wildlife: room.wildlife });
      scheduleRoomSave(room);
    };

    const publishCastle = () => {
      broadcast({ type: 'castle_state', castle: room.castle });
      scheduleRoomSave(room);
    };

    const handlePlacementResult = (host, kind, msg) => {
      if (!host.joined || host.id !== room.hostId || typeof msg.targetId !== 'string') return;
      const key = placementKey(kind, msg.targetId, msg.requestId);
      const request = room.placementRequests.get(key);
      if (!request || request.hostId !== host.id || request.requestId !== msg.requestId) return;
      room.placementRequests.delete(key);
      const player = room.players.get(request.targetId);
      const finish = (result) => finishPlacement(room, request, result);
      const now = Date.now();
      if (getActiveOwnerKey(room, player) !== request.ownerKey) return;
      if (request.expiresAt <= now) return finish({ ok: false, reason: 'not_ready' });
      if (!player.isActive || player.isDead) return finish({ ok: false, reason: 'not_ready' });

      if (kind === 'animal_spawn') {
        const animal = msg.animal;
        if (!isValidPlacement(animal, request, 3, 4) || !spawnWildlifeNow(room.wildlife, animal)) {
          return finish({ ok: false, reason: 'no_space' });
        }
        publishWildlife();
        return finish({ ok: true, typeKey: animal.typeKey, name: ANIMAL_RULES[animal.typeKey].name });
      }

      if (!isValidPlacement(msg.position, request, 2, 3)) return finish({ ok: false, reason: 'no_space' });
      const previous = room.feiyuCompanions.get(request.ownerKey);
      const companion = summonFeiyu(previous, msg.position, msg.yaw, now);
      if (!companion) return finish({ ok: false, reason: 'cooldown' });
      room.feiyuCompanions.set(request.ownerKey, companion);
      if (saveRoom(room) === null) {
        if (previous) room.feiyuCompanions.set(request.ownerKey, previous);
        else room.feiyuCompanions.delete(request.ownerKey);
        return finish({ ok: false, reason: 'save_failed' });
      }
      player.nextFeiyuRespawnTryAt = 0;
      publishFeiyu(room);
      return finish({ ok: true });
    };

    const purchaseCompanionMode = (player, { requestId, mode }) => {
      if (!isRequestId(requestId)) return;
      const sendResult = (result) => {
        sendJson(player.socket, { type: 'feiyu_result', action: 'purchase', requestId, ...result });
      };
      const ownerKey = getActiveOwnerKey(room, player);
      if (!ownerKey || player.isDead) return sendResult({ ok: false, reason: 'not_ready' });
      const receipts = room.feiyuPurchaseReceipts.get(ownerKey);
      if (receipts?.includes(requestId)) return sendResult({ ok: true });
      if (player.slot !== 9) return sendResult({ ok: false, reason: 'staff_required' });

      const companion = room.feiyuCompanions.get(ownerKey);
      const balance = room.personalScores.get(ownerKey) ?? 0;
      const next = purchaseFeiyuMode(companion, balance, mode);
      if (!next.ok) return sendResult(next);
      const { x, y, z } = companion.position;
      if (Math.hypot(player.x - x, player.y - y - 1.3, player.z - z) > FEIYU_REACH) {
        return sendResult({ ok: false, reason: 'out_of_reach' });
      }
      room.personalScores.set(ownerKey, next.balance);
      room.feiyuCompanions.set(ownerKey, next.companion);
      room.feiyuPurchaseReceipts.set(ownerKey, appendReceipt(receipts, requestId));
      if (saveRoom(room) === null) {
        room.personalScores.set(ownerKey, balance);
        room.feiyuCompanions.set(ownerKey, companion);
        if (receipts) room.feiyuPurchaseReceipts.set(ownerKey, receipts);
        else room.feiyuPurchaseReceipts.delete(ownerKey);
        return sendResult({ ok: false, reason: 'save_failed' });
      }
      publishFeiyu(room);
      return sendResult({ ok: true });
    };

    const companionDamage = (ownerKey, companion, damage, now = Date.now()) => {
      const next = harmFeiyu(companion, damage, now);
      if (next === companion) return;
      room.feiyuCompanions.set(ownerKey, next);
      if (next.hp === 0) saveRoom(room);
      else scheduleRoomSave(room, 500);
      publishFeiyu(room);
    };

    const readMobHit = (msg, targetKey) => {
      if (!Number.isFinite(msg.damage) || msg.damage <= 0 || msg.damage > 100) return null;
      const { volleyId, arrowIndex } = msg;
      if (!isMobId(volleyId) || !Number.isInteger(arrowIndex) || arrowIndex < 0 || arrowIndex > 2) return {};
      if (!rememberEvent(room.mobHitEvents, JSON.stringify([targetKey, volleyId, arrowIndex]))) return null;
      return { volleyId, arrowIndex };
    };

    const commitCastle = (castle, profileKey, profile, placedBlocks) => {
      const previousCastle = room.castle;
      const previousProfile = room.profiles.get(profileKey);
      const previousBlocks = room.blockChanges;
      room.castle = castle;
      if (profile === null) room.profiles.delete(profileKey);
      else if (profile) room.profiles.set(profileKey, profile);
      if (placedBlocks) {
        room.blockChanges = new RoomBlocks(previousBlocks);
        for (const edit of placedBlocks) room.blockChanges.set(blockEditKey(edit), edit);
      }
      if (saveRoom(room) !== null) {
        const update = { type: 'castle_state', castle: room.castle };
        if (placedBlocks) {
          for (const client of room.players.values()) {
            if (client.atomicCastleGeneration) {
              sendJson(client.socket, { ...update, blocks: placedBlocks });
            } else {
              for (const edit of placedBlocks) sendJson(client.socket, { type: 'block_change', ...edit });
              sendJson(client.socket, update);
            }
          }
        } else {
          broadcast(update);
        }
        return true;
      }
      room.castle = previousCastle;
      room.blockChanges = previousBlocks;
      if (previousProfile) room.profiles.set(profileKey, previousProfile);
      else if (profile) room.profiles.delete(profileKey);
      return false;
    };

    const removePlayer = (id, forMatch = false, connection) => {
      const player = room.players.get(id) ?? connection;
      if (!player || player.removed) return;
      access?.cancelPending?.(player);
      if (room.connecting.delete(player)) {
        player.removed = true;
        access?.disconnect(player);
        unloadEmpty(room);
        return;
      }
      worldRules.leave(player);
      worldWorkshop.remove(player);
      feiyuAi.remove(player);
      feiyuGather.removePlayer(player, getActiveOwnerKey(room, player));
      if (!forMatch) {
        player.removed = true;
        room.arcade?.remove(player);
        access?.disconnect(player);
        if (player.inGame) return;
      }
      community.disconnect(player);
      team.disconnect(player);
      room.players.delete(id);
      sleds.remove(player);
      doors.remove(id);
      beds.remove(player);
      pollution.remove(id);
      monsterBlocks.remove(id);
      for (const [key, request] of room.placementRequests) {
        if (request.targetId === id) room.placementRequests.delete(key);
      }
      if (player.joined && !held(room) && !Array.from(room.players.values()).some((member) => member.joined)) {
        room.weather = null;
      }
      broadcast({ type: 'player_leave', id, name: player.displayName ?? player.name });

      if (room.hostId === id) {
        const next = room.players.keys().next();
        room.hostId = next.done ? null : next.value;
        largeCastle.resetClock();
        resetClock(room);
        if (room.hostId) {
          broadcast({ type: 'host_change', worldMode: room.worldMode, capabilities: room.capabilities,
            dayNight: room.dayNight, hostId: room.hostId, wildlife: room.wildlife, castle: room.castle,
            largeCastleKingHealth: room.largeCastle?.kingHealth });
          const nextHost = room.players.get(room.hostId);
          if (nextHost) feiyuGather.syncAllToHost(nextHost);
        }
      }

      largeCastle.refreshPresence();
      if (player.joined) publishFeiyu(room);

      console.log(`[MP-LEAVE] ${player.id} -> ${formatRoomSummary(room)}`);

      if (!forMatch && room.players.size === 0) {
        if (room.dirty || room.saveTimer) saveRoom(room);
        else unloadEmpty(room);
      }
    };

    const disconnectPlayer = (player, message) => {
      removePlayer(player.id, false, player);
      if (message) sendJson(player.socket, message);
      player.socket.end();
      setTimeout(() => player.socket.destroy(), 300).unref();
    };

    const claimProfile = (player, name, resumeToken) => {
      const profileKey = normalizeProfileKey(name);
      if (access && profileKey !== player.grant.user.owner) return null;
      const sessions = room.profileSaveSessions;
      const previous = sessions.get(profileKey);
      const resumed = Boolean(previous && previous.tokenHash === saveSessionTokenHash(resumeToken));
      if (typeof resumeToken === 'string' && previous && !resumed) {
        disconnectPlayer(player, { type: 'kicked_duplicate', name });
        return null;
      }
      if (player.saveSession?.profileKey === profileKey && player.saveSession === previous) {
        player.name = name;
        return { session: previous, token: player.saveSessionToken, resumed: true };
      }

      const keepSession = resumed && player.retrySafeSaveSessions;
      const token = keepSession ? resumeToken : crypto.randomUUID();
      const session = keepSession
        ? previous
        : { profileKey, tokenHash: saveSessionTokenHash(token), savedSequence: 0 };
      const oldSession = player.saveSession;
      const releasesOldProfile = oldSession && ownsProfile(room, player, oldSession.profileKey);

      if (player.admit || session !== previous || releasesOldProfile || (room.privateWorld && room.dirty)) {
        if (releasesOldProfile) sessions.delete(oldSession.profileKey);
        sessions.set(profileKey, session);
        const persist = () => saveRoom(room) !== null;
        const admitted = player.admit ? player.admit(persist) : persist();
        player.admit = null;
        if (!admitted) {
          if (previous) sessions.set(profileKey, previous);
          else sessions.delete(profileKey);
          if (releasesOldProfile) sessions.set(oldSession.profileKey, oldSession);
          disconnectPlayer(player);
          return null;
        }
      }

      // A profile switch is also a departure from the previous owner's
      // task queue, even when the underlying socket remains connected.
      if (releasesOldProfile) feiyuGather.removePlayer(player, oldSession.profileKey);

      player.name = name;
      player.color = pickColorForName(name, player.seq);
      const profile = room.profiles.get(profileKey);
      player.weaponTier = readWeaponTier(profile);
      player.slot = profile?.activeSlot ?? 0;
      const heldItem = profile?.hotbar[player.slot - 1];
      player.heldItemKey = heldItem && profile.inventory[heldItem] > 0 ? heldItem : null;
      player.saveSession = session;
      player.saveSessionToken = token;
      for (const other of [...room.players.values()]) {
        if (other !== player && other.joined && normalizeProfileKey(other.name) === profileKey) {
          // The session has already been reassigned, so getActiveOwnerKey
          // may no longer resolve the displaced connection during removal.
          feiyuGather.removePlayer(other, profileKey);
          disconnectPlayer(other, { type: 'kicked_duplicate', name: other.name });
        }
      }
      return { session, token, resumed };
    };

    const canPlay = p => {
      const key = getActiveOwnerKey(room,p);
      const game = room.questRuntime?.game;
      return !!(key && p.arcId && p.isActive && !p.isDead && !p.isCrouching && p.hp > 0 &&
        !p.sledSeat && !p.snowRide && !arena.inArena(p) && !team.duelPlayer(p) &&
        !game?.members.has(key) && !game?.escort.run?.members.has(key) &&
        !p.grant?.lease?.finish && !p.grant?.lease?.ending &&
        !room.beds.beds.some(b=>b.sleeper?.actor===key) &&
        !(room.profiles.get(key)?.potionEffects?.invisibilityPotion>Date.now()));
    };

    function nearOwner(player,owner) {
      const target = [...room.players.values()].find(p => p.joined && p.grant?.user.host && !p.isDead);
      if (!target) return;
      const spot = rallySpot({room,source:player,target,
        read:(x,y,z)=>authoritativeEdit(room,{x,y,z}).blockId,
        blocked:p=>!canBuild(landAt(room,p),owner) || team.blocked(p) ||
          authoritativeEdit(room,{x:p.x,y:p.y-PLAYER_HEIGHT-.5,z:p.z}).blockId === terrainBlocks.cactus.id});
      if (spot && !spot.risk.arena && !spot.risk.ids.length) return {x:spot.x,y:spot.y,z:spot.z};
    }

    const handleMessage = (player, msg) => {
      if (!msg || typeof msg.type !== 'string' || player.removed || player.arcReturning ||
        (room.players.get(player.id) !== player && !room.connecting.has(player) && !room.arcade?.owns(player))) return;
      // Unclaimed invitations load only the spawn terrain. This is not a join:
      // no profile, clock, membership, broadcasts or simulation privileges.
      if (room.connecting.has(player) && msg.type === 'world_prepare') {
        try {
          if (player.spawnNonce || !access?.prepare?.(player,msg)) return disconnectPlayer(player);
          const {lease,user} = player.grant;
          // The last init may have been lost after the transaction committed.
          if (lease.seated) return sendJson(player.socket,{type:'world_admitted'});
          if (lease.preparing && lease.preparing !== player) return disconnectPlayer(player);
          lease.preparing = player;
          player.spawnNonce = crypto.randomUUID();
          if (!room.profiles.has(user.owner)) player.preparedSpawn = nearOwner(player,user.owner);
          const position = room.profiles.get(user.owner)?.position ?? player.preparedSpawn;
          const x = position?.x ?? 32, z = position?.z ?? 32;
          const blocks = [];
          for (const block of room.blockChanges.values()) {
            if (Math.abs(block.x-x) > 32 || Math.abs(block.z-z) > 32) continue;
            const {x:bx,y,z:bz,blockId} = block;
            blocks.push({x:bx,y,z:bz,blockId});
          }
          const key = [Math.floor(x/32)*32,Math.floor(z/32)*32].join(',');
          const wildPreserve = (room.blockChanges.wildPreserve ?? []).filter(v => v === key || v === 'v1:'+key);
          sendJson(player.socket,{type:'world_prepare',nonce:player.spawnNonce,x,z,blocks,wildPreserve});
          return;
        } catch { return disconnectPlayer(player); }
      }
      if (room.connecting.has(player) && (msg.type !== 'join' || msg.privateWorldV1 !== true ||
          msg.worldModesSupported !== true || msg.profileSaveSessions !== true)) {
        return disconnectPlayer(player, {type:'account_end', message:'私人世界需要新版客户端，请刷新页面后重新加入'});
      }
      if (access) {
        let authorized;
        try {
          if (access.worldsEnabled) checkWorldFile(room);
        } catch {
          return disconnectPlayer(player,{type:'account_end',message:'世界存档已变更，请联系管理员恢复'});
        }
        try {
          authorized = access.verify(player, msg);
        }
        catch { return disconnectPlayer(player, {type:'account_end', message:'暂时无法验证身份，请稍后再试'}); }
        if (authorized === null) return;
        const user = player.grant.user;
        if (!authorized || user.room !== room.key || !!user.privateWorld !== room.privateWorld ||
            (player.joined && player.saveSession?.profileKey !== user.owner)) {
          disconnectPlayer(player, {type:'account_end', message:'登录已失效，请重新登录'});
          return;
        }
        if (msg.name !== undefined && msg.name !== player.grant.user.owner &&
            ['request_profile','save_progress','request_sync','reset_profile','weapon_upgrade','weapon_awaken'].includes(msg.type)) return;
      }
      if (room.connecting.has(player)) {
        if (msg.name !== player.grant.user.owner) return disconnectPlayer(player);
        room.connecting.delete(player);
        room.players.set(player.id, player);
        room.hostId ??= player.id;
      }
      if (paused(room) && msg.type !== 'join' && msg.type !== 'save_progress') return;

      if (msg.type === 'world_workshop') {
        if (player.worldRulesV2 && ['start','stop','vote','pickup','drink'].includes(msg.action)) {
          worldRules.request(player,msg);
          return;
        }
        const canUse = () => !paused(room) && inWorld(player);
        // The account lease or owning socket may have changed while the model was responding.
        worldWorkshop.handle(player, msg, canUse, () => access.verify(player, msg))
          .catch(() => {}); // Fail closed if the account service cannot revalidate the connection.
        return;
      }
      if (msg.type === 'feiyu_ai') {
        if (!validWorkshopId(msg.requestId)) return;
        const action = msg.action === 'status' || msg.action === 'command' ? msg.action : undefined;
        const restricted = player.joined && (arena.inArena(player) || team.duelPlayer(player));
        if (restricted) {
          if (action) sendJson(player.socket, { type: 'feiyu_ai', action, requestId: msg.requestId, enabled: false, remaining: 0, error: '竞技场内不能指挥大肥鱼。' });
          return;
        }
        const canUse = () => !paused(room) && inWorld(player);
        feiyuAi.handle(player, msg, canUse, () => access.verify(player, msg)).catch(() => {});
        return;
      }
      const restricted = player.joined && (arena.inArena(player) || team.duelPlayer(player));
      if (restricted) {
        switch (msg.type) {
          case 'team_ping':
          case 'weapon_awakened':
          case 'request_spawn_mob':
          case 'wildlife_spawn':
          case 'reset_profile':
          case 'feiyu_task':
          case 'feiyu_harvest':
            return;
          case 'time_sync':
            if (msg.action !== 'heartbeat') return;
            break;
          case 'feiyu_summon':
          case 'animal_spawn_request':
            return sendPlacementResult(player, { kind: msg.type === 'feiyu_summon' ? msg.type : 'animal_spawn',
              requestId: msg.requestId }, { ok: false, reason: 'not_ready' });
          case 'feiyu_purchase':
            return sendJson(player.socket, { type: 'feiyu_result', action: 'purchase',
              requestId: msg.requestId, ok: false, reason: 'not_ready' });
          case 'bed_action':
            if (msg.action === 'sleep') return sendJson(player.socket, { type: 'bed_result',
              id: msg.id, action: 'sleep', ok: false, reason: 'not_ready' });
            break;
        }
      }
      if (msg.type==='arcade' && player.joined) {
        if (!player.arcId && player.grant) {
          sendJson(player.socket,{ type:'arcade', what:'notice', message:'请刷新至新版后进入小游戏' });
          return;
        }
        room.arcade?.handle(player,msg);
        return;
      }
      if (player.inGame) {
        if (msg.type==='save_progress' && msg.handover) {
          access?.complete(player,msg,room.arcade?.handover(player));
        }
        return;
      }
      if (player.arcLock) return;
      if (!room.capabilities.manual && player.joined) {
        const manual = ['request_spawn_mob', 'animal_spawn_request', 'wildlife_spawn'].includes(msg.type);
        if (manual || (msg.type === 'time_sync' && !acceptHeartbeat(room, player, msg))) {
          sendJson(player.socket, { type: msg.type === 'animal_spawn_request' ? 'animal_spawn_result' : 'world_denied',
            reason: 'survival', worldMode: room.worldMode, dayNight: room.dayNight,
            requestId: isRequestId(msg.requestId) ? msg.requestId : undefined, ok: false });
          return;
        }
      }
      switch (msg.type) {
        case 'join': {
          const cleanName =
            String(msg.name || `玩家${player.seq}`).trim().slice(0, 16) || `玩家${player.seq}`;
          if (player.joined) break;
          player.worldModesSupported = msg.worldModesSupported === true;
          if (!room.capabilities.manual && !player.worldModesSupported) {
            disconnectPlayer(player, { type: 'account_end', message: '生存世界需要新版客户端，请刷新页面后重新加入' });
            break;
          }
          if (player.id === room.hostId) resetClock(room);
          player.usesSaveSessions = msg.profileSaveSessions === true;
          player.combatSupported = player.usesSaveSessions && msg.combatSupported === true;
          player.arenaSupported = player.combatSupported && msg.arenaSupported === true;
          player.arenaLayoutSupported = player.arenaSupported && msg.arenaLayoutSupported === true;
          player.signsSupported = msg.signsSupported === true;
          player.arenaNoticeSupported = player.arenaLayoutSupported && msg.arenaNoticeSupported === true;
          player.carpetSupported = player.combatSupported && msg.carpetSupported === true;
          player.salvageSupported = player.usesSaveSessions && msg.salvageSupported === true;
          player.batchCraftSupported = player.salvageSupported && msg.batchCraftSupported === true;
          player.armorSupported = player.usesSaveSessions && msg.armorSupported === true;
          player.crouchSupported = msg.crouchSupported === true;
          player.retrySafeSaveSessions = player.usesSaveSessions && msg.retrySafeSaveSessions === true;
          if (!room.privateWorld && player.grant?.user.legacy && !room.profiles.has(player.grant.user.owner)) {
            disconnectPlayer(player, {type:'account_end', message:'原存档无法读取，请联系管理员'});
            break;
          }
          const owner = normalizeProfileKey(cleanName);
          let match;
          if (access && player.grant && (msg.arcadeV1 || room.arcade ||
              fs.existsSync(path.join(saveDir,'.arcade','arcade.sqlite')))) {
            try {
              room.arcade ??= openArcade({room, saveDir, saveRoom, sendJson, allow:canPlay,
                paused:()=>paused(room), now:simulationNow(Date.now),
                stillAuthorized:(p,m)=>!paused(room) && access.verify(p,m),
                detach:c=>removePlayer(c.id,true)});
              player.workshopV1=msg.workshopV1===true;
              player.workshopV2=player.workshopV1&&msg.workshopV2===true;
              match = room.arcade.identify(player,!player.admit);
              // Previous clients cannot render a series interval, a draft or
              // the thunder arena. Keep their world usable until a refresh.
              if ((match.workshopV2 && !player.workshopV2) || (match.workshop && !player.workshopV1) || !msg.arcadeV2 || msg.arcadeP4 !== true || process.env.MC_ARCADE === 'off' && !match.resume) {
                if (match.resume) {
                  disconnectPlayer(player,{type:'account_end',message:'比赛进行中，请刷新到新版继续'});
                  break;
                }
                player.arcId=null;
                match.deferred=false;
              }
            } catch {
              if (fs.existsSync(path.join(saveDir,'.arcade','arcade.sqlite'))) {
                disconnectPlayer(player,{type:'account_end',message:'比赛档正在恢复，请稍后再试'});
                break;
              }
            }
          }
          const claim = claimProfile(player, cleanName, match?.restore ? undefined : msg.saveSession);
          if (!claim) break;
          if (match?.deferred) {
            try { room.arcade.identify(player); }
            catch { player.arcId=null; } // The world is playable without the optional arcade.
          }
          if (access && !room.guides.has(owner)) {
            room.guides.set(owner, room.profiles.has(owner) ? 'skipped' : 'active');
          }
          if (match?.restore && !match.resume) room.arcade.restored(player);
          player.atomicCastleGeneration = msg.atomicCastleGeneration === true;
          player.questsSupported = msg.questsSupported === true;
          player.questV3 = msg.questV3 === true;
          player.lastTeam=null;
          player.teamIdle=false;
          player.p4=msg.p4===true && player.usesSaveSessions;
          player.questP4 = player.questV3 && msg.questP4===true;
          player.lastQuest = player.personalVersion = player.personalRide = undefined;
          player.sledTeam = msg.sledTeam === true;
          player.largeCastleSupported = msg.largeCastleSupported === true;
          player.monsterBlocksSupported = msg.monsterBlocksSupported === true;
          player.bedsSupported = msg.bedsSupported === true;
          player.community = msg.community === true && !!player.grant && player.p4;
          player.roomDoorActions = msg.roomDoorActions === true;
          player.durableDoorDrops = player.usesSaveSessions && msg.durableDoorDrops === true;
          if (Number.isFinite(msg.x)) player.x = msg.x;
          if (Number.isFinite(msg.y)) player.y = msg.y;
          if (Number.isFinite(msg.z)) player.z = msg.z;
          if (Number.isFinite(msg.yaw)) player.yaw = msg.yaw;
          if (Number.isFinite(msg.pitch)) player.pitch = msg.pitch;
          player.worldRulesV2 = !!player.grant && player.combatSupported && msg.worldRulesV2 === true;
          player.worldInventions = player.worldRulesV2 && msg.worldInventions === true;
          player.worldPowers = player.worldInventions && msg.worldPowers === true;
          worldRules.join(player);
          player.joined = true;
          player.publishAppearance = () => publishPlayer(player);
          try { access?.joined?.(player); }
          catch { return disconnectPlayer(player, {type:'account_end', message:'未能确认入场，请重试'}); }
          room.weather ??= { schedule: new WeatherSchedule(), running: false, nextTarget: 0 };

          largeCastle.upgrade();
          const savedProfile = room.profiles.get(claim.session.profileKey) || null;
          let visitorSpawn;
          if ((room.privateWorld || player.spawnNonce) && !player.grant.user.host && !savedProfile && !match?.resume) {
            visitorSpawn = player.spawnNonce ? player.preparedSpawn : nearOwner(player,owner);
            if (visitorSpawn) Object.assign(player,visitorSpawn);
          }
          combat.loadPlayer(player, savedProfile);
          if (!match?.resume) { arena.ensure(player); arena.updatePresence(player); }

          if (pruneWildlifeDrops(room.wildlife)) publishWildlife();

          sendJson(player.socket, {
            type: 'init', worldRulesV2:player.worldRulesV2, worldPowers:player.worldPowers, workshopV2:!!(player.arcId&&player.workshopV2), workshopV1:!!(player.arcId&&player.workshopV1), arcadeV1:!!player.arcId, arcadeV2:!!player.arcId, inArcade:!!match?.resume, restoredArcade:!!match?.restore, worldMode: room.worldMode, capabilities: room.capabilities, toggleSync: true,
            guideStatus: room.guides.get(owner),
            selfId: player.id,
            hostId: room.hostId,
            visitorSpawn,
            profileName: cleanName,
            privateSavedAt: room.privateWorld ? room.confirmedTimes.get(owner) : undefined,
            saveSession: claim.token,
            saveSessionSequence: claim.session.savedSequence,
            saveSessionResumed: claim.resumed,
            doorReceipt: claim.session.doorReceipt,
            combat: combatSnapshot(player),
            arena: player.arenaSupported ? arena.snapshot(player) : undefined,
            arenaNotice: notice.snapshot(player),
            homes: community.snapshot(player),
            salvageSupported: player.salvageSupported,
            batchCraftSupported: player.batchCraftSupported,
            ...(player.p4?{p4:true,lineReceipt:claim.session.lineReceipt}:{}),
            craftReceipt: player.batchCraftSupported ? claim.session.craftReceipt : undefined,
            armorSupported: player.armorSupported,
            beds: player.bedsSupported ? beds.snapshot() : undefined,
            bedReceipt: claim.session.bedReceipt,
            pollutionReceipt: claim.session.pollutionReceipt,
            monsterBlocksSupported: true,
            monsterBlockReceipt: claim.session.monsterBlockReceipt,
            pollution: pollutionSnapshot(),
            doorDrops: player.durableDoorDrops ? doors.snapshot(player) : undefined,
            players: Array.from(room.players.values())
              .filter((p) => p.id !== player.id && p.joined)
              .map(p => serializePlayer(room, p)),
            wildPreserve:room.blockChanges.wildPreserve,
            blocks: Array.from(room.blockChanges.values(), block => visibleEditedBlock(block, player)),
            largeCastleSite: player.largeCastleSupported ? room.largeCastle?.site ?? null : undefined,
            largeCastleKingHealth: player.largeCastleSupported ? room.largeCastle?.kingHealth : undefined,
            largeCastleExhausted: player.largeCastleSupported
              ? room.largeCastle?.progress.count === LARGE_CASTLE_SPAWN_LIMIT : undefined,
            dayNight: room.dayNight,
            weather: weatherSnapshot(room.weather),
            sharedScore: room.sharedScore,
            feiyu: feiyuSnapshot(room, player),
            wildlife: room.wildlife,
            castle: room.castle,
            tnt: tntSnapshot(player),
            atomicCastleGeneration: true,
            worldPersisted: true,
            worldSavedAt: room.savedAt || null,
            savedProfile
          });

          if (match?.resume && room.arcade.attach(player)) break;
          broadcast({ type: 'player_join', player: serializePlayer(room, player) }, player.id);
          publishFeiyu(room);
          // A public-room socket can be elected host before completing join.
          if (room.hostId === player.id) feiyuGather.syncAllToHost(player);
          console.log(`[MP-JOIN] ${player.id} -> ${formatRoomSummary(room)}`);
          break;
        }

        case 'home_action': community.request(player,msg); break;
        case 'chat_send': community.chat(player,msg); break;
        case 'team_ping':
        case 'duel_action':
          team.action(player,msg);break;
        case 'line_begin':
        case 'line_query':
        case 'line_commit': {
          if (!player.p4) break;
          const reply=lineAction({...inventoryContext,canEdit,publish:edit=>publishBlockChange(edit),
            read:(x,y,z)=>authoritativeEdit(room,{x,y,z}).blockId},player,msg);
          sendJson(player.socket,{type:'line_result',...reply});
          break;
        }
        case 'rally_request': {
          if (!player.questP4 || !isRequestId(msg.request)) break;
          const reply=rallyRequest({...inventoryContext,excluded:team.excluded,blocked:team.blocked,read:(x,y,z)=>authoritativeEdit(room,{x,y,z}).blockId},player,msg);
          sendJson(player.socket,{type:'rally_result',request:msg.request,...reply});
          break;
        }
        case 'quest_action':
          quests.handle(player, msg);
          if (player.joined && ['wear','removeTitle'].includes(msg.action)) publishPlayer(player);
          break;

        case 'sled_action':
          sleds.action(player, msg);
          break;
        case 'player_update': {
          if (!player.joined) break;
          const wasDead = player.isDead;
          const oldHp = player.hp;
          // Updates sent before a workshop move still carry the old coordinates.
          const caughtUp = !player.workshopMotionId || msg.workshopMotionId === player.workshopMotionId;
          if (caughtUp && !player.sledSeat && (player.arenaPositionRound === undefined || msg.arenaRound >= player.arenaPositionRound)) {
            player.arenaPositionRound = undefined;
            if (Number.isFinite(msg.x)) player.x = msg.x;
            if (Number.isFinite(msg.y)) player.y = msg.y;
            if (Number.isFinite(msg.z)) player.z = msg.z;
          }
          if (Number.isFinite(msg.yaw)) player.yaw = msg.yaw;
          if (Number.isFinite(msg.pitch)) player.pitch = msg.pitch;
          if (Number.isInteger(msg.slot) && msg.slot >= 0 && msg.slot <= BOW_SLOT) {
            if (msg.slot !== BOW_SLOT) combat.clearDraw(player);
            player.slot = msg.slot;
            player.heldItemKey = Object.hasOwn(msg, 'heldItemKey')
              ? (HOTBAR_KEYS.includes(msg.heldItemKey) && msg.slot > 0 && msg.slot < 9 ? msg.heldItemKey : null)
              : undefined;
          }
          if (!player.combatSupported && Number.isFinite(msg.maxHp)) player.maxHp = msg.maxHp;
          team.position(player,msg);
          const acceptsHealth = (!team.duelPlayer(player) || team.fighting(player)) &&
            (!player.combatSupported || (msg.combatVersion === player.combatVersion && !player.pvpDead));
          if (acceptsHealth && Number.isFinite(msg.hp)) {
            const healing = room.profiles.get(player.saveSession?.profileKey)?.wildlifeHealing ?? 0;
            const pendingHealing = Object.hasOwn(msg, 'wildlifeHealing')
              ? Math.max(0, healing - readWildlifeHealing(msg.wildlifeHealing)) : 0;
            player.hp = Math.max(0, Math.min(player.maxHp, msg.hp + pendingHealing));
          }
          if (acceptsHealth && typeof msg.isDead === 'boolean') player.isDead = msg.isDead;
          if (typeof msg.isActive === 'boolean') player.isActive = msg.isActive;
          if (msg.workshopSelecting === true) player.workshopSelecting = true;
          if (msg.workshopSelecting === false && player.isActive) player.workshopSelecting = false;
          player.workshopPaused = msg.workshopPaused === true || msg.weatherActive === false;
          if (player.snowRide && player.snowRide!==msg.snowRide && player.personalRide?.group!=='duo') player.personalRide=undefined;
          player.snowRide = !player.isDead && inPark(player.x, player.z) &&
            ['slide', 'ski', 'sled'].includes(msg.snowRide) ? msg.snowRide : null;
          player.isCrouching = player.crouchSupported && player.isActive && !player.isDead &&
            msg.weatherActive !== false && msg.isCrouching === true;
          team.withdraw(player);
          sleds.update(player, msg);
          if (player.arenaSupported) {
            arena.ensure(player);
            arena.updatePresence(player, msg.entryHotbar);
            if (player.arenaHotbar && player.heldItemKey !== player.arenaHotbar[player.slot - 1]) {
              player.heldItemKey = null;
            }
          }
          if (team.fighting(player) && (player.isDead || player.hp<=0)) {
            player.hp=oldHp;player.isDead=false;
            team.settle([getActiveOwnerKey(room,player)]);
          }
          if (!wasDead && player.isDead) {
            const key = getActiveOwnerKey(room,player);
            const profile = room.profiles.get(key);
            const effects = profile?.potionEffects;
            if (profile) profile.potionEffects = {};
            const cleanup = player.arenaSupported && arena.stageDeath(player,msg.arenaRound);
            const journal = quests.stage([{target:player,key}],'other',!!cleanup);
            if (saveRoom(room) === null) {
              journal.rollback();
              if (cleanup) cleanup.rollback();
              player.isDead = wasDead;
              player.hp = oldHp;
              if (profile) profile.potionEffects = effects;
            } else {
              journal.commit();
              if (cleanup) cleanup.commit();
            }
          }
          if (!wasDead && (player.isDead || player.hp <= 0)) {
            room.encounters.clearPowers?.(player);
            room.worldRules.invalidate();
          }
          if (!player.isActive || player.isDead || msg.weatherActive === false) combat.clearDraw(player);
          player.weatherActive = player.isActive && msg.weatherActive !== false &&
            Math.abs(player.x) <= Number.MAX_SAFE_INTEGER - 3 &&
            Math.abs(player.z) <= Number.MAX_SAFE_INTEGER - 3;
          player.weatherUpdatedAt = performance.now();
          if (player.carpetSupported) updateCarpetHealing(room, player, player.weatherUpdatedAt);
          if (room.largeCastle) largeCastle.refreshPresence();
          if (Number.isFinite(msg.swingSeq)) player.swingSeq = msg.swingSeq;
          publishPlayer(player);
          break;
        }

        case 'armor_action':
          if (player.joined) armorAction(player, msg);
          break;

        case 'craft_batch':
        case 'craft_salvage':
          if (player.joined) salvage(player, msg);
          break;

        case 'combat_toggle_sync':
        case 'combat_toggle':
        case 'combat_melee':
        case 'combat_respawn':
        case 'bow_start':
        case 'bow_end':
        case 'combat_throw':
        case 'bow_fire':
        case 'bow_craft':
          if (!team.duelPlayer(player) || (team.fighting(player) && msg.arenaRound===room.arena?.round) ||
              ['bow_end','combat_toggle_sync'].includes(msg.type)) combat.handle(player, msg);
          break;

        case 'weapon_awakened': {
          const profileKey = normalizeProfileKey(msg.name || player.name);
          if (!ownsProfile(room, player, profileKey)) break;
          const prev = room.profiles.get(profileKey);
          const next = sanitizeProfileData(
            {
              ...(prev || {}),
              name: msg.name || player.name,
              weaponTier: Math.max(1, readWeaponTier(prev)),
              updatedAt: Date.now()
            },
            msg.name || player.name
          );
          room.profiles.set(profileKey, next);
          player.weaponTier = next.weaponTier;
          scheduleRoomSave(room, 600);
          broadcast({ type: 'weapon_awakened', name: player.name, weaponTier: next.weaponTier }, player.id);
          break;
        }

        case 'weapon_upgrade': {
          const { requestId, targetTier, saveSession, saveSequence } = msg;
          if (!isRequestId(requestId)) break;
          const profileKey = normalizeProfileKey(player.name);
          const respond = (result) => sendJson(player.socket, {
            type: 'weapon_upgrade_result', requestId, profileName: player.name, ...result
          });
          const session = player.saveSession;
          if (restricted || !ownsProfile(room, player, profileKey) || profileKey !== normalizeProfileKey(msg.name) ||
              !saveSession || saveSession !== player.saveSessionToken || !Number.isSafeInteger(saveSequence)) {
            respond({ ok: false, reason: 'not_ready' });
            break;
          }
          const previous = room.profiles.get(profileKey);
          const bow = msg.bow === true;
          const tier = bow ? readBowTier(previous) : readWeaponTier(previous);
          const receipt = session.weaponUpgradeReceipt;
          const cost = (bow ? BOW_TIERS : WEAPON_TIERS)[targetTier]?.cost;
          if (receipt?.requestId === requestId) {
            if (Boolean(receipt.bow) === bow && receipt.saveSequence === saveSequence &&
                receipt.weaponTier === targetTier && tier >= targetTier) {
              respond({ ok: true, weaponTier: targetTier, cost, savedAt: room.savedAt });
            } else {
              respond({ ok: false, reason: 'stale' });
            }
            break;
          }
          if (!acceptsSaveSequence(session, saveSequence)) {
            respond({ ok: false, reason: 'stale' });
            break;
          }
          if (targetTier !== tier + 1 || !cost) {
            respond({ ok: false, reason: 'invalid_tier' });
            break;
          }
          const saved = readProfileForSave(room, profileKey, msg, player.name);
          if (saved.inventory.coal < cost || saved.inventory.iron < cost) {
            respond({ ok: false, reason: 'insufficient_materials' });
            break;
          }
          if (bow) saved.bowTier = targetTier;
          else {
            saved.weaponTier = targetTier;
            saved.isWeaponAwakened = true;
          }
          saved.inventory.coal -= cost;
          saved.inventory.iron -= cost;
          const previousSequence = session.savedSequence;
          session.savedSequence = saveSequence;
          session.weaponUpgradeReceipt = { requestId, saveSequence, weaponTier: targetTier, bow };
          room.profiles.set(profileKey, saved);
          const savedAt = saveRoom(room);
          if (savedAt === null) {
            if (previous) room.profiles.set(profileKey, previous);
            else room.profiles.delete(profileKey);
            session.savedSequence = previousSequence;
            session.weaponUpgradeReceipt = receipt;
            respond({ ok: false, reason: 'save_failed' });
            break;
          }
          if (!bow) player.weaponTier = targetTier;
          respond({ ok: true, weaponTier: targetTier, cost, savedAt });
          publishPlayer(player);
          break;
        }

        case 'guide_action': {
          const key = player.grant?.user.owner;
          if (!key || !ownsProfile(room, player, key) || !['skip','replay'].includes(msg.action)) break;
          const before = room.guides.get(key);
          const next = msg.action === 'skip' ? 'skipped' : 'active';
          room.guides.set(key, next);
          const ok = before === next || saveRoom(room) !== null;
          if (!ok) room.guides.set(key, before);
          sendJson(player.socket, {type:'guide_state', ok, status:room.guides.get(key)});
          break;
        }
        case 'save_progress': {
          const targetName = String(msg.name || player.name || '').trim().slice(0, 16) || player.name;
          const profileKey = normalizeProfileKey(targetName);
          if (!ownsProfileWrite(room, player, profileKey, msg)) break;
          const previousProfile = room.profiles.get(profileKey);
          const importing = !previousProfile;
          const previousInvisibility = room.profiles.get(profileKey)?.potionEffects?.invisibilityPotion;
          const previousSequence = player.saveSession.savedSequence;
          if (!coversEdits(room,profileKey,msg)) {
            saveAck(room,player,msg,null,'blocks');
            if (msg.handover) access?.complete(player,msg,false);
            break;
          }
          if (msg.privateProgress && (msg.saveSequence < previousSequence ||
              msg.saveSequence === previousSequence && player.saveSession.progressSequence !== previousSequence)) {
            saveAck(room,player,msg,null,'stale');
            break;
          }
          // A beacon can beat its WS frame to disk. A lost reply can also be
          // retried, but never reapply the inventory or repeat a handover.
          if (room.privateWorld && msg.saveSequence === previousSequence &&
              player.saveSession.progressSequence === previousSequence) {
            const savedAt = room.dirty ? saveRoom(room) : room.savedAt;
            saveAck(room, player, msg, savedAt);
            break;
          }
          const previousProgress = player.saveSession.progressSequence;
          const sanitized = applyProfileSave(room, profileKey, player.saveSession, msg, targetName);
          if (!sanitized) break;
          // A legacy player's first save may bring equipped iron pieces.
          // Commit that import before making it visible, even on an autosave.
          const importsArmor = importing && Object.values(sanitized.armor).some(Boolean);
          const savedAt = msg.manual || importsArmor ? saveRoom(room) : undefined;
          if (msg.arcadeEntry && msg.manual) room.arcade?.saved(player,msg.arcadeEntry,savedAt!==null);
          const leavingParty = player.grant?.lease?.closing && msg.handover && msg.manual;
          if (savedAt === null && !leavingParty && (importsArmor || msg.handover)) {
            if (previousProfile) room.profiles.set(profileKey, previousProfile);
            else room.profiles.delete(profileKey);
            player.saveSession.savedSequence = previousSequence;
            player.saveSession.progressSequence = previousProgress;
          } else {
            player.weaponTier = sanitized.weaponTier;
            if (importsArmor || previousInvisibility !== sanitized.potionEffects.invisibilityPotion) publishPlayer(player);
          }
          if (msg.manual && msg.select && access) {
            if (savedAt !== null) {
              player.workshopSelecting = true;
              worldRules.leave(player);
            }
            sendJson(player.socket, {type:'account_menu',ok:savedAt !== null,savedAt});
          }
          if (msg.manual || (importsArmor && room.privateWorld)) {
            saveAck(room, player, msg, savedAt);
          } else if (!importsArmor) {
            if (room.privateWorld || player.grant?.user.worldId) {
              room.profileAcks.push({player, saveSession:msg.saveSession, saveSequence:msg.saveSequence});
            }
            scheduleRoomSave(room, room.privateWorld ? 250 : 2500);
          }
          if (leavingParty && savedAt === null) {
            // Keep the new snapshot dirty. A late retry can persist it, but
            // must never replace another player's newer write or reapply loot.
            const lease = player.grant.lease;
            setTimeout(() => {
              if (closing || lease.player !== player || lease.nonce !== msg.handover) return;
              access.complete(player, msg, !room.dirty || saveRoom(room) !== null);
            }, 500).unref();
          } else if (msg.manual && (msg.handover || msg.leave)) access?.complete(player, msg, savedAt !== null);
          break;
        }

        case 'request_profile': {
          if (!player.joined) break;
          const cleanName = String(msg.name || player.name || '').trim().slice(0, 16) || player.name;
          const previousName = player.name;
          const claim = claimProfile(player, cleanName);
          if (!claim) break;
          const profile = room.profiles.get(claim.session.profileKey) || null;
          if (cleanName !== previousName) {
            player.lastQuest = player.personalVersion = player.personalRide = player.rally = undefined;
            combat.loadPlayer(player, profile);
            publishPlayer(player);
          }
          sendJson(player.socket, {
            type: 'profile_data',
            name: cleanName,
            combat: combatSnapshot(player),
            profile,
            doorDrops: player.durableDoorDrops ? doors.snapshot(player) : undefined,
            tnt: tntSnapshot(player),
            saveSession: claim.token,
            saveSessionSequence: claim.session.savedSequence,
            worldSavedAt: room.savedAt || null
          });
          publishFeiyu(room);
          break;
        }

        case 'request_sync': {
          const cleanName = String(msg.name || player.name || '').trim().slice(0, 16) || player.name;
          const profileKey = normalizeProfileKey(cleanName);
          if (!ownsProfile(room, player, profileKey)) break;
          const savedProfile = room.profiles.get(profileKey) || null;
          sendJson(player.socket, {
            type: 'sync_snapshot',
            profileName: cleanName,
            arena: player.arenaSupported ? arena.snapshot(player) : undefined,
            arenaNotice: notice.snapshot(player),
            homes: community.snapshot(player),
            beds: player.bedsSupported ? beds.snapshot() : undefined,
            pollution: pollutionSnapshot(),
            doorDrops: player.durableDoorDrops ? doors.snapshot(player) : undefined,
            wildPreserve:room.blockChanges.wildPreserve,
            blocks: Array.from(room.blockChanges.values(), block => visibleEditedBlock(block, player)),
            savedProfile,
            dayNight: room.dayNight,
            weather: weatherSnapshot(room.weather),
            sharedScore: room.sharedScore,
            feiyu: feiyuSnapshot(room, player),
            wildlife: room.wildlife,
            castle: room.castle,
            tnt: tntSnapshot(player),
            worldSavedAt: room.savedAt || null
          });
          break;
        }

        case 'reset_profile': {
          const cleanName = String(msg.name || player.name || '').trim().slice(0, 16) || player.name;
          const profileKey = normalizeProfileKey(cleanName);
          if (!ownsProfileWrite(room, player, profileKey, msg)) break;
          if (!acceptsSaveSequence(player.saveSession, msg.saveSequence)) break;
          if (msg.saveSequence !== undefined) player.saveSession.savedSequence = msg.saveSequence;
          const castle = createCastleState(room.castle);
          const keyReleased = releaseCastleKey(castle, profileKey);
          const previous = room.profiles.get(profileKey);
          const cleared = access ? sanitizeProfileData(null, cleanName) : null;
          if (!keyReleased) {
            if (cleared) room.profiles.set(profileKey, cleared);
            else room.profiles.delete(profileKey);
          }
          player.weaponTier = 0;
          player.saveSession.weaponUpgradeReceipt = undefined;
          player.saveSession.armorReceipt = undefined;
          player.saveSession.worldRewardReceipt = undefined;
          player.saveSession.salvageReceipt = undefined;
          player.saveSession.craftReceipt = undefined;
          player.saveSession.pollutionReceipt = undefined;
          player.saveSession.monsterBlockReceipt = undefined;
          const savedAt = keyReleased
            ? (commitCastle(castle, profileKey, cleared) ? room.savedAt : null)
            : saveRoom(room);
          if (savedAt !== null) {
            room.originals.delete(profileKey);
            player.maxHp = BASE_HEALTH;
            player.hp = BASE_HEALTH;
            publishPlayer(player);
          } else if (previous) room.profiles.set(profileKey, previous);
          sendJson(player.socket, {
            type: 'profile_reset_ack',
            name: cleanName,
            ok: savedAt !== null,
            savedAt
          });
          break;
        }

        case 'tnt_ignite': {
          igniteRoomTnt(player, msg);
          break;
        }

        case 'tnt_detonate': {
          detonateRoomTnt(player, msg);
          break;
        }

        case 'tnt_damage_ack': {
          if (!player.joined || player.id !== room.hostId || room.tnt.effects[0]?.fuse.id !== msg.id ||
              !Array.isArray(msg.ids) || msg.ids.length > 128) break;
          const effect = room.tnt.effects[0];
          const done = new Set(msg.ids);
          const hits = effect.hits.filter(hit => !done.has(hit.id));
          if (hits.length < effect.hits.length) {
            commitTnt({ ...room.tnt, effects: hits.length ? [{ ...effect, hits }] : [] });
          }
          break;
        }

        case 'tnt_pickup': {
          pickUpTntDrop(player, msg.id);
          break;
        }

        case 'sign_write': {
          const { x, y, z, signId, text, original } = msg;
          if (!isRequestId(signId) || ![x, y, z].every(Number.isSafeInteger)) break;
          const reply = (ok, conflict = false) => sendJson(player.socket, {
            type: 'sign_result', signId, ok, conflict
          });
          const key = blockEditKey(msg);
          const old = room.blockChanges.get(key);
          if (!player.signsSupported || !inventoryContext.activeOwner(player) || player.isDead || !player.isActive ||
              !arenaInReach(player, msg, 5.1) || !canEdit(player, msg, msg.arenaRound) ||
              typeof text !== 'string' || Array.from(text).length > NOTICE_MAX_LENGTH ||
              /[\r\n]/.test(text) || old?.blockId !== SIGN_BLOCK_ID || old.signId !== signId) {
            reply(false);
            break;
          }
          if (old.text !== original && old.text !== text) {
            sendJson(player.socket, { type: 'block_change', ...old });
            reply(false, true);
            break;
          }
          const updated = { ...old, text: text.trim() };
          room.blockChanges.set(key, updated);
          if (saveRoom(room) === null) {
            room.blockChanges.set(key, old);
            reply(false);
            break;
          }
          publishBlockChange(updated, player.id);
          reply(true);
          break;
        }

        case 'arena_notice_post': {
          notice.post(player, msg);
          break;
        }

        case 'arena_cover_break': {
          if (team.canEdit(player,msg)) arena.breakCover(player, msg);
          break;
        }

        case 'block_change': {
          if (room.privateWorld) break;
          if (!player.joined || room.players.get(player.id) !== player) break;
          const bx = Math.round(msg.x);
          const by = Math.round(msg.y);
          const bz = Math.round(msg.z);
          const blockId = Number(msg.blockId);
          if (!Number.isFinite(bx) || !Number.isFinite(by) || !Number.isFinite(bz) || !Number.isFinite(blockId)) {
            return;
          }
          const entry = { x: bx, y: by, z: bz, blockId };
          applyBlockChange(entry, player, false, msg.arenaRound);
          scheduleRoomSave(room, 2500);
          break;
        }

        case 'block_changes': {
          if (!player.joined || room.players.get(player.id) !== player || !isBlockBatchId(msg) ||
              !Array.isArray(msg.edits) || msg.edits.length === 0 || msg.edits.length > BLOCK_EDIT_BATCH_SIZE ||
              !msg.edits.every(isBlockEdit)) break;

          const { writerId, sequence } = msg;
          const edits = msg.edits.map(({ x, y, z, blockId }) => ({ x, y, z, blockId }));
          const batch = { writerId, sequence, edits };
          const writer = room.privateWorld
            ? writerKey(player.grant.user.owner, writerId)
            : writerId;
          const lastSequence = room.blockEditSequences.get(writer) ?? 0;
          if (sequence > lastSequence) {
            if (room.privateWorld && access?.requireBuildProfiles) {
              const owner = player.grant.user.owner;
              const progress = msg.progress;
              if (progress?.room !== room.key || progress.name !== owner || !progress.inventory ||
                  !ownsProfileWrite(room,player,owner,progress) ||
                  !applyProfileSave(room,owner,player.saveSession,progress,owner)) break;
            }
            room.blockEditSequences.set(writer, sequence);
            room.dirty = true;
            const touched = new Set();
            for (const [index, edit] of edits.entries()) {
              if (!canBuild(landAt(room,edit), inventoryContext.activeOwner(player))) {
                (batch.denied ??= []).push(index);
                continue;
              }
              const stamp = msg.edits[index].workshop;
              const run = stamp && worldRules.current(player);
              const key = blockEditKey(edit);
              let change;
              if (run && !touched.has(key) && run.runId === stamp.runId && player.isActive && !player.isDead &&
                  !player.workshopPaused && Math.hypot(player.x-edit.x,player.y-edit.y,player.z-edit.z) <= 5 &&
                  ((stamp.action === 'pickaxe' && !player.slot && edit.blockId === 0) ||
                   (stamp.action === 'place' && player.slot >= 1 && player.slot <= 8 &&
                    Number.isSafeInteger(stamp.stock) && stamp.stock > 0 && stamp.remaining === stamp.stock-1 &&
                    terrainBlocks[player.heldItemKey]?.id === edit.blockId))) {
                const before = authoritativeEdit(room,edit).blockId;
                const edited = room.blockChanges.has(key);
                change = {...edit,id:writerId+':'+sequence+':'+index,action:stamp.action,before,after:edit.blockId,
                  edited,natural:edited ? undefined : naturalBlockId(edit.x,edit.y,edit.z,room.blockChanges.wildPreserve)};
              }
              touched.add(key);
              applyBlockChange(edit, player, true, msg.edits[index].arenaRound ?? msg.arenaRound);
              if (change && room.blockChanges.get(key) === edit)
                (batch.workshop ??= []).push({runId:run.runId,change,edit});
            }
          } else if (room.blockAcks.length === 0) {
            acknowledgeBlockBatch(room, player.socket, batch, player);
            break;
          }
          room.blockAcks.push({ socket: player.socket, batch, player });
          if (!room.blockSaveTimer) {
            room.blockSaveTimer = setTimeout(() => {
              room.blockSaveTimer = null;
              saveRoom(room);
            }, BLOCK_SAVE_DELAY_MS);
            room.blockSaveTimer.unref();
          }
          break;
        }

        case 'bed_action':
          beds.request(player, msg);
          break;

        case 'bed_check_result':
          beds.confirm(player, msg);
          break;

        case 'bed_death':
          beds.playerDeath(player);
          break;

        case 'bed_mob':
          if (!isWorkshopMob(msg.mob?.id)) beds.mobAction(player, msg);
          break;

        case 'monster_block_action':
          monsterBlocks.request(player, msg);
          break;

        case 'monster_block_check_result':
          monsterBlocks.confirm(player, msg);
          break;

        case 'pollution_action':
          pollution.request(player, msg);
          break;

        case 'pollution_place_result':
          pollution.confirm(player, msg);
          break;

        case 'pollution_step':
          pollution.step(player, msg);
          break;

        case 'door_action':
          doors.request(player, msg);
          break;

        case 'door_drop_pickup':
          doors.pickup(player, msg);
          break;

        case 'door_place_result':
          doors.confirm(player, msg);
          break;

        case 'fist_claim': {
          const { epoch, swingSeq } = msg;
          const ownerKey = getActiveOwnerKey(room, player);
          const host = room.players.get(room.hostId);
          if (!isFistOwner(ownerKey) || !host?.joined || player.slot !== 9 || player.isDead ||
              !Number.isSafeInteger(swingSeq) || swingSeq !== player.swingSeq ||
              swingSeq <= (player.lastFistSwing ?? 0) || !isBlockEdit({ ...msg, blockId: FIST_BLOCK_ID })) break;
          const key = blockEditKey(msg);
          const block = room.blockChanges.get(key);
          const reach = WEAPON_TIERS[player.weaponTier ?? 0].reach;
          if (!block?.fist || block.fist.epoch !== epoch || !canEdit(player, block, msg.arenaRound) ||
              Math.hypot(player.x - block.x, player.y - block.y, player.z - block.z) > reach + 0.87 ||
              !Number.isFinite(player.yaw) || !Number.isFinite(player.pitch)) break;

          player.lastFistSwing = swingSeq;
          const id = crypto.randomUUID();
          player.pendingFistClaim = { id, key, epoch, ownerKey, arenaRound: msg.arenaRound, expires: Date.now() + 3000 };
          sendJson(host.socket, {
            type: 'fist_claim_check', id, targetId: player.id, block, reach,
            pose: { x: player.x, y: player.y, z: player.z, yaw: player.yaw, pitch: player.pitch }
          });
          break;
        }

        case 'fist_claim_result': {
          if (!player.joined || player.id !== room.hostId) break;
          const target = room.players.get(msg.targetId);
          const request = target?.pendingFistClaim;
          if (!request || request.id !== msg.id) break;
          target.pendingFistClaim = null;
          const original = room.blockChanges.get(request.key);
          const block = original && { ...original };
          if (msg.ok !== true || Date.now() > request.expires || block?.fist?.epoch !== request.epoch ||
              !canEdit(target, block, request.arenaRound) || getActiveOwnerKey(room, target) !== request.ownerKey) break;
          if (block.fist.ownerKey === request.ownerKey) break;
          const previous = block.fist;
          block.fist = { epoch: previous.epoch, ownerKey: request.ownerKey, claimId: crypto.randomUUID() };
          room.blockChanges.set(request.key, block);
          if (saveRoom(room) === null) {
            room.blockChanges.set(request.key, original);
            sendJson(target.socket, { type: 'fist_claim_ack', ok: false });
            break;
          }
          retireFistClaim(request.key, previous);
          broadcast({ type: 'fist_state', block });
          sendJson(target.socket, { type: 'fist_claim_ack', ok: true, ownerKey: request.ownerKey });
          break;
        }

        case 'fist_hit_fx': {
          if (!player.joined || player.id !== room.hostId) break;
          const block = room.blockChanges.get(msg.key);
          const target = msg.target;
          if (block?.fist?.claimId !== msg.claimId || !block?.fist?.ownerKey || !target ||
              ![target.x, target.y, target.z].every(Number.isFinite) ||
              Math.hypot(target.x - block.x, target.y - block.y, target.z - block.z) > FIST_RANGE) break;
          broadcast({ type: 'fist_hit_fx', key: msg.key, claimId: msg.claimId, target }, player.id);
          break;
        }

        case 'night_vanguard': {
          if (!player.joined || player.id !== room.hostId || !reserveNightVanguard(room.dayNight, msg.dayCount)) break;
          scheduleRoomSave(room);
          sendJson(player.socket, { type: 'night_vanguard_grant', dayCount: msg.dayCount });
          break;
        }

        case 'time_sync': {
          if (!player.joined || (msg.action !== 'skip_night' && msg.action !== 'skip_day' &&
              player.id !== room.hostId) || (Number.isFinite(msg.dayCount) && msg.dayCount < room.dayNight.dayCount)) break;
          const prevDay = room.dayNight.dayCount;
          if (Number.isFinite(msg.timeOfDay)) room.dayNight.timeOfDay = msg.timeOfDay;
          if (Number.isFinite(msg.dayCount)) room.dayNight.dayCount = msg.dayCount;
          quests.tick(msg.action === 'heartbeat' ? '' : 'manual');
          if (room.dayNight.dayCount !== prevDay || msg.action === 'skip_night' || msg.action === 'skip_day') {
            scheduleRoomSave(room, 4000);
          }
          if (pruneWildlifeDrops(room.wildlife)) publishWildlife();
          broadcast(
            {
              type: 'time_sync',
              timeOfDay: room.dayNight.timeOfDay,
              dayCount: room.dayNight.dayCount,
              action: msg.action || 'sync',
              fromName: player.displayName ?? player.name
            },
            player.id
          );
          break;
        }

        case 'wildlife_refill': {
          if (!player.joined || player.id !== room.hostId || msg.dayCount !== room.dayNight.dayCount) break;
          if (refillWildlife(room.wildlife, msg.dayCount, msg.animals)) publishWildlife();
          break;
        }

        case 'wildlife_spawn': {
          if (!player.joined || player.id !== room.hostId) break;
          if (spawnWildlifeNow(room.wildlife, msg.animal)) publishWildlife();
          break;
        }

        case 'animal_spawn_request': {
          if (isRequestId(msg.requestId)) requestPlacement(room, 'animal_spawn', player, msg.requestId);
          break;
        }

        case 'animal_spawn_check_result': {
          handlePlacementResult(player, 'animal_spawn', msg);
          break;
        }

        case 'feiyu_summon': {
          if (isRequestId(msg.requestId)) requestPlacement(room, 'feiyu_summon', player, msg.requestId);
          break;
        }

        case 'feiyu_summon_check_result': {
          handlePlacementResult(player, 'feiyu_summon', msg);
          break;
        }

        case 'feiyu_purchase': {
          purchaseCompanionMode(player, msg);
          break;
        }

        case 'feiyu_task':
          feiyuGather.handleTask(player, msg);
          break;

        case 'feiyu_harvest':
          feiyuGather.handleHarvest(player, msg);
          break;

        case 'feiyu_motion': {
          if (!player.joined || player.id !== room.hostId || !Array.isArray(msg.companions)) break;
          const owners = activeOwners(room);
          const poses = [];
          for (const pose of msg.companions.slice(0, owners.size)) {
            if (!owners.has(pose?.ownerKey)) continue;
            const companion = room.feiyuCompanions.get(pose.ownerKey);
            const position = readFeiyuPosition(pose.position);
            if (!companion || companion.hp <= 0 || !position || !Number.isFinite(pose.yaw)) continue;
            if (position.y < 0 || position.y > 32) continue;
            const yaw = pose.yaw;
            const prior = companion.position;
            if (position.x === prior.x && position.y === prior.y && position.z === prior.z && yaw === companion.yaw) continue;
            room.feiyuCompanions.set(pose.ownerKey, { ...companion, position, yaw });
            poses.push({ ownerKey: pose.ownerKey, position, yaw });
          }
          if (poses.length > 0) {
            room.dirty = true;
            broadcast({ type: 'feiyu_motion', companions: poses }, player.id);
          }
          break;
        }

        case 'feiyu_hit': {
          if (msg.workshopMobId) break;
          if (!player.joined || player.id !== room.hostId) break;
          const owner = activeOwners(room).get(msg.ownerKey);
          const companion = room.feiyuCompanions.get(msg.ownerKey);
          const now = Date.now();
          if (!owner || companion?.mode !== 'battle' || companion.battleEndsAt <= now) break;
          if (!readMobHit(msg, `pet:${msg.ownerKey}`)) break;
          companionDamage(msg.ownerKey, companion, msg.damage, now);
          break;
        }

        case 'wildlife_motion': {
          if (!player.joined || player.id !== room.hostId) break;
          const animals = moveWildlife(room.wildlife, msg.animals);
          if (animals.length > 0) {
            room.dirty = true;
            broadcast({ type: 'wildlife_motion', animals }, player.id);
          }
          break;
        }

        case 'wildlife_death': {
          if (!player.joined || player.id !== room.hostId) break;
          if (killWildlifeAnimal(room.wildlife, msg.id, msg)) publishWildlife();
          break;
        }

        case 'wildlife_pickup': {
          const session = player.saveSession;
          const profileKey = session?.profileKey;
          if (!ownsProfile(room, player, profileKey) || typeof msg.id !== 'string') break;
          const previous = room.profiles.get(profileKey);
          const reject = () => sendJson(player.socket, {
            type: 'wildlife_pickup_rejected', id: msg.id, name: player.name,
            wildlifeHealing: previous?.wildlifeHealing ?? 0
          });
          const withProfile = msg.saveSequence !== undefined;
          if (withProfile && (!ownsProfileWrite(room, player, profileKey, msg) ||
              !acceptsSaveSequence(session, msg.saveSequence))) {
            reject();
            break;
          }
          const previousWildlife = room.wildlife;
          const nextWildlife = { ...previousWildlife, drops: [...previousWildlife.drops] };
          const drop = player.isActive && claimWildlifeDrop(nextWildlife, msg.id, player);
          if (!drop) {
            reject();
            break;
          }

          const nextHp = Math.min(player.maxHp, player.hp + ANIMAL_RULES[drop.typeKey].heal);
          const gained = Math.round(nextHp) - Math.round(player.hp);
          const progress = withProfile
            ? readProfileForSave(room, profileKey, msg, player.name)
            : sanitizeProfileData(previous, player.name);
          progress.health = Math.max(1, Math.min(progress.maxHealth, Math.round(nextHp)));
          progress.wildlifeHealing = (previous?.wildlifeHealing ?? 0) + gained;
          const previousSequence = session.savedSequence;
          if (withProfile) session.savedSequence = msg.saveSequence;
          room.profiles.set(profileKey, progress);
          room.wildlife = nextWildlife;
          if (saveRoom(room) === null) {
            session.savedSequence = previousSequence;
            if (previous) room.profiles.set(profileKey, previous);
            else room.profiles.delete(profileKey);
            room.wildlife = previousWildlife;
            reject();
            break;
          }
          player.hp = nextHp;
          broadcast({ type: 'wildlife_state', wildlife: room.wildlife });
          sendJson(player.socket, {
            type: 'wildlife_heal', id: drop.id, name: player.name, typeKey: drop.typeKey,
            wildlifeHealing: progress.wildlifeHealing
          });
          break;
        }

        case 'large_castle_generate': {
          largeCastle.generate(player);
          break;
        }

        case 'large_castle_king_health': {
          largeCastle.kingHealth(player, msg.hp);
          break;
        }

        case 'large_castle_probe': {
          largeCastle.upgrade();
          largeCastle.probe(player, msg.positions);
          break;
        }

        case 'large_castle_spawn_result': {
          largeCastle.finish(player, msg.token, msg.spawned);
          break;
        }

        case 'castle_generated': {
          if (!player.joined || player.id !== room.hostId || room.castle.generated || !isCastleSite(msg.castle)) break;
          const { x, z, baseY } = msg.castle;
          const layout = buildCastleLayout({ x, z, baseY });
          const edits = layout.blocks.map(({ id, ...edit }) => ({ ...edit, blockId: id }));
          if (edits.some((edit) => {
            const site = room.arena?.site;
            if (reservedForHome(room,edit.x,edit.z) || arenaProtects(site, edit.x, edit.y, edit.z) || arenaCanEdit(site, edit.x, edit.y, edit.z)) return true;
            const previous = room.blockChanges.get(blockEditKey(edit));
            return previous && (player.atomicCastleGeneration || previous.blockId !== edit.blockId);
          })) break;
          const castle = createCastleState(room.castle);
          markCastleGenerated(castle, { x, z, baseY, chest: layout.chest });
          commitCastle(castle, undefined, undefined, edits);
          break;
        }

        case 'castle_guards_spawned': {
          if (!player.joined || player.id !== room.hostId) break;
          if (markCastleGuardsSpawned(room.castle, msg.slots)) {
            room.castleGuardDirty = true;
            saveRoom(room);
          }
          break;
        }

        case 'castle_guard_health': {
          if (!player.joined || player.id !== room.hostId) break;
          const slot = getCastleGuardSlot(room.castle, msg.mobId);
          if (slot === null) break;
          if (!setCastleGuardHealth(room.castle, slot, msg.hp)) break;
          if (msg.hp === 0) {
            room.castleGuardDirty = true;
            saveRoom(room);
          } else if (!room.castleGuardDirty) {
            room.castleGuardDirty = true;
            scheduleRoomSave(room, BLOCK_SAVE_DELAY_MS);
          }
          break;
        }

        case 'castle_king_killed': {
          if (!player.joined || player.id !== room.hostId) break;
          const castle = createCastleState(room.castle);
          if (markCastleKingDead(castle, msg.keyDrop)) commitCastle(castle);
          break;
        }

        case 'castle_key_pickup': {
          if (!player.joined || player.isDead || room.players.get(player.id) !== player) break;
          const castle = createCastleState(room.castle);
          const profileKey = normalizeProfileKey(player.name);
          if (!ownsProfile(room, player, profileKey) || !claimCastleKey(castle, profileKey, player)) break;
          const profile = room.profiles.get(profileKey) ?? sanitizeProfileData({
            health: player.hp,
            activeSlot: player.slot,
            position: player
          }, player.name);
          const saved = {
            ...profile,
            inventory: { ...profile.inventory, castleKey: 1 },
            updatedAt: Date.now()
          };
          if (commitCastle(castle, profileKey, saved)) {
            sendJson(player.socket, { type: 'castle_key_picked_up', profile: saved, castle: room.castle });
          }
          break;
        }

        case 'castle_chest_open': {
          if (!player.joined || room.players.get(player.id) !== player) break;
          const castle = createCastleState(room.castle);
          if (!castle.generated || !castle.chest) {
            sendJson(player.socket, { type: 'castle_chest_rejected', reason: 'not_ready', castle });
            break;
          }
          // 必须人在宝箱附近（服务端按同步坐标粗校验，防远程误触）
          const dist = Math.hypot(player.x - castle.chest.x, player.z - castle.chest.z);
          if (dist > 8 || Math.abs(player.y - castle.chest.y) > 8) {
            sendJson(player.socket, { type: 'castle_chest_rejected', reason: 'too_far', castle });
            break;
          }
          if (castle.chestOpened) {
            sendJson(player.socket, { type: 'castle_chest_rejected', reason: 'opened', castle });
            break;
          }
          const profileKey = normalizeProfileKey(player.name);
          if (!ownsProfile(room, player, profileKey)) break;
          const profile = room.profiles.get(profileKey);
          if (!profile || !tryOpenCastleChest(castle, profileKey)) {
            sendJson(player.socket, { type: 'castle_chest_rejected', reason: 'no_key', castle });
            break;
          }
          const inventory = { ...profile.inventory, castleKey: 0 };
          addCastleRewards(inventory);
          const saved = { ...profile, inventory, castleRewardId: crypto.randomUUID(), updatedAt: Date.now() };
          if (!commitCastle(castle, profileKey, saved)) {
            sendJson(player.socket, { type: 'castle_chest_rejected', reason: 'save_failed', castle: room.castle });
            break;
          }
          sendJson(player.socket, {
            type: 'castle_chest_opened',
            rewards: {},
            profile: saved,
            castle: room.castle
          });
          break;
        }

        case 'mobs_sync': {
          if (player.joined && player.id === room.hostId && Array.isArray(msg.mobs)) {
            const mobs = room.encounters.filterMobs(msg.mobs,player.worldRulesV2);
            combat.updateMobs(mobs);
            broadcast({ type: 'mobs_sync', mobs }, player.id);
          }
          break;
        }

        case 'mob_damage': {
          const host = room.players.get(room.hostId);
          const attackerProfileKey = getActiveOwnerKey(room, player);
          const slotNine = msg.weapon === 'slot9';
          if (!host?.joined || !attackerProfileKey || (slotNine && player.slot !== 9)) break;
          const { mobId, damage, knockX, knockZ, knockback } = msg;
          const slotZero = msg.weapon === 'slot0' && player.slot === 0;
          const assistSource = player.isActive && !player.isDead && (slotNine || slotZero)
            ? msg.weapon : undefined;
          const profile = room.profiles.get(attackerProfileKey);
          const weaponTier = readWeaponTier(profile);
          const attackBoosted = (slotNine || slotZero) && hasAttackPotion(profile);
          sendJson(host.socket, {
            type: 'mob_damage',
            mobId, damage: slotZero ? directAttackDamage(15, attackBoosted) : damage,
            knockX, knockZ, knockback, assistSource, attackBoosted,
            ...(slotNine ? {
              weapon: 'slot9',
              weaponTier,
              damage: directAttackDamage(WEAPON_TIERS[weaponTier].damage, attackBoosted),
              knockback: WEAPON_TIERS[weaponTier].knockback
            } : {}),
            attackerId: player.id,
            attackerName: player.name,
            attackerProfileKey
          });
          break;
        }

        case 'mob_assist_hit': {
          if (isWorkshopMob(msg.mobId)) break;
          if (!player.joined || player.id !== room.hostId || !isScoredMobId(msg.mobId) ||
              room.scoredMobIds.has(msg.mobId) || room.pendingMobSettlements.has(msg.mobId)) break;
          const { ownerKey, source } = msg;
          const hitter = activeOwners(room).get(ownerKey);
          const valid = source === 'burn'
            ? room.profiles.has(ownerKey)
            : (source === 'slot0' || source === 'slot9') && hitter?.isActive && !hitter.isDead;
          if (valid) room.recentAssistHits.record(msg.mobId, ownerKey, performance.now());
          break;
        }

        case 'mob_killed': {
          if (!player.joined || player.id !== room.hostId) break;
          const legacy = msg.mobId === undefined && msg.typeKey === undefined;
          if (!legacy && (!isScoredMobId(msg.mobId) || !Object.hasOwn(MOB_TYPES, msg.typeKey))) break;
          const config = legacy
            ? Object.values(MOB_TYPES).find((mob) => mob.name === msg.mobName)
            : MOB_TYPES[msg.typeKey];
          if (!config) break;
          if (msg.typeKey === LARGE_CASTLE_KING_TYPE) {
            if (!room.largeCastle || msg.mobId !== LARGE_CASTLE_KING_ID) break;
            largeCastle.kingHealth(player, 0);
          }
          if (!legacy && room.pendingMobSettlements.has(msg.mobId)) {
            saveRoom(room);
            break;
          }
          const guardSlot = getCastleGuardSlot(room.castle, msg.mobId);
          if (guardSlot !== null && (CASTLE_GUARD_TYPES[guardSlot] !== msg.typeKey ||
              !(room.castle.guardHealth[guardSlot] > 0))) break;
          const fist = msg.fist;
          let fistOwnerKey = null;
          if (fist) {
            if (legacy) break;
            const current = room.blockChanges.get(fist.key)?.fist;
            const retired = room.retiredFistClaims.get(fist.claimId);
            if (current?.claimId && current.claimId === fist.claimId) fistOwnerKey = current.ownerKey;
            else if (retired?.key === fist.key && retired.expires >= Date.now()) fistOwnerKey = retired.ownerKey;
            if (!isFistOwner(fistOwnerKey)) break;
          }
          const scoreValue = config.scoreValue ?? 25;
          // An older host sends absolute team totals and has no mob or killer ID.
          // Only the next compatible kill can advance its team score.
          if (legacy) {
            if (msg.kills !== room.sharedScore.kills + 1 || msg.score !== room.sharedScore.score + scoreValue) break;
          } else if (room.scoredMobIds.has(msg.mobId)) {
            break;
          }
          let attacker = legacy ? null : room.players.get(msg.attackerId);
          let ownerKey = getActiveOwnerKey(room, attacker);
          const scoredKey = msg.attackerProfileKey;
          if (!legacy && scoredKey !== ownerKey && room.profiles.has(scoredKey)) {
            ownerKey = scoredKey;
            attacker = activeOwners(room).get(ownerKey);
          }
          if (fistOwnerKey) {
            ownerKey = fistOwnerKey;
            attacker = activeOwners(room).get(ownerKey);
          }
          const workshopVictim = legacy ? null : room.encounters.kill(msg);
          if (isWorkshopMob(msg.mobId)) {
            if (workshopVictim) worldRules.kill(attacker,workshopVictim);
            break;
          }
          const workshopRun = attacker && !workshopVictim?.untracked && worldRules.current(attacker)?.runId;
          const assists = legacy ? [] : room.recentAssistHits.settle(msg.mobId, ownerKey, scoreValue, performance.now());
          const kill = {
            workshopVictim, workshopRun,
            mobId: legacy ? undefined : msg.mobId,
            config,
            scoreValue,
            ownerKey,
            fistOwnerKey,
            attackerId: attacker?.id,
            attackerName: attacker?.displayName ?? attacker?.name ?? room.profiles.get(ownerKey)?.name ?? (legacy ? msg.attackerName : undefined),
            assists
          };
          if (!legacy && (guardSlot !== null || assists.length || room.pendingMobSettlements.size)) {
            // Keep the guard defeat and the original finisher in the same durable settlement.
            if (guardSlot !== null) {
              setCastleGuardHealth(room.castle, guardSlot, 0);
              room.castleGuardDirty = true;
            }
            room.pendingMobSettlements.set(msg.mobId, { kill, announce: () => announceMobKill(kill) });
            saveRoom(room);
          } else {
            addMobScores(room, kill);
            scheduleRoomSave(room, 500);
            announceMobKill(kill);
          }
          break;
        }

        case 'request_spawn_mob': {
          const host = room.players.get(room.hostId);
          if (!player.joined || !host?.joined || (msg.typeKey === 'castleKing' || msg.typeKey === LARGE_CASTLE_KING_TYPE) ||
              !Object.hasOwn(MOB_TYPES, msg.typeKey)) break;
          // 旧客户端没有发送落点高度，沿用请求者最近同步的楼层。
          const floor = Math.floor(player.y - PLAYER_HEIGHT) + 0.5;
          const y = msg.y === undefined ? floor : msg.y;
          if (![msg.x, msg.z].every(Number.isFinite) || y !== floor || y < 0.5 || y >= 32) break;
          sendJson(host.socket, {
            type: 'request_spawn_mob',
            typeKey: msg.typeKey,
            x: msg.x,
            y,
            z: msg.z,
            fromName: player.displayName ?? player.name
          });
          break;
        }

        case 'projectile_spawn': {
          if (msg.workshopMobId && !room.encounters.canAttack(msg.workshopMobId,msg.origin)) break;
          if (player.id === room.hostId) {
            broadcast({ type: 'projectile_spawn', ...msg }, player.id);
          }
          break;
        }

        case 'projectile_remove': {
          if (player.joined && player.id === room.hostId && isMobId(msg.projectileId)) {
            broadcast({ type: 'projectile_remove', projectileId: msg.projectileId }, player.id);
          }
          break;
        }

        case 'player_damaged_by_mob': {
          const target = room.players.get(msg.targetId);
          if (!player.joined || player.id !== room.hostId || !target?.joined || target.isDead) break;
          if (msg.workshopMobId && !room.encounters.canAttack(msg.workshopMobId,target)) break;
          const volley = readMobHit(msg, `player:${target.id}`);
          if (!volley) break;
          const ownerKey = getActiveOwnerKey(room, target);
          const guard = room.feiyuCompanions.get(ownerKey);
          if (msg.feiyuCanGuard === true && guard?.mode === 'defense' && guard.hp > 0 &&
              Math.hypot(target.x - guard.position.x, target.y - PLAYER_HEIGHT - guard.position.y,
                target.z - guard.position.z) <= FEIYU_GUARD_RANGE) {
            companionDamage(ownerKey, guard, msg.damage);
            break;
          }
          sendJson(target.socket, {
            type: 'player_damaged_by_mob',
            damage: msg.damage,
            knockX: msg.knockX,
            knockZ: msg.knockZ,
            knockbackForce: msg.knockbackForce,
            sourceName: msg.sourceName,
            ...volley
          });
          break;
        }
      }
    };

    return { removePlayer, handleMessage };
  };

  httpServer.on('upgrade', (req, socket, head) => {
    if (!req.url || !req.url.startsWith('/mp-ws')) return;

    let roomKey;
    try {
      const {pathname,searchParams} = new URL(req.url, 'http://localhost');
      roomKey = searchParams.get('room') ?? 'default';
      if (pathname !== '/mp-ws' || searchParams.getAll('room').length > 1 || !validRoomKey(roomKey))
        throw new Error('房间名无效');
    } catch {
      return socket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n');
    }

    const key = req.headers['sec-websocket-key'];
    if (!key) return socket.destroy();
    let grant, storage;
    try {
      grant = access?.allow(req, roomKey);
      storage = roomStorage(saveDir, roomKey);
    }
    catch { return socket.end('HTTP/1.1 503 Unavailable\r\nConnection: close\r\n\r\n'); }
    const user = grant?.user;
    if ((access && (!user || user.room !== roomKey)) || storage.privateWorld !== !!user?.privateWorld ||
        (!storage.privateWorld && !user?.worldId && (user?.guest || user?.hasOriginal === false)))
      return socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
    let room;
    try { room = getRoom(roomKey, {storage}); }
    catch { return socket.end('HTTP/1.1 503 Unavailable\r\nConnection: close\r\n\r\n'); }

    const accept = crypto.createHash('sha1').update(key + WS_GUID).digest('base64');
    socket.write(
      'HTTP/1.1 101 Switching Protocols\r\n' +
        'Upgrade: websocket\r\n' +
        'Connection: Upgrade\r\n' +
        `Sec-WebSocket-Accept: ${accept}\r\n\r\n`
    );
    socket.setNoDelay(true);

    const { removePlayer, handleMessage } = createRoomHandlers(room);

    const seq = nextPlayerSeq++;
    const id = `p_${seq}_${Math.random().toString(36).slice(2, 6)}`;
    const forwardedFor = req.headers['x-forwarded-for'];
    const headerIp =
      req.headers['x-real-ip'] ||
      (typeof forwardedFor === 'string' ? forwardedFor.split(',')[0]?.trim() : '');
    const rawIp = headerIp || req.socket?.remoteAddress || socket?.remoteAddress || 'unknown';
    const ip = String(rawIp).replace(/^::ffff:/, '');
    const player = {
      id,
      seq,
      grant,
      displayName: grant?.user.nickname,
      ip,
      socket,
      joined: false,
      name: `玩家${seq}`,
      color: pickColorForName('', seq),
      x: 32,
      y: 22,
      z: 32,
      yaw: 0,
      pitch: 0,
      slot: 0,
      hp: BASE_HEALTH,
      maxHp: BASE_HEALTH,
      isDead: false,
      isActive: false,
      weatherActive: false,
      weatherUpdatedAt: 0,
      swingSeq: 0,
      placementResults: new Map()
    };
    if (access) {
      const joinTimeout = setTimeout(() => { if (!player.joined) socket.destroy(); }, grant?.lease?.hold?.claim ? 30000 : 10000);
      joinTimeout.unref();
      socket.once('close', () => clearTimeout(joinTimeout));
    }
    // Never put an unverified private socket in a broadcast or simulation roster.
    if (room.privateWorld || user?.worldId) room.connecting.add(player);
    else {
      room.players.set(id, player);
      if (!room.hostId) room.hostId = id;
    }

    let rxBuffer = head && head.length > 0 ? Buffer.from(head) : Buffer.alloc(0);
    let fragmentChunks = [];
    let fragmentBytes = 0;

    const processBuffer = () => {
      while (rxBuffer.length >= 2) {
        const b0 = rxBuffer[0];
        const b1 = rxBuffer[1];
        const fin = (b0 & 0x80) !== 0;
        const opcode = b0 & 0x0f;
        const masked = (b1 & 0x80) !== 0;
        let len = b1 & 0x7f;
        let offset = 2;

        if (len === 126) {
          if (rxBuffer.length < offset + 2) break;
          len = rxBuffer.readUInt16BE(offset);
          offset += 2;
        } else if (len === 127) {
          if (rxBuffer.length < offset + 8) break;
          len = Number(rxBuffer.readBigUInt64BE(offset));
          offset += 8;
        }

        let maskKey = null;
        if (masked) {
          if (rxBuffer.length < offset + 4) break;
          maskKey = rxBuffer.subarray(offset, offset + 4);
          offset += 4;
        }

        if (len > 2 ** 20 || fragmentBytes + len > 2 ** 20) return socket.destroy();
        if (rxBuffer.length < offset + len) break;

        const payload = Buffer.from(rxBuffer.subarray(offset, offset + len));
        if (masked && maskKey) {
          for (let i = 0; i < payload.length; i++) {
            payload[i] ^= maskKey[i & 3];
          }
        }
        rxBuffer = rxBuffer.subarray(offset + len);

        if (opcode === 0x8) {
          try {
            socket.write(Buffer.from([0x88, 0x00]));
          } catch {
            // ignore
          }
          socket.end();
          return;
        }

        if (opcode === 0x9) {
          try {
            socket.write(encodeWsFrame(0xa, payload));
          } catch {
            // ignore
          }
          continue;
        }

        if (opcode === 0x1 || opcode === 0x0) {
          fragmentChunks.push(payload);
          fragmentBytes += payload.length;
          if (fin) {
            const full = Buffer.concat(fragmentChunks);
            fragmentChunks = [];
            fragmentBytes = 0;
            try {
              const parsed = JSON.parse(full.toString('utf8'));
              handleMessage(player, parsed);
            } catch {
              // 忽略非法 JSON 帧
            }
          }
        }
      }
    };

    socket.on('data', (chunk) => {
      rxBuffer = Buffer.concat([rxBuffer, chunk]);
      processBuffer();
    });

    socket.on('close', () => removePlayer(id, false, player));
    socket.on('error', () => removePlayer(id, false, player));

    if (rxBuffer.length > 0) {
      processBuffer();
    }
  });

  const handleHttpRequest = (req, res) => {
    let pathname = '/';
    try {
      pathname = new URL(req.url || '/', 'http://localhost').pathname;
    } catch {
      return false;
    }
    if (access && pathname.startsWith('/api/account/')) {
      void access.http(req, res, pathname.slice('/api/account/'.length));
      return true;
    }
    if (pathname !== '/api/save-profile') return false;

    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return true;
    }

    if (req.method !== 'POST') {
      res.writeHead(405, { 'Content-Type': 'text/plain' });
      res.end('Method Not Allowed');
      return true;
    }

    const MAX_BODY = 64 * 1024;
    let totalBytes = 0;
    const chunks = [];
    let aborted = false;

    req.on('data', (chunk) => {
      if (aborted) return;
      totalBytes += chunk.length;
      if (totalBytes > MAX_BODY) {
        aborted = true;
        res.writeHead(413, { 'Content-Type': 'text/plain' });
        res.end('Payload Too Large');
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });

    req.on('end', () => {
      if (aborted) return;
      try {
        const bodyStr = Buffer.concat(chunks).toString('utf8');
        const parsed = JSON.parse(bodyStr);
        if (!parsed || typeof parsed !== 'object' || !parsed.name) {
          res.writeHead(400, { 'Content-Type': 'text/plain' });
          res.end('Invalid payload');
          return;
        }
        if (!validRoomKey(parsed.room) || (access && !access.beacon(req, parsed)) ||
            (!access && privateRoomPath(saveDir, parsed.room))) {
          res.writeHead(403).end();
          return;
        }
        const profileKey = normalizeProfileKey(parsed.name);
        const room = getRoom(parsed.room, { existingOnly: true });
        const session = room?.profileSaveSessions.get(profileKey);
        if (room?.arcade?.blocks(profileKey) || !session || saveSessionTokenHash(parsed.saveSession) !== session.tokenHash ||
            !Number.isSafeInteger(parsed.saveSequence)) {
          res.writeHead(409);
          res.end('Save session replaced');
          return;
        }
        if (!coversEdits(room,profileKey,parsed)) {
          res.writeHead(409).end();
          return;
        }
        if (applyProfileSave(room, profileKey, session, parsed, parsed.name)) {
          if (room.privateWorld) {
            if (saveRoom(room) === null) return res.writeHead(503).end('Save failed');
          } else scheduleRoomSave(room, 500);
        } else if (room.privateWorld && parsed.saveSequence === session.progressSequence &&
                   room.dirty && saveRoom(room) === null) {
          return res.writeHead(503).end('Save failed');
        }
        res.writeHead(204);
        res.end();
      } catch {
        res.writeHead(400, { 'Content-Type': 'text/plain' });
        res.end('Invalid JSON');
      }
    });

    return true;
  };

  return { handleHttpRequest, flushAll };
}

export function createMultiplayerPlugin() {
  let mpService = null;
  const attachTo = (server) => {
    mpService = attachMultiplayerWebSocket(server.httpServer);
    server.middlewares.use((req, res, next) => {
      if (!mpService?.handleHttpRequest(req, res)) {
        next();
      }
    });
  };
  return {
    name: 'minecraft-coop-multiplayer',
    configureServer(server) {
      attachTo(server);
    },
    configurePreviewServer(server) {
      attachTo(server);
    }
  };
}
