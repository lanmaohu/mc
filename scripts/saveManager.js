import { MIN_BUILD_Y } from './worldBounds.js';
import { transferSave } from './transferSave.js';
import { PrivateProgress, blockFence } from './privateProgress.js';
import { blocks, isSolidBlockId } from './blocks.js';
import { DEFAULT_HOTBAR, normalizeHotbar } from './inventoryModel.js';
import {
  getOfflineWorldScope, readOfflineWorld, restoreOfflineDoors, restoreOfflineFists
} from './offlineWorld.js';
import { applyOfflineTntPickup, readTntState } from './tntState.js';
import { readPollutionLedger, readPollutionState } from './pollutionState.js';
import { readBedState } from './bedState.js';
import { readMonsterBlockLedger, readOfflineMonsterBlocks } from './monsterBlockTransactions.js';
import { readBowTier, readWeaponTier } from './weaponTiers.js';

const PROFILE_STORAGE_PREFIX = 'mc_save_profile_';
const TAB_PROFILE_STORAGE_PREFIX = 'mc_tab_profile_';
const LEGACY_PROFILE_KEY = 'minecraft_player_inventory';

function normalizeProfileKey(name) {
  return String(name ?? '').trim().toUpperCase().slice(0, 16) || 'PLAYER';
}

function getProfileStorageKey(name) {
  return `${PROFILE_STORAGE_PREFIX}${normalizeProfileKey(name)}`;
}

function readStoredProfile(key) {
  try {
    const profile = JSON.parse(localStorage.getItem(key));
    if (profile && typeof profile === 'object' && !Array.isArray(profile)) return profile;
  } catch {
    // 忽略损坏的本地存档
  }
  return null;
}

function belongsToProfile(profileName, name) {
  return typeof profileName === 'string' && profileName.trim() !== '' &&
    normalizeProfileKey(profileName) === normalizeProfileKey(name);
}

function savedTimestamp(value) {
  return Number.isFinite(value) && value > 0 ? value : null;
}

function getWorldStorageKey() {
  const host = window.location.host || 'local';
  return `mc_world_data_${host}`;
}

function formatTimeLabel(ts) {
  if (!ts) return '';
  const d = new Date(ts);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');
  return `${hh}:${mm}:${ss}`;
}

/**
 * 统一存档管理器：
 * - 自动保存角色背包、神兵觉醒与坐标至 localStorage 与云服务器
 * - 跨设备按角色名云端同步（Mac <-> iPad <-> 手机无缝衔接）
 * - 暂停/开始菜单可视化按钮支持触屏与桌面端一键存/读/重置
 */
export class SaveManager {
  hasRestoredPosition = false;
  onOfflineTntProfileHydrated = null;

  #profileHydrated = false;
  #profileChangePending = false;
  #hasCompletedInitialSync = false;
  #lastSavedAt = null;
  #lastCloudSavedAt = null;
  #invSaveTimer = null;
  #worldSaveTimer = null;
  #localSaveFailed = false;
  #retryTimer = null;
  #localWorldRestored = false;
  #offlineFallbackTimer = null;
  #resetConfirmTimer = null;
  #resetConfirming = false;
  #lastButtonTouchTime = 0;
  #stagingOfflineTntPickup = false;
  #privateProgress;

  get profileHydrated() {
    return this.#profileHydrated;
  }

