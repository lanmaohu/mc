import { ROLES } from '../roles.js';
import { canManual } from '../worldModeRules.js';
import { checkRows } from '../worldWorkshop/remixRules.js';
import { validRemixContext } from '../worldWorkshop/remixSession.js';
import * as THREE from 'three';
import { getDoorPlacement, isDoorBlock, isWithinDoorDropReach } from '../doorRules.js';
import { isPollutionPosition } from '../pollutionRules.js';
import { isMonsterBlockPosition } from '../monsterBlockTransactions.js';
import { ArenaController } from '../arenaController.js';
import { Signs } from '../signs.js';
import { NoticeBoard } from '../noticeBoard.js';
import { arenaCanEdit, arenaProtects } from '../arenaRules.js';
import { blocks, isSolidBlockId } from '../blocks';
import { FIST_BLOCK_ID } from '../inventoryModel.js';
import { fistAim, isFistOwner } from '../fistRules.js';
import { isTouchDevice } from '../touchControls';
import {
  claimWildlifeDrop,
  createWildlifeState,
  killWildlifeAnimal,
  moveWildlife,
  pruneWildlifeDrops,
  refillWildlife,
  spawnWildlifeNow,
  wildlifeRefillBudget
} from '../wildlifeState.js';
import { ANIMAL_RULES } from '../animalDefinitions.js';
import { findForwardAnimalSpawn } from '../animalSpawn.js';
import { BOW_TIERS, readBowTier, readWeaponTier, WEAPON_TIERS } from '../weaponTiers.js';
import { Meeting } from './meeting.js';
import {
  castleGuardId,
  claimCastleKey,
  createCastleState,
  getCastleGuardSlot,
  markCastleGenerated,
  markCastleGuardsSpawned,
  markCastleKingDead,
  recoverCastleKey,
  setCastleGuardHealth,
  tryOpenCastleChest
} from '../castleState.js';
import {
  CASTLE_GUARD_SLOTS,
  CASTLE_GUARD_TRIGGER_RADIUS,
  CASTLE_KING_GUARD_SLOT,
  buildCastleLayout,
  findCastleGuardPosts,
  findCastleSite,
  placeCastle
} from '../castleBuilder.js';
import {
  clearOfflineWorld, hasWorldEdit, preserveLegacyOfflineWorld, readLegacyOfflineCastle,
  readOfflineFeiyu, readOfflineWorld, saveOfflineFeiyu, saveOfflineWorld
} from '../offlineWorld.js';
import {
  FEIYU_REACH, expireFeiyuMode, harmFeiyu, purchaseFeiyuMode, readFeiyuCompanion, summonFeiyu
} from '../feiyuState.js';
import { BlockEditOutbox, blockBatchKey, blockEditKey } from './blockEdits.js';
import { RemotePlayer } from './remotePlayer';
import { LargeCastleClient } from './largeCastleClient.js';
import {
  HARVEST_RESOURCES,
  HARVEST_RESOURCE_NAMES,
  HARVEST_MAX_COUNT
} from '../feiyuAi/harvestRules.js';

const OFFLINE_WILDLIFE_KEY = 'minecraft_offline_wildlife';
const PROFILE_SESSION_PREFIX = 'mc_profile_session_';
const WEATHER_PHASES = new Set(['clear', 'rain', 'storm']);
const FEIYU_RESULT_MESSAGES = {
  not_ready: '请等联机同步完成后再试',
  busy: '肥鱼正在处理上一条指令',
  no_space: '前方没有安全站位，请换个方向',
  cooldown: '肥鱼还在等待重生',
  no_companion: '请先召唤你的肥鱼',
  invalid_mode: '请选择有效的肥鱼模式',
  insufficient_points: '个人积分不足',
  same_mode: '肥鱼已经处于这个模式',
  staff_required: '请装备 9 号武器',
  out_of_reach: '请靠近自己的肥鱼再兑换',
  save_failed: '保存失败，请重试'
};

const normalizeProfileKey = (name) => String(name ?? '').trim().toUpperCase().slice(0, 16) || 'PLAYER';

function isLightningSpot(spot) {
  return Boolean(spot) && Number.isSafeInteger(spot.id) && spot.id > 0 &&
    Number.isSafeInteger(spot.x) && Number.isSafeInteger(spot.z);
}

function readWeatherSnapshot(snapshot) {
  if (!snapshot || !WEATHER_PHASES.has(snapshot.phase) || typeof snapshot.running !== 'boolean' ||
      !Number.isFinite(snapshot.phaseRemainingMs) || snapshot.phaseRemainingMs < 0) return null;

  const { warning } = snapshot;
  if (warning !== null && (snapshot.phase !== 'storm' || !isLightningSpot(warning) ||
      !Number.isFinite(warning.impactInMs) || warning.impactInMs < 0)) return null;

  return snapshot;
}

/**
 * 联机协作客户端：
 * - 连接 Vite 内置的 WebSocket /mp-ws 房间
 * - 自动为 Mac 端默认昵称 "HB"，为 iPad 触屏端默认昵称 "HYF"（支持自由修改）
 * - 同步队友 3D 模型、建造/挖矿方块、昼夜时间与合作打怪状态
 */
export class MultiplayerClient {
  socket = null;
  connected = false;
  partyPaused = false;
  #partyInputLock = false;
  selfId = null;
  hostId = null;
  isHost = true;
  initialSavedPlayerName = null;
  feiyu = null;
  feiyuAi = null;
  feiyuGatherRunner = null;
  onFeiyuResult = null;
  #feiyuHarvestReceipts = new Set();

  remotePlayersMap = new Map();

  #playerSyncTimer = 0;
  #mobSyncTimer = 0;
  #timeSyncTimer = 0;
  #lastSentMobCount = 0;
  #reconnectTimer = null;
  #blockEdits;
  #blockEditsReady = false;
  #requestedVanguardDay = 0;
  #offlineVanguardDay = 0;
  #gameplayRoomKey = 'default';
  #doorDrops = [];
  #nextDoorPickupAt = 0;
  #blockFlushScheduled = false;
  #sentBlockBatches = new Set();
  #forwardVec = new THREE.Vector3();
  #projVec = new THREE.Vector3();
  #viewVec = new THREE.Vector3();
  #markersContainer = null;
  #markerElements = new Map();
  #lastBadgeText = '';
  #hasInitializedOnce = false;
  #kickedDuplicate = false;
  #saveSession = null;
  #pendingDoorAction = null;
  #readyProfileKey = null;
  #pendingWeaponUpgrade = null;
  #displacedProfile = null;
  #waitingVisibilityReconnect = false;
  #wildlife = createWildlifeState();
  #wildlifeJoined = false;
  #hasSharedWildlife = false;
  #offlineWildlife = false;
  #wildlifeRefillTimer = 0;
  #wildlifePickupPending = null;
  #castle = createCastleState();
  #largeCastle;
  #largeCastleJoined = false;
  #monsterBlocksSupported = false;
  #castleJoined = false;
  #offlineCastle = false;
  #atomicCastleGeneration = false;
  #castleTimer = 0;
  #offlineGuardSavePending = false;
  #gameplayRequestSequence = 0;
  #gameplayRequestNamespace;
  #feiyuJoined = false;
  #offlineFeiyu = null;
  #offlineFeiyuTimer = 0;
  #pendingFeiyuMotion = new Map();
  #pendingFeiyuPurchase = null;
  #roomFists = new Map();
  #pendingFistClaim = null;

  onInitReceived = null;
  onProfileData = null;
  onSaveAck = null;
  onSyncSnapshot = null;
  onProfileResetAck = null;
  onPlayerNameWillChange = null;
  onPlayerNameChanged = null;
  onConnectionChange = null;
  onWildlifeHeal = null;
  onFistHeal = null;
  onAssistAward = null;
  onCastleInventoryChanged = null;
  onBeforeOfflineCastle = null;
  onNightVanguard = null;
  onGameplaySnapshot = null;

