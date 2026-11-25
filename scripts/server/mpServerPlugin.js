import crypto from 'node:crypto';

const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const FALLBACK_COLORS = [0x10b981, 0xf59e0b, 0x8b5cf6, 0x06b6d4];

function pickColorForName(name, fallbackIndex = 0) {
  const upper = String(name ?? '').trim().toUpperCase();
  if (upper === 'HB') return 0x2563eb;
  if (upper === 'HYF') return 0xe11d48;
  return FALLBACK_COLORS[fallbackIndex % FALLBACK_COLORS.length];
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

/**
 * Vite 内置的零依赖 WebSocket 多人联机插件（挂载于 /mp-ws）
 * 用于 HB（Mac）与 HYF（iPad）在同一 Wi-Fi 下实时同步玩家、方块、昼夜与怪物。
 */
/**
 * 挂载零依赖 WebSocket 多人联机服务于给定的 HTTP Server（挂载于 /mp-ws）
 * @param {import('node:http').Server} httpServer
 */
export function attachMultiplayerWebSocket(httpServer) {
  if (!httpServer) return;

  const rooms = new Map();
  let nextPlayerSeq = 1;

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
      httpServer.once('close', () => clearInterval(logInterval));

      const getRoom = (roomKey) => {
        let room = rooms.get(roomKey);
        if (!room) {
          room = {
            key: roomKey,
            players: new Map(),
            blockChanges: new Map(),
            dayNight: { timeOfDay: 0.0, dayCount: 1 },
            sharedScore: { kills: 0, score: 0 },
            hostId: null
          };
          rooms.set(roomKey, room);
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

        const removePlayer = (id) => {
          const player = room.players.get(id);
          if (!player) return;
          room.players.delete(id);
          broadcast({ type: 'player_leave', id, name: player.name });

          if (room.hostId === id) {
            const next = room.players.keys().next();
            room.hostId = next.done ? null : next.value;
            if (room.hostId) {
              broadcast({ type: 'host_change', hostId: room.hostId });
            }
          }

          console.log(`[MP-LEAVE] ${player.name}(${player.ip || '?'}) -> ${formatRoomSummary(room)}`);

          if (room.players.size === 0 && room.key !== 'default') {
            rooms.delete(room.key);
          }
        };

        const dedupeSameName = (currentPlayer, forceReplace) => {
          const upper = String(currentPlayer.name || '').trim().toUpperCase();
          if (!upper) return;
          const now = Date.now();
          for (const [otherId, other] of Array.from(room.players.entries())) {
            if (otherId === currentPlayer.id || !other.joined) continue;
            const otherUpper = String(other.name || '').trim().toUpperCase();
            if (otherUpper === upper && (forceReplace || now - (other.lastSeen || 0) > 2500)) {
              const oldSocket = other.socket;
              removePlayer(otherId);
              try {
                oldSocket?.destroy();
              } catch {
                // ignore
              }
            }
          }
        };

        const handleMessage = (player, msg) => {
          if (!msg || typeof msg.type !== 'string') return;
          player.lastSeen = Date.now();

          switch (msg.type) {
            case 'join': {
              const cleanName =
                String(msg.name || `玩家${player.seq}`).trim().slice(0, 16) || `玩家${player.seq}`;
              player.name = cleanName;
              player.color = pickColorForName(cleanName, player.seq);
              if (Number.isFinite(msg.x)) player.x = msg.x;
              if (Number.isFinite(msg.y)) player.y = msg.y;
              if (Number.isFinite(msg.z)) player.z = msg.z;
              if (Number.isFinite(msg.yaw)) player.yaw = msg.yaw;
              if (Number.isFinite(msg.pitch)) player.pitch = msg.pitch;
              player.joined = true;
              dedupeSameName(player, true);

              sendJson(player.socket, {
                type: 'init',
                selfId: player.id,
                hostId: room.hostId,
                players: Array.from(room.players.values())
                  .filter((p) => p.id !== player.id && p.joined)
                  .map(serializePlayer),
                blocks: Array.from(room.blockChanges.values()),
                dayNight: room.dayNight,
                sharedScore: room.sharedScore
              });

              broadcast({ type: 'player_join', player: serializePlayer(player) }, player.id);
              console.log(`[MP-JOIN] ${player.name}(${player.ip || '?'}) -> ${formatRoomSummary(room)}`);
              break;
            }

            case 'player_update': {
              if (typeof msg.name === 'string' && msg.name.trim()) {
                player.name = msg.name.trim().slice(0, 16);
                player.color = pickColorForName(player.name, player.seq);
              }
              dedupeSameName(player, false);
              if (Number.isFinite(msg.x)) player.x = msg.x;
              if (Number.isFinite(msg.y)) player.y = msg.y;
              if (Number.isFinite(msg.z)) player.z = msg.z;
              if (Number.isFinite(msg.yaw)) player.yaw = msg.yaw;
              if (Number.isFinite(msg.pitch)) player.pitch = msg.pitch;
              if (Number.isFinite(msg.slot)) player.slot = msg.slot;
              if (Number.isFinite(msg.hp)) player.hp = msg.hp;
              if (Number.isFinite(msg.maxHp)) player.maxHp = msg.maxHp;
              if (typeof msg.isDead === 'boolean') player.isDead = msg.isDead;
              if (Number.isFinite(msg.swingSeq)) player.swingSeq = msg.swingSeq;
              if (typeof msg.weaponAwakened === 'boolean') player.weaponAwakened = msg.weaponAwakened;

              broadcast({ type: 'player_state', player: serializePlayer(player) }, player.id);
              break;
            }

            case 'weapon_awakened': {
              player.weaponAwakened = true;
              broadcast({ type: 'weapon_awakened', name: msg.name || player.name }, player.id);
              break;
            }

            case 'block_change': {
              const bx = Math.round(msg.x);
              const by = Math.round(msg.y);
              const bz = Math.round(msg.z);
              const blockId = Number(msg.blockId);
              if (!Number.isFinite(bx) || !Number.isFinite(by) || !Number.isFinite(bz) || !Number.isFinite(blockId)) {
                return;
              }
              const entry = { x: bx, y: by, z: bz, blockId };
              room.blockChanges.set(`${bx},${by},${bz}`, entry);
              broadcast({ type: 'block_change', ...entry, fromId: player.id }, player.id);
              break;
            }

            case 'time_sync': {
              if (Number.isFinite(msg.timeOfDay)) room.dayNight.timeOfDay = msg.timeOfDay;
              if (Number.isFinite(msg.dayCount)) room.dayNight.dayCount = msg.dayCount;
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
              if (room.hostId && room.players.has(room.hostId)) {
                sendJson(room.players.get(room.hostId).socket, {
                  type: 'request_spawn_mob',
                  typeKey: msg.typeKey,
                  x: msg.x,
                  z: msg.z,
                  fromName: player.name
                });
              }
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
        const rawIp = req.socket?.remoteAddress || socket?.remoteAddress || 'unknown';
        const ip = rawIp.replace(/^::ffff:/, '');
        const player = {
          id,
          seq,
          ip,
          socket,
          joined: false,
          lastSeen: Date.now(),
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
}

export function createMultiplayerPlugin() {
  return {
    name: 'minecraft-coop-multiplayer',
    configureServer(server) {
      attachMultiplayerWebSocket(server.httpServer);
    },
    configurePreviewServer(server) {
      attachMultiplayerWebSocket(server.httpServer);
    }
  };
}
