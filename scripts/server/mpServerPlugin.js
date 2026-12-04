import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { ANIMAL_RULES } from '../animalDefinitions.js';
import { MOB_TYPES } from '../mobs/mobRegistry.js';
import { buildCastleLayout, isCastleSite } from '../castleBuilder.js';
import { BLOCK_EDIT_BATCH_SIZE, blockEditKey, isBlockBatchId, isBlockEdit } from '../multiplayer/blockEdits.js';
import { WeatherSchedule, pickLightningSpot } from '../weatherSchedule.js';
import {
  claimWildlifeDrop,
  createWildlifeState,
  killWildlifeAnimal,
  moveWildlife,
  pruneWildlifeDrops,
  refillWildlife,
  spawnWildlifeNow
} from '../wildlifeState.js';
import {
  addCastleRewards,
  claimCastleKey,
  createCastleState,
  markCastleGenerated,
  markCastleGuardsSpawned,
  markCastleKingDead,
  reconcileCastleInventory,
  recoverCastleKey,
  releaseCastleKey,
  tryOpenCastleChest
} from '../castleState.js';

const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const PLAYER_HEIGHT = 1.75;
const WEATHER_TICK_MS = 100;
const WEATHER_MAX_STEP_MS = 250;
const WEATHER_PLAYER_TIMEOUT_MS = 2000;
const BLOCK_SAVE_DELAY_MS = 350;
const FALLBACK_COLORS = [0x10b981, 0xf59e0b, 0x8b5cf6, 0x06b6d4];
const INVENTORY_KEYS = [
  'coal',
  'iron',
  'dirt',
  'tree',
  'stone',
  'sand',
  'ladder',
  'torch',
  'door',
  'tnt',
  'castleKey'
];

function pickColorForName(name, fallbackIndex = 0) {
  const upper = String(name ?? '').trim().toUpperCase();
  if (upper === 'HB') return 0x2563eb;
  if (upper === 'HYF') return 0xe11d48;
  return FALLBACK_COLORS[fallbackIndex % FALLBACK_COLORS.length];
}

function normalizeProfileKey(name) {
  return String(name ?? '').trim().toUpperCase().slice(0, 16) || 'PLAYER';
}

function sanitizeRoomKey(roomKey) {
  return String(roomKey || 'default').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 48) || 'default';
}

function roomSavePath(saveDir, roomKey) {
  return path.join(saveDir, `room_${sanitizeRoomKey(roomKey)}.json`);
}