  constructor({ world, player, mpClient, dayNight, mobManager, hud }) {
    this.world = world;
    this.player = player;
    this.mpClient = mpClient;
    this.dayNight = dayNight;
    this.mobManager = mobManager;
    this.hud = hud;

    this.statusEl = document.getElementById('save-status-text');
    this.btnSaveNow = document.getElementById('btn-save-now');
    this.btnLoadNow = document.getElementById('btn-load-now');
    this.btnResetSave = document.getElementById('btn-reset-save');
    this.btnStartGame = document.getElementById('btn-start-game');

    const privateGame = !mpClient.solo && globalThis.mcGame?.privateWorld === true ? globalThis.mcGame : null;
    this.account = privateGame ?? mpClient.accountGame;
    if (privateGame) {
      // The legacy reset path mutates the client before any cloud receipt.
      if (this.btnResetSave) this.btnResetSave.hidden = true;
      this.#privateProgress = new PrivateProgress({
        game: privateGame, mpClient, player,
        render: ({ state, savedAt }) => {
          if (!this.statusEl) return;
          const time = formatTimeLabel(savedAt).slice(0, 5);
          const labels = { saving: '保存中…', failed: '还没存好，正在重试', offline: '连接断了，正在重连' };
          this.statusEl.textContent = state === 'saved' ? '已保存 ' + time :
            labels[state] + (time ? ' · 上次保存 ' + time : '');
        }
      });
    }
    if (this.account) {
      const account = this.account;
      const save = (flags = {}) => {
        if (this.#privateProgress && !this.#privateProgress.ready) return false;
        if (this.#privateProgress && !flags.handover && !flags.leave && !flags.select && !flags.arcadeEntry) {
          return this.#privateProgress.save();
        }
        if (mpClient.arcade?.active && flags.handover) return mpClient.sendArcadeHandover(flags.handover);
        if (!this.#profileHydrated || !mpClient.connected || mpClient.isBlockInventoryActionPending() ||
            mpClient.isWeaponUpgradePending() || mpClient.isDoorActionPending() || mpClient.guidePending) return false;
        mpClient.flushPendingBlockEdits();
        return mpClient.sendSaveProgress({
          ...player.serializeProgress(), name: player.playerName, updatedAt: Date.now(),
          ...(this.#privateProgress ? {
            privateProgress:true, room:account.room, blockFence:blockFence(mpClient.privateBlockBatches())
          } : {}),
          manual: true, ...flags
        });
      };
      account.save = flags => {
        const sent=save(flags);
        if (!sent) hud?.showToast?.('正在同步操作，请稍后再试', 2200);
        return sent;
      };
      if (account.worldId && !privateGame) {
        // Original worlds use the normal manual save acknowledgment. Wait
        // for this request's sequence before upgrading an editor's guest ID.
        account.flushPrivate = () => new Promise(resolve => {
          if (account.bindSave) return resolve(false);
          const timer = setTimeout(() => finish(false),12000);
          const finish = ok => {
            clearTimeout(timer);
            account.bindSave = null;
            resolve(ok);
          };
          const request = mpClient.prepareProfileSave({name:player.playerName});
          if (!request.saveSession) return finish(false);
          account.bindSave = msg => {
            if (msg.saveSequence === request.saveSequence && msg.saveSession === request.saveSession)
              finish(msg.ok === true && savedTimestamp(msg.savedAt) !== null);
          };
          if (!save(request)) finish(false);
        });
      }
      account.transfer = transferSave({
        send: handover => save({handover}),
        lock: () => account.lockInput(true),
        unlock: () => account.lockInput(false),
        lost: () => mpClient.socket?.close()
      });
    }
    if (mpClient.solo) {
      // Subsystems (castle, TNT, beds, etc.) can save between two autosaves.
      mpClient.offlineProfile = () => {
        const name = player.playerName;
        if (!this.#profileHydrated || mpClient.isProfileSaveBlocked(name)) return undefined;
        return { key: normalizeProfileKey(name), payload: { ...player.serializeProgress(), name, updatedAt: Date.now() } };
      };
    }
    if (!this.account) this.#prefillLocalProfile();
    this.#bindWorldProxy();
    this.#bindMultiplayerHooks();
    this.#bindAutoSaveTriggers();
    this.#bindMenuButtons();
    if (!this.account && !mpClient.solo) this.#startOfflineFallbackTimer();
    this.#updateStatusText();
  }

  #hasMeaningfulProfile(data) {
    if (!data || typeof data !== 'object') return false;
    if (readWeaponTier(data) > 0 || readBowTier(data) > 0) return true;
    if (normalizeHotbar(data.hotbar).some((item, index) => item !== DEFAULT_HOTBAR[index])) return true;
    if (data.inventory && typeof data.inventory === 'object') {
      for (const v of Object.values(data.inventory)) {
        if (Number(v) > 0) return true;
      }
    }
    if (data.position && Number.isFinite(Number(data.position.x)) && Number.isFinite(Number(data.position.z))) {
      if (Math.hypot(Number(data.position.x) - 32, Number(data.position.z) - 32) > 4) {
        return true;
      }
    }
    return false;
  }

  #readLocalProfile(name, allowAnonymousLegacy = false) {
    if (this.account) return null;
    if (this.mpClient.solo) {
      const profile = readOfflineWorld()?.profiles?.[normalizeProfileKey(name)];
      if (belongsToProfile(profile?.name, name)) return profile;
    }
    const key = getProfileStorageKey(name);
    const stored = readStoredProfile(key);
    if (stored && (!stored.name || belongsToProfile(stored.name, name))) return stored;

    const legacy = readStoredProfile(LEGACY_PROFILE_KEY);
    if (!legacy) return null;

    try {
      if (legacy.name) {
        if (!belongsToProfile(legacy.name, name)) return null;
      } else {
        // 旧版无名存档只属于本次启动前已记录的角色。
        if (!allowAnonymousLegacy || !belongsToProfile(this.mpClient.initialSavedPlayerName, name)) return null;
        for (let index = 0; index < localStorage.length; index++) {
          if (localStorage.key(index)?.startsWith(PROFILE_STORAGE_PREFIX)) return null;
        }
      }

      const migrated = { ...legacy, name };
      if (this.#writeLocalProfile(name, migrated)) localStorage.removeItem(LEGACY_PROFILE_KEY);
      return migrated;
    } catch {
      return null;
    }
  }

  #readTabProfile(name, saveSession = this.mpClient.getProfileSaveSessionToken?.(name)) {
    if (!saveSession) return null;
    try {
      if (this.account || this.mpClient.solo) return null;
      const data = JSON.parse(sessionStorage.getItem(TAB_PROFILE_STORAGE_PREFIX + normalizeProfileKey(name)));
      if (data?.saveSession === saveSession && belongsToProfile(data.name, name) &&
          Number.isSafeInteger(data.saveSequence) && data.saveSequence > 0) {
        const local = this.#readLocalProfile(name);
        return {
          ...data,
          offlineTntReceipts: local?.offlineTntReceipts ?? data.offlineTntReceipts,
          offlinePollutionReceipts: local?.offlinePollutionReceipts ?? data.offlinePollutionReceipts,
          offlineBedReceipts: local?.offlineBedReceipts ?? data.offlineBedReceipts,
          offlineMonsterBlockReceipts: local?.offlineMonsterBlockReceipts ?? data.offlineMonsterBlockReceipts
        };
      }
    } catch {
      // Older saves and browsers without session storage still use the local profile.
    }
    return null;
  }

  #clearTabProfile(name) {
    if (this.account || this.mpClient.solo) return;
    try {
      sessionStorage.removeItem(TAB_PROFILE_STORAGE_PREFIX + normalizeProfileKey(name));
    } catch {
      // Session storage may be unavailable.
    }
  }

  #prepareProfileSnapshot(payload) {
    const cloudPayload = this.mpClient.prepareProfileSave(payload);
    if (this.account) return cloudPayload;
    if (!cloudPayload.saveSession) {
      this.#clearTabProfile(payload.name);
      return cloudPayload;
    }
    try {
      sessionStorage.setItem(TAB_PROFILE_STORAGE_PREFIX + normalizeProfileKey(payload.name), JSON.stringify(cloudPayload));
    } catch {
      // A stale tab checkpoint must not hide the new local snapshot when storage is full.
      this.#clearTabProfile(payload.name);
    }
    return cloudPayload;
  }

  #saveSolo(name, payload, edits) {
    let saved = false;
    try {
      saved = this.mpClient.saveLocalCastleWorld(edits, { key: normalizeProfileKey(name), payload });
    } catch { /* An unavailable storage backend must never count as a save. */ }
    if (saved) {
      this.#lastSavedAt = payload.updatedAt;
      if (this.#localSaveFailed) this.hud?.showToast?.('本地存档已恢复', 1800);
      this.#localSaveFailed = false;
      clearTimeout(this.#retryTimer);
      this.#retryTimer = null;
    } else {
      if (!this.#localSaveFailed) this.hud?.showToast?.('存档失败，请检查设备空间，暂勿退出', 5000);
      this.#localSaveFailed = true;
      this.#retryTimer ??= setTimeout(() => {
        this.#retryTimer = null;
        if (this.#profileHydrated) this.saveNow(false);
      }, 5000);
    }
    this.#updateStatusText();
    return saved;
  }

  #writeLocalProfile(name, payload, edits) {
    if (this.#privateProgress) return false;
    if (this.account) return this.mpClient.connected;
    if (this.mpClient.isProfileSaveBlocked(name)) return false;
    if (this.mpClient.solo && this.#profileHydrated) return this.#saveSolo(name, payload, edits);
    try {
      const json = JSON.stringify(payload);
      localStorage.setItem(getProfileStorageKey(name), json);
      this.#lastSavedAt = payload.updatedAt || Date.now();
      return true;
    } catch {
      return false;
    }
  }

  #writeLocalWorld() {
    if (this.account) return this.mpClient.connected;
    if (this.mpClient.isProfileSaveBlocked(this.player.playerName)) return false;
    if (!this.mpClient.hasSharedWorld) return this.mpClient.saveLocalCastleWorld();
    try {
      localStorage.setItem('minecraft_params', JSON.stringify(this.world.params));
      const worldJson = JSON.stringify(this.world.dataStore.data);
      localStorage.setItem(getWorldStorageKey(), worldJson);
      return true;
    } catch {
      return false;
    }
  }

  #restoreLocalWorld() {
    if (this.account) return false;
    this.#localWorldRestored = true;
    try {
      if (!this.mpClient.hasSharedWorld) {
        const snapshot = readOfflineWorld();
        this.world.offlineProfiles = snapshot?.profiles ?? {};
        if (snapshot) {
          this.world.params = snapshot.params ?? this.world.params;
          this.world.dataStore.data = snapshot.data;
          this.world.generate(false);
          restoreOfflineFists(this.world, snapshot);
          restoreOfflineDoors(this.world, snapshot);
          this.world.offlineTnt = readTntState(snapshot.tnt);
          this.world.offlinePollution = readPollutionState(snapshot.pollution);
          this.world.offlineMonsterBlocks = readOfflineMonsterBlocks(snapshot.monsterBlocks);
          this.world.offlineBeds = readBedState(snapshot.beds, { restore: true });
          this.world.offlineQuests = snapshot.quests;
          return true;
        }
      }
      const savedParams = localStorage.getItem('minecraft_params');
      const savedData =
        localStorage.getItem(getWorldStorageKey()) || localStorage.getItem('minecraft_data');
      if (!savedData) return this.mpClient.restorePendingBlockEdits();
      if (savedParams) {
        this.world.params = JSON.parse(savedParams);
      }
      this.world.dataStore.data = JSON.parse(savedData);
      this.world.generate(false);
      this.mpClient.restorePendingBlockEdits();
      return true;
    } catch {
      return false;
    }
  }

  #prefillLocalProfile() {
    const name = this.player.playerName;
    const localProfile = this.#readTabProfile(name) ?? this.#readLocalProfile(name, true);
    if (localProfile) {
      this.existingLocalName = name;
      this.hasRestoredPosition = this.player.restoreProgress(localProfile, {
        restorePosition: true
      });
      if (Number.isFinite(Number(localProfile.updatedAt))) {
        this.#lastSavedAt = Number(localProfile.updatedAt);
      }
    }
  }

  #startOfflineFallbackTimer() {
    clearTimeout(this.#offlineFallbackTimer);
    this.#offlineFallbackTimer = setTimeout(() => this.restoreOfflineProgress(), 1800);
  }

  restoreOfflineProgress() {
    if (this.account || this.#profileHydrated || this.mpClient.connected) return;
    const restoredWorld = this.#restoreLocalWorld();
    this.#profileHydrated = true;
    this.ensureSafePosition();
    this.onOfflineTntProfileHydrated?.();
    this.#updateStatusText();
    if (restoredWorld) {
      this.hud?.showToast?.('📱 离线模式：已恢复本设备存档', 2000);
    }
  }

  #bindWorldProxy() {
    this.world.customSaveHandler = () => this.saveNow(true);
    this.world.customLoadHandler = () => this.loadNow();
  }

  #restoreCloudProgress(profile, options) {
    const local = this.#readLocalProfile(this.player.playerName);
    return this.player.restoreProgress({
      ...profile,
      pickupRoom: this.mpClient.gameplayRoomKey ?? null,
      offlineTntReceipts: local?.offlineTntReceipts,
      offlinePollutionReceipts: local?.offlinePollutionReceipts,
      offlineBedReceipts: local?.offlineBedReceipts,
      offlineMonsterBlockReceipts: local?.offlineMonsterBlockReceipts
    }, options);
  }

  #reconcileRoomPickups(profile) {
    const room = this.mpClient.gameplayRoomKey;
    if (room && this.player.pickupRoom !== room) {
      this.player.pickupRoom = room;
      this.player.wildlifeHealing = 0;
      this.player.doorCollected = 0;
      this.player.pollutionLedger = readPollutionLedger();
      this.player.monsterBlockLedger = readMonsterBlockLedger();
    }
    if (profile) {
      this.player.applyWildlifeHealing?.(profile.wildlifeHealing);
      this.player.applyDoorCollected?.(profile.doorCollected);
      this.player.applyPollutionLedger?.(profile.pollutionLedger);
      this.player.applyMonsterBlockLedger?.(profile.monsterBlockLedger);
    }
  }

  #bindMultiplayerHooks() {
    this.mpClient.onInitReceived = (msg, { isReconnect = false } = {}) => {
      clearTimeout(this.#offlineFallbackTimer);
      if (this.#privateProgress) {
        const progress = this.#privateProgress;
        if (!progress.accepts(msg) || !msg.saveSession ||
            msg.saveSession !== this.mpClient.getProfileSaveSessionToken(this.player.playerName)) {
          return { restoredPosition: true };
        }
        // Restore can synchronously fire inventory listeners.
        this.#profileHydrated = false;
        // The server snapshot precedes any in-flight edits replayed on this
        // same session. Never refund their cost on the following autosave.
        let profile = msg.savedProfile;
        let sequence = msg.saveSessionSequence ?? 0;
        for (const { progress: pending } of this.mpClient.privateBlockBatches?.() ?? []) {
          if (pending?.saveSession === msg.saveSession && pending.name === msg.profileName &&
              pending.room === this.account.room && pending.saveSequence > sequence) {
            sequence = pending.saveSequence;
            profile = { ...(profile ?? pending), inventory:pending.inventory };
          }
        }
        this.hasRestoredPosition = profile ? this.#restoreCloudProgress(profile, { restorePosition: true }) : false;
        this.ensureSafePosition();
        this.#profileHydrated = true;
        progress.init(msg);
        return { restoredPosition: this.hasRestoredPosition };
      }
      const profileName = msg.profileName || msg.savedProfile?.name;
      if (profileName && !belongsToProfile(profileName, this.player.playerName)) {
        return { restoredPosition: true };
      }

      const cloudProfile = msg.savedProfile || null;
      const resumed = msg.saveSessionResumed === true ||
        (!msg.saveSession && (isReconnect || this.#hasCompletedInitialSync));
      // 同一页面重连续用当前进度。换设备时先恢复云端角色，再允许本机写入。
      if (this.#profileHydrated && !this.account && (resumed || !cloudProfile)) {
        if (cloudProfile) this.player.applyCastleInventory?.(cloudProfile);
        this.#reconcileRoomPickups(cloudProfile);
        this.#lastCloudSavedAt = savedTimestamp(msg.worldSavedAt) ?? this.#lastCloudSavedAt;
        this.#saveProfileForName(this.player.playerName, false);
        this.#profileChangePending = false;
        this.#hasCompletedInitialSync = true;
        this.#updateStatusText();
        return { restoredPosition: true };
      }

      const name = this.player.playerName;
      const tabProfile = msg.saveSessionResumed === true ? this.#readTabProfile(name, msg.saveSession) : null;
      const hasOrderedResume = tabProfile && Number.isSafeInteger(msg.saveSessionSequence);
      const hasPendingProfile = hasOrderedResume && tabProfile.saveSequence > msg.saveSessionSequence;
      const localProfile = tabProfile ?? this.#readLocalProfile(name);
      const hasLocalProgress = this.#hasMeaningfulProfile(localProfile);
      const cloudTs = Number(cloudProfile?.updatedAt) || 0;
      const localTs = Number(localProfile?.updatedAt) || 0;
      const newCloudSession = Boolean(msg.saveSession) && !resumed;
      const hasResumableLocalProgress = msg.saveSessionResumed === true &&
        (hasOrderedResume ? hasPendingProfile : localTs > cloudTs);
      const canRestorePosition = !!this.account || !this.player.isActive || newCloudSession;
      const preferCloud = newCloudSession || (hasOrderedResume ? !hasPendingProfile :
        cloudTs >= localTs || (!hasLocalProgress && !hasResumableLocalProgress));

      let restoredPos = false;
      if (cloudProfile && preferCloud) {
        this.#clearTabProfile(name);
        restoredPos = this.#restoreCloudProgress(cloudProfile, { restorePosition: canRestorePosition });
        const savedPayload = {
          ...this.player.serializeProgress(),
          name: this.player.playerName,
          updatedAt: cloudTs || Date.now()
        };
        this.#writeLocalProfile(this.player.playerName, savedPayload);
      } else if (localProfile) {
        restoredPos = this.player.restoreProgress(localProfile, { restorePosition: canRestorePosition });
        if (cloudProfile) this.player.applyCastleInventory?.(cloudProfile);
        this.#reconcileRoomPickups(cloudProfile);
        if (hasLocalProgress || hasResumableLocalProgress) {
          this.#saveProfileForName(name, false);
        }
      } else if (this.#profileChangePending) {
        this.player.resetProgress();
      }

      this.#lastCloudSavedAt = savedTimestamp(msg.worldSavedAt);
      this.hasRestoredPosition = restoredPos;
      this.#profileHydrated = true;
      this.#profileChangePending = false;
      this.#hasCompletedInitialSync = true;
      this.ensureSafePosition();
      this.#updateStatusText();

      if (cloudProfile || localProfile) {
        this.hud?.showToast?.(`💾 已加载 ${this.player.displayName ?? this.player.playerName} 的存档`, 2000);
      }

      return { restoredPosition: restoredPos };
    };

    this.mpClient.onPlayerNameWillChange = (oldName) => {
      if (this.#privateProgress) return false;
      if (this.#profileHydrated) {
        const saved = this.#saveProfileForName(oldName, false);
        if (this.mpClient.solo && !saved) {
          this.hud?.showToast?.('当前角色还未保存，恢复存档后再切换', 2600);
          return false;
        }
      }
      clearTimeout(this.#invSaveTimer);
      this.#profileHydrated = false;
      this.#profileChangePending = true;
      this.#lastSavedAt = null;
      this.#lastCloudSavedAt = null;
      if (!this.mpClient.connected) {
        this.#hasCompletedInitialSync = false;
      }
      this.#updateStatusText();
    };

    this.mpClient.onPlayerNameChanged = (newName) => {
      if (this.#privateProgress) return;
      if (this.mpClient.connected) {
        this.mpClient.requestProfile(newName);
      } else {
        const local = this.#readTabProfile(newName) ?? this.#readLocalProfile(newName);
        if (local) {
          this.player.restoreProgress(local, { restorePosition: true });
          this.#lastSavedAt = local.updatedAt || null;
        } else {
          this.player.resetProgress();
          this.#lastSavedAt = null;
        }
        this.#profileHydrated = true;
        this.#profileChangePending = false;
        this.ensureSafePosition();
        this.onOfflineTntProfileHydrated?.();
        this.#updateStatusText();
      }
    };

    this.mpClient.onProfileData = (msg) => {
      if (this.#privateProgress) return;
      if (normalizeProfileKey(msg.name) !== normalizeProfileKey(this.player.playerName)) {
        return;
      }
      const localProfile = this.#readLocalProfile(msg.name);
      const cloudProfile = msg.profile || null;
      const hasLocalProgress = this.#hasMeaningfulProfile(localProfile);
      const cloudTs = Number(cloudProfile?.updatedAt) || 0;
      const localTs = Number(localProfile?.updatedAt) || 0;

      if (cloudProfile && (msg.saveSession || cloudTs >= localTs || !hasLocalProgress)) {
        this.#clearTabProfile(msg.name);
        this.#restoreCloudProgress(cloudProfile, { restorePosition: true });
        this.#writeLocalProfile(msg.name, {
          ...this.player.serializeProgress(),
          name: msg.name,
          updatedAt: cloudTs || Date.now()
        });
        this.#lastCloudSavedAt = savedTimestamp(msg.worldSavedAt);
        this.hud?.showToast?.(`☁️ 已加载 ${msg.name} 云端存档`, 2000);
      } else if (localProfile) {
        this.player.restoreProgress(localProfile, { restorePosition: true });
        this.#reconcileRoomPickups(null);
        this.#lastSavedAt = savedTimestamp(localTs);
        if (hasLocalProgress) {
          this.mpClient.sendSaveProgress({
            ...this.player.serializeProgress(),
            name: msg.name,
            updatedAt: localTs || Date.now(),
            manual: false
          });
        }
        this.hud?.showToast?.(`💾 已加载 ${msg.name} 本地存档`, 2000);
      } else {
        this.player.resetProgress();
        this.hud?.showToast?.(`🆕 ${msg.name} 暂无存档，已开启新背包`, 2000);
      }

      this.#profileHydrated = true;
      this.#profileChangePending = false;
      this.#hasCompletedInitialSync = true;
      this.ensureSafePosition();
      this.#updateStatusText();
    };

    this.mpClient.onSaveAck = (msg) => {
      if (this.#privateProgress) return this.#privateProgress.acknowledge(msg);
      if (msg.profileName && !belongsToProfile(msg.profileName, this.player.playerName)) return;
      const savedAt = savedTimestamp(msg.savedAt);
      if (msg.manual) this.account?.bindSave?.(msg);
      if (this.account?.worldId && msg.saveSession === this.mpClient.getProfileSaveSessionToken(this.player.playerName)) {
        this.account.saveStatus?.({state:msg.ok && savedAt ? 'saved' : 'failed', savedAt});
      }
      if (msg.ok === true && savedAt !== null) {
        this.#lastCloudSavedAt = savedAt;
        this.#updateStatusText();
        if (msg.manual) this.hud?.showToast?.('✅ 已保存到云服务器', 2200);
      } else if (msg.manual) {
        this.hud?.showToast?.(
          msg.ok === false ? '⚠️ 云端保存失败' : '⚠️ 云端保存结果未确认',
          2200
        );
      }
    };

    this.mpClient.onSyncSnapshot = (msg) => {
      if (this.#privateProgress && (!this.#privateProgress.ready || this.#privateProgress.busy ||
          !msg.savedProfile || !this.#privateProgress.accepts(msg))) return;
      const profileName = msg.profileName || msg.savedProfile?.name;
      if (profileName && !belongsToProfile(profileName, this.player.playerName)) return;
      this.world.dataStore.clear();
      if (Array.isArray(msg.wildPreserve)) {
        this.world.params.wildVersion=2;
        this.world.params.wildPreserve=msg.wildPreserve;
      }
      const chunkW = this.world.chunkSize.width;
      for (const b of msg.blocks || []) {
        const coords = this.world.worldToChunkCoords(b.x, b.y, b.z);
        this.world.dataStore.set(
          coords.chunk.x * chunkW,
          coords.chunk.z * chunkW,
          coords.block.x,
          coords.block.y,
          coords.block.z,
          b.blockId
        );
      }
      this.world.generate(false);

      if (msg.dayNight) {
        this.dayNight.timeOfDay = msg.dayNight.timeOfDay ?? this.dayNight.timeOfDay;
        this.dayNight.dayCount = msg.dayNight.dayCount ?? this.dayNight.dayCount;
        this.dayNight.update(0, this.player.position, false);
      }
      if (msg.sharedScore) {
        this.mobManager.kills = msg.sharedScore.kills ?? this.mobManager.kills;
        this.mobManager.score = msg.sharedScore.score ?? this.mobManager.score;
      }

      if (msg.savedProfile) {
        if (this.#privateProgress) this.#profileHydrated = false;
        this.#clearTabProfile(this.player.playerName);
        this.#restoreCloudProgress(msg.savedProfile, { restorePosition: true });
        this.#writeLocalProfile(this.player.playerName, {
          ...this.player.serializeProgress(),
          name: this.player.playerName,
          updatedAt: msg.savedProfile.updatedAt || Date.now()
        });
      }

      if (!this.#privateProgress) this.#lastCloudSavedAt = savedTimestamp(msg.worldSavedAt);
      this.#profileHydrated = true;
      this.ensureSafePosition();
      this.#updateStatusText();
      this.hud?.showToast?.('📂 已从云端读取最新世界与角色存档', 2400);
    };

    this.mpClient.onProfileResetAck = (msg) => {
      if (this.#privateProgress) return;
      if (!belongsToProfile(msg.name, this.player.playerName)) return;
      const savedAt = savedTimestamp(msg.savedAt);
      if (msg.ok === true && savedAt !== null) {
        this.#lastCloudSavedAt = savedAt;
        this.#updateStatusText();
        this.hud?.showToast?.(`🔄 已重置 ${this.player.displayName ?? this.player.playerName} 角色存档`, 2200);
      } else {
        this.hud?.showToast?.('⚠️ 云端角色重置暂未保存', 2200);
      }
    };

    this.mpClient.onConnectionChange = (connected) => {
      if (this.#privateProgress) {
        if (!(connected ?? this.mpClient.connected)) {
          this.#profileHydrated = false;
          this.account.paused = true;
          this.#privateProgress.disconnect();
        }
        return;
      }
      this.#updateStatusText();
    };

    this.mpClient.onWildlifeHeal = () => {
      if (this.#profileHydrated) this.#saveProfileForName(this.player.playerName);
    };
    this.mpClient.onFistHeal = this.mpClient.onWildlifeHeal;
    this.mpClient.onCastleInventoryChanged = () => {
      if (this.#profileHydrated) this.#saveProfileForName(this.player.playerName);
    };
    this.mpClient.onBeforeOfflineCastle = () => {
      if (!this.#localWorldRestored) this.#restoreLocalWorld();
    };
  }

  #bindAutoSaveTriggers() {
    // The room needs the effect and the bottle count before the next attack.
    this.player.onPotionApplied = () => {
      if (this.#profileHydrated) this.#saveProfileForName(this.player.playerName);
    };
    this.player.onOfflineDoorCommitted = () => this.saveNow(false);
    const schedule = () => {
      clearTimeout(this.#invSaveTimer);
      this.#invSaveTimer = setTimeout(() => this.saveNow(false), 1500);
    };
    // 1. 背包或觉醒状态变更后防抖自动存档
    this.player.addInventoryListener(() => {
      if (!this.#profileHydrated) return;
      if (this.#stagingOfflineTntPickup) return;
      if (this.#privateProgress) return this.#privateProgress.changed();
      schedule();
    });

    // 2. 世界方块变更后防抖备份至本地（防止离线时丢失）
    this.world.addBlockChangeListener((_x, _y, _z, _blockId, notify) => {
      if (this.#privateProgress) {
        if (notify && this.#profileHydrated) this.#privateProgress.changed(true);
        return;
      }
      if (this.mpClient.solo) return schedule();
      clearTimeout(this.#worldSaveTimer);
      this.#worldSaveTimer = setTimeout(() => {
        this.#writeLocalWorld();
      }, 2000);
    });

    // 3. 游玩中每 30 秒静默同步一次坐标与背包
    if (!this.#privateProgress) setInterval(() => {
      if (this.player.isActive && this.#profileHydrated) {
        this.saveNow(false);
      }
    }, 30000);

    // 4. iPad / 手机切后台、锁屏或关闭页面时强制同步落盘
    const onLeave = () => {
      this.#flushOnLeave();
    };
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') {
        onLeave();
      }
    });
    window.addEventListener('pagehide', onLeave);
    window.addEventListener('beforeunload', onLeave);
  }

  #bindTapAction(el, fn) {
    if (!el) return;
    for (const evt of ['mousedown', 'touchstart']) {
      el.addEventListener(evt, (e) => e.stopPropagation());
    }
    el.addEventListener(
      'touchend',
      (e) => {
        e.preventDefault();
        e.stopPropagation();
        this.#lastButtonTouchTime = performance.now();
        this.player.markTouchInteraction();
        fn();
      },
      { passive: false }
    );
    el.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (performance.now() - this.#lastButtonTouchTime < 450) return;
      fn();
    });
  }

  #bindMenuButtons() {
    this.#bindTapAction(this.btnSaveNow, () => this.saveNow(true));
    this.#bindTapAction(this.btnLoadNow, () => this.loadNow());
    this.#bindTapAction(this.btnResetSave, () => this.#handleResetClick());
    this.#bindTapAction(this.btnStartGame, () => {
      const touch = performance.now() - this.#lastButtonTouchTime < 450 || this.player.isTouchMode;
      this.mpClient.reconnectIfNeeded?.();
      this.player.startPlaying(!touch);
    });

    for (const link of document.querySelectorAll('#overlay .yfh-space-nav a')) {
      link.addEventListener('click', () => {
        this.#flushOnLeave();
      });
    }
  }

  #handleResetClick() {
    if (!this.#resetConfirming) {
      this.#resetConfirming = true;
      this.btnResetSave?.classList.add('confirming');
      if (this.btnResetSave) {
        this.btnResetSave.textContent = this.mpClient.connected
          ? '⚠️ 再点一次确认重置'
          : '⚠️ 离线重置将清空本地世界，再点一次确认';
      }
      clearTimeout(this.#resetConfirmTimer);
      this.#resetConfirmTimer = setTimeout(() => {
        this.#clearResetConfirm();
      }, 4000);
      return;
    }

    this.#clearResetConfirm();
    this.resetCurrentProfile();
  }

  #clearResetConfirm() {
    this.#resetConfirming = false;
    clearTimeout(this.#resetConfirmTimer);
    if (this.btnResetSave) {
      this.btnResetSave.classList.remove('confirming');
      this.btnResetSave.textContent = '🔄 重置角色';
    }
  }

  #saveProfileForName(name, manual = false) {
    if (this.#privateProgress) return name === this.player.playerName && this.#privateProgress.save();
    if (this.mpClient.isProfileSaveBlocked(name)) return false;
    const payload = {
      ...this.player.serializeProgress(),
      name,
      updatedAt: Date.now()
    };
    const savedLocally = this.#writeLocalProfile(name, payload);
    if (this.mpClient.solo) return savedLocally;
    if (this.mpClient.isWeaponUpgradePending(name) || this.mpClient.isDoorActionPending?.(name) ||
        this.mpClient.isBlockInventoryActionPending?.()) return savedLocally;
    const cloudPayload = this.#prepareProfileSnapshot(payload);
    if (this.mpClient.connected) {
      this.mpClient.sendSaveProgress({ ...cloudPayload, manual });
    }
    return savedLocally;
  }

  commitOfflineLine(edits,key) {
    const p=this.player, name=p.playerName;
    if (!this.#profileHydrated || this.account || this.mpClient.hasSharedWorld ||
        this.mpClient.isProfileSaveBlocked(name) || p.inventory[key]<edits.length) return false;
    const change={[key]:p.inventory[key]-edits.length};
    const profile={...p.serializeProgress(),name,updatedAt:Date.now()};
    Object.assign(profile.inventory,change);
    if (this.mpClient.solo) {
      if (!this.#writeLocalProfile(name,profile,edits)) return false;
    } else {
      const storage=getProfileStorageKey(name), previous=localStorage.getItem(storage);
      if (!this.#writeLocalProfile(name,profile)) return false;
      try {
        if (!this.mpClient.saveLocalCastleWorld(edits)) throw Error('world save failed');
      } catch {
        if (previous===null) localStorage.removeItem(storage);
        else localStorage.setItem(storage,previous);
        return false;
      }
    }
    for(const {x,y,z,blockId} of edits) p.world.addBlock(x,y,z,blockId,false);
    p.applyInventoryChange(change);
    return true;
  }

  commitOfflineInventory(change, batch = null) {
    const name = this.player.playerName;
    if (!this.#profileHydrated || this.mpClient.isProfileSaveBlocked(name)) return false;
    const profile = { ...this.player.serializeProgress(), name, updatedAt: Date.now() };
    if (batch) Object.assign(profile, { hotbar: batch.hotbar, arrowCraftCount: batch.arrowCraftCount });
    Object.assign(profile.inventory, change);
    if (!this.#writeLocalProfile(name, profile)) return false;
    if (batch) this.player.hotbar = profile.hotbar;
    this.player.applyInventoryChange(change, profile.arrowCraftCount);
    if (batch) this.player.selectSlot(this.player.activeSlot);
    return true;
  }

  commitOfflineArmorInventory(change, armor, vitality, edits) {
    const name = this.player.playerName;
    if (!this.#profileHydrated || this.mpClient.isProfileSaveBlocked(name)) return false;
    const profile = { ...this.player.serializeProgress(), name, armor, ...vitality, updatedAt: Date.now() };
    Object.assign(profile.inventory, change);
    if (!this.#writeLocalProfile(name, profile, edits)) return false;
    if (vitality) Object.assign(this.player, vitality);
    this.player.applyArmorInventory(change, armor);
    return true;
  }

  stageOfflinePollution() {
    return this.stageOfflineWorldItem();
  }

  stageOfflineWorldItem() {
    const name = this.player.playerName;
    if (!this.#profileHydrated || this.mpClient.isProfileSaveBlocked(name)) return false;
    return this.#writeLocalProfile(name, { ...this.player.serializeProgress(), name, updatedAt: Date.now() });
  }

  commitOfflinePollution(transaction) {
    return this.#commitOfflineWorldItem(transaction, 'pollution', 'offlinePollutionReceipts',
      delta => this.player.changePollutionInventory(delta));
  }

  commitOfflineBed(transaction) {
    return this.#commitOfflineWorldItem(transaction, 'bed', 'offlineBedReceipts',
      delta => this.player.changeBedInventory(delta));
  }

  commitOfflineMonsterBlock(transaction) {
    return this.#commitOfflineWorldItem(transaction, 'monsterBlock', 'offlineMonsterBlockReceipts',
      delta => this.player.changeMonsterBlockInventory(delta));
  }

  #commitOfflineWorldItem(transaction, key, receiptKey, apply) {
    const name = this.player.playerName;
    if (!this.#profileHydrated || this.mpClient.isProfileSaveBlocked(name) ||
        normalizeProfileKey(name) !== transaction.owner) return null;
    const progress = this.player.serializeProgress();
    const receipts = progress[receiptKey] ?? [];
    if (receipts.includes(transaction.id)) return false;
    progress.inventory[key] = Math.max(0, (progress.inventory[key] ?? 0) + transaction.delta);
    progress[receiptKey] = [...receipts, transaction.id].slice(-64);
    if (!this.#writeLocalProfile(name, { ...progress, name, updatedAt: Date.now() })) return null;
    this.player[receiptKey] = progress[receiptKey];
    apply(transaction.delta);
    return true;
  }

  commitOfflineTntPickup(claim) {
    if (!this.#profileHydrated || this.mpClient.isProfileSaveBlocked(this.player.playerName)) return false;
    const name = this.player.playerName;
    if (claim?.owner !== normalizeProfileKey(name) || claim?.world !== getOfflineWorldScope() ||
        this.player.isDead) return false;

    const result = applyOfflineTntPickup(
      this.player.serializeProgress(),
      claim,
      this.player.maxHealth
    );
    if (!result) return false;
    if (!result.applied) return true;

    const payload = {
      ...result.progress,
      name,
      updatedAt: Date.now()
    };
    if (!this.#writeLocalProfile(name, payload)) return false;

    this.#stagingOfflineTntPickup = true;
    try {
      this.player.offlineTntReceipts = result.progress.offlineTntReceipts;
      this.player.addResource(result.receipt.type, 1);
    } finally {
      this.#stagingOfflineTntPickup = false;
    }
    return true;
  }

  saveNow(manual = true) {
    if (this.#privateProgress) return this.#privateProgress.save();
    if (this.mpClient.arcade?.active) return false;
    if (this.mpClient.salvageController?.actionPending) {
      this.hud?.showToast?.('正在确认工作台操作，请稍候', 1800);
      return;
    }
    if (this.mpClient.isProfileSaveBlocked(this.player.playerName)) {
      if (manual) this.hud?.showToast?.('这个角色已在另一处登录', 2200);
      return;
    }
    this.mpClient.flushPendingBlockEdits();
    if (!this.#profileHydrated) {
      if (manual) this.hud?.showToast?.('⌛ 正在读取当前角色存档，请稍后再保存', 2200);
      return;
    }
    const profileSavedLocally = this.#saveProfileForName(this.player.playerName, manual);
    const worldSavedLocally = this.mpClient.solo ? profileSavedLocally : this.#writeLocalWorld();
    this.#updateStatusText();

    if (this.account) return;
    if (manual) {
      const statusEl = document.getElementById('status');
      const savedLocally = profileSavedLocally && worldSavedLocally;
      if (statusEl && savedLocally) {
        statusEl.textContent = 'GAME SAVED';
        setTimeout(() => {
          if (statusEl.textContent === 'GAME SAVED') statusEl.textContent = '';
        }, 3000);
      }
      if (!savedLocally) {
        this.hud?.showToast?.('⚠️ 本地保存失败', 2200);
      } else if (!this.mpClient.connected) {
        this.hud?.showToast?.('💾 已保存到本设备（当前离线）', 2200);
      }
    }
  }

  loadNow() {
    if (this.#privateProgress && (!this.#privateProgress.ready || this.#privateProgress.busy)) return;
    if (this.mpClient.salvageController?.actionPending) {
      this.hud?.showToast?.('正在确认工作台操作，请稍候', 1800);
      return;
    }
    if (this.mpClient.isDoorActionPending?.()) {
      this.hud?.showToast?.('正在确认木门操作，请稍后再读取存档', 2200);
      return;
    }
    if (this.mpClient.isWeaponUpgradePending()) {
      this.hud?.showToast?.('正在确认武器升阶，请稍后再读取存档', 2200);
      return;
    }
    if (this.mpClient.connected) {
      if (!this.#profileHydrated) {
        this.hud?.showToast?.('⌛ 正在读取当前角色存档', 2200);
        return;
      }
      this.mpClient.requestSync(this.player.playerName);
      return;
    }

    const restoredWorld = this.#restoreLocalWorld();
    const name = this.player.playerName;
    const localProfile = this.#readTabProfile(name) ?? this.#readLocalProfile(name);
    if (localProfile) {
      this.player.restoreProgress(localProfile, { restorePosition: true });
      this.#lastSavedAt = localProfile.updatedAt || Date.now();
    }
    this.#profileHydrated = true;
    this.ensureSafePosition();
    this.onOfflineTntProfileHydrated?.();
    this.#updateStatusText();

    if (restoredWorld || localProfile) {
      this.hud?.showToast?.('📂 已从本设备读取存档', 2200);
    } else {
      this.hud?.showToast?.('ℹ️ 暂无可用存档', 1800);
    }
  }

  resetCurrentProfile() {
    if (this.#privateProgress) return;
    if (this.mpClient.salvageController?.actionPending) {
      this.hud?.showToast?.('正在确认工作台操作，请稍候', 1800);
      return;
    }
    const name = this.player.playerName;
    if (this.mpClient.isProfileSaveBlocked(name)) return;
    if (this.mpClient.isDoorActionPending?.(name)) {
      this.hud?.showToast?.('正在确认木门操作，请稍后再重置存档', 2200);
      return;
    }
    if (this.mpClient.isWeaponUpgradePending(name)) {
      this.hud?.showToast?.('正在确认武器升阶，请稍后再重置存档', 2200);
      return;
    }
    clearTimeout(this.#retryTimer);
    this.#retryTimer = null;
    this.#localSaveFailed = false;
    this.player.resetProgress();
    this.hasRestoredPosition = false;
    this.#lastSavedAt = null;
    this.#clearTabProfile(name);
    try {
      if (!this.account) {
        localStorage.removeItem(getProfileStorageKey(name));
        const legacy = readStoredProfile(LEGACY_PROFILE_KEY);
        if (belongsToProfile(legacy?.name, name)) localStorage.removeItem(LEGACY_PROFILE_KEY);
      }
      if (!this.mpClient.connected && !this.account) {
        this.mpClient.detachBlockEdits();
        localStorage.removeItem(getWorldStorageKey());
        localStorage.removeItem('minecraft_data');
        this.mpClient.resetOfflineCastle();
        this.world.generate(true);
      }
    } catch {
      // ignore
    }

    if (this.mpClient.connected) {
      this.mpClient.sendResetProfile(name);
    } else {
      this.hud?.showToast?.('🔄 已重置本地角色与新世界', 2200);
    }
    this.#updateStatusText();
  }

  #flushOnLeave() {
    if (this.#privateProgress) return this.#privateProgress.save({ leave: true });
    if (this.mpClient.arcade?.active) return;
    this.mpClient.flushPendingBlockEdits();
    if (!this.#profileHydrated || this.mpClient.isProfileSaveBlocked(this.player.playerName)) return;
    const payload = {
      ...this.player.serializeProgress(),
      name: this.player.playerName,
      updatedAt: Date.now()
    };
    this.#writeLocalProfile(this.player.playerName, payload);
    if (this.mpClient.solo) return;
    this.#writeLocalWorld();

    if (this.mpClient.isWeaponUpgradePending() || this.mpClient.isDoorActionPending?.() ||
        this.mpClient.bowCombat?.actionPending || this.mpClient.salvageController?.actionPending ||
        this.mpClient.armorController?.actionPending) return;
    const cloudPayload = this.#prepareProfileSnapshot(payload);
    if (this.mpClient.connected) {
      this.mpClient.sendSaveProgress({ ...cloudPayload, manual: false });
    }

    if (cloudPayload.saveSession && typeof navigator.sendBeacon === 'function') {
      try {
        const room = this.mpClient.gameplayRoomKey || 'default';
        const blob = new Blob([JSON.stringify({ room, ...cloudPayload, ticket:this.account?.ticket, csrf:this.account?.csrf })], {
          type: 'text/plain'
        });
        navigator.sendBeacon('/api/save-profile', blob);
      } catch {
        // 忽略后台上报异常
      }
    }
  }

  ensureSafePosition() {
    const x = Math.floor(this.player.position.x + 0.5);
    const z = Math.floor(this.player.position.z + 0.5);
    const feetY = Math.floor(this.player.position.y - this.player.height + 0.5);
    const headY = Math.floor(this.player.position.y - 0.1 + 0.5);

    const feetBlock = this.world.getBlock(x, feetY, z);
    const headBlock = this.world.getBlock(x, headY, z);
    const stuck =
      (feetBlock && isSolidBlockId(feetBlock.id)) ||
      (headBlock && isSolidBlockId(headBlock.id));

    if (!stuck) return;

    for (let y = Math.max(MIN_BUILD_Y, feetY); y <= this.world.chunkSize.height - 3; y++) {
      const b0 = this.world.getBlock(x, y, z);
      const b1 = this.world.getBlock(x, y + 1, z);
      const below = this.world.getBlock(x, y - 1, z);
      if (
        b0 &&
        b0.id === blocks.empty.id &&
        b1 &&
        b1.id === blocks.empty.id &&
        below &&
        isSolidBlockId(below.id)
      ) {
        this.player.position.y = y + this.player.height + 0.05;
        this.player.velocity.y = 0;
        return;
      }
    }
  }

  #updateStatusText() {
    if (this.#privateProgress) return;
    const warning = document.getElementById('save-warning');
    if (warning) warning.hidden = !this.#localSaveFailed;
    if (!this.statusEl) return;
    if (this.#localSaveFailed) {
      this.statusEl.textContent = '⚠️ 保存失败，正在重试' + (this.#lastSavedAt ? ' · 上次成功 ' + formatTimeLabel(this.#lastSavedAt) : '');
      return;
    }
    const name = this.player.displayName ?? this.player.playerName;
    if (this.mpClient.connected) {
      if (this.#lastCloudSavedAt) {
        this.statusEl.textContent = `☁️ 云端最近保存 (${name} · ${formatTimeLabel(this.#lastCloudSavedAt)})`;
      } else if (this.#lastSavedAt) {
        this.statusEl.textContent = `💾 本地最近保存 (${name} · ${formatTimeLabel(this.#lastSavedAt)})`;
      } else {
        this.statusEl.textContent = `☁️ 云端同步就绪 (${name} · 自动保存中)`;
      }
    } else if (this.#lastSavedAt) {
      this.statusEl.textContent = `📱 本地自动存档已启用 (${name} · ${formatTimeLabel(this.#lastSavedAt)})`;
    } else {
      this.statusEl.textContent = `📱 自动存档已启用 (${name} · 等待首次保存)`;
    }
  }
}