  constructor(scene, world, player, dayNight, mobManager, hud, weather = null) {
    this.scene = scene;
    this.world = world;
    this.player = player;
    this.dayNight = dayNight;
    this.mobManager = mobManager;
    this.#largeCastle = new LargeCastleClient(world, player, mobManager);
    this.mobManager.animalsAuthoritative = false;
    this.hud = hud;
    this.weather = weather;
    const writerId = Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) =>
      byte.toString(16).padStart(2, '0')
    ).join('');
    this.#gameplayRequestNamespace = writerId;
    const game = globalThis.mcGame;
    this.accountGame = game?.ticket ? game : null;
    this.solo = game?.offline === true;
    const scope = this.accountGame ? 'account:' + game.room + ':' + game.owner : this.solo ? 'solo' : 'default';
    if (this.accountGame) this.#gameplayRoomKey = game.room;
    this.#blockEdits = new BlockEditOutbox(this.accountGame?.privateWorld ? null : localStorage, scope, writerId);
    if (this.accountGame) this.#blockEdits.markSharedWorld();
    this.arenaController = new ArenaController(world, player, this, hud);
    player.arenaController = this.arenaController;
    player.onArenaCoverBreak = cell => this.arenaController.tryBreakCover(cell);
    if (document.getElementById('sign-dialog')) world.signs = new Signs(scene, world, player, this);
    this.noticeBoard = document.getElementById('notice-dialog') ? new NoticeBoard(scene, world, player, this) : null;
    if (this.noticeBoard) player.onNoticeInteract = () => this.noticeBoard.openIfTargeted();

    this.#markersContainer = document.getElementById('teammate-markers');
    this.#initPlayerNameUI();
    this.meeting = new Meeting(this,payload=>this.connected && this.#send(payload),(spot,rp)=>{
      this.player.position.copy(spot);
      this.player.velocity.set(0,0,0);
      this.player.knockbackVelocity.set(0,0,0);
      this.player.lookAtPosition(rp.position.x,rp.position.y+1.35,rp.position.z);
      this.world.update(this.player);
      this.#sendPlayerUpdate();
      this.#updateStatusBadge();
      this.hud.showBanner('已传送到队友 '+(rp.displayName ?? rp.name)+' 身边','','good',1800);
    });
    this.#initTeleportButton();
    this.#bindGameHooks();
    this.#applyMode(null);
    if (weather) document.addEventListener('visibilitychange', () => this.#sendPlayerUpdate());
    this.#connect();
  }

  canManual(action, explain = false) {
    if (this.player?.arenaRestricted) {
      if (explain) this.hud?.showToast?.('竞技场内不可手动操作', 1700);
      return false;
    }
    const allowed = canManual({ solo: this.solo, ready: this.connected && this.modeReady, mode: this.worldMode }, action);
    if (!allowed && explain) this.hud?.showToast?.(this.modeReady ? '生存模式下不可手动操作' : '正在确认世界规则', 1700);
    return allowed;
  }

  #applyMode(msg) {
    const legacy = msg && msg.worldMode === undefined;
    this.worldMode = legacy ? 'freeplay' : msg?.worldMode;
    this.modeReady = Boolean(msg && (legacy || (this.worldMode === 'freeplay' && msg.capabilities?.manual === true) ||
      (this.worldMode === 'survival' && msg.capabilities?.manual === false)));
    // World-mode controls must recover on exit even when reconnecting inside the arena.
    const manual = canManual({ solo: this.solo, ready: this.connected && this.modeReady, mode: this.worldMode }, 'debug');
    if (!manual) Object.assign(this.dayNight, { paused:false, dayDuration:120, nightDuration:30 });
    const text = this.solo ? '单机 · 可手动操作' : !this.modeReady ? '正在确认世界规则，暂不可手动操作' :
      manual ? (legacy ? '旧版服务器 · 沿用自由试玩规则' : '自由试玩 · 可手动切换昼夜、刷怪和刷动物') :
        '生存 · 仅自然昼夜或睡觉跳夜，不能手动切换昼夜、刷怪或刷动物';
    for (const node of document.querySelectorAll('[data-world-mode]')) {
      node.textContent = text;
      node.dataset.locked = String(!manual);
    }
    for (const id of ['night','day','spawn','animals']) {
      const button = document.getElementById('btn-touch-' + id);
      if (button) button.disabled = !manual;
    }
    this.onManualChange?.(manual);
  }

  #acceptClock(clock, correction = false) {
    if (!clock) return;
    if (correction) {
      // Resync and handover do not grant a second dawn heal or replay night events.
      this.dayNight.isNight = clock.timeOfDay >= 0.6;
      this.dayNight.isDuskWarning = clock.timeOfDay >= 0.52 && !this.dayNight.isNight;
    }
    this.dayNight.timeOfDay = clock.timeOfDay;
    this.dayNight.update(0, this.player.position, false);
    this.dayNight.dayCount = clock.dayCount;
  }

  #initPlayerNameUI() {
    if (this.accountGame) {
      this.player.playerName = this.accountGame.owner;
      this.player.displayName = this.accountGame.nickname;
      this.player.accountRole = this.accountGame.role;
      this.player.refreshSkinAndWeapons();
      return;
    }
    this.initialSavedPlayerName = localStorage.getItem('mc_player_name')?.trim() || null;
    const defaultName = this.initialSavedPlayerName || (isTouchDevice() ? 'HYF' : 'HB');
    this.#applyPlayerName(defaultName, false);

    const input = document.getElementById('player-name-input');
    const stopBubble = (el) => {
      if (!el) return;
      for (const evt of ['mousedown', 'touchstart', 'touchend', 'click']) {
        el.addEventListener(evt, (e) => e.stopPropagation());
      }
    };

    stopBubble(input);

    if (input) {
      input.value = this.player.playerName;
      input.addEventListener('keydown', (e) => {
        e.stopPropagation();
        if (e.key === 'Enter') {
          const val = input.value.trim().slice(0, 16);
          if (val) this.#applyPlayerName(val, true);
          input.blur();
        }
      });
      input.addEventListener('keyup', (e) => e.stopPropagation());
      input.addEventListener('change', () => {
        const val = input.value.trim().slice(0, 16);
        if (val) {
          this.#applyPlayerName(val, true);
        }
      });
    }

    for (const { code } of ROLES) {
      if (!code) continue;
      const btn = document.getElementById('btn-name-' + code.toLowerCase());
      if (!btn) continue;
      stopBubble(btn);
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        if (input) input.value = code;
        this.#applyPlayerName(code, true);
      });
    }
    this.#refreshNameButtons();
  }

  #bindTeleportTrigger(el, targetId = null) {
    if (!el) return;
    let lastTouchTime = 0;
    el.addEventListener('mousedown', (e) => e.stopPropagation());
    el.addEventListener(
      'touchstart',
      (e) => {
        e.stopPropagation();
      },
      { passive: true }
    );
    el.addEventListener(
      'touchend',
      (e) => {
        e.preventDefault();
        e.stopPropagation();
        lastTouchTime = performance.now();
        this.player.markTouchInteraction();
        this.teleportToTeammate(targetId);
      },
      { passive: false }
    );
    el.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (performance.now() - lastTouchTime < 450) return;
      this.teleportToTeammate(targetId);
    });
  }

  #initTeleportButton() {
    const btn = document.getElementById('btn-tp-teammate');
    this.#bindTeleportTrigger(btn, null);
  }

  #getCameraLookAngles() {
    this.player.camera.getWorldDirection(this.#forwardVec);
    const yaw = Math.atan2(this.#forwardVec.x, this.#forwardVec.z);
    const pitch = Math.asin(Math.max(-1, Math.min(1, this.#forwardVec.y)));
    return { yaw, pitch };
  }

  sendSledAction(action, id, details = {}) {
    if (!this.connected || !this.selfId) return false;
    if (action === 'open' || action === 'join') this.#sendPlayerUpdate();
    return this.#send({ ...details, type: 'sled_action', action, id });
  }

  sendTeam(msg,refresh=false) {
    if (!this.connected || !this.p4) return false;
    if (refresh) this.#sendPlayerUpdate();
    return this.#send(msg);
  }

  #sendPlayerUpdate(placing) {
    if (!this.connected) return;
    const { yaw, pitch } = this.#getCameraLookAngles();
    this.#send({
      type: 'player_update',
      name: this.player.playerName,
      x: Number(this.player.position.x.toFixed(3)),
      y: this.player.position.y,
      z: Number(this.player.position.z.toFixed(3)),
      yaw: Number(yaw.toFixed(3)),
      pitch: Number(pitch.toFixed(3)),
      slot: this.player.activeSlot,
      entryHotbar: this.arenaController.entryHotbar,
      heldItemKey: placing ?? this.player.getHeldPlacementKey?.(),
      hp: this.player.health,
      combatVersion: this.bowCombat?.version,
      wildlifeHealing: this.player.wildlifeHealing ?? 0,
      maxHp: this.player.maxHealth,
      isDead: this.player.isDead,
      isCrouching: this.player.isCrouching === true || !!this.community?.sneak,
      snowRide: this.player.snowRide ?? null,
      sled: this.sharedSled?.input(),
      arenaRound: this.arenaController.round,
      isActive: this.player.isActive,
      workshopSelecting: !!this.accountGame?.selecting,
      workshopMotionId: this.workshopMotionId,
      workshopPaused: !!(this.player.interactionModalOpen || this.player.bedRest || document.hidden),
      weatherActive: this.player.isActive && !document.hidden,
      swingSeq: this.player.swingSeq,
      weaponAwakened: this.player.isWeaponAwakened,
      weaponTier: this.player.weaponTier ?? 0
    });
  }

  /**
   * 一键传送到指定（或首个）在线队友身旁，并让镜头正对队友
   * @param {string | null} targetId
   * @returns {boolean}
   */
  teleportToTeammate(targetId = null) {
    return this.meeting.start(targetId);
  }

  #applyPlayerName(name, sendUpdate) {
    const prevName = this.player.playerName;
    const changed = prevName !== name;
    if (sendUpdate && changed) {
      if (this.onPlayerNameWillChange?.(prevName, name) === false) return;
      this.meeting.clear();
      this.quests?.reset();
      this.#readyProfileKey = null;
      this.#clearDoorDrops();
    }

    this.player.playerName = name;
    localStorage.setItem('mc_player_name', name);
    this.player.refreshSkinAndWeapons?.();
    this.#refreshNameButtons();
    this.#updateStatusBadge();

    if (sendUpdate && changed) {
      this.onPlayerNameChanged?.(name);
      this.#clearFeiyu();
    }

    if (sendUpdate && this.connected) {
      this.#send({ type: 'player_update', name: this.player.playerName });
    } else if (sendUpdate && changed && !this.connected) {
      this.#hasInitializedOnce = false;
      if (this.#kickedDuplicate) {
        this.reconnectIfNeeded();
      }
    }
  }

  #refreshNameButtons() {
    const upper = this.player.playerName.toUpperCase();
    for (const { code } of ROLES) {
      if (code) document.getElementById('btn-name-' + code.toLowerCase())?.classList.toggle('active', upper === code);
    }
  }

  #bindGameHooks() {
    this.player.onWorkshopEdit = change => this.worldWorkshop?.edit(change);
    this.player.onRoomDoorAction = (action, position) => this.#requestDoorAction(action, position);
    this.player.saveOfflineDoorAction = (edits, placing) => {
      const profile = this.offlineProfile?.();
      if (profile && placing) profile.payload.inventory.door = Math.max(0, profile.payload.inventory.door - 1);
      return this.#saveOfflineCastle(this.#castle, edits, undefined, profile);
    };
    // 1. 方块挖/放同步
    this.world.addBlockChangeListener((x, y, z, blockId, notify) => {
      if (!notify) return;
      const edit = { x, y, z, blockId };
      if (!this.hasSharedWorld) {
        this.world.offlineFists?.delete(blockEditKey(edit));
        this.arenaController.recordOffline(edit);
        return;
      }
      if (this.#kickedDuplicate || this.partyPaused || this.accountGame?.ended) return;
      this.#blockEdits.record(this.arenaController.stampEdit(edit));
      if (this.#blockFlushScheduled) return;
      this.#blockFlushScheduled = true;
      queueMicrotask(() => {
        this.#blockFlushScheduled = false;
        this.flushPendingBlockEdits();
      });
    });

    // 2. 昼夜切换包装，使键盘 N/G、iPad 按钮、调试面板都自动同步给队友
    const origSkipNight = this.dayNight.skipToNight.bind(this.dayNight);
    this.dayNight.skipToNight = (pos) => {
      if (!this.canManual('night', true)) return false;
      origSkipNight(pos);
      this.sendTimeSync('skip_night');
      return true;
    };

    const origSkipDay = this.dayNight.skipToDay.bind(this.dayNight);
    this.dayNight.skipToDay = (pos) => {
      if (!this.canManual('day', true)) return false;
      origSkipDay(pos);
      this.sendTimeSync('skip_day');
      return true;
    };

    // 3. 怪物管理器联机回调
    this.mobManager.onClientHitMob = (hitInfo) => {
      if (hitInfo.weapon) this.#sendPlayerUpdate();
      this.#send({ type: 'mob_damage', ...hitInfo });
    };

    this.mobManager.getLocalAttackerIdentity = () => ({
      attackerId: this.connected ? this.selfId : 'local',
      attackerName: this.player.playerName,
      attackerProfileKey: normalizeProfileKey(this.player.playerName)
    });
    this.mobManager.onHostAssistHit = (mob, ownerKey, source) => {
      if (!this.connected || !ownerKey) return;
      if (source !== 'burn' && ownerKey === normalizeProfileKey(this.player.playerName)) {
        this.#sendPlayerUpdate();
      }
      this.#send({ type: 'mob_assist_hit', mobId: mob.mobId, ownerKey, source });
    };

    this.mobManager.onCastleGuardHealthChanged = (mob, hp) => this.#recordCastleGuardHealth(mob, hp);
    this.mobManager.onHostMobKilled = (mob, _attackerName, attackerId, attackerProfileKey, fist) => {
      if (!this.connected) {
        this.worldWorkshop?.killed(mob,attackerId === 'local');
        if (mob.workshopSource === 'workshop') return;
      }
      this.#recordCastleGuardHealth(mob, 0, true);
      if (this.connected) {
        this.#send({
          type: 'mob_killed',
          mobId: mob.mobId,
          typeKey: mob.config.id,
          workshopSource:mob.workshopSource, x:mob.position.x, y:mob.position.y, z:mob.position.z,
          attackerId: attackerId === 'local' ? this.selfId : attackerId,
          attackerProfileKey,
          ...(fist ? { fist: { key: fist.key, claimId: fist.claimId } } : {})
        });
      } else if (attackerId === 'local' && this.#canUseOfflineFeiyu()) {
        const state = this.#ensureOfflineFeiyu();
        const personalScore = state.personalScore + (mob.config.scoreValue ?? 25);
        const companion = readFeiyuCompanion(this.feiyu?.own) ?? state.companion;
        if (fist) this.onFistHeal?.();
        if (!this.#commitOfflineFeiyu({ ...state, personalScore, companion })) {
          this.hud?.showToast?.('个人积分保存失败', 2200);
        }
      }
      if (mob.config.id === 'castleKing') {
        this.#handleCastleKingKilled(mob);
      }
    };

    // 4. 城堡宝箱：player 的交互/挖掘路径命中宝箱坐标时回调到这里
    this.player.onChestInteract = (x, y, z) => this.#tryCastleChest(x, y, z);

    this.mobManager.onAnimalKilled = (animal) => {
      const { x, y, z } = animal.position;
      if (this.#wildlifeJoined && this.isHost) {
        this.#send({ type: 'wildlife_death', id: animal.mobId, x, y, z });
      } else if (this.#offlineWildlife && !this.connected) {
        const drop = killWildlifeAnimal(this.#wildlife, animal.mobId, { x, y, z });
        if (drop) this.#saveOfflineWildlife();
      }
    };

    this.mobManager.onHostSpawnProjectile = (projData) => {
      this.#send({ type: 'projectile_spawn', ...projData });
    };

    this.mobManager.onHostRemoveProjectile = (projectileId) => {
      this.#send({ type: 'projectile_remove', projectileId });
    };

    this.mobManager.onMonsterHit = (target, damage, knockDir, knockbackForce, sourceName, hitMeta) => {
      this.routeMonsterHit(target, damage, knockDir, knockbackForce, sourceName, hitMeta);
    };

    this.mobManager.onClientRequestSpawnMob = (typeKey, x, y, z) => {
      if (!this.canManual('mob')) return;
      this.#sendPlayerUpdate();
      this.#send({ type: 'request_spawn_mob', typeKey, x, y, z });
    };
  }

  tryNightVanguard() {
    const { dayCount, isNight } = this.dayNight;
    if (!isNight || !this.isHost || !this.onNightVanguard) return;
    if (this.connected && this.#blockEditsReady) {
      if (dayCount <= this.#requestedVanguardDay) return;
      this.#requestedVanguardDay = dayCount;
      this.sendTimeSync('heartbeat');
      this.#send({ type: 'night_vanguard', dayCount });
    } else if (this.#canUseOfflineFeiyu() && dayCount > this.#offlineVanguardDay) {
      this.#offlineVanguardDay = dayCount;
      this.onNightVanguard(dayCount);
    }
  }

  get gameplayRoomKey() {
    return this.hasSharedWorld ? this.#gameplayRoomKey : null;
  }

  get castleGuidanceState() {
    return this.#offlineCastle || (this.connected && this.#castleJoined) ? this.#castle : null;
  }

  get questSite() { return this.#largeCastle?.activeSite; }

  sendQuest(payload) {
    if (this.connected && payload.action==='wild') this.#sendPlayerUpdate();
    if (payload.action==='personal') {
      if (!this.connected || this.isProfileSaveBlocked(this.player.playerName)) return false;
      if (payload.op==='apply') payload = this.prepareProfileSave(payload);
      if (['add','start','finish'].includes(payload.op)) this.#sendPlayerUpdate();
    }
    return this.connected && this.#send({ ...payload, type: 'quest_action' });
  }

  get compassTargets() {
    const targets = [];
    const smallSite = this.castleGuidanceState?.site;
    if (smallSite && Number.isFinite(smallSite.x) && Number.isFinite(smallSite.z)) {
      targets.push({ id: 'castle-small', label: '🏰', x: smallSite.x, z: smallSite.z, kind: 'castle' });
    }
    const largeSite = this.#largeCastle?.activeSite;
    if (largeSite && Number.isFinite(largeSite.x) && Number.isFinite(largeSite.z)) {
      targets.push({ id: 'castle-large', label: '🏯', x: largeSite.x, z: largeSite.z, kind: 'large-castle' });
    }
    for (const [id, rp] of this.remotePlayersMap.entries()) {
      if (rp.isDead || !rp.isLocatable) continue;
      targets.push({ id: `tm-${id}`, label: `★${rp.displayName ?? rp.name}`, x: rp.position.x, z: rp.position.z, kind: 'teammate' });
    }
    return targets;
  }

  sendTimeSync(action = 'sync') {
    this.#send({
      type: 'time_sync',
      timeOfDay: this.dayNight.timeOfDay,
      dayCount: this.dayNight.dayCount,
      action
    });
  }

  #applyWildlife(wildlife, replace = false) {
    if (!wildlife) return;
    this.#wildlife = wildlife;
    this.mobManager.applyAnimalSnapshot(wildlife.animals, { replace });
    this.player.dropManager?.applyWildlifeDrops(wildlife.drops);
  }

  #beginOfflineWildlife() {
    this.#offlineWildlife = true;
    let saved;
    try {
      saved = JSON.parse(localStorage.getItem(OFFLINE_WILDLIFE_KEY));
    } catch {
      // A missing or unreadable local save starts with an empty population.
    }
    const wildlife = createWildlifeState(saved);
    this.dayNight.dayCount = Math.max(this.dayNight.dayCount, wildlife.refillDay);
    this.#applyWildlife(wildlife, true);
  }

  #saveOfflineWildlife() {
    moveWildlife(this.#wildlife, this.mobManager.serializeAnimals());
    this.#applyWildlife(this.#wildlife);
    try {
      localStorage.setItem(OFFLINE_WILDLIFE_KEY, JSON.stringify(this.#wildlife));
    } catch {
      // Keep the current session playable when local storage is unavailable.
    }
  }

  #collectWildlifeFood(typeKey) {
    if (this.player.collectAnimalFood(typeKey) > 0) this.onWildlifeHeal?.();
  }

  // ===== 石城堡宝库：状态镜像、离线存档、生成/守卫/开箱编排 =====

  #applyCastle(castle) {
    if (!castle) return;
    this.#castle = createCastleState(castle);
    for (const mob of this.mobManager.mobs ?? []) {
      const slot = getCastleGuardSlot(this.#castle, mob.mobId);
      const health = this.#castle.guardHealth[slot];
      if (Number.isFinite(health) && mob.state !== 'dead') {
        this.mobManager.restoreCastleGuard(mob, health);
      }
    }
    this.player.dropManager?.applyCastleKeyDrop(this.#castle.keyDrop);
  }

  #recordCastleGuardHealth(mob, hp, scoredDeath = false) {
    const slot = getCastleGuardSlot(this.#castle, mob.mobId);
    if (slot === null) return;
    if (this.#offlineCastle && !this.connected) {
      if (!setCastleGuardHealth(this.#castle, slot, hp)) return;
      this.#offlineGuardSavePending = hp > 0 || !this.#saveOfflineCastle();
    } else if (this.#castleJoined && this.isHost && this.connected && !scoredDeath) {
      this.#send({ type: 'castle_guard_health', mobId: mob.mobId, hp: Math.ceil(hp) });
    }
  }

  #beginOfflineCastle() {
    this.onBeforeOfflineCastle?.();
    this.#offlineCastle = true;
    const snapshot = readOfflineWorld();
    this.world.offlineProfiles = snapshot?.profiles ?? {};
    this.arenaController.restoreOffline(snapshot?.arena);
    this.world.signs?.replace(snapshot?.signs);
    this.world.offlineQuests = snapshot?.quests;
    this.world.strikes = new Set(snapshot?.strikes??[]);
    this.meeting.clear();
    this.quests?.reset();
    this.world.offlineNotice = snapshot?.notice;
    this.noticeBoard?.useOffline(snapshot?.notice);
    this.#largeCastle.restoreOffline(snapshot?.largeCastle);
    const savedCastle = snapshot ? snapshot.castle : readLegacyOfflineCastle();
    const castle = createCastleState(savedCastle);
    const guardMigrationPending = castle.generated && !Array.isArray(savedCastle?.guardHealth);
    const legacyHolder = this.player.inventory.castleKey > 0 ? normalizeProfileKey(this.player.playerName) : null;
    const recoveredKey = recoverCastleKey(castle, legacyHolder);
    // 旧存档可能只写入了生成标记。已被玩家拆掉的石砖仍会有方块改动记录。
    if (!snapshot && castle.generated && !castle.chestOpened) {
      const layout = buildCastleLayout(castle);
      if (!layout.blocks.some((edit) => hasWorldEdit(this.world, edit)) &&
          this.#saveOfflineCastle(castle, layout.blocks)) {
        placeCastle(this.world, layout, false);
      }
    }
    if (recoveredKey || guardMigrationPending) this.#offlineGuardSavePending = !this.#saveOfflineCastle(castle);
    this.#applyCastle(castle);
  }

  #saveOfflineCastle(castle = this.#castle, edits, previous, profile = this.offlineProfile?.()) {
    return saveOfflineWorld(this.world, castle, edits, previous, profile);
  }

  #commitOfflineCastle(castle) {
    if (!this.#saveOfflineCastle(castle)) {
      this.hud?.showToast?.('⚠️ 城堡进度保存失败，请重试', 2200);
      return false;
    }
    this.#applyCastle(castle);
    this.#syncOfflineCastleInventory();
    return true;
  }

  #syncOfflineCastleInventory() {
    const holder = normalizeProfileKey(this.player.playerName);
    const { keyHolder, offlineReward } = this.#castle;
    const rewardId = offlineReward?.holder === holder ? offlineReward.id : null;
    if (this.player.applyOfflineCastleInventory(keyHolder === holder, rewardId)) {
      this.onCastleInventoryChanged?.();
    }
  }

  #applyRoomCastleInventory(profile) {
    if (!profile || normalizeProfileKey(profile.name) !== normalizeProfileKey(this.player.playerName)) return false;
    if (!this.player.applyCastleInventory(profile)) return false;
    this.onCastleInventoryChanged?.();
    return true;
  }

  #handleCastleKingKilled(mob) {
    const { x, y, z } = mob.position;
    const keyDrop = { x, y: y + 0.4, z };
    if (this.#castleJoined) {
      this.#send({ type: 'castle_king_killed', keyDrop });
    } else if (this.#offlineCastle && !this.connected) {
      const castle = createCastleState(this.#castle);
      if (markCastleKingDead(castle, keyDrop) && this.#commitOfflineCastle(castle)) {
        this.#announceCastleKeyDrop();
      }
    }
  }

  #announceCastleKeyDrop() {
    this.hud?.showBanner(
      '🗝️ 城堡钥匙掉落了！',
      '拾取金色钥匙后，爬上宝库最高处点开宝箱',
      'good',
      4200
    );
  }

  #pickupCastleKey() {
    if (this.#castleJoined) {
      this.#sendPlayerUpdate();
      this.#send({ type: 'castle_key_pickup' });
    } else if (this.#offlineCastle && !this.connected) {
      const castle = createCastleState(this.#castle);
      if (claimCastleKey(castle, normalizeProfileKey(this.player.playerName), this.player.position) &&
          this.#commitOfflineCastle(castle)) {
        this.#announceCastleKeyPickup();
      }
    }
  }

  #announceCastleKeyPickup() {
    this.mobManager.sound?.playPickup?.();
    this.hud?.showToast?.('🗝️ 已拾取城堡钥匙', 2200);
  }

  #announceCastleRewards() {
    this.mobManager.sound?.playPickup?.();
    this.hud?.showBanner(
      '🎉 宝库开启！',
      '原木 ×32、石头 ×32、梯子 ×12、火把 ×12、木门 ×2、TNT ×4 已装进背包',
      'good',
      4600
    );
  }

  /**
   * 玩家看向宝箱并点击时由 player.js 钩子回调。
   * 命中宝箱坐标就消费这次交互（返回 true），否则放行原有方块逻辑。
   */
  #tryCastleChest(x, y, z) {
    const castle = this.#castle;
    if (!castle?.generated || !castle.chest) return false;
    if (castle.chest.x !== x || castle.chest.y !== y || castle.chest.z !== z) return false;

    if (castle.chestOpened) {
      this.hud?.showToast?.('🎁 宝箱已经开启过了', 1800);
      return true;
    }
    const holder = normalizeProfileKey(this.player.playerName);
    if (castle.keyHolder !== holder) {
      this.hud?.showBanner(
        '🔒 需要城堡钥匙',
        '先打倒宝库中的👑城堡之王，拾取它掉落的金色钥匙',
        'warn',
        3200
      );
      return true;
    }

    if (this.#castleJoined) {
      this.#sendPlayerUpdate();
      // 先同步当前背包，服务端按同一连接的消息顺序结算并保存钥匙和奖励。
      this.sendSaveProgress({
        ...this.player.serializeProgress(),
        name: this.player.playerName,
        updatedAt: Date.now(),
        manual: false
      });
      this.#send({ type: 'castle_chest_open' });
    } else if (this.#offlineCastle && !this.connected) {
      const next = createCastleState(castle);
      if (tryOpenCastleChest(next, holder)) {
        const id = globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random()}`;
        next.offlineReward = { id, holder };
        if (this.#commitOfflineCastle(next)) this.#announceCastleRewards();
      }
    }
    return true;
  }

  #updateCastle(dt) {
    const canStartOffline = !this.connected && !this.#blockEdits.hasSharedWorld &&
      this.socket?.readyState !== WebSocket.CONNECTING;
    if (canStartOffline && !this.#offlineCastle && this.player.isActive) {
      this.#beginOfflineCastle();
    }
    const offline = this.#offlineCastle && !this.connected;
    if (offline || this.#castleJoined) {
      this.player.dropManager?.updateCastleKeyDrop(dt, this.player, () => this.#pickupCastleKey());
    }
    const authority = offline || (this.#castleJoined && this.isHost);
    if (!authority || (!this.player.isActive && !this.remotePlayersMap.size)) return;

    this.#castleTimer -= dt;
    if (this.#castleTimer > 0) return;
    this.#castleTimer = 1.0;
    if (offline) {
      this.#syncOfflineCastleInventory();
      if (this.#offlineGuardSavePending) this.#offlineGuardSavePending = !this.#saveOfflineCastle();
    }

    if (!this.#castle.generated) {
      const terrain = {
        chunkSize: this.world.chunkSize,
        getTerrainBlockId: (x, y, z) => this.world.getTerrainBlockId(x, y, z),
        dataStoreContains: (x, y, z) => {
          const { arenaSite } = this.world;
          if (arenaCanEdit(arenaSite, x, y, z) || arenaProtects(arenaSite, x, y, z)) return true;
          const { chunk, block } = this.world.worldToChunkCoords(x, y, z);
          const w = this.world.chunkSize.width;
          return this.world.dataStore.contains(chunk.x * w, chunk.z * w, block.x, block.y, block.z);
        }
      };
      const site = findCastleSite(terrain, Math.random, {
        minSurfaceY: this.world.params.terrain.waterOffset + 2
      });
      if (!site) return;

      if (!offline && this.#atomicCastleGeneration) {
        this.flushPendingBlockEdits();
        this.#send({ type: 'castle_generated', castle: site });
        return;
      }
      const layout = buildCastleLayout(site);
      const info = { ...site, chest: layout.chest };
      const castle = createCastleState(this.#castle);
      markCastleGenerated(castle, info);
      if (offline && !this.#saveOfflineCastle(castle, layout.blocks)) {
        this.hud?.showToast?.('⚠️ 城堡进度保存失败，请重试', 2200);
        return;
      }
      placeCastle(this.world, layout, !offline);
      this.#applyCastle(castle);
      if (!offline) {
        this.flushPendingBlockEdits();
        this.#send({ type: 'castle_generated', castle: info });
      }
      this.#announceCastleGenerated();
      return;
    }

    const livingMobs = this.mobManager.mobs.filter((mob) => mob.state !== 'dead');
    const needsKing = !this.#castle.kingDead && !livingMobs.some((mob) => mob.config.id === 'castleKing');
    const slots = CASTLE_GUARD_SLOTS.filter((slot) => {
      if (slot === CASTLE_KING_GUARD_SLOT) return needsKing;
      return this.#castle.guardHealth[slot] !== 0 &&
        !livingMobs.some((mob) => mob.mobId === castleGuardId(this.#castle, slot));
    });
    if (slots.length === 0) return;

    const positions = [
      this.player.position,
      ...Array.from(this.remotePlayersMap.values()).map((rp) => rp.targetPosition ?? rp.position)
    ];
    const near = positions.some(
      (pos) => Math.hypot(pos.x - this.#castle.x, pos.z - this.#castle.z) <= CASTLE_GUARD_TRIGGER_RADIUS
    );
    if (!near) return;

    const posts = findCastleGuardPosts(this.#castle, (typeKey, x, y, z) =>
      this.mobManager.canSpawnMobAt(typeKey, x, y, z) && !livingMobs.some(({ position }) =>
        Math.abs(position.y - y) < 0.6 && Math.hypot(position.x - x, position.z - z) < 0.9
      ), slots
    );
    const spawned = [];
    for (const { slot, typeKey, x, y, z } of posts) {
      const guard = slot === CASTLE_KING_GUARD_SLOT ? undefined : {
        id: castleGuardId(this.#castle, slot),
        health: this.#castle.guardHealth[slot] ?? undefined
      };
      if (this.mobManager.spawnMobAtPosition(typeKey, new THREE.Vector3(x, y, z), guard)) spawned.push(slot);
    }
    if (!spawned.length) return;
    const changed = markCastleGuardsSpawned(this.#castle, spawned);
    if (offline && changed) {
      this.#offlineGuardSavePending = !this.#saveOfflineCastle();
    } else if (!offline) {
      this.#send({ type: 'castle_guards_spawned', slots: spawned });
    }
    this.hud?.showBanner(
      '⚔️ 城堡守卫苏醒了！',
      '巡逻兵、骨弓手分布各层，👑城堡之王守在宝库内',
      'warn',
      3600
    );
  }

  #requestWildlifePickup(id) {
    if (this.#wildlifeJoined) {
      const name = this.player.playerName;
      const now = Date.now();
      if (this.#readyProfileKey !== normalizeProfileKey(name) || this.isBlockInventoryActionPending() ||
          this.isDoorActionPending() ||
          this.isWeaponUpgradePending() || this.#wildlifePickupPending?.expiresAt > now) return;
      this.#wildlifePickupPending = { id, expiresAt: now + 2500 };
      this.#sendPlayerUpdate();
      this.#send({
        type: 'wildlife_pickup', id,
        ...this.prepareProfileSave({ ...this.player.serializeProgress(), name, updatedAt: Date.now() })
      });
    } else if (this.#offlineWildlife && !this.connected) {
      const { position, health, maxHealth, isDead, isActive } = this.player;
      const drop = claimWildlifeDrop(this.#wildlife, id, {
        x: position.x, y: position.y, z: position.z,
        hp: health, maxHp: maxHealth, isDead, isActive
      });
      if (drop) {
        this.#collectWildlifeFood(drop.typeKey);
        this.#saveOfflineWildlife();
      }
    }
  }

  #updateWildlife(dt) {
    const canStartOffline = !this.connected && !this.#hasSharedWildlife &&
      this.socket?.readyState !== WebSocket.CONNECTING;
    if (canStartOffline && !this.#offlineWildlife && this.player.isActive) {
      this.#beginOfflineWildlife();
    }
    const offline = this.#offlineWildlife && !this.connected;
    const authority = offline || (this.#wildlifeJoined && this.isHost);
    this.mobManager.animalsAuthoritative = authority;

    if (this.#wildlifeJoined || offline) {
      this.player.dropManager?.updateWildlife(dt, this.player, (id) => this.#requestWildlifePickup(id));
    }
    if (!authority || (!this.player.isActive && !this.remotePlayersMap.size)) return;

    this.#wildlifeRefillTimer -= dt;
    if (this.#wildlifeRefillTimer > 0) return;
    this.#wildlifeRefillTimer = 0.4;
    if (offline && pruneWildlifeDrops(this.#wildlife)) this.#saveOfflineWildlife();
    if (this.dayNight.isNight) return;

    const dayCount = this.dayNight.dayCount;
    const remaining = wildlifeRefillBudget(this.#wildlife, dayCount);
    const newDay = dayCount > this.#wildlife.refillDay;
    if (!newDay && !Object.values(remaining).some((count) => count > 0)) return;

    const animals = this.mobManager.findAnimalSpawnCandidates(remaining, this.player);
    if (!newDay && animals.length === 0) return;
    if (offline) {
      if (refillWildlife(this.#wildlife, dayCount, animals)) this.#saveOfflineWildlife();
    } else {
      if (newDay) this.sendTimeSync('heartbeat');
      this.#send({ type: 'wildlife_refill', dayCount, animals });
    }
  }

  spawnAnimalNow() {
    if (!this.canManual('animal')) return { ok: false, reason: 'survival' };
    if (!this.player.isActive) return { ok: false, reason: 'not_ready' };
    if (this.connected && this.#wildlifeJoined) {
      this.#sendPlayerUpdate();
      this.#send({ type: 'animal_spawn_request', requestId: this.#nextGameplayRequestId() });
      return { ok: true, pending: true };
    }
    if (!this.#offlineWildlife || this.connected) return { ok: false, reason: 'not_ready' };

    const { yaw } = this.#getCameraLookAngles();
    const { position, height } = this.player;
    const animal = findForwardAnimalSpawn(this.world, position, height, yaw);
    if (!animal) return { ok: false, reason: 'no_space' };

    spawnWildlifeNow(this.#wildlife, animal);
    this.#saveOfflineWildlife();
    return { ok: true, name: ANIMAL_RULES[animal.typeKey].name };
  }

  #nextGameplayRequestId() {
    return `${this.#gameplayRequestNamespace}-${++this.#gameplayRequestSequence}`;
  }

  #canUseOfflineFeiyu() {
    return !this.connected && !this.#kickedDuplicate && !this.#blockEdits.hasSharedWorld &&
      (this.#offlineFeiyu !== null || this.socket?.readyState !== WebSocket.CONNECTING);
  }

  #readFistBlock(block) {
    const key = blockEditKey(block);
    if (block.blockId === FIST_BLOCK_ID && block.fist?.epoch) {
      this.#roomFists.set(key, { x: block.x, y: block.y, z: block.z, ...block.fist });
    } else {
      this.#roomFists.delete(key);
    }
  }

  #replaceRoomFists(blocks) {
    this.#roomFists.clear();
    for (const block of blocks) {
      if (block.fist) this.#readFistBlock(block);
    }
  }

  #aimedFist(reach) {
    const pose = this.#getCameraLookAngles();
    const hit = fistAim(this.world, {
      x: this.player.position.x, y: this.player.position.y, z: this.player.position.z, ...pose
    }, reach, isSolidBlockId);
    return hit?.id === FIST_BLOCK_ID ? hit : null;
  }

  tryFistClaim(reach) {
    const target = this.#aimedFist(reach);
    if (!target) return false;
    const ownerKey = normalizeProfileKey(this.player.playerName);
    if (!isFistOwner(ownerKey)) {
      this.hud?.showToast?.('用 HYF 的金箍棒或 HB 的九齿钉耙认主', 1800);
      return true;
    }

    const key = blockEditKey(target);
    if (this.connected && this.#blockEditsReady) {
      this.#pendingFistClaim = { key, reach, ownerKey, swingSeq: this.player.swingSeq };
      this.flushPendingBlockEdits();
      this.#sendFistClaim();
    } else if (this.#canUseOfflineFeiyu()) {
      this.world.offlineFists ??= new Map();
      const previous = this.world.offlineFists.get(key);
      if (previous?.ownerKey === ownerKey) return true;
      this.world.offlineFists.set(key, {
        x: target.x, y: target.y, z: target.z, ownerKey,
        epoch: previous?.epoch ?? this.#nextGameplayRequestId()
      });
      if (this.saveLocalCastleWorld()) {
        this.hud?.showToast?.(`拳头方块已认主：${ownerKey}`, 1800);
      } else {
        if (previous) this.world.offlineFists.set(key, previous);
        else this.world.offlineFists.delete(key);
        this.hud?.showToast?.('拳头方块归属保存失败，请重试', 1800);
      }
    } else {
      this.hud?.showToast?.('等待房间重新连接后再认主', 1800);
    }
    return true;
  }

  #sendFistClaim() {
    const claim = this.#pendingFistClaim;
    if (!claim || this.#pendingBlockEdits().has(claim.key)) return;
    this.#pendingFistClaim = null;
    const entry = this.#roomFists.get(claim.key);
    const target = this.#aimedFist(claim.reach);
    if (!entry || !target || blockEditKey(target) !== claim.key ||
        this.player.isDead || this.player.activeSlot !== 9 || this.player.swingSeq !== claim.swingSeq ||
        normalizeProfileKey(this.player.playerName) !== claim.ownerKey) return;
    this.#sendPlayerUpdate();
    this.#send({ type: 'fist_claim', x: target.x, y: target.y, z: target.z,
      epoch: entry.epoch, swingSeq: claim.swingSeq });
  }

  updateFistBlocks(dt) {
    if (!this.fistBlocks) return;
    const shared = this.hasSharedWorld;
    const entries = shared ? this.#roomFists : this.world.offlineFists ?? new Map();
    const pending = shared && entries.size > 0 ? this.#pendingBlockEdits() : null;
    const visible = pending?.size ? new Map([...entries].filter(([key]) => !pending.has(key))) : entries;
    const localKey = normalizeProfileKey(this.player.playerName);
    const online = (key) => {
      if (!shared) return key === localKey;
      if (!this.connected || !this.#blockEditsReady) return false;
      return key === localKey || [...this.remotePlayersMap.values()].some(
        (player) => normalizeProfileKey(player.name) === key);
    };
    const simulate = shared
      ? this.connected && this.#blockEditsReady && this.isHost
      : this.#canUseOfflineFeiyu();
    this.fistBlocks.update(dt, this.player, visible, online, simulate, (key, block, target) => {
      if (shared) this.#send({ type: 'fist_hit_fx', key, claimId: block.claimId, target });
    });
  }

  canSimulateFeiyu() {
    return this.connected ? this.#feiyuJoined && this.isHost : this.#canUseOfflineFeiyu();
  }

  sendFeiyuTask(payload) {
    if (
      !this.connected ||
      this.accountGame?.ended ||
      this.partyPaused ||
      !payload ||
      typeof payload !== 'object' ||
      Array.isArray(payload)
    ) return false;

    const { action, requestId, tasks, replace, resource, taskId } = payload;

    if (
      !['enqueue', 'pause', 'resume', 'skip', 'stop', 'status'].includes(action) ||
      typeof requestId !== 'string' ||
      !/^[\w:-]{1,64}$/.test(requestId)
    ) return false;

    const message = {
      type: 'feiyu_task',
      action,
      requestId
    };

    if (action === 'enqueue') {
      if (
        !Array.isArray(tasks) ||
        tasks.length < 1 ||
        tasks.length > 5 ||
        (replace !== undefined && typeof replace !== 'boolean')
      ) return false;

      message.tasks = [];

      for (const task of tasks) {
        if (!task || typeof task !== 'object' || Array.isArray(task)) {
          return false;
        }

        if (task.action === 'gather') {
          if (
            !HARVEST_RESOURCES.includes(task.resource) ||
            !Number.isSafeInteger(task.count) ||
            task.count < 1 ||
            task.count > HARVEST_MAX_COUNT
          ) return false;

          message.tasks.push({
            action: 'gather',
            resource: task.resource,
            count: task.count
          });
        } else if (['follow', 'stay', 'guard'].includes(task.action)) {
          message.tasks.push({ action: task.action });
        } else {
          return false;
        }
      }

      if (replace !== undefined) message.replace = replace;
    } else {
      if (action === 'skip' && resource !== undefined) {
        if (!HARVEST_RESOURCES.includes(resource)) return false;
        message.resource = resource;
      }

      if (taskId !== undefined) {
        const validId = (Number.isSafeInteger(taskId) && taskId > 0) ||
          (typeof taskId === 'string' && /^[\w:-]{1,64}$/.test(taskId));

        if (!validId) return false;
        message.taskId = taskId;
      }
    }

    // Task transport is independent of AI quotas and workshop routing.
    // In particular, guests never need an AI credential to control
    // their own server-authoritative gather queue.
    return !!this.#send(message);
  }

  sendFeiyuHarvest(payload) {
    if (
      !this.connected ||
      this.accountGame?.ended ||
      this.partyPaused ||
      !this.canSimulateFeiyu() ||
      !payload ||
      typeof payload !== 'object' ||
      Array.isArray(payload)
    ) return false;

    const { requestId, ownerKey, taskId, x, y, z, resource } = payload;

    const validId = (Number.isSafeInteger(taskId) && taskId > 0) ||
      (typeof taskId === 'string' && /^[\w:-]{1,64}$/.test(taskId));

    if (
      typeof requestId !== 'string' ||
      !/^[\w:-]{1,64}$/.test(requestId) ||
      typeof ownerKey !== 'string' ||
      !ownerKey.trim() ||
      ownerKey.length > 16 ||
      ownerKey !== ownerKey.trim() ||
      /[\u0000-\u001f\u007f]/.test(ownerKey) ||
      !validId ||
      ![x, y, z].every(Number.isSafeInteger) ||
      !HARVEST_RESOURCES.includes(resource)
    ) return false;

    return !!this.#send({
      type: 'feiyu_harvest',
      requestId,
      ownerKey,
      taskId,
      x,
      y,
      z,
      resource
    });
  }

  #applyFeiyuHarvestCredit(msg) {
    if (!this.player?.inventory) return false;

    const ownerKey = this.feiyu?.ownerKey ??
      normalizeProfileKey(this.player.playerName);

    const validTaskId = (Number.isSafeInteger(msg.taskId) && msg.taskId > 0) ||
      (typeof msg.taskId === 'string' && /^[\w:-]{1,64}$/.test(msg.taskId));

    if (
      msg.ok !== true ||
      msg.ownerKey !== ownerKey ||
      !validTaskId ||
      !HARVEST_RESOURCES.includes(msg.resource) ||
      !msg.salvageLedger ||
      typeof msg.salvageLedger !== 'object' ||
      Array.isArray(msg.salvageLedger) ||
      typeof msg.requestId !== 'string' ||
      !/^[\w:-]{1,64}$/.test(msg.requestId) ||
      (msg.inventoryCount !== undefined &&
        (!Number.isSafeInteger(msg.inventoryCount) || msg.inventoryCount < 0))
    ) return false;

    // Progress is mutable; it is not part of a dispatch's identity.
    const receipt = JSON.stringify([
      msg.ownerKey,
      msg.taskId,
      msg.requestId
    ]);

    if (this.#feiyuHarvestReceipts.has(receipt)) return false;

    if (typeof this.salvageController?.reconcile !== 'function') {
      // Do not guess at a ledger delta or overwrite a concurrent spend.
      // The installed SalvageController is the profile reconciliation
      // adapter used for profile_data and sync_snapshot as well.
      return false;
    }

    const inventory = { ...this.player.inventory };
    const before = inventory[msg.resource] ?? 0;

    if (!Number.isSafeInteger(before) || before < 0) return false;

    if (msg.inventoryCount !== undefined) {
      inventory[msg.resource] = msg.inventoryCount;
    }

    // Reuse the existing readSalvageLedger /
    // reconcileSalvageInventory / applyInventoryChange(patch) path.
    // Do not additionally call addResource or increment inventory here.
    let reconciled;

    try {
      reconciled = this.salvageController.reconcile({
        name: this.player.playerName,
        inventory,
        salvageLedger: msg.salvageLedger
      });
    } catch {
      return false;
    }

    // Some reconciliation adapters return void. A rejected or no-op
    // reconciliation must not claim that an item entered the backpack.
    const after = this.player.inventory?.[msg.resource];

    if (
      reconciled === false ||
      !Number.isSafeInteger(after) ||
      after <= before
    ) return false;

    this.#feiyuHarvestReceipts.add(receipt);

    if (this.#feiyuHarvestReceipts.size > 256) {
      this.#feiyuHarvestReceipts.delete(
        this.#feiyuHarvestReceipts.values().next().value
      );
    }

    const name = HARVEST_RESOURCE_NAMES[msg.resource] || msg.resource;

    this.hud?.showToast?.(`${name} +1，已放入你的背包`, 1800);

    return true;
  }

  #applyFeiyuSnapshot(snapshot) {
    if (!snapshot) return;
    const ownerKey = normalizeProfileKey(this.player.playerName);
    const personalScore = snapshot.ownerKey === ownerKey ? snapshot.personalScore ?? 0 : 0;
    this.#pendingFeiyuMotion.clear();
    this.feiyu?.applySnapshot({ ownerKey, personalScore, companions: snapshot.companions ?? [] });
  }

  #clearFeiyu() {
    this.feiyuGatherRunner?.clear?.();
    this.#feiyuHarvestReceipts.clear();

    if (this.#pendingFeiyuPurchase) {
      this.onFeiyuResult?.({ action: 'purchase', ok: false, reason: 'not_ready' });
      this.#pendingFeiyuPurchase = null;
    }
    this.#offlineFeiyu = null;
    this.#offlineFeiyuTimer = 0;
    this.#applyFeiyuSnapshot({ companions: [] });
  }

  #applyOfflineFeiyu({ ownerKey, personalScore, companion }) {
    this.#applyFeiyuSnapshot({
      ownerKey,
      personalScore,
      companions: companion ? [{ ownerKey, ...companion }] : []
    });
  }

  #ensureOfflineFeiyu() {
    const ownerKey = normalizeProfileKey(this.player.playerName);
    if (this.#offlineFeiyu?.ownerKey === ownerKey) return this.#offlineFeiyu;
    const saved = readOfflineFeiyu(ownerKey);
    const personalScore = Number.isSafeInteger(saved?.personalScore) && saved.personalScore >= 0
      ? saved.personalScore : 0;
    const companion = readFeiyuCompanion(saved?.companion);
    this.#offlineFeiyu = { ownerKey, personalScore, companion };
    this.#applyOfflineFeiyu(this.#offlineFeiyu);
    return this.#offlineFeiyu;
  }

  #commitOfflineFeiyu(state) {
    if (!saveOfflineFeiyu(state.ownerKey, { personalScore: state.personalScore, companion: state.companion })) {
      return false;
    }
    this.#offlineFeiyu = state;
    this.#applyOfflineFeiyu(state);
    return true;
  }

  #showFeiyuResult(result) {
    this.onFeiyuResult?.(result);
    const success = result.action === 'purchase' ? '肥鱼已切换模式' : '肥鱼已来到你面前';
    const message = result.ok ? success : FEIYU_RESULT_MESSAGES[result.reason] ?? '操作失败，请重试';
    this.hud?.showToast?.(message, 2200);
    return result;
  }

  summonFeiyu({ automatic = false } = {}) {
    if (this.player.arenaRestricted) return false;
    const finish = (result) => automatic ? result : this.#showFeiyuResult({ action: 'summon', ...result });
    if (!this.feiyu || !this.player.isActive) return finish({ ok: false, reason: 'not_ready' });
    if (this.connected && this.#feiyuJoined) {
      this.#sendPlayerUpdate();
      this.#send({ type: 'feiyu_summon', requestId: this.#nextGameplayRequestId() });
      return { ok: true, pending: true };
    }
    if (!this.#canUseOfflineFeiyu()) return finish({ ok: false, reason: 'not_ready' });

    const state = this.#ensureOfflineFeiyu();
    const now = Date.now();
    if (state.companion?.hp === 0 && state.companion.respawnAt > now) {
      return finish({ ok: false, reason: 'cooldown' });
    }
    const { yaw } = this.#getCameraLookAngles();
    const position = this.feiyu.findSpawn(this.player.position, this.player.height, yaw);
    const companion = summonFeiyu(state.companion, position, yaw + Math.PI, now);
    if (!companion) return finish({ ok: false, reason: 'no_space' });
    if (!this.#commitOfflineFeiyu({ ...state, companion })) return finish({ ok: false, reason: 'save_failed' });
    return finish({ ok: true });
  }

  purchaseFeiyu(mode) {
    if (this.player.arenaRestricted) return { ok: false, reason: 'not_ready' };
    const finish = (result) => this.#showFeiyuResult({ action: 'purchase', ...result });
    if (this.connected && this.#feiyuJoined) {
      if (this.#pendingFeiyuPurchase) return { ok: true, pending: true };
      const requestId = this.#nextGameplayRequestId();
      this.#pendingFeiyuPurchase = requestId;
      this.#sendPlayerUpdate();
      if (this.isHost) this.#flushFeiyuMotion();
      this.#send({ type: 'feiyu_purchase', requestId, mode });
      return { ok: true, pending: true };
    }
    if (!this.#canUseOfflineFeiyu()) return finish({ ok: false, reason: 'not_ready' });

    const state = this.#ensureOfflineFeiyu();
    if (this.player.activeSlot !== 9) return finish({ ok: false, reason: 'staff_required' });
    const companion = readFeiyuCompanion(this.feiyu?.own) ?? state.companion;
    const result = purchaseFeiyuMode(companion, state.personalScore, mode);
    if (!result.ok) return finish(result);
    const { x, y, z } = this.player.position;
    const target = companion.position;
    if (Math.hypot(x - target.x, y - target.y - 1.3, z - target.z) > FEIYU_REACH) {
      return finish({ ok: false, reason: 'out_of_reach' });
    }
    if (!this.#commitOfflineFeiyu({ ...state, companion: result.companion, personalScore: result.balance })) {
      return finish({ ok: false, reason: 'save_failed' });
    }
    return finish({ ok: true });
  }

  #updateOfflineFeiyu(dt) {
    if (!this.feiyu || !this.#canUseOfflineFeiyu()) return;
    this.#offlineFeiyuTimer -= dt;
    if (this.#offlineFeiyuTimer > 0) return;
    this.#offlineFeiyuTimer = 0.5;

    const state = this.#ensureOfflineFeiyu();
    const now = Date.now();
    const pose = this.#pendingFeiyuMotion.get(state.ownerKey);
    const moved = pose && state.companion?.hp > 0
      ? { ...state.companion, position: pose.position, yaw: pose.yaw } : state.companion;
    const companion = expireFeiyuMode(moved, now);
    if (companion !== state.companion) this.#commitOfflineFeiyu({ ...state, companion });
    if (companion?.hp === 0 && companion.respawnAt <= now && this.player.isActive) {
      this.summonFeiyu({ automatic: true });
    }
  }

  submitFeiyuMotion(companions) {
    if (!this.canSimulateFeiyu()) return;
    for (const pose of companions) this.#pendingFeiyuMotion.set(pose.ownerKey, pose);
  }

  #flushFeiyuMotion() {
    if (this.#pendingFeiyuMotion.size === 0) return;
    this.#send({ type: 'feiyu_motion', companions: [...this.#pendingFeiyuMotion.values()] });
    this.#pendingFeiyuMotion.clear();
  }

  routeMonsterHit(target, damage, knockDir, knockbackForce, sourceName, hitMeta) {
    const localTarget = !target.isRemote && !target.isCompanion;
    const targetId = localTarget ? this.selfId : target.id;
    const remote = target.isRemote ? this.remotePlayersMap.get(targetId) : null;
    const ownerName = localTarget ? this.player.playerName : remote?.name;
    const ownerKey = target.isCompanion ? target.ownerKey ?? target.id : normalizeProfileKey(ownerName);
    const guardTarget = remote ? { ...target, position: {
      x: remote.targetPos.x, y: remote.targetPos.y + remote.height, z: remote.targetPos.z
    } } : target;
    const canGuard = !target.isCompanion && Boolean(this.feiyu?.canGuard(guardTarget, ownerKey));

    if (this.connected && this.#feiyuJoined && this.isHost) {
      if (target.isCompanion) {
        this.#send({ type: 'feiyu_hit', ownerKey, damage, ...hitMeta });
      } else {
        if (canGuard) {
          if (localTarget) this.#sendPlayerUpdate();
          this.#flushFeiyuMotion();
        }
        this.#send({
          type: 'player_damaged_by_mob', targetId, damage, knockX: knockDir?.x, knockZ: knockDir?.z,
          knockbackForce, sourceName, feiyuCanGuard: canGuard, ...hitMeta
        });
      }
      return;
    }

    const state = this.#offlineFeiyu;
    if ((target.isCompanion || canGuard) && state?.ownerKey === ownerKey && this.#canUseOfflineFeiyu()) {
      const current = readFeiyuCompanion(this.feiyu?.own) ?? state.companion;
      const companion = harmFeiyu(current, damage);
      if (companion !== current && this.#commitOfflineFeiyu({ ...state, companion })) return;
    }
    if (localTarget) this.player.takeDamage(damage, knockDir, knockbackForce, sourceName, hitMeta);
  }

  #readStoredSaveSession(profileKey) {
    if (this.accountGame || this.solo) return null;
    try {
      const stored = sessionStorage.getItem(PROFILE_SESSION_PREFIX + profileKey);
      if (!stored) return null;
      if (!stored.startsWith('{')) return { token: stored, sequence: 0 };
      const { token, sequence } = JSON.parse(stored);
      if (typeof token === 'string' && token &&
          Number.isSafeInteger(sequence) && sequence >= 0) return { token, sequence };
    } catch {
      // 浏览器可能禁用会话存储，或者记录已损坏。
    }
    return null;
  }

  #rememberSaveSession(profileKey, session) {
    if (this.accountGame || this.solo) return;
    try {
      const key = PROFILE_SESSION_PREFIX + profileKey;
      if (session) {
        const { token, sequence } = session;
        sessionStorage.setItem(key, JSON.stringify({ token, sequence }));
      } else {
        sessionStorage.removeItem(key);
      }
    } catch {
      // 当前页面仍可通过内存中的会话继续存档。
    }
  }

  getProfileSaveSessionToken(name) {
    const profileKey = normalizeProfileKey(name);
    if (this.#displacedProfile === profileKey) return undefined;
    if (this.#saveSession?.profileKey === profileKey) return this.#saveSession.token;
    return this.#readStoredSaveSession(profileKey)?.token;
  }

  #receiveSaveSession(name, token, lastSavedSequence) {
    const profileKey = normalizeProfileKey(name ?? this.player.playerName);
    if (profileKey !== normalizeProfileKey(this.player.playerName)) return;
    this.#readyProfileKey = profileKey;
    if (this.#displacedProfile === profileKey) this.#displacedProfile = null;
    if (typeof token === 'string' && token) {
      const remembered = this.#readStoredSaveSession(profileKey);
      const current = this.#saveSession;
      const sequence = Math.max(
        Number.isSafeInteger(lastSavedSequence) ? lastSavedSequence : 0,
        remembered?.token === token ? remembered.sequence : 0,
        current?.token === token ? current.sequence : 0
      );
      this.#saveSession = { profileKey, token, sequence };
    } else {
      this.#saveSession = null;
    }
    this.#rememberSaveSession(profileKey, this.#saveSession);
  }

  isProfileSaveBlocked(name) {
    return !!this.accountGame?.ended || this.#displacedProfile === normalizeProfileKey(name);
  }

  #clearDoorDrops() {
    this.#doorDrops = [];
    this.#nextDoorPickupAt = 0;
    this.player.dropManager?.applyDoorDrops?.([]);
  }

  #receiveDoorDrops(snapshot) {
    if (!snapshot || !Array.isArray(snapshot.drops) ||
        normalizeProfileKey(snapshot.name) !== this.#readyProfileKey ||
        normalizeProfileKey(snapshot.name) !== normalizeProfileKey(this.player.playerName)) return;
    const now = Date.now();
    this.#doorDrops = snapshot.drops.map(drop => ({
      ...drop, expiresAt: drop.expiresAt - snapshot.serverNow + now
    })).filter(drop => drop.expiresAt > now);
    this.player.dropManager?.applyDoorDrops?.(this.#doorDrops);
    if (this.player.applyDoorCollected?.(snapshot.collected)) this.player.sound?.playPickup?.();
  }

  #updateDoorDrops(dt) {
    if (!this.#doorDrops.length) return;
    const now = Date.now();
    if (this.#doorDrops.some(drop => drop.expiresAt <= now)) {
      this.#doorDrops = this.#doorDrops.filter(drop => drop.expiresAt > now);
      this.player.dropManager?.applyDoorDrops?.(this.#doorDrops);
    }
    this.player.dropManager?.animateDoorDrops?.(dt);
    const name = this.player.playerName;
    if (!this.connected || !this.player.isActive || this.player.isDead ||
        normalizeProfileKey(name) !== this.#readyProfileKey ||
        this.isWeaponUpgradePending() || this.isDoorActionPending() || this.isBlockInventoryActionPending() ||
        now < this.#nextDoorPickupAt) return;
    const drop = this.#doorDrops.find(item => isWithinDoorDropReach(this.player.position, item));
    if (!drop) return;
    this.#nextDoorPickupAt = now + 500;
    this.#sendPlayerUpdate();
    this.#send({
      type: 'door_drop_pickup', id: drop.id,
      ...this.prepareProfileSave({ ...this.player.serializeProgress(), name, updatedAt: now })
    });
  }

  isDoorActionPending(name = this.player.playerName) {
    return this.#pendingDoorAction?.profileKey === normalizeProfileKey(name);
  }

  #requestDoorAction(action, position) {
    if (!this.hasSharedWorld && !this.connected) return false;
    const name = this.player.playerName;
    const profileKey = normalizeProfileKey(name);
    if (this.#pendingDoorAction) return true;
    if (!this.connected || !this.#blockEditsReady || this.#readyProfileKey !== profileKey ||
        this.#saveSession?.profileKey !== profileKey || this.isWeaponUpgradePending() ||
        this.isBlockInventoryActionPending()) {
      this.player.showDoorFailure();
      return true;
    }
    this.#sendPlayerUpdate();
    this.flushPendingBlockEdits();
    const payload = {
      type: 'door_action',
      requestId: this.#nextGameplayRequestId(),
      action,
      doorPosition: position,
      ...this.prepareProfileSave({ ...this.player.serializeProgress(), name, updatedAt: Date.now() })
    };
    const socket = this.socket;
    const pending = { payload, profileKey, timer: null };
    this.#pendingDoorAction = pending;
    const send = retry => {
      if (this.#pendingDoorAction !== pending || socket !== this.socket || !this.connected) return;
      this.#send(payload);
      pending.timer = setTimeout(() => {
        if (this.#pendingDoorAction !== pending || socket !== this.socket) return;
        if (retry) socket.close();
        else send(true);
      }, 2500);
    };
    send(false);
    return true;
  }

  #finishDoorAction(result) {
    const pending = this.#pendingDoorAction;
    if (!pending) return;
    this.#pendingDoorAction = null;
    clearTimeout(pending.timer);
    if (pending.profileKey !== normalizeProfileKey(this.player.playerName)) return;
    if (result?.ok === true) {
      const { action, doorPosition: position } = pending.payload;
      this.player.completeDoorAction(action, position, result.open, result.durableDrop);
    } else {
      this.player.showDoorFailure();
    }
  }

  #restoreDoorAction(msg) {
    const pending = this.#pendingDoorAction;
    if (!pending) return;
    const { doorReceipt } = msg;
    const same = msg.saveSessionResumed && pending.profileKey === normalizeProfileKey(msg.profileName) &&
      doorReceipt?.requestId === pending.payload.requestId &&
      doorReceipt.saveSequence === pending.payload.saveSequence;
    this.#finishDoorAction(same ? { ...doorReceipt, ok: true } : null);
  }

  isWeaponUpgradePending(name = this.player.playerName) {
    return this.#pendingWeaponUpgrade?.profileKey === normalizeProfileKey(name);
  }

  requestWeaponUpgrade(targetTier, bow = false) {
    if (this.player.arenaRestricted) return Promise.resolve({ ok: false, reason: 'not_ready' });
    const name = this.player.playerName;
    const profileKey = normalizeProfileKey(name);
    if (!this.connected || this.#readyProfileKey !== profileKey ||
        this.#saveSession?.profileKey !== profileKey || this.#pendingWeaponUpgrade || this.#pendingDoorAction ||
        this.isBlockInventoryActionPending()) {
      return Promise.resolve({ ok: false, reason: 'not_ready' });
    }
    const current = bow ? this.player.bowTier : this.player.weaponTier;
    if (targetTier !== current + 1 || !(bow ? BOW_TIERS : WEAPON_TIERS)[targetTier]) {
      return Promise.resolve({ ok: false, reason: 'invalid_tier' });
    }
    const payload = {
      type: 'weapon_upgrade', bow,
      requestId: this.#nextGameplayRequestId(),
      targetTier,
      ...this.prepareProfileSave({ ...this.player.serializeProgress(), name, updatedAt: Date.now() })
    };
    const socket = this.socket;
    return new Promise((resolve) => {
      const pending = { profileKey, payload, resolve, timer: null };
      this.#pendingWeaponUpgrade = pending;
      const send = (retry) => {
        if (this.#pendingWeaponUpgrade !== pending || this.socket !== socket || !this.connected) return;
        this.#send(payload);
        pending.timer = setTimeout(() => {
          if (this.#pendingWeaponUpgrade !== pending || this.socket !== socket) return;
          if (retry) socket.close();
          else send(true);
        }, 2500);
      };
      send(false);
    });
  }

  #finishWeaponUpgrade(result) {
    const pending = this.#pendingWeaponUpgrade;
    if (!pending) return;
    this.#pendingWeaponUpgrade = null;
    clearTimeout(pending.timer);
    pending.resolve?.(result);
  }

  #restorePendingWeaponUpgrade(name, profile) {
    const pending = this.#pendingWeaponUpgrade;
    if (!pending) return;
    const { targetTier, bow } = pending.payload;
    const cost = (bow ? BOW_TIERS : WEAPON_TIERS)[targetTier].cost;
    const savedTier = bow ? readBowTier(profile) : readWeaponTier(profile);
    if (pending.profileKey !== normalizeProfileKey(name) || savedTier < targetTier) {
      this.#finishWeaponUpgrade({ ok: false, reason: 'not_ready' });
      return;
    }
    if (this.isWeaponUpgradePending() && (bow ? this.player.bowTier : this.player.weaponTier) < targetTier &&
        !this.player.applyWeaponUpgrade(targetTier, cost, bow)) {
      this.player.restoreProgress(profile, { restorePosition: false });
    }
    this.#finishWeaponUpgrade({ ok: true, weaponTier: targetTier, cost });
  }

  prepareProfileSave(payload) {
    const { name = this.player.playerName } = payload;
    if (this.isProfileSaveBlocked(name)) return payload;
    const profileKey = normalizeProfileKey(name);
    let session = this.#saveSession?.profileKey === profileKey ? this.#saveSession : null;
    if (!session) {
      const remembered = this.#readStoredSaveSession(profileKey);
      if (!remembered) return payload;
      session = { profileKey, ...remembered };
      if (!this.#saveSession) this.#saveSession = session;
    }
    session.sequence += 1;
    this.#rememberSaveSession(profileKey, session);
    return {
      ...payload,
      saveSession: session.token,
      saveSequence: session.sequence,
      combatVersion: this.bowCombat?.version,
      arenaRound: this.arenaController.round
    };
  }

  changeGuide(action) {
    if (this.guidePending || !this.accountGame || !this.connected) return;
    this.guidePending = this.#send({type:'guide_action', action});
  }

  privateBlockBatches() {
    return this.#blockEdits.batches();
  }

  sendSaveProgress(payload) {
    const name = payload.name ?? this.player.playerName;
    if (this.#readyProfileKey !== normalizeProfileKey(name) || this.isWeaponUpgradePending(name) ||
        this.isDoorActionPending(name) || this.isBlockInventoryActionPending()) return;
    return this.#send({
      type: 'save_progress',
      ...(payload.saveSession ? payload : this.prepareProfileSave(payload))
    });
  }

  resetOfflineCastle() {
    const profiles = { ...this.world.offlineProfiles };
    delete profiles[normalizeProfileKey(this.player.playerName)];
    clearOfflineWorld(profiles);
    this.world.offlineProfiles = profiles;
    this.arenaController.restoreOffline(null);
    this.world.signs?.replace([]);
    this.world.offlineQuests = undefined;
    this.meeting.clear();
    this.quests?.reset();
    this.world.offlineNotice = undefined;
    this.noticeBoard?.useOffline();
    this.world.offlineFists?.clear();
    this.world.doorBases?.clear();
    this.world.offlineTnt = undefined;
    this.world.offlinePollution = undefined;
    this.world.offlineMonsterBlocks = [];
    this.monsterBlockController?.resetSpawning();
    this.#largeCastle.restoreOffline(null);
    this.#offlineCastle = false;
    this.#offlineGuardSavePending = false;
    this.#offlineVanguardDay = 0;
    this.#castleTimer = 0;
    this.mobManager.clearAllMobs?.();
    this.#applyCastle(createCastleState());
  }

  get hasSharedWorld() {
    return this.#blockEdits.hasSharedWorld;
  }

  saveLocalCastleWorld(edits, profile) {
    if (this.#offlineCastle) return this.#saveOfflineCastle(this.#castle, edits, undefined, profile);
    const snapshot = readOfflineWorld();
    return this.#saveOfflineCastle(snapshot ? snapshot.castle : readLegacyOfflineCastle(), edits, snapshot, profile);
  }

  canUseOfflineTnt() {
    return this.#canUseOfflineFeiyu();
  }

  isBlockInventoryActionPending() {
    return Boolean(this.community?.pending || this.team?.line.pending || this.pollutionController?.actionPending || this.monsterBlockController?.actionPending ||
      this.bedController?.actionPending || this.bowCombat?.actionPending || this.salvageController?.actionPending ||
      this.armorController?.actionPending);
  }

  isMonsterBlockRoomReady() {
    return this.#monsterBlocksSupported && this.isPollutionProfileReady();
  }

  canSimulateMonsterBlocks() {
    return this.connected
      ? this.#monsterBlocksSupported && this.isHost && this.#blockEditsReady
      : this.#canUseOfflineFeiyu();
  }

  isPollutionProfileReady() {
    const key = normalizeProfileKey(this.player.playerName);
    return this.connected && this.#blockEditsReady && this.#readyProfileKey === key &&
      this.#saveSession?.profileKey === key;
  }

  sendSignText(message) {
    if (!this.isPollutionProfileReady() || this.socket?.readyState !== WebSocket.OPEN) return false;
    this.#sendPlayerUpdate();
    this.#send({ ...message, type: 'sign_write', arenaRound: this.arenaController.round });
    return true;
  }

  sendArenaNotice({ requestId, text }) {
    if (!this.isPollutionProfileReady() || this.socket?.readyState !== WebSocket.OPEN) return false;
    this.#sendPlayerUpdate();
    this.#send({ type: 'arena_notice_post', requestId, text });
    return true;
  }

  sendPollutionAction(message, sendPosition = false) {
    this.sendTntAction(message, sendPosition);
  }

  sendBowCommand(message, sendPosition = false) {
    this.sendTntAction(message, sendPosition);
  }

  syncPlayerState() {
    if (this.#blockEditsReady) this.#sendPlayerUpdate();
  }

  syncArenaDeath() {
    if (!this.connected || !this.#blockEditsReady) return;
    this.flushPendingBlockEdits();
    this.#sendPlayerUpdate();
  }

  sendTntAction(message, sendPosition = false) {
    if (!this.connected || !this.#blockEditsReady) return;
    if (sendPosition) {
      this.flushPendingBlockEdits();
      this.#sendPlayerUpdate();
    }
    this.#send(message);
  }

  applyTntEdits(edits) {
    const pending = this.#pendingBlockEdits();
    for (const edit of edits) {
      if (!pending.has(blockEditKey(edit))) this.#applyBlockEdit(edit);
    }
  }

  applyArenaEdits(edits) {
    if (!edits.length) return;
    for (const edit of edits) {
      this.#rememberDoorBase(edit);
      this.world.signs?.receive(edit);
      this.world.offlineFists?.delete(blockEditKey(edit));
    }
    this.world.applyStructureEdits(edits);
  }

  requestProfile(name) {
    this.#send({
      type: 'request_profile',
      name
    });
  }

  requestSync(name) {
    this.flushPendingBlockEdits();
    this.#send({
      type: 'request_sync',
      name
    });
  }

  sendResetProfile(name) {
    if (this.#readyProfileKey !== normalizeProfileKey(name) || this.isWeaponUpgradePending(name)) return;
    this.#send({
      type: 'reset_profile',
      ...this.prepareProfileSave({ name })
    });
  }

  reconnectIfNeeded() {
    if (this.connected || this.accountGame?.ended) return;
    if (this.socket && this.socket.readyState === WebSocket.CONNECTING) return;
    this.#kickedDuplicate = false;
    this.#waitingVisibilityReconnect = false;
    this.#connect();
  }

  #connect() {
    if (this.solo || this.accountGame?.ended) return;
    clearTimeout(this.#reconnectTimer);
    if (this.#kickedDuplicate) return;
    if (this.socket && this.socket.readyState === WebSocket.OPEN) return;

    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const url = `${proto}//${window.location.host}/mp-ws` +
      (this.accountGame ? `?room=${encodeURIComponent(this.accountGame.room)}` : '');

    let sock;
    try {
      sock = new WebSocket(url);
      this.socket = sock;
    } catch {
      this.#scheduleReconnect();
      return;
    }

    let disconnected = false;
    sock.addEventListener('open', () => {
      if (sock !== this.socket || disconnected || this.accountGame?.ended) return;
      // Opening the transport doesn't authorize gameplay. Private saves and
      // simulation must wait for the matching room snapshot.
      this.connected = !(this.accountGame?.privateWorld || this.accountGame?.worldId);
      this.#kickedDuplicate = false;
      if (this.connected) this.onConnectionChange?.(true);
      const { yaw, pitch } = this.#getCameraLookAngles();
      const join = {
        type: 'join', worldRulesV2:true, worldInventions:true, worldPowers:true, community:true, worldModesSupported: true, arcadeV1:true, arcadeV2:true, arcadeP4:true, workshopV1:true, workshopV2:true,
        ticket: this.accountGame?.ticket,
        privateWorldV1: true,
        name: this.player.playerName,
        profileSaveSessions: true,
        atomicCastleGeneration: true,
        questsSupported: true, questV3: true, questP4: true, p4:true, sledTeam: true,
        largeCastleSupported: true,
        monsterBlocksSupported: true,
        bedsSupported: true,
        combatSupported: true,
        arenaSupported: true,
        arenaLayoutSupported: true,
        arenaNoticeSupported: true,
        signsSupported: true,
        salvageSupported: true,
        batchCraftSupported: true,
        armorSupported: true,
        crouchSupported: true,
        carpetSupported: true,
        roomDoorActions: true,
        durableDoorDrops: true,
        retrySafeSaveSessions: true,
        saveSession: this.getProfileSaveSessionToken(this.player.playerName),
        x: Number(this.player.position.x.toFixed(3)),
        y: Number(this.player.position.y.toFixed(3)),
        z: Number(this.player.position.z.toFixed(3)),
        yaw: Number(yaw.toFixed(3)),
        pitch: Number(pitch.toFixed(3))
      };
      if (this.accountGame?.preparing) {
        this.pendingWorldJoin = join;
        this.#send({type:'world_prepare',ticket:join.ticket,name:join.name});
      } else this.#send(join);
      this.#updateStatusBadge();
    });

    sock.addEventListener('message', (event) => {
      if (sock !== this.socket || disconnected || this.accountGame?.ended) return;
      let msg;
      try {
        msg = JSON.parse(event.data);
      } catch {
        return;
      }
      try {
        this.#handleMessage(msg);
      } catch (err) {
        console.error('[MPClient]', err);
      }
    });

    const onDisconnect = () => {
      if (sock !== this.socket || disconnected) return;
      disconnected = true;
      const resetWorkshop = this.connected && !this.accountGame?.ended;
      this.connected = false;
      this.feiyuGatherRunner?.clear?.();
      this.#feiyuHarvestReceipts.clear();

      if ((this.accountGame?.privateWorld || this.accountGame?.worldId) && !this.accountGame.ended) {
        this.accountGame.paused = true;
        this.player.clearHeldInputs?.();
        globalThis.window?.__GAME__?.touchControls?.cancelInput?.();
      }
      if (resetWorkshop) this.worldWorkshop?.reset();
      this.mobManager.clearWorkshopMobs?.();
      this.sharedSled?.disconnect();
      this.#applyMode(null);
      this.#readyProfileKey = null;
      if (this.#pendingWeaponUpgrade) {
        // Keep writes paused until the next init confirms whether the purchase committed.
        clearTimeout(this.#pendingWeaponUpgrade.timer);
        this.#pendingWeaponUpgrade.resolve?.({ ok: false, reason: 'not_ready' });
        this.#pendingWeaponUpgrade.resolve = null;
      }
      this.#blockEditsReady = false;
      this.#pendingFistClaim = null;
      this.#clearDoorDrops();
      this.tntController?.onDisconnect();
      this.bowCombat?.disconnect();
      this.team?.reset();
      this.community?.disconnect();
      this.salvageController?.disconnect();
      this.armorController?.disconnect();
      this.player.setCrouching?.(false);
      this.arenaController.disconnect();
      this.meeting.clear();
      this.quests?.reset();
      this.noticeBoard?.disconnect();
      this.#requestedVanguardDay = 0;
      this.#sentBlockBatches.clear();
      this.weather?.useOffline();
      this.#wildlifeJoined = false;
      this.#wildlifePickupPending = null;
      this.#castleJoined = false;
      this.#feiyuJoined = false;
      if (!this.#offlineFeiyu || this.#blockEdits.hasSharedWorld) this.#clearFeiyu();
      this.mobManager.animalsAuthoritative = false;
      this.onConnectionChange?.(false);
      this.accountGame?.transfer?.stop();
      if (!this.accountGame?.ended) this.accountGame?.disconnected?.();
      this.#updateStatusBadge();
      if (!this.#kickedDuplicate) {
        this.#scheduleReconnect();
      }
    };
    sock.addEventListener('close', onDisconnect);
    sock.addEventListener('error', onDisconnect);
  }

  #scheduleReconnect() {
    clearTimeout(this.#reconnectTimer);
    if (this.#kickedDuplicate || this.accountGame?.ended) return;
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
      if (!this.#waitingVisibilityReconnect) {
        this.#waitingVisibilityReconnect = true;
        document.addEventListener(
          'visibilitychange',
          () => {
            if (document.visibilityState === 'visible') {
              this.#waitingVisibilityReconnect = false;
              if (!this.connected && !this.#kickedDuplicate) {
                this.#connect();
              }
            }
          },
          { once: true }
        );
      }
      return;
    }
    this.#reconnectTimer = setTimeout(() => {
      this.#connect();
    }, 2000);
  }

  sendArcadeHandover(handover) { return this.#send({type:'save_progress',handover,manual:true}); }
  sendArcade(data) { return this.#send({...data,type:'arcade'}); }
  markWorkshopEdit(change,runId) {
    if (!this.connected || !this.worldRulesV2 || !this.#blockEditsReady) return;
    this.#sendPlayerUpdate(change.item);
    this.#blockEdits.markWorkshop(change,runId);
  }

  sendWorldWorkshop(payload) {
    if (!this.connected || !this.accountGame || this.accountGame.ended || !payload) return false;
    const {action,requestId,text,cards} = payload;
    if (this.accountGame.guest && ['status','suggest','revise'].includes(action)) return false;
    if (this.worldRulesV2 && ['start','stop','vote','pickup','drink'].includes(action)) {
      this.#sendPlayerUpdate();
      return !!this.#send({...payload,type:'world_workshop'});
    }
    if (this.worldRulesV2 && action === 'revise') {
      const {sessionId,baseRevision,nextId,context} = payload;
      if (!Array.isArray(payload.rows) || payload.rows.length > 5) return false;
      const rows = payload.rows.map(row => ({id:row?.id,card:row?.card}));
      if (!checkRows(rows) || (context !== undefined && !validRemixContext(context,rows))) return false;
      return !!this.#send({
        type:'world_workshop',action,requestId,sessionId,baseRevision,text,rows,nextId,
        ...(context && {context})
      });
    }
    if (action !== 'status' && action !== 'suggest') return false;
    return !!this.#send({type:'world_workshop',action,requestId,...(action==='suggest' ? {text,cards} : {})});
  }

  sendFeiyuAi(payload) {
    if (!this.connected || !this.accountGame || this.accountGame.guest ||
        this.accountGame.ended || this.partyPaused) return false;

    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      return false;
    }

    const { action, requestId, text, context } = payload;

    if (action !== 'status' && action !== 'command') return false;
    if (typeof requestId !== 'string' || !/^[\w:-]{1,64}$/.test(requestId)) {
      return false;
    }

    if (action === 'command' &&
        (typeof text !== 'string' || !text.trim() ||
         !context || typeof context !== 'object' || Array.isArray(context))) {
      return false;
    }

    // Restrict outbound fields to the approved transport contract.
    return !!this.#send({
      type: 'feiyu_ai',
      action,
      requestId,
      ...(action === 'command' ? { text, context } : {})
    });
  }

  #send(payload) {
    if (this.accountGame?.ended) return false;
    if ((this.accountGame?.privateWorld || this.accountGame?.worldId) && !['join','world_prepare'].includes(payload.type)) {
      if (!this.connected || (this.partyPaused && payload.type !== 'save_progress')) return false;
      if (this.accountGame.guest && payload.type === 'arcade' && payload.op === 'workshop' &&
          payload.action === 'suggest') return false;
    }
    if (this.arcade?.active && !['arcade','join'].includes(payload.type) && !payload.handover) return false;
    if (this.socket && this.socket.readyState === WebSocket.OPEN) {
      if (this.arenaController.round !== undefined && !Object.hasOwn(payload, 'arenaRound') &&
          /^(bed_|bow_|combat_|door_|fist_|monster_block_|pollution_|tnt_)/.test(payload.type)) {
        payload = { ...payload, arenaRound: this.arenaController.round };
      }
      this.socket.send(JSON.stringify(payload));
      return true;
    }
  }

  #pendingBlockEdits() {
    return this.#blockEdits.pendingEdits(edit => this.arenaController.canOverlay(edit));
  }

  flushPendingBlockEdits() {
    if (!this.#blockEdits.seal()) {
      this.hud?.showToast?.('⚠️ 方块改动暂时无法保存到本设备', 2500);
    }
    if (!this.#blockEditsReady || this.socket?.readyState !== WebSocket.OPEN) return;
    for (const batch of this.#blockEdits.batches()) {
      const key = blockBatchKey(batch);
      if (this.#sentBlockBatches.has(key)) continue;
      this.community?.bindBatch(batch);
      const { writerId, sequence, edits } = batch;
      // The placement handler has finished charging inventory by this
      // microtask. Bind its snapshot to the batch, including on reconnect.
      if (this.accountGame?.privateWorld && !batch.progress) {
        const progress = this.prepareProfileSave({
          ...this.player.serializeProgress(), name:this.accountGame.owner, room:this.accountGame.room
        });
        if (!progress.saveSession) return;
        batch.progress = progress;
      }
      if (this.#send({ type: 'block_changes', writerId, sequence, edits, progress:batch.progress })) {
        this.#sentBlockBatches.add(key);
      }
    }
  }

  restorePendingBlockEdits() {
    if (!this.#blockEdits.hasSharedWorld) return false;
    const edits = this.#pendingBlockEdits();
    for (const edit of edits.values()) this.#applyBlockEdit(edit);
    return edits.size > 0;
  }

  detachBlockEdits() {
    this.flushPendingBlockEdits();
    this.#blockEdits.detachWorld();
  }

  #rememberDoorBase(edit) {
    if(edit.blockId===52 && edit.struck) this.world.strikes?.add(blockEditKey(edit));
    else this.world.strikes?.delete(blockEditKey(edit));
    const bases = this.world.doorBases;
    if (!bases) return;
    const key = blockEditKey(edit);
    if (isDoorBlock(edit.blockId) && Number.isSafeInteger(edit.doorBase)) bases.set(key, edit);
    else bases.delete(key);
  }

  #replaceBlockMetadata(edits) {
    this.world.strikes?.clear();
    this.world.signs?.replace(edits);
    this.world.doorBases?.clear();
    for (const edit of edits ?? []) this.#rememberDoorBase(edit);
  }

  #applyBlockEdit(edit) {
    const { x, y, z, blockId } = edit;
    this.world.signs?.receive(edit);
    if (blockId === blocks.empty.id) {
      this.world.removeBlock(x, y, z, false);
    } else {
      this.world.addBlock(x, y, z, blockId, false, isDoorBlock(blockId) ? edit : null);
    }
    this.#rememberDoorBase(edit);
  }

  #replaceRoomWorld(blocks,wildPreserve) {
    if (!this.#blockEdits.hasSharedWorld && !this.spawnLoaded) {
      if (this.#offlineCastle || Object.keys(this.world.dataStore.data).length > 0) {
        if (!this.saveLocalCastleWorld()) this.hud?.showToast?.('⚠️ 离线世界保存失败', 2200);
      } else {
        preserveLegacyOfflineWorld();
      }
      this.mobManager.clearAllMobs?.();
    }
    this.world.params.wildVersion = 2;
    this.world.params.wildPreserve = wildPreserve ?? [];
    this.world.dataStore.clear();
    const width = this.world.chunkSize.width;
    const edits = [...blocks, ...this.#pendingBlockEdits().values()];
    this.#replaceBlockMetadata(edits);
    for (const edit of edits) {
      const { chunk, block } = this.world.worldToChunkCoords(edit.x, edit.y, edit.z);
      this.world.dataStore.set(chunk.x * width, chunk.z * width, block.x, block.y, block.z, edit.blockId);
    }
    const staged = this.preparedSpawn;
    this.preparedSpawn = null;
    if (!staged) return this.world.generate(false);
    const {cx,cz,spawn} = staged;
    const key = [cx*width,cz*width].join(',');
    const projection = list => JSON.stringify(list.filter(b =>
      Math.floor(b.x/width) === cx && Math.floor(b.z/width) === cz).map(b=>[b.x,b.y,b.z,b.blockId]));
    const preserve = (wildPreserve ?? []).filter(v=>v===key || v==='v1:'+key);
    const reusable = spawn.parent === this.world && projection(staged.blocks) === projection(edits) &&
      JSON.stringify(staged.preserve) === JSON.stringify(preserve) &&
      !edits.some(b=>b.doorBase != null && Math.floor(b.x/width) === cx && Math.floor(b.z/width) === cz);
    this.world.generate(false,reusable ? spawn : null);
    if (!reusable) {
      this.world.generateChunk(cx,cz);
      const current = this.world.getChunk(cx,cz);
      if (!current.loaded) current.generate();
    }
  }

  #announceLargeCastle(site) {
    this.hud?.showBanner?.('大石城堡出现了', `坐标 X ${site.x}，Z ${site.z}。从南门进入庭院，王怪守在中央大厅。`, 'info', 5000);
  }

  #announceCastleGenerated() {
    this.hud?.showBanner(
      '🏰 石城堡出现了！',
      '出生点不远处立着一座石塔，宝库就在塔顶——先打倒城堡之王拿钥匙',
      'info',
      5200
    );
  }

  #syncRemoteArray() {
    this.mobManager.remotePlayers = Array.from(this.remotePlayersMap.values());
    this.#updateStatusBadge();
  }

  #upsertRemotePlayer(state) {
    if (!state?.id || state.id === this.selfId) return;
    let rp = this.remotePlayersMap.get(state.id);
    if (!rp) {
      rp = new RemotePlayer(state);
      this.remotePlayersMap.set(state.id, rp);
      this.scene.add(rp);
      this.#syncRemoteArray();
      return { rp, isNew: true };
    }
    rp.applyNetworkState(state, false);
    if(!rp.isLocatable || rp.isDead) this.community?.visual.drop(state.id);
    this.#updateStatusBadge();
    return { rp, isNew: false };
  }

  #clearRemotePlayers() {
    for (const rp of this.remotePlayersMap.values()) {
      this.scene.remove(rp);
      rp.dispose();
    }
    this.remotePlayersMap.clear();
    for (const el of this.#markerElements.values()) {
      el.remove();
    }
    this.#markerElements.clear();
    this.#syncRemoteArray();
  }

  #removeMarker(id) {
    const el = this.#markerElements.get(id);
    if (el) {
      el.remove();
      this.#markerElements.delete(id);
    }
  }

  #spawnNearTeammate(rp) {
    const yaw = Number.isFinite(rp.targetYaw) ? rp.targetYaw : 0;
    const baseAngle = Math.atan2(Math.cos(yaw), Math.sin(yaw));
    const angles = [baseAngle, baseAngle + Math.PI / 2, baseAngle - Math.PI / 2, baseAngle + Math.PI];

    let tx = rp.position.x + Math.sin(yaw) * 2.5;
    let tz = rp.position.z + Math.cos(yaw) * 2.5;
    let ty = rp.position.y + this.player.height + 0.08;

    for (const a of angles) {
      const cx = rp.position.x + Math.cos(a) * 2.5;
      const cz = rp.position.z + Math.sin(a) * 2.5;
      const gy = this.mobManager.findSafeGroundY(cx, cz);
      if (gy !== null) {
        tx = cx;
        tz = cz;
        ty = gy + this.player.height + 0.08;
        break;
      }
    }

    this.player.position.set(tx, ty, tz);
    this.player.velocity.set(0, 0, 0);
    this.player.lookAtPosition(rp.position.x, rp.position.y + 1.35, rp.position.z);
  }

  #handleMessage(msg) {
    switch (msg.type) {
      case 'sled_state':
      case 'sled_end':
      case 'sled_unavailable':
        this.sharedSled?.receive(msg);
        break;
      case 'account_menu':
        if (msg.ok) {
          this.worldWorkshop?.reset();
          this.accountGame?.menu(msg.savedAt);
        }
        break;
      case 'arcade': this.arcade?.receive(msg);break;
      case 'world_workshop':
        if (this.connected && !this.accountGame?.ended) this.worldWorkshop?.receive(msg);
        break;
      case 'feiyu_ai':
        if (this.connected && !this.accountGame?.ended) this.feiyuAi?.receive(msg);
        break;
      case 'account_save':
        this.accountGame?.transfer?.start(msg.nonce);
        break;
      case 'account_resume':
        this.accountGame?.transfer?.stop(msg.nonce);
        break;
      case 'private_party': {
        const game = this.accountGame;
        if (!game?.privateWorld || typeof msg.online !== 'boolean') break;
        const resume = this.partyPaused && msg.online;
        this.partyPaused = !game.worldId && !msg.online;
        game.party = msg;
        // Let the waiting dialog remember the input state before applying
        // the network fallback lock. Otherwise closing it relocks the player.
        if (this.partyPaused) game.partyStatus?.(msg);
        if (this.partyPaused && !this.player.interactionModalOpen) {
          this.#partyInputLock = true;
          this.player.setInteractionModalOpen?.(true);
          globalThis.window?.__GAME__?.touchControls?.cancelInput?.();
        } else if (resume && this.#partyInputLock) {
          this.#partyInputLock = false;
          this.player.setInteractionModalOpen?.(false);
        }
        if (!this.partyPaused) game.partyStatus?.(msg);
        if (resume && this.connected) {
          // Edits concurrent with the host disconnect may have been ignored.
          this.#sentBlockBatches.clear();
          this.flushPendingBlockEdits();
        }
        break;
      }
      case 'guide_state':
        this.guideStatus = msg.status;
        this.guidePending = false;
        if (!msg.ok) this.hud.showToast('引导保存失败，请重试', 2200);
        break;
      case 'private_end':
      case 'account_left':
      case 'account_end':
        clearTimeout(this.#reconnectTimer);
        this.feiyuGatherRunner?.clear?.();
        this.#feiyuHarvestReceipts.clear();
        if (this.accountGame) {
          this.accountGame.ended = true;
          this.accountGame.paused = true;
        }
        this.mobManager.clearWorkshopMobs?.();
        this.worldWorkshop?.reset();
        this.arcade?.workshop?.clear();
        this.sharedSled?.disconnect();
        if (this.accountGame) {
          this.community?.clear();
          this.accountGame.transfer?.stop();
          if (msg.type === 'private_end') {
            this.socket?.close();
            if (this.accountGame.kicked) this.accountGame.kicked(msg.message);
            else if (this.accountGame.reload) this.accountGame.reload(msg.message);
            else window.location.reload();
          } else this.accountGame.reload(msg.message);
        }
        break;
      case 'world_admitted': {
        if (this.pendingWorldJoin && this.accountGame?.preparing) {
          this.accountGame.preparing = false;
          this.#send(this.pendingWorldJoin);
          this.pendingWorldJoin = null;
        }
        break;
      }
      case 'world_prepare': {
        const join = this.pendingWorldJoin;
        if (!join || !this.accountGame?.preparing) break;
        this.pendingWorldJoin = null;
        const socket = this.socket;
        try {
          this.#replaceRoomWorld(msg.blocks,msg.wildPreserve);
          this.spawnLoaded = true;
          const width = this.world.chunkSize.width;
          const cx = Math.floor(msg.x / width), cz = Math.floor(msg.z / width);
          this.world.generateChunk(cx,cz);
          const spawn = this.world.getChunk(cx,cz);
          if (!spawn.loaded) spawn.generate();
          if (!spawn.loaded) throw Error('spawn');
          this.preparedSpawn = {cx,cz,spawn,blocks:msg.blocks,preserve:msg.wildPreserve};
          // A hidden/prefetched page must not consume the link. Recheck that
          // the credential still belongs to this tab's ticket after loading.
          this.accountGame.confirmEntry().then(ok => {
            if (socket !== this.socket || this.accountGame.ended) return;
            if (ok) this.#send({...join,spawnNonce:msg.nonce});
            else socket.close();
          }).catch(() => socket.close());
        } catch { socket.close(); }
        break;
      }
      case 'init': {
        if (this.accountGame?.worldId) this.accountGame.preparing = false;
        if ((this.accountGame?.privateWorld || this.accountGame?.worldId) && !this.connected) {
          this.connected = true;
          this.onConnectionChange?.(true);
        }
        this.mobManager.clearWorkshopMobs?.();
        this.worldRulesV2 = msg.worldRulesV2 === true;
        this.worldPowers = msg.worldPowers === true;
        this.workshopMotionId = undefined;
        this.sharedSled?.disconnect();
        this.#applyMode(msg);
        this.toggleSync = msg.toggleSync === true;
        this.guidePending = false;
        this.guideStatus = msg.guideStatus;
        this.mobManager.resetIndoorSpawning();
        this.onGameplaySnapshot?.();
        if (typeof this.socket?.url === 'string') {
          this.#gameplayRoomKey = new URL(this.socket.url).searchParams.get('room') || 'default';
        }
        this.#receiveSaveSession(msg.profileName, msg.saveSession, msg.saveSessionSequence);
        this.selfId = msg.selfId;
        this.hostId = msg.hostId;
        this.weather?.useRoom(readWeatherSnapshot(msg.weather));
        this.isHost = this.selfId === this.hostId;
        this.mobManager.isHost = this.isHost;
        this.#wildlifeJoined = Boolean(msg.wildlife);
        if (this.#wildlifeJoined) {
          this.#hasSharedWildlife = true;
          this.#offlineWildlife = false;
          this.mobManager.animalsAuthoritative = this.isHost;
        }
        this.arenaController.receiveRoom(msg.arena);
        this.meeting.clear();
        this.quests?.reset();
        this.noticeBoard?.useRoom(this.#gameplayRoomKey, msg.arenaNotice);
        this.community?.init(msg.homes,this.#gameplayRoomKey);
        this.#replaceRoomWorld(msg.blocks || [],msg.wildPreserve);
        this.#replaceRoomFists(msg.blocks ?? []);
        this.#largeCastleJoined = Object.hasOwn(msg, 'largeCastleSite');
        this.#monsterBlocksSupported = msg.monsterBlocksSupported === true;
        this.#largeCastle.setRoomSite(msg.largeCastleSite, msg.largeCastleExhausted === true, msg.largeCastleKingHealth);
        this.#atomicCastleGeneration = msg.atomicCastleGeneration === true;
        this.#castleJoined = Boolean(msg.castle);
        if (this.#castleJoined) {
          this.#offlineCastle = false;
          this.#applyCastle(msg.castle);
        }

        if (msg.sharedScore) {
          this.mobManager.kills = msg.sharedScore.kills ?? 0;
          this.mobManager.score = msg.sharedScore.score ?? 0;
        }

        if (msg.dayNight) {
          this.dayNight.timeOfDay = msg.dayNight.timeOfDay ?? 0;
          this.dayNight.update(0, this.player.position, false);
          this.dayNight.dayCount = msg.dayNight.dayCount ?? 1;
        }

        this.#blockEdits.markSharedWorld();
        this.#blockEditsReady = true;
        this.flushPendingBlockEdits();
        this.#clearFeiyu();
        this.#feiyuJoined = Boolean(msg.feiyu);
        this.#applyFeiyuSnapshot(msg.feiyu);

        const isReconnect = this.#hasInitializedOnce;
        this.#hasInitializedOnce = true;

        this.#restorePendingWeaponUpgrade(msg.profileName, msg.savedProfile);
        this.#restoreDoorAction(msg);
        this.bedController?.onInit(msg);
        const initRes = this.onInitReceived?.(msg, { isReconnect });
        this.arenaController.resolvePosition();
        this.bowCombat?.initialize(msg.combat, msg.savedProfile, msg.profileName);
        this.p4=msg.p4===true;
        this.team?.joined(msg);
        this.salvageController?.initialize(msg.salvageSupported, msg.savedProfile, msg);
        this.armorController?.initialize(msg.armorSupported, msg.savedProfile);
        this.pollutionController?.onInit(msg);
        this.monsterBlockController?.onInit(msg);
        this.pollutionController?.receiveSnapshot(msg.pollution);
        this.#receiveDoorDrops(msg.doorDrops);
        this.tntController?.receiveSnapshot(msg.tnt);
        this.#applyWildlife(msg.wildlife, true);

        this.#clearRemotePlayers();
        for (const p of msg.players || []) {
          this.#upsertRemotePlayer(p);
        }

        // In a private world only the server can identify the owner and
        // validate the landing against terrain, claims and live hazards.
        if ((this.accountGame?.privateWorld || this.accountGame?.worldId) && !this.accountGame.host && !msg.savedProfile &&
            !initRes?.restoredPosition && msg.visitorSpawn) {
          const {x,y,z} = msg.visitorSpawn;
          if ([x,y,z].every(Number.isFinite)) {
            this.player.position.set(x,y,z);
            this.player.velocity?.set(0,0,0);
            this.world.update?.(this.player);
            this.#sendPlayerUpdate();
          }
        }
        if (
          !this.accountGame?.privateWorld && !this.accountGame?.worldId && !isReconnect &&
          !initRes?.restoredPosition &&
          !this.player.isActive &&
          this.remotePlayersMap.size > 0 &&
          Math.hypot(this.player.position.x - 32, this.player.position.z - 32) < 4
        ) {
          const firstTeammate = [...this.remotePlayersMap.values()].find(rp => rp.isLocatable);
          if (firstTeammate) {
            this.#spawnNearTeammate(firstTeammate);
            this.#sendPlayerUpdate();
          }
        }

        this.#updateStatusBadge();
        this.accountGame?.ready();
        this.arcade?.joined(msg);
        break;
      }

      case 'kicked_duplicate': {
        this.worldWorkshop?.reset();
        this.bowCombat?.disconnect();
        this.team?.reset();
        this.community?.disconnect();
        this.salvageController?.disconnect();
        this.armorController?.disconnect();
        this.player.setCrouching?.(false);
        this.arenaController.disconnect();
        this.meeting.clear();
        this.quests?.reset();
      this.noticeBoard?.disconnect();
        const profileKey = normalizeProfileKey(msg.name || this.player.playerName);
        this.#displacedProfile = profileKey;
        this.#readyProfileKey = null;
        this.#finishWeaponUpgrade({ ok: false, reason: 'not_ready' });
        this.#finishDoorAction(null);
        if (this.#saveSession?.profileKey === profileKey) this.#saveSession = null;
        try {
          sessionStorage.removeItem(PROFILE_SESSION_PREFIX + profileKey);
        } catch {
          // 浏览器可能禁用会话存储。
        }
        this.#kickedDuplicate = true;
        this.connected = false;
        this.#applyMode(null);
        this.#blockEditsReady = false;
        this.#sentBlockBatches.clear();
        this.weather?.useOffline();
        this.#hasSharedWildlife = true;
        this.#wildlifeJoined = false;
        this.#wildlifePickupPending = null;
        this.#castleJoined = false;
        this.#feiyuJoined = false;
        this.#clearFeiyu();
        this.mobManager.animalsAuthoritative = false;
        clearTimeout(this.#reconnectTimer);
        this.onConnectionChange?.(false);
        this.accountGame?.disconnected();
        this.#updateStatusBadge();
        this.hud?.showBanner(
          `⚠️ 角色 ${msg.name || this.player.playerName} 已在另一处登录`,
          '为避免反复互踢已暂停重连，请关闭多余网页或点菜单改名/重连',
          'warn',
          8000
        );
        break;
      }

      case 'save_ack': {
        if (this.accountGame?.privateWorld && (!this.#saveSession ||
            msg.saveSession !== this.#saveSession.token || !Number.isSafeInteger(msg.saveSequence))) break;
        this.onSaveAck?.(msg);
        break;
      }

      case 'weapon_upgrade_result': {
        const pending = this.#pendingWeaponUpgrade;
        if (!pending || msg.requestId !== pending.payload.requestId ||
            normalizeProfileKey(msg.profileName) !== pending.profileKey) break;
        if (msg.ok !== true) {
          this.#finishWeaponUpgrade(msg);
          break;
        }
        const tier = pending.payload.targetTier;
        const bow = pending.payload.bow;
        const current = bow ? this.player.bowTier : this.player.weaponTier;
        if (msg.weaponTier !== tier || msg.cost !== (bow ? BOW_TIERS : WEAPON_TIERS)[tier].cost) break;
        if (this.isWeaponUpgradePending() && current < tier &&
            !this.player.applyWeaponUpgrade(tier, msg.cost, bow)) {
          clearTimeout(pending.timer);
          this.socket.close();
          break;
        }
        this.#finishWeaponUpgrade(msg);
        this.onSaveAck?.(msg);
        break;
      }

      case 'profile_data': {
        this.#receiveSaveSession(msg.name, msg.saveSession, msg.saveSessionSequence);
        this.#restorePendingWeaponUpgrade(msg.name, msg.profile);
        this.onProfileData?.(msg);
        this.bowCombat?.initialize(msg.combat, msg.profile, msg.name);
        this.salvageController?.reconcile(msg.profile);
        this.armorController?.reconcile(msg.profile);
        this.#receiveDoorDrops(msg.doorDrops);
        this.tntController?.receiveSnapshot(msg.tnt);
        this.#applyFeiyuSnapshot(msg.feiyu);
        break;
      }

      case 'sync_snapshot': {
        this.onGameplaySnapshot?.();
        this.arenaController.receiveRoom(msg.arena);
        this.noticeBoard?.useRoom(this.#gameplayRoomKey, msg.arenaNotice);
        this.community?.init(msg.homes,this.#gameplayRoomKey);
        this.#replaceRoomFists(msg.blocks ?? []);
        const edits = [...(msg.blocks || []), ...this.#pendingBlockEdits().values()];
        this.#replaceBlockMetadata(edits);
        this.onSyncSnapshot?.({ ...msg, blocks: edits });
        this.bowCombat?.reconcileInventory(msg.savedProfile);
        this.salvageController?.reconcile(msg.savedProfile);
        this.armorController?.reconcile(msg.savedProfile);
        this.bedController?.receiveSnapshot({ state: msg.beds });
        this.pollutionController?.receiveSnapshot(msg.pollution);
        this.#receiveDoorDrops(msg.doorDrops);
        this.#applyWildlife(msg.wildlife, true);
        this.#applyCastle(msg.castle);
        this.#applyFeiyuSnapshot(msg.feiyu);
        this.tntController?.receiveSnapshot(msg.tnt);
        const weather = readWeatherSnapshot(msg.weather);
        if (weather) this.weather?.syncRoom(weather);
        break;
      }

      case 'weather_sync': {
        const weather = readWeatherSnapshot(msg.weather);
        if (weather && this.connected) this.weather?.syncRoom(weather);
        break;
      }

      case 'weather_impact': {
        if (this.connected && isLightningSpot(msg.impact)) this.weather?.queueRoomImpact(msg.impact);
        break;
      }

      case 'profile_reset_ack': {
        this.onProfileResetAck?.(msg);
        break;
      }

      case 'combat_state': this.bowCombat?.receiveState(msg); break;
      case 'combat_toggle': this.bowCombat?.confirmToggle(msg); break;
      case 'combat_notice': this.bowCombat?.receiveNotice(msg); break;
      case 'combat_bottle': this.player.throwController?.launch(msg); break;
      case 'combat_splash': this.player.throwController?.impact(msg); break;
      case 'bow_result': this.bowCombat?.receiveResult(msg); break;
      case 'bow_shot': this.bowCombat?.addArrow(msg); break;
      case 'bow_impact': this.bowCombat?.receiveImpact(msg); break;
      case 'craft_result':
      case 'salvage_result': this.salvageController?.receive(msg); break;
      case 'armor_result': this.armorController?.receive(msg); break;

      case 'home_state': case 'home_result': case 'home_invite': case 'home_note':
      case 'chat_result': case 'room_chat':
        this.community?.receive(msg);
        break;
      case 'team_place': case 'line_result': case 'team_state': case 'team_error':
        this.team?.receive(msg); break;
      case 'rally_result': this.meeting.receive(msg); break;
      case 'quest_state':
      case 'quest_ack':
        this.quests?.receive(msg);
        break;
      case 'arena_notice_state':
        this.noticeBoard?.receive(msg.notice);
        break;

      case 'sign_result':
        this.world.signs?.result(msg);
        break;

      case 'arena_notice_result':
        this.noticeBoard?.receiveResult(msg);
        break;

      case 'arena_state':
      case 'arena_presence': {
        this.arenaController.receiveRoom(msg);
        break;
      }

      case 'arena_relocate': {
        if (msg.arenaRound >= this.arenaController.round) this.arenaController.moveTo(msg.position);
        break;
      }

      case 'arena_reset': {
        const oldEdits = this.#pendingBlockEdits();
        if (!this.arenaController.receiveRoom(msg, { reset: true })) break;
        const edits = new Map();
        for (const [key, edit] of oldEdits) {
          if (!this.arenaController.canOverlay(edit) && arenaCanEdit(msg.site, edit.x, edit.y, edit.z)) {
            edits.set(key, { x: edit.x, y: edit.y, z: edit.z, blockId: 0 });
          }
        }
        for (const edit of msg.edits ?? []) edits.set(blockEditKey(edit), edit);
        this.arenaController.moveTo(msg.position);
        this.applyArenaEdits([...edits.values()]);
        if (msg.beds) this.bedController?.receiveSnapshot({ state: msg.beds });
        this.tntController?.receiveSnapshot(msg.tnt);
        if (msg.pollution) this.pollutionController?.receiveSnapshot(msg.pollution);
        break;
      }

      case 'player_join': {
        const res = this.#upsertRemotePlayer(msg.player);
        if (res?.isNew) {
          if (
            res.rp.isLocatable &&
            Math.hypot(this.player.position.x - 32, this.player.position.z - 32) < 12 &&
            Math.hypot(
              res.rp.position.x - this.player.position.x,
              res.rp.position.z - this.player.position.z
            ) < 12
          ) {
            this.player.lookAtPosition(
              res.rp.position.x,
              res.rp.position.y + 1.35,
              res.rp.position.z
            );
            this.#sendPlayerUpdate();
          }
          this.hud.showBanner(
            `🤝 队友 ${msg.player.displayName ?? msg.player.name} 加入了世界！`,
            '你们处于同一个世界，按 T 或点“📍 找队友”可随时汇合',
            'good',
            3600
          );
        }
        break;
      }

      case 'player_state': {
        this.#upsertRemotePlayer(msg.player);
        break;
      }

      case 'player_leave': {
        const rp = this.remotePlayersMap.get(msg.id);
        if (rp) {
          this.scene.remove(rp);
          rp.dispose();
          this.remotePlayersMap.delete(msg.id);
          this.community?.visual.drop(msg.id);
          this.#removeMarker(msg.id);
          this.#syncRemoteArray();
          this.hud.showBanner(`👋 ${msg.name} 离开了房间`, '', 'info', 2200);
        }
        break;
      }

      case 'host_change': {
        this.#applyMode(msg);
        if (this.worldMode === 'survival') this.#acceptClock(msg.dayNight, true);
        if (Number.isInteger(msg.largeCastleKingHealth)) this.#largeCastle.setRoomKingHealth(msg.largeCastleKingHealth);
        this.#largeCastle.resetAuthority();
        this.monsterBlockController?.resetSpawning();
        this.mobManager.resetIndoorSpawning();
        this.#applyWildlife(msg.wildlife, true);
        this.#applyCastle(msg.castle);
        this.#applyFeiyuSnapshot(msg.feiyu);
        this.hostId = msg.hostId;
        this.isHost = this.selfId === this.hostId;
        this.mobManager.isHost = this.isHost;
        this.mobManager.animalsAuthoritative = this.#wildlifeJoined && this.isHost;

        if (!this.canSimulateFeiyu()) {
          this.feiyuGatherRunner?.clear?.();
        }

        if (this.isHost) {
          this.hud.showBanner('👑 你已成为当前世界房主', '继续同步昼夜与怪物刷怪', 'info', 2500);
        }
        break;
      }

      case 'block_change': {
        const pending = this.#pendingBlockEdits().get(blockEditKey(msg));
        if (!pending) this.#applyBlockEdit(msg);
        break;
      }

      case 'tnt_state': {
        this.tntController?.receiveSnapshot(msg.tnt);
        break;
      }

      case 'tnt_blocks': {
        const edits = msg.edits ?? [];
        if (edits.length > 128) {
          const pending = this.#pendingBlockEdits();
          this.applyArenaEdits(edits.filter(edit => !pending.has(blockEditKey(edit))));
        } else {
          this.applyTntEdits(edits);
        }
        break;
      }

      case 'tnt_exploded': {
        this.tntController?.receiveExplosion(msg);
        break;
      }

      case 'tnt_ignite_result': {
        this.tntController?.receiveIgnition(msg);
        break;
      }

      case 'block_changes_ack': {
        const saved=this.#blockEdits.batch(msg);
        if (!this.#blockEdits.acknowledge(msg)) break;
        this.community?.settleBatch(saved,msg);
        this.#sentBlockBatches.delete(blockBatchKey(msg));
        const pending = this.#pendingBlockEdits();
        for (const edit of msg.edits || []) {
          if (!pending.has(blockEditKey(edit))) this.#applyBlockEdit(edit);
        }
        this.#sendFistClaim();
        break;
      }

      case 'bed_state': {
        this.bedController?.receiveSnapshot(msg);
        break;
      }

      case 'bed_result': {
        this.bedController?.receiveResult(msg);
        break;
      }

      case 'bed_explosion': {
        if (msg.center) this.bedController?.explode(msg.center);
        break;
      }

      case 'bed_check': {
        if (!this.isHost || !this.#blockEditsReady || !Array.isArray(msg.cells)) break;
        const values = msg.cells.map(({ x, y, z }) => this.world.getTerrainBlockId(x, y, z) ?? 0);
        this.#send({ type: 'bed_check_result', token: msg.token, playerId: msg.playerId, values });
        break;
      }

      case 'monster_block_result': {
        this.monsterBlockController?.receiveResult(msg);
        break;
      }

      case 'monster_block_check': {
        if (!this.isHost || !this.#blockEditsReady || !isMonsterBlockPosition(msg.position)) break;
        const { x, y, z } = msg.position;
        this.#send({
          type: 'monster_block_check_result', targetId: msg.targetId, requestId: msg.requestId,
          blockId: this.world.getTerrainBlockId(x, y, z)
        });
        break;
      }

      case 'pollution_state': {
        this.pollutionController?.receiveSnapshot(msg);
        break;
      }

      case 'pollution_result': {
        this.pollutionController?.receiveResult(msg);
        break;
      }

      case 'pollution_place_check': {
        if (!this.isHost || !this.#blockEditsReady || !isPollutionPosition(msg.position)) break;
        const { x, y, z } = msg.position;
        this.#send({
          type: 'pollution_place_result', targetId: msg.targetId, requestId: msg.requestId,
          blockId: this.world.getTerrainBlockId(x, y, z)
        });
        break;
      }

      case 'door_place_check': {
        if (!this.isHost || !this.#blockEditsReady) break;
        const ok = Boolean(getDoorPlacement(
          this.world.getTerrainBlockId.bind(this.world), msg.position, this.world.chunkSize.height
        ));
        this.#send({ type: 'door_place_result', requestId: msg.requestId, targetId: msg.targetId, ok });
        break;
      }

      case 'door_blocks': {
        for (const edit of msg.edits ?? []) this.#applyBlockEdit(edit);
        break;
      }

      case 'door_drops': {
        this.#receiveDoorDrops(msg);
        break;
      }

      case 'door_result': {
        if (this.#pendingDoorAction?.payload.requestId === msg.requestId) {
          this.#finishDoorAction(msg);
          if (msg.ok) this.onSaveAck?.(msg);
        }
        break;
      }

      case 'fist_state': {
        if (msg.block) this.#readFistBlock(msg.block);
        break;
      }

      case 'fist_claim_check': {
        if (!this.connected || !this.isHost || !this.#blockEditsReady) break;
        const hit = fistAim(this.world, msg.pose, msg.reach, isSolidBlockId);
        const ok = hit?.id === FIST_BLOCK_ID && blockEditKey(hit) === blockEditKey(msg.block);
        this.#send({ type: 'fist_claim_result', id: msg.id, targetId: msg.targetId, ok });
        break;
      }

      case 'fist_claim_ack': {
        this.hud?.showToast?.(msg.ok ? `拳头方块已认主：${msg.ownerKey}` : '拳头方块归属保存失败，请重试', 1800);
        break;
      }

      case 'fist_hit_fx': {
        const block = this.#roomFists.get(msg.key);
        if (block?.claimId === msg.claimId && block?.ownerKey) this.fistBlocks?.showPunch(block, msg.target);
        break;
      }

      case 'night_vanguard_grant': {
        if (this.isHost && this.connected && this.dayNight.isNight && msg.dayCount === this.dayNight.dayCount) {
          this.onNightVanguard?.(msg.dayCount);
        }
        break;
      }

      case 'world_denied':
        this.#acceptClock(msg.dayNight, true);
        this.hud?.showToast?.('生存模式 · 已同步世界规则', 1700);
        break;
      case 'time_sync': {
        this.#acceptClock(msg);
        if (msg.action === 'skip_night') {
          this.hud.showBanner(`🌙 ${msg.fromName} 切换到了黑夜！`, '快拿铁剑迎战！', 'danger', 3000);
        } else if (msg.action === 'skip_day') {
          this.hud.showBanner(`☀️ ${msg.fromName} 切换到了白天`, '阳光正在灼烧亡灵', 'info', 2400);
        }
        break;
      }

      case 'weapon_awakened': {
        this.hud?.showBanner(
          '🎉 队友神兵觉醒！',
          `${msg.name || '队友'} 成功觉醒了本命神兵，威震三界！`,
          'good',
          4500
        );
        break;
      }

      case 'workshop_power':
        if (this.connected && this.worldPowers && !this.accountGame?.ended) {
          // Always acknowledge an ordered server move, even if the local session just ended.
          if (Number.isSafeInteger(msg.motionId)) this.workshopMotionId = msg.motionId;
          this.worldWorkshop?.onPower(msg);
        }
        break;
      case 'workshop_objects':
      case 'workshop_aura':
        if (this.connected && this.worldRulesV2 && !this.accountGame?.ended) {
          if (msg.type === 'workshop_objects') this.worldWorkshop?.drawObjects?.(msg.objects);
          else this.worldWorkshop?.setAura?.(msg.effects);
        }
        break;
      case 'workshop_mobs':
        if (this.worldRulesV2) this.mobManager.syncWorkshop(msg);
        break;

      case 'mobs_sync': {
        this.mobManager.applyMobsSync(msg.mobs);
        break;
      }

      case 'animal_spawn_check': {
        if (!this.isHost || !this.#wildlifeJoined) break;
        const { requestId, targetId, position, height, yaw } = msg;
        const animal = findForwardAnimalSpawn(this.world, position, height, yaw);
        this.#send({ type: 'animal_spawn_check_result', requestId, targetId, animal });
        break;
      }

      case 'animal_spawn_result': {
        if (msg.reason === 'survival') {
          this.hud?.showToast?.('生存模式不可手动刷动物', 1800);
          break;
        }
        if (msg.ok) {
          const name = ANIMAL_RULES[msg.typeKey]?.name ?? msg.name ?? '动物';
          this.hud?.showBanner(`🐾 已刷出一只${name}`, '', 'good', 2200);
        } else if (msg.reason === 'no_space') {
          this.hud?.showBanner('前方没有可刷动物的位置', '面向同一层的开阔地面再试', 'warn', 2200);
        } else {
          const failure = msg.reason === 'busy' ? '刷动物请求过多，请稍后再试' : FEIYU_RESULT_MESSAGES[msg.reason];
          this.hud?.showToast?.(failure ?? '刷动物失败，请重试', 2200);
        }
        break;
      }

      case 'feiyu_task_sync': {
        if (!this.connected || this.accountGame?.ended) break;

        this.feiyuAi?.receiveTaskSync?.(msg);
        this.feiyuGatherRunner?.receiveSync?.(msg);
        break;
      }

      case 'feiyu_harvest_result': {
        if (!this.connected || this.accountGame?.ended) break;

        this.feiyuGatherRunner?.receiveHarvestResult?.(msg);

        const credited = this.#applyFeiyuHarvestCredit(msg);
        this.feiyuAi?.receiveHarvestResult?.(msg, { credited });

        break;
      }

      case 'feiyu_summon_check': {
        if (!this.isHost || !this.#feiyuJoined || !this.feiyu) break;
        const { requestId, targetId, position, height, yaw } = msg;
        const placement = this.feiyu.findSpawn(position, height, yaw);
        this.#send({ type: 'feiyu_summon_check_result', requestId, targetId, position: placement, yaw: yaw + Math.PI });
        break;
      }

      case 'feiyu_result': {
        if (msg.action === 'purchase') {
          if (msg.requestId !== this.#pendingFeiyuPurchase) break;
          this.#pendingFeiyuPurchase = null;
        }
        this.#showFeiyuResult(msg);
        break;
      }

      case 'feiyu_state': {
        this.#applyFeiyuSnapshot(msg);
        break;
      }

      case 'feiyu_motion': {
        if (!this.isHost && Array.isArray(msg.companions)) this.feiyu?.applyMotion(msg.companions);
        break;
      }

      case 'wildlife_state': {
        if (this.#wildlifeJoined) this.#applyWildlife(msg.wildlife);
        break;
      }

      case 'wildlife_motion': {
        if (this.#wildlifeJoined && !this.isHost && Array.isArray(msg.animals)) {
          const moved = new Map(msg.animals.map((animal) => [animal.id, animal]));
          this.#wildlife.animals = this.#wildlife.animals.map((animal) => moved.get(animal.id) ?? animal);
          this.mobManager.applyAnimalSnapshot(this.#wildlife.animals);
        }
        break;
      }

      case 'large_castle_generated': {
        if (!this.#largeCastleJoined || !Array.isArray(msg.blocks)) break;
        const pending = this.#pendingBlockEdits();
        this.world.applyStructureEdits(msg.blocks.filter(edit => !pending.has(blockEditKey(edit))));
        this.#largeCastle.setRoomSite(msg.site, false, msg.kingHealth);
        this.#announceLargeCastle(msg.site);
        break;
      }

      case 'large_castle_throne_room': {
        if (!this.#largeCastleJoined || !Array.isArray(msg.blocks)) break;
        const pending = this.#pendingBlockEdits();
        this.world.applyStructureEdits(msg.blocks.filter(edit => !pending.has(blockEditKey(edit))));
        break;
      }

      case 'large_castle_king_health': {
        if (this.#largeCastleJoined) this.#largeCastle.setRoomKingHealth(msg.hp);
        break;
      }

      case 'large_castle_exhausted': {
        this.#largeCastle.markExhausted();
        break;
      }

      case 'large_castle_spawn': {
        if (this.#largeCastleJoined && this.isHost) {
          this.#largeCastle.fulfillRoomSpawn(msg, response => this.#send(response));
        }
        break;
      }

      case 'castle_state': {
        if (this.#castleJoined) {
          if (Array.isArray(msg.blocks)) {
            const pending = this.#pendingBlockEdits();
            for (const edit of msg.blocks) {
              if (!pending.has(blockEditKey(edit))) this.#applyBlockEdit(edit);
            }
          }
          const showCastle = !this.#castle.generated && msg.castle?.generated;
          const showDrop = !this.#castle.kingDead && Boolean(msg.castle?.keyDrop);
          this.#applyCastle(msg.castle);
          if (showCastle) this.#announceCastleGenerated();
          if (showDrop) this.#announceCastleKeyDrop();
        }
        break;
      }

      case 'castle_key_picked_up': {
        this.#applyCastle(msg.castle);
        if (this.#applyRoomCastleInventory(msg.profile)) this.#announceCastleKeyPickup();
        break;
      }

      case 'castle_chest_opened': {
        this.#applyCastle(msg.castle);
        if (this.#applyRoomCastleInventory(msg.profile)) this.#announceCastleRewards();
        break;
      }

      case 'castle_chest_rejected': {
        this.#applyCastle(msg.castle);
        if (msg.reason === 'no_key') {
          this.hud?.showBanner(
            '🔒 需要城堡钥匙',
            '先打倒宝库中的👑城堡之王，拾取它掉落的金色钥匙',
            'warn',
            3200
          );
        } else if (msg.reason === 'save_failed') {
          this.hud?.showToast?.('⚠️ 宝箱奖励保存失败，请重试', 2200);
        } else if (msg.reason === 'opened') {
          this.hud?.showToast?.('🎁 宝箱已经开启过了', 1800);
        }
        break;
      }

      case 'wildlife_heal': {
        if (!this.#wildlifeJoined) break;
        const pending = this.#wildlifePickupPending?.id === msg.id;
        if (pending) this.#wildlifePickupPending = null;
        if (typeof msg.wildlifeHealing === 'number' &&
            normalizeProfileKey(msg.name) === this.#readyProfileKey) {
          if (this.player.applyWildlifeHealing(msg.wildlifeHealing, msg.typeKey) > 0) this.onWildlifeHeal?.();
        } else if (pending && msg.wildlifeHealing === undefined) {
          this.#collectWildlifeFood(msg.typeKey);
        }
        break;
      }

      case 'wildlife_pickup_rejected': {
        if (this.#wildlifePickupPending?.id === msg.id) {
          this.#wildlifePickupPending = null;
          if (normalizeProfileKey(msg.name) === this.#readyProfileKey &&
              this.player.applyWildlifeHealing(msg.wildlifeHealing) > 0) this.onWildlifeHeal?.();
        }
        break;
      }

      case 'mob_damage': {
        this.mobManager.applyClientMobDamage(msg, this.player);
        break;
      }

      case 'mob_assist_awarded': {
        if (Number.isSafeInteger(msg.points) && msg.points > 0) this.onAssistAward?.(msg.points);
        break;
      }

      case 'mob_killed': {
        if (Number.isSafeInteger(msg.kills)) this.mobManager.kills = msg.kills;
        if (Number.isSafeInteger(msg.score)) this.mobManager.score = msg.score;
        if (msg.fistHeal && msg.fistHealedPlayerId === this.selfId &&
            normalizeProfileKey(this.player.playerName) === msg.fistOwnerKey) {
          this.player.heal(msg.fistHeal);
          this.onFistHeal?.();
        }
        if (!this.isHost || msg.serverResolved === true) {
          if (msg.healOnKill) {
            this.player.heal(msg.healOnKill);
          }
          this.mobManager.sound?.playMobDeath();
          this.hud.showBanner(
            `击败 ${msg.mobName}`,
            `击杀者: ${msg.attackerName || '队友'} · +${msg.scoreValue ?? 0} 积分`,
            'good',
            1800
          );
        }
        break;
      }

      case 'request_spawn_mob': {
        if (this.isHost && this.canManual('mob')) {
          const spawned = this.mobManager.spawnMobAtCoords(
            msg.typeKey,
            msg.x,
            msg.y,
            msg.z
          );
          if (spawned) {
            this.hud.showBanner(
              `⚠️ 队友 ${msg.fromName} 召唤了 ${spawned.config.name}`,
              '大家一起准备迎战！',
              'warn',
              2400
            );
          }
        }
        break;
      }

      case 'projectile_spawn': {
        if (!this.isHost) {
          this.mobManager.spawnProjectile({ ...msg, fromNetwork: true });
        }
        break;
      }

      case 'projectile_remove': {
        if (!this.isHost) this.mobManager.removeRemoteProjectile(msg.projectileId);
        break;
      }

      case 'player_damaged_by_mob': {
        const dir = new THREE.Vector3(msg.knockX || 0, 0, msg.knockZ || 0);
        this.player.takeDamage(
          msg.damage ?? 10,
          dir,
          msg.knockbackForce ?? 6,
          msg.sourceName || '怪物',
          { volleyId: msg.volleyId, arrowIndex: msg.arrowIndex }
        );
        break;
      }
    }
  }

  #updateStatusBadge() {
    const el = document.getElementById('mp-status');
    const tpBtn = document.getElementById('btn-tp-teammate');
    if (tpBtn) {
      tpBtn.classList.toggle('solo', !this.connected ||
        ![...this.remotePlayersMap.values()].some(rp => rp.isLocatable));
    }
    if (!el) return;

    el.toggleAttribute('data-hud-warning', !this.connected && !this.solo);
    el.dataset.state = this.connected ? 'connected' : this.solo ? 'solo' : this.#kickedDuplicate ? 'duplicate' : 'offline';

    let nextText = this.solo ? '本机单机' : this.#kickedDuplicate ? '🟠 同名别处登录（点菜单重连或改名）' : '🟡 离线/重连中';
    if (this.connected) {
      const parts = [this.player.displayName ?? this.player.playerName];
      for (const rp of this.remotePlayersMap.values()) {
        const distance = !rp.isLocatable ? '' : ` (距你 ${Math.round(this.player.position.distanceTo(rp.targetPosition))}m)`;
        parts.push((rp.displayName ?? rp.name) + distance);
      }
      nextText = `🟢 联机 (${parts.length}人): ${parts.join(' + ')}`;
    }

    if (nextText !== this.#lastBadgeText) {
      this.#lastBadgeText = nextText;
      el.textContent = nextText;
    }
  }

  #getOrCreateMarker(id) {
    let el = this.#markerElements.get(id);
    if (el) return el;

    el = document.createElement('button');
    el.type = 'button';
    el.className = 'teammate-waypointer';
    this.#bindTeleportTrigger(el, id);
    this.#markersContainer.appendChild(el);
    this.#markerElements.set(id, el);
    return el;
  }

  #updateTeammateMarkers() {
    if (!this.#markersContainer) return;

    if (this.remotePlayersMap.size === 0 || !this.player.isActive) {
      for (const el of this.#markerElements.values()) {
        if (el.style.display !== 'none') {
          el.style.display = 'none';
        }
      }
      return;
    }

    this.player.camera.updateMatrixWorld();
    const w = window.innerWidth;
    const h = window.innerHeight;
    const cx = w * 0.5;
    const cy = h * 0.5;
    const padX = Math.min(120, w * 0.22);
    const padTop = 64;
    const padBottom = 108;

    for (const [id, rp] of this.remotePlayersMap.entries()) {
      const el = this.#getOrCreateMarker(id);
      const distMeters = Math.round(this.player.position.distanceTo(rp.targetPosition));
      if (!rp.isLocatable || distMeters < 10) {
        if (el.style.display !== 'none') el.style.display = 'none';
        continue;
      }

      this.#projVec.set(rp.position.x, rp.position.y + 2.25, rp.position.z);
      this.#viewVec.copy(this.#projVec).applyMatrix4(this.player.camera.matrixWorldInverse);
      this.#projVec.project(this.player.camera);

      const screenX = (this.#projVec.x * 0.5 + 0.5) * w;
      const screenY = (-this.#projVec.y * 0.5 + 0.5) * h;
      const isBehind = this.#viewVec.z >= -0.05;
      const inBounds =
        !isBehind &&
        screenX >= 56 &&
        screenX <= w - 56 &&
        screenY >= padTop &&
        screenY <= h - padBottom;

      const name = rp.teamDamage ? `${rp.displayName ?? rp.name} · 友伤开启` : (rp.displayName ?? rp.name);
      let label;
      if (inBounds) {
        el.classList.remove('edge');
        el.style.borderColor = `#${(rp.armorColor ?? 0x38bdf8).toString(16).padStart(6, '0')}`;
        el.style.left = `${screenX.toFixed(1)}px`;
        el.style.top = `${screenY.toFixed(1)}px`;
        label = rp.isDead
          ? `★ ${name} · 复活中 (${distMeters}m)`
          : `★ ${name} · ${distMeters}m · ❤️${Math.ceil(rp.hp)}`;
      } else {
        el.classList.add('edge');
        el.style.borderColor = '';

        let dx = isBehind ? this.#viewVec.x : screenX - cx;
        let dy = isBehind ? -this.#viewVec.y : screenY - cy;
        if (Math.hypot(dx, dy) < 0.001) {
          dx = 0;
          dy = 1;
        }

        const maxRight = Math.max(20, w - padX - cx);
        const maxLeft = Math.max(20, cx - padX);
        const maxDown = Math.max(20, h - padBottom - cy);
        const maxUp = Math.max(20, cy - padTop);

        const tx = dx > 0 ? maxRight / dx : dx < 0 ? maxLeft / -dx : Infinity;
        const ty = dy > 0 ? maxDown / dy : dy < 0 ? maxUp / -dy : Infinity;
        const t = Math.min(tx, ty);

        const ex = cx + dx * t;
        const ey = cy + dy * t;
        const arrow = tx <= ty ? (dx > 0 ? '➡️' : '⬅️') : dy > 0 ? '⬇️' : '⬆️';
        const prefix = isBehind ? '身后 ' : '';

        el.style.left = `${ex.toFixed(1)}px`;
        el.style.top = `${ey.toFixed(1)}px`;
        label = `${arrow} ★ ${name} (${prefix}${distMeters}m · 点此或按T汇合)`;
      }

      if (el.dataset.lastText !== label) {
        el.dataset.lastText = label;
        el.textContent = label;
      }
      if (el.style.display !== 'block') {
        el.style.display = 'block';
      }
    }
  }

  update(dt) {
    for (const rp of this.remotePlayersMap.values()) {
      rp.update(dt, this.player.position);
    }
    this.sharedSled?.alignPartner();

    this.#updateTeammateMarkers();
    this.#updateStatusBadge();
    this.#updateWildlife(dt);
    this.#updateDoorDrops(dt);
    this.#updateCastle(dt);
    if (!this.connected || this.#blockEditsReady) this.arenaController.update();
    this.world.signs?.update();
    this.noticeBoard?.update();
    if (this.connected && this.#largeCastleJoined && this.isHost && this.#blockEditsReady) {
      this.#largeCastle.updateRoomHost(dt, message => this.#send(message));
    } else if (this.#offlineCastle && !this.connected) {
      this.#largeCastle.updateOffline(dt, edits => this.#saveOfflineCastle(this.#castle, edits),
        site => this.#announceLargeCastle(site));
    }
    this.#updateOfflineFeiyu(dt);

    const indoorSpawnReady = this.connected
      ? this.isHost && this.#blockEditsReady
      : !this.hasSharedWorld && !this.#kickedDuplicate && this.socket?.readyState !== WebSocket.CONNECTING;
    if (indoorSpawnReady) {
      const localPlayer = this.player.isActive ? this.player : null;
      this.mobManager.updateIndoorSpawning(dt, localPlayer, this.dayNight.dayCount, this.castleGuidanceState);
    } else {
      this.mobManager.resetIndoorSpawning();
    }

    if (!this.connected) return;

    // 15 Hz 同步自己的坐标、朝向、手持槽位、血量与挥剑动作
    this.#playerSyncTimer += dt;
    if (this.#playerSyncTimer >= 1 / 15) {
      this.#playerSyncTimer = 0;
      this.#sendPlayerUpdate();
    }

    // 房主以 12 Hz 同步全房间怪物，每 2 秒校正一次昼夜时钟
    if (this.isHost) {
      this.#mobSyncTimer += dt;
      if (this.#mobSyncTimer >= 1 / 12) {
        this.#mobSyncTimer = 0;
        const count = this.mobManager.mobs.length;
        if (count > 0 || this.#lastSentMobCount > 0) {
          this.#lastSentMobCount = count;
          this.#send({ type: 'mobs_sync', mobs: this.mobManager.serializeMobs() });
        }
        if (this.#wildlifeJoined && this.#wildlife.animals.length > 0) {
          this.#send({ type: 'wildlife_motion', animals: this.mobManager.serializeAnimals() });
        }
        if (this.#feiyuJoined) this.#flushFeiyuMotion();
      }

      this.#timeSyncTimer += dt;
      if (this.#timeSyncTimer >= 2.0) {
        this.#timeSyncTimer = 0;
        this.sendTimeSync('heartbeat');
      }
    }
  }
}