function saveSessionTokenHash(token) {
  if (typeof token !== 'string' || !token || token.length > 64) return null;
  return crypto.createHash('sha256').update(token).digest('hex');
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

  const rawHp = Number(raw?.health);
  const health = Number.isFinite(rawHp) && rawHp > 0 ? Math.min(100, Math.round(rawHp)) : 100;
  const rawSlot = Number(raw?.activeSlot);
  const activeSlot = Number.isInteger(rawSlot) && rawSlot >= 0 && rawSlot <= 9 ? rawSlot : 0;

  let position = null;
  if (raw?.position && typeof raw.position === 'object') {
    const px = Number(raw.position.x);
    const py = Number(raw.position.y);
    const pz = Number(raw.position.z);
    if (
      Number.isFinite(px) &&
      Number.isFinite(py) &&
      Number.isFinite(pz) &&
      py >= 0 &&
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

  return {
    name: cleanName,
    inventory,
    castleRewardId: typeof raw?.castleRewardId === 'string' && raw.castleRewardId.length <= 64 ? raw.castleRewardId : null,
    offlineCastleRewardId: typeof raw?.offlineCastleRewardId === 'string' &&
      raw.offlineCastleRewardId.length <= 64 ? raw.offlineCastleRewardId : null,
    isWeaponAwakened: Boolean(raw?.isWeaponAwakened),
    health,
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

function loadRoomFromDisk(saveDir, roomKey) {
  const filePath = roomSavePath(saveDir, roomKey);
  const blockChanges = new Map();
  const blockEditSequences = new Map();
  const profileSaveSessions = new Map();
  const profiles = new Map();
  let dayNight = { timeOfDay: 0.0, dayCount: 1 };
  let sharedScore = { kills: 0, score: 0 };
  let wildlife = createWildlifeState();
  let castle = createCastleState();
  let savedAt = null;

  try {
    if (!fs.existsSync(filePath)) {
      return { blockChanges, blockEditSequences, profileSaveSessions, profiles, dayNight, sharedScore, wildlife, castle, savedAt };
    }
    const raw = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    wildlife = createWildlifeState(raw?.wildlife);
    castle = createCastleState(raw?.castle);
    for (const [writerId, sequence] of Object.entries(raw?.blockEditSequences ?? {})) {
      if (isBlockBatchId({ writerId, sequence })) blockEditSequences.set(writerId, sequence);
    }
    for (const [profileKey, session] of Object.entries(raw?.profileSaveSessions ?? {})) {
      if (profileKey !== normalizeProfileKey(profileKey) || typeof session?.tokenHash !== 'string' ||
          !/^[0-9a-f]{64}$/.test(session.tokenHash) ||
          !Number.isSafeInteger(session.savedSequence) || session.savedSequence < 0) continue;
      profileSaveSessions.set(profileKey, { profileKey, tokenHash: session.tokenHash, savedSequence: session.savedSequence });
    }
    if (Array.isArray(raw?.blocks)) {
      for (const item of raw.blocks) {
        let bx, by, bz, blockId;
        if (Array.isArray(item) && item.length >= 4) {
          [bx, by, bz, blockId] = item;
        } else if (item && typeof item === 'object') {
          bx = item.x;
          by = item.y;
          bz = item.z;
          blockId = item.blockId;
        }
        bx = Math.round(Number(bx));
        by = Math.round(Number(by));
        bz = Math.round(Number(bz));
        blockId = Number(blockId);
        if (
          Number.isFinite(bx) &&
          Number.isFinite(by) &&
          Number.isFinite(bz) &&
          Number.isFinite(blockId)
        ) {
          blockChanges.set(`${bx},${by},${bz}`, { x: bx, y: by, z: bz, blockId });
        }
      }
    }

    if (raw?.profiles && typeof raw.profiles === 'object') {
      for (const [k, v] of Object.entries(raw.profiles)) {
        const key = normalizeProfileKey(k);
        profiles.set(key, sanitizeProfileData(v, k));
      }
    }

    if (raw?.dayNight && typeof raw.dayNight === 'object') {
      const tod = Number(raw.dayNight.timeOfDay);
      const dc = Number(raw.dayNight.dayCount);
      if (Number.isFinite(tod) && Number.isFinite(dc)) {
        dayNight = { timeOfDay: tod, dayCount: Math.max(1, Math.floor(dc)) };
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

    if (Number.isFinite(Number(raw?.savedAt))) {
      savedAt = Number(raw.savedAt);
    }
  } catch (err) {
    console.warn(`[MP-SAVE] 读取房间存档失败 (${filePath}):`, err.message);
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
  return { blockChanges, blockEditSequences, profileSaveSessions, profiles, dayNight, sharedScore, wildlife, castle, savedAt };
}

function persistRoomNow(saveDir, room) {
  if (!room) return null;
  if (room.saveTimer) {
    clearTimeout(room.saveTimer);
    room.saveTimer = null;
  }

  let tmpPath = null;
  try {
    fs.mkdirSync(saveDir, { recursive: true });
    const filePath = roomSavePath(saveDir, room.key);
    tmpPath = `${filePath}.tmp.${process.pid}.${Date.now()}`;
    const savedAt = Date.now();
    const payload = {
      version: 1,
      savedAt,
      dayNight: room.dayNight,
      sharedScore: room.sharedScore,
      wildlife: room.wildlife,
      castle: room.castle,
      blocks: Array.from(room.blockChanges.values()).map((b) => [b.x, b.y, b.z, b.blockId]),
      blockEditSequences: Object.fromEntries(room.blockEditSequences),
      profileSaveSessions: Object.fromEntries(room.profileSaveSessions),
      profiles: Object.fromEntries(room.profiles.entries())
    };
    fs.writeFileSync(tmpPath, JSON.stringify(payload), 'utf8');
    fs.renameSync(tmpPath, filePath);
    room.savedAt = savedAt;
    room.dirty = false;
    return savedAt;
  } catch (err) {
    room.dirty = true;
    if (tmpPath) {
      try {
        fs.rmSync(tmpPath, { force: true });
      } catch {
        // A failed write may also prevent cleaning up its temporary file.
      }
    }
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

function acknowledgeBlockBatch(room, socket, { writerId, sequence, edits }) {
  const corrected = [];
  for (const edit of edits) {
    const accepted = room.blockChanges.get(blockEditKey(edit));
    if (accepted && accepted.blockId !== edit.blockId) corrected.push(accepted);
  }
  sendJson(socket, { type: 'block_changes_ack', writerId, sequence, edits: corrected });
}

function weatherSnapshot(weather) {
  return weather ? { ...weather.schedule.snapshot(), running: weather.running } : null;
}

/**
 * 挂载零依赖 WebSocket 多人联机与云端持久化存档服务于给定的 HTTP Server
 * @param {import('node:http').Server} httpServer
 * @param {{ saveDir?: string }} [options]
 */
export function attachMultiplayerWebSocket(httpServer, options = {}) {
  if (!httpServer) return null;

  const saveDir =
    options.saveDir || process.env.MC_SAVE_DIR || path.resolve(process.cwd(), 'saves');
  const rooms = new Map();
  let nextPlayerSeq = 1;

  const ownsProfile = (room, player, profileKey) => player.joined &&
    room.players.get(player.id) === player &&
    player.saveSession?.profileKey === profileKey &&
    room.profileSaveSessions.get(profileKey) === player.saveSession;

  const acceptsSaveSequence = (session, sequence) => sequence === undefined ||
    (Number.isSafeInteger(sequence) && sequence > session.savedSequence);

  const ownsProfileWrite = (room, player, profileKey, payload) => ownsProfile(room, player, profileKey) &&
    (!player.usesSaveSessions || (payload.saveSession === player.saveSessionToken &&
      Number.isSafeInteger(payload.saveSequence)));

  const applyProfileSave = (room, profileKey, session, payload, fallbackName) => {
    if (!acceptsSaveSequence(session, payload.saveSequence)) return null;
    const progress = sanitizeProfileData({ ...payload, name: fallbackName }, fallbackName);
    const sanitized = reconcileSavedCastleInventory(room, profileKey, progress, payload);
    room.profiles.set(profileKey, sanitized);
    if (payload.saveSequence !== undefined) session.savedSequence = payload.saveSequence;
    return sanitized;
  };

  const scheduleRoomSave = (room, delayMs = 2500) => {
    if (!room) return;
    room.dirty = true;
    if (room.saveTimer) {
      clearTimeout(room.saveTimer);
    }
    room.saveTimer = setTimeout(() => {
      saveRoom(room);
    }, delayMs);
    if (typeof room.saveTimer.unref === 'function') {
      room.saveTimer.unref();
    }
  };

  const saveRoom = (room) => {
    const savedAt = persistRoomNow(saveDir, room);
    if (savedAt === null) {
      scheduleRoomSave(room, 10000);
    } else {
      clearTimeout(room.blockSaveTimer);
      room.blockSaveTimer = null;
      for (const { socket, batch } of room.blockAcks.splice(0)) {
        acknowledgeBlockBatch(room, socket, batch);
      }
      if (room.players.size === 0 && room.key !== 'default') rooms.delete(room.key);
    }
    return savedAt;
  };

  const flushAll = () => {
    for (const room of rooms.values()) {
      if (room.dirty || room.saveTimer) {
        saveRoom(room);
      }
    }
  };

  const formatRoomSummary = (room) => {
    const list = Array.from(room.players.values()).map(
      (p) =>
        `${p.name || p.id}(${p.ip || '?'})@${p.x.toFixed(1)},${p.y.toFixed(1)},${p.z.toFixed(1)}`
    );
    return `[MP-ROOM:${room.key}] host=${room.hostId || '-'} count=${room.players.size} players=[${list.join(' | ')}]`;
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

  let lastWeatherTick = performance.now();
  const weatherInterval = setInterval(() => {
    const now = performance.now();
    const elapsed = now - lastWeatherTick;
    lastWeatherTick = now;

    for (const room of rooms.values()) {
      const weather = room.weather;
      if (!weather) continue;

      const active = Array.from(room.players.values()).filter((player) =>
        player.joined && player.weatherActive && !player.isDead &&
        now - player.weatherUpdatedAt <= WEATHER_PLAYER_TIMEOUT_MS
      );
      const wasRunning = weather.running;
      weather.running = active.length > 0;
      let changed = wasRunning !== weather.running;
      let impact = null;

      if (wasRunning && weather.running) {
        const result = weather.schedule.advance(Math.min(elapsed, WEATHER_MAX_STEP_MS), () => {
          const target = active[weather.nextTarget % active.length];
          weather.nextTarget += 1;
          return pickLightningSpot(target);
        });
        changed = result.changed || elapsed > WEATHER_MAX_STEP_MS;
        impact = result.impact;
      }

      if (!changed && !impact) continue;
      const update = { type: 'weather_sync', weather: weatherSnapshot(weather) };
      for (const player of room.players.values()) {
        if (!player.joined) continue;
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
    clearInterval(logInterval);
    clearInterval(weatherInterval);
    process.removeListener('SIGTERM', onSigTerm);
    process.removeListener('SIGINT', onSigInt);
    flushAll();
  });

  const getRoom = (roomKey, { existingOnly = false } = {}) => {
    const cleanKey = sanitizeRoomKey(roomKey);
    let room = rooms.get(cleanKey);
    if (!room) {
      if (existingOnly && !fs.existsSync(roomSavePath(saveDir, cleanKey))) return null;
      const loaded = loadRoomFromDisk(saveDir, cleanKey);
      room = {
        key: cleanKey,
        players: new Map(),
        blockChanges: loaded.blockChanges,
        blockEditSequences: loaded.blockEditSequences,
        blockSaveTimer: null,
        blockAcks: [],
        profileSaveSessions: loaded.profileSaveSessions,
        profiles: loaded.profiles,
        dayNight: loaded.dayNight,
        weather: null,
        sharedScore: loaded.sharedScore,
        wildlife: loaded.wildlife,
        castle: loaded.castle,
        savedAt: loaded.savedAt,
        dirty: false,
        saveTimer: null,
        hostId: null
      };
      rooms.set(cleanKey, room);
    }
    return room;
  };

  const serializePlayer = (p) => ({
    id: p.id,
    name: p.name,
    color: p.color,
    x: p.x,
    y: p.y,
    z: p.z,
    yaw: p.yaw,
    pitch: p.pitch,
    slot: p.slot,
    hp: p.hp,
    maxHp: p.maxHp,
    isDead: p.isDead,
    swingSeq: p.swingSeq,
    weaponAwakened: Boolean(p.weaponAwakened)
  });

  const createRoomHandlers = (room) => {
    const broadcast = (payload, excludeId = null) => {
      for (const [pid, client] of room.players.entries()) {
        if (pid !== excludeId) {
          sendJson(client.socket, payload);
        }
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

    const commitCastle = (castle, profileKey, profile, placedBlocks) => {
      const previousCastle = room.castle;
      const previousProfile = room.profiles.get(profileKey);
      const previousBlocks = room.blockChanges;
      room.castle = castle;
      if (profile === null) room.profiles.delete(profileKey);
      else if (profile) room.profiles.set(profileKey, profile);
      if (placedBlocks) {
        room.blockChanges = new Map(previousBlocks);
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

    const removePlayer = (id) => {
      const player = room.players.get(id);
      if (!player) return;
      room.players.delete(id);
      if (player.joined && !Array.from(room.players.values()).some((member) => member.joined)) {
        room.weather = null;
      }
      broadcast({ type: 'player_leave', id, name: player.name });

      if (room.hostId === id) {
        const next = room.players.keys().next();
        room.hostId = next.done ? null : next.value;
        if (room.hostId) {
          broadcast({ type: 'host_change', hostId: room.hostId, wildlife: room.wildlife, castle: room.castle });
        }
      }

      console.log(`[MP-LEAVE] ${player.name}(${player.ip || '?'}) -> ${formatRoomSummary(room)}`);

      if (room.players.size === 0) {
        if (room.dirty || room.saveTimer) {
          saveRoom(room);
        } else if (room.key !== 'default') {
          rooms.delete(room.key);
        }
      }
    };

    const disconnectPlayer = (player, message) => {
      removePlayer(player.id);
      if (message) sendJson(player.socket, message);
      player.socket.end();
      setTimeout(() => player.socket.destroy(), 300).unref();
    };

    const claimProfile = (player, name, resumeToken) => {
      const profileKey = normalizeProfileKey(name);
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

      if (session !== previous || releasesOldProfile) {
        if (releasesOldProfile) sessions.delete(oldSession.profileKey);
        sessions.set(profileKey, session);
        if (saveRoom(room) === null) {
          if (previous) sessions.set(profileKey, previous);
          else sessions.delete(profileKey);
          if (releasesOldProfile) sessions.set(oldSession.profileKey, oldSession);
          disconnectPlayer(player);
          return null;
        }
      }

      player.name = name;
      player.color = pickColorForName(name, player.seq);
      player.weaponAwakened = Boolean(room.profiles.get(profileKey)?.isWeaponAwakened);
      player.saveSession = session;
      player.saveSessionToken = token;
      for (const other of [...room.players.values()]) {
        if (other !== player && other.joined && normalizeProfileKey(other.name) === profileKey) {
          disconnectPlayer(other, { type: 'kicked_duplicate', name: other.name });
        }
      }
      return { session, token, resumed };
    };

    const handleMessage = (player, msg) => {
      if (!msg || typeof msg.type !== 'string' || room.players.get(player.id) !== player) return;

      switch (msg.type) {
        case 'join': {
          const cleanName =
            String(msg.name || `玩家${player.seq}`).trim().slice(0, 16) || `玩家${player.seq}`;
          if (player.joined) break;
          player.usesSaveSessions = msg.profileSaveSessions === true;
          player.retrySafeSaveSessions = player.usesSaveSessions && msg.retrySafeSaveSessions === true;
          const claim = claimProfile(player, cleanName, msg.saveSession);
          if (!claim) break;
          player.atomicCastleGeneration = msg.atomicCastleGeneration === true;
          if (Number.isFinite(msg.x)) player.x = msg.x;
          if (Number.isFinite(msg.y)) player.y = msg.y;
          if (Number.isFinite(msg.z)) player.z = msg.z;
          if (Number.isFinite(msg.yaw)) player.yaw = msg.yaw;
          if (Number.isFinite(msg.pitch)) player.pitch = msg.pitch;
          player.joined = true;
          room.weather ??= { schedule: new WeatherSchedule(), running: false, nextTarget: 0 };

          const savedProfile = room.profiles.get(claim.session.profileKey) || null;

          if (pruneWildlifeDrops(room.wildlife)) publishWildlife();

          sendJson(player.socket, {
            type: 'init',
            selfId: player.id,
            hostId: room.hostId,
            profileName: cleanName,
            saveSession: claim.token,
            saveSessionSequence: claim.session.savedSequence,
            saveSessionResumed: claim.resumed,
            players: Array.from(room.players.values())
              .filter((p) => p.id !== player.id && p.joined)
              .map(serializePlayer),
            blocks: Array.from(room.blockChanges.values()),
            dayNight: room.dayNight,
            weather: weatherSnapshot(room.weather),
            sharedScore: room.sharedScore,
            wildlife: room.wildlife,
            castle: room.castle,
            atomicCastleGeneration: true,
            worldPersisted: true,
            worldSavedAt: room.savedAt || null,
            savedProfile
          });

          broadcast({ type: 'player_join', player: serializePlayer(player) }, player.id);
          console.log(`[MP-JOIN] ${player.name}(${player.ip || '?'}) -> ${formatRoomSummary(room)}`);
          break;
        }

        case 'player_update': {
          if (!player.joined) break;
          if (Number.isFinite(msg.x)) player.x = msg.x;
          if (Number.isFinite(msg.y)) player.y = msg.y;
          if (Number.isFinite(msg.z)) player.z = msg.z;
          if (Number.isFinite(msg.yaw)) player.yaw = msg.yaw;
          if (Number.isFinite(msg.pitch)) player.pitch = msg.pitch;
          if (Number.isFinite(msg.slot)) player.slot = msg.slot;
          if (Number.isFinite(msg.hp)) player.hp = msg.hp;
          if (Number.isFinite(msg.maxHp)) player.maxHp = msg.maxHp;
          if (typeof msg.isDead === 'boolean') player.isDead = msg.isDead;
          if (typeof msg.isActive === 'boolean') player.isActive = msg.isActive;
          player.weatherActive = player.isActive && msg.weatherActive !== false &&
            Math.abs(player.x) <= Number.MAX_SAFE_INTEGER - 3 &&
            Math.abs(player.z) <= Number.MAX_SAFE_INTEGER - 3;
          player.weatherUpdatedAt = performance.now();
          if (Number.isFinite(msg.swingSeq)) player.swingSeq = msg.swingSeq;
          if (typeof msg.weaponAwakened === 'boolean') player.weaponAwakened = msg.weaponAwakened;

          broadcast({ type: 'player_state', player: serializePlayer(player) }, player.id);
          break;
        }

        case 'weapon_awakened': {
          const profileKey = normalizeProfileKey(msg.name || player.name);
          if (!ownsProfile(room, player, profileKey)) break;
          player.weaponAwakened = true;
          const prev = room.profiles.get(profileKey);
          const next = sanitizeProfileData(
            {
              ...(prev || {}),
              name: msg.name || player.name,
              isWeaponAwakened: true,
              updatedAt: Date.now()
            },
            msg.name || player.name
          );
          room.profiles.set(profileKey, next);
          scheduleRoomSave(room, 600);
          broadcast({ type: 'weapon_awakened', name: msg.name || player.name }, player.id);
          break;
        }

        case 'save_progress': {
          const targetName = String(msg.name || player.name || '').trim().slice(0, 16) || player.name;
          const profileKey = normalizeProfileKey(targetName);
          if (!ownsProfileWrite(room, player, profileKey, msg)) break;
          const sanitized = applyProfileSave(room, profileKey, player.saveSession, msg, targetName);
          if (!sanitized) break;
          if (sanitized.isWeaponAwakened) {
            player.weaponAwakened = true;
          }
          if (msg.manual) {
            const savedAt = saveRoom(room);
            sendJson(player.socket, {
              type: 'save_ack',
              manual: true,
              ok: savedAt !== null,
              savedAt,
              profileName: targetName,
              blockCount: room.blockChanges.size
            });
          } else {
            scheduleRoomSave(room, 2500);
          }
          break;
        }

        case 'request_profile': {
          if (!player.joined) break;
          const cleanName = String(msg.name || player.name || '').trim().slice(0, 16) || player.name;
          const claim = claimProfile(player, cleanName);
          if (!claim) break;
          const profile = room.profiles.get(claim.session.profileKey) || null;
          sendJson(player.socket, {
            type: 'profile_data',
            name: cleanName,
            profile,
            saveSession: claim.token,
            saveSessionSequence: claim.session.savedSequence,
            worldSavedAt: room.savedAt || null
          });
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
            blocks: Array.from(room.blockChanges.values()),
            savedProfile,
            dayNight: room.dayNight,
            weather: weatherSnapshot(room.weather),
            sharedScore: room.sharedScore,
            wildlife: room.wildlife,
            castle: room.castle,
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
          if (!keyReleased) room.profiles.delete(profileKey);
          player.weaponAwakened = false;
          const savedAt = keyReleased
            ? (commitCastle(castle, profileKey, null) ? room.savedAt : null)
            : saveRoom(room);
          sendJson(player.socket, {
            type: 'profile_reset_ack',
            name: cleanName,
            ok: savedAt !== null,
            savedAt
          });
          break;
        }

        case 'block_change': {
          if (!player.joined || room.players.get(player.id) !== player) break;
          const bx = Math.round(msg.x);
          const by = Math.round(msg.y);
          const bz = Math.round(msg.z);
          const blockId = Number(msg.blockId);
          if (!Number.isFinite(bx) || !Number.isFinite(by) || !Number.isFinite(bz) || !Number.isFinite(blockId)) {
            return;
          }
          const entry = { x: bx, y: by, z: bz, blockId };
          room.blockChanges.set(`${bx},${by},${bz}`, entry);
          scheduleRoomSave(room, 2500);
          broadcast({ type: 'block_change', ...entry, fromId: player.id });
          break;
        }

        case 'block_changes': {
          if (!player.joined || room.players.get(player.id) !== player || !isBlockBatchId(msg) ||
              !Array.isArray(msg.edits) || msg.edits.length === 0 || msg.edits.length > BLOCK_EDIT_BATCH_SIZE ||
              !msg.edits.every(isBlockEdit)) break;

          const { writerId, sequence } = msg;
          const edits = msg.edits.map(({ x, y, z, blockId }) => ({ x, y, z, blockId }));
          const batch = { writerId, sequence, edits };
          const lastSequence = room.blockEditSequences.get(writerId) ?? 0;
          if (sequence > lastSequence) {
            room.blockEditSequences.set(writerId, sequence);
            room.dirty = true;
            for (const edit of edits) {
              room.blockChanges.set(blockEditKey(edit), edit);
              broadcast({ type: 'block_change', ...edit, fromId: player.id }, player.id);
            }
          } else if (room.blockAcks.length === 0) {
            acknowledgeBlockBatch(room, player.socket, batch);
            break;
          }
          room.blockAcks.push({ socket: player.socket, batch });
          if (!room.blockSaveTimer) {
            room.blockSaveTimer = setTimeout(() => {
              room.blockSaveTimer = null;
              saveRoom(room);
            }, BLOCK_SAVE_DELAY_MS);
            room.blockSaveTimer.unref();
          }
          break;
        }

        case 'time_sync': {
          const prevDay = room.dayNight.dayCount;
          if (Number.isFinite(msg.timeOfDay)) room.dayNight.timeOfDay = msg.timeOfDay;
          if (Number.isFinite(msg.dayCount)) room.dayNight.dayCount = msg.dayCount;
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
              fromName: player.name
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
          if (!player.joined || room.players.get(player.id) !== player || typeof msg.id !== 'string') break;
          const drop = player.isActive && claimWildlifeDrop(room.wildlife, msg.id, player);
          if (!drop) {
            sendJson(player.socket, { type: 'wildlife_pickup_rejected', id: msg.id });
            break;
          }

          player.hp = Math.min(player.maxHp, player.hp + ANIMAL_RULES[drop.typeKey].heal);
          publishWildlife();
          sendJson(player.socket, { type: 'wildlife_heal', id: drop.id, typeKey: drop.typeKey });
          break;
        }

        case 'castle_generated': {
          if (!player.joined || player.id !== room.hostId || room.castle.generated || !isCastleSite(msg.castle)) break;
          const { x, z, baseY } = msg.castle;
          const layout = buildCastleLayout({ x, z, baseY });
          const edits = layout.blocks.map(({ id, ...edit }) => ({ ...edit, blockId: id }));
          if (edits.some((edit) => {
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
          if (markCastleGuardsSpawned(room.castle)) publishCastle();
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
          if (player.id === room.hostId && Array.isArray(msg.mobs)) {
            broadcast({ type: 'mobs_sync', mobs: msg.mobs }, player.id);
          }
          break;
        }

        case 'mob_damage': {
          if (room.hostId && room.players.has(room.hostId)) {
            sendJson(room.players.get(room.hostId).socket, {
              type: 'mob_damage',
              ...msg,
              attackerId: player.id,
              attackerName: player.name
            });
          }
          break;
        }

        case 'mob_killed': {
          if (player.id === room.hostId) {
            if (Number.isFinite(msg.kills)) room.sharedScore.kills = msg.kills;
            if (Number.isFinite(msg.score)) room.sharedScore.score = msg.score;
            scheduleRoomSave(room, 3000);
            broadcast({
              type: 'mob_killed',
              mobName: msg.mobName,
              scoreValue: msg.scoreValue,
              healOnKill: msg.healOnKill,
              kills: room.sharedScore.kills,
              score: room.sharedScore.score,
              attackerName: msg.attackerName
            });
          }
          break;
        }

        case 'request_spawn_mob': {
          const host = room.players.get(room.hostId);
          if (!player.joined || !host?.joined || msg.typeKey === 'castleKing' ||
              !Object.hasOwn(MOB_TYPES, msg.typeKey)) break;
          // 旧客户端没有发送落点高度，沿用请求者最近同步的楼层。
          const y = msg.y === undefined ? Math.floor(player.y - PLAYER_HEIGHT) + 0.5 : msg.y;
          if (![msg.x, y, msg.z].every(Number.isFinite)) break;
          sendJson(host.socket, {
            type: 'request_spawn_mob',
            typeKey: msg.typeKey,
            x: msg.x,
            y,
            z: msg.z,
            fromName: player.name
          });
          break;
        }

        case 'projectile_spawn': {
          if (player.id === room.hostId) {
            broadcast({ type: 'projectile_spawn', ...msg }, player.id);
          }
          break;
        }

        case 'player_damaged_by_mob': {
          if (player.id === room.hostId && msg.targetId && room.players.has(msg.targetId)) {
            sendJson(room.players.get(msg.targetId).socket, {
              type: 'player_damaged_by_mob',
              damage: msg.damage,
              knockX: msg.knockX,
              knockZ: msg.knockZ,
              knockbackForce: msg.knockbackForce,
              sourceName: msg.sourceName
            });
          }
          break;
        }
      }
    };

    return { removePlayer, handleMessage };
  };

  httpServer.on('upgrade', (req, socket, head) => {
    if (!req.url || !req.url.startsWith('/mp-ws')) return;

    let roomKey = 'default';
    try {
      roomKey = new URL(req.url, 'http://localhost').searchParams.get('room') || 'default';
    } catch {
      roomKey = 'default';
    }

    const key = req.headers['sec-websocket-key'];
    if (!key) {
      socket.destroy();
      return;
    }

    const accept = crypto.createHash('sha1').update(key + WS_GUID).digest('base64');
    socket.write(
      'HTTP/1.1 101 Switching Protocols\r\n' +
        'Upgrade: websocket\r\n' +
        'Connection: Upgrade\r\n' +
        `Sec-WebSocket-Accept: ${accept}\r\n\r\n`
    );
    socket.setNoDelay(true);

    const room = getRoom(roomKey);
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
      hp: 100,
      maxHp: 100,
      isDead: false,
      isActive: false,
      weatherActive: false,
      weatherUpdatedAt: 0,
      swingSeq: 0
    };
    room.players.set(id, player);
    if (!room.hostId) room.hostId = id;

    let rxBuffer = head && head.length > 0 ? Buffer.from(head) : Buffer.alloc(0);
    let fragmentChunks = [];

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
          if (fin) {
            const full = Buffer.concat(fragmentChunks);
            fragmentChunks = [];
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

    socket.on('close', () => removePlayer(id));
    socket.on('error', () => removePlayer(id));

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
    if (pathname !== '/api/save-profile') return false;

    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type'
      });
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
        const profileKey = normalizeProfileKey(parsed.name);
        const room = getRoom(parsed.room, { existingOnly: true });
        const session = room?.profileSaveSessions.get(profileKey);
        if (!session || saveSessionTokenHash(parsed.saveSession) !== session.tokenHash ||
            !Number.isSafeInteger(parsed.saveSequence)) {
          res.writeHead(409, { 'Access-Control-Allow-Origin': '*' });
          res.end('Save session replaced');
          return;
        }
        if (applyProfileSave(room, profileKey, session, parsed, parsed.name)) {
          scheduleRoomSave(room, 500);
        }
        res.writeHead(204, { 'Access-Control-Allow-Origin': '*' });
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
