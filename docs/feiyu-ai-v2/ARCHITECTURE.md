# AI 大肥鱼跟班 V2 架构说明

## 一、设计基线与策略

- **基线提交**：`e8275b5`
- **视觉稿**：[VISUAL-DESIGN.html](VISUAL-DESIGN.html)（静态自包含 HTML，纯内联 CSS，零 `<script>`、零事件处理器、零外部依赖）
- **视觉稿 SHA-256**：`fcdfbef2c7f6b41a9ee7ae2793cf256100efb3af2343f26cc0e26e78845cde93`
- **五层架构**：
  1. 规划层（`scripts/feiyuAi/planner.js` + `scripts/server/feiyuAiModel.js`）
  2. 任务管理层（`scripts/feiyuAi/taskManager.js`）
  3. 通用技能层（`scripts/feiyuAi/gatherSkill.js` + `scripts/feiyuAi/worldPerception.js`）
  4. 原子动作层（`scripts/feiyuAi/executor.js` + `scripts/feiyuAi/pathfinding.js` + `scripts/feiyuAi/blueprints.js`）
  5. 世界与服务端裁决层（`scripts/feiyuAi/harvestRules.js` + `scripts/server/feiyuGatherServer.js` + `scripts/server/mpServerPlugin.js`）

## 二、统一资源与保护规则契约（`scripts/feiyuAi/harvestRules.js`）

### 1. 首批允许自动采集的 6 种资源
| resource key | 中文名 | 对应 blockId | 单次数量范围 | 默认数量 |
|---|---|---|---|---|
| `tree` | 原木 | `6`（普通树）、`11`（丛林树） | `1..200` | `20` |
| `stone` | 石头 | `3` | `1..200` | `20` |
| `dirt` | 泥土 | `2` | `1..200` | `20` |
| `sand` | 沙子 | `8` | `1..200` | `20` |
| `coal` | 煤炭 | `4` | `1..200` | `20` |
| `iron` | 铁矿 | `5` | `1..200` | `20` |

禁止自动采集：`diamondOre`（35）、`amethyst`、`lucky`、`thunderwood`（52）、`glowstone`（46）、基岩及任何非上表方块。

### 2. 导出接口
- `HARVEST_RESOURCES`、`HARVEST_RESOURCE_NAMES`、`HARVEST_BLOCK_TO_RESOURCE`、`HARVEST_DEFAULT_COUNT = 20`、`HARVEST_MAX_COUNT = 200`
- `SCAN_RADII = [24, 40, 64, 96]`、`EXPLORE_MAX_RADIUS = 96`、`SPAWN_PROTECTION_RADIUS = 12`、`WONDER_PROTECTION_RADIUS = 10`
- `isHarvestableBlockId(blockId, resource?)`
- `isProtectedWonderCell(x, y, z, wonders)`（保护 `elder` 千年神树、`oasis`、`fossil`、`cap`、`isle` 等自然奇观范围）
- `isSpawnProtectedCell(x, z)`（默认出生点 `(32, 32)` 半径 12 格）
- `isSupportingLivingPlayer(cell, players)`（防止挖空存活玩家脚下支撑方块）
- `isExposedToAir(world, x, y, z)`（仅允许顶部或 4 邻面接触非实心方块的可采资源）
- `canAutoHarvestCell(ctx)` 统一裁决返回 `{ ok, reason?, resource? }`，原因码：`invalid` / `unsupported` / `player_edit` / `home` / `wonder` / `castle` / `landmark` / `snow` / `arena` / `spawn` / `supporting_player` / `not_exposed`

## 三、扩展后的计划 Schema（兼容 V1）

- `FEIYU_MAX_PLAN_STEPS = 5`
- 新增动作：
  - `{ "action": "gather", "resource": "tree|stone|dirt|sand|coal|iron", "count": 1..200 }`
  - `{ "action": "pause" }`
  - `{ "action": "resume" }`
  - `{ "action": "skip", "resource"?: "tree|stone|dirt|sand|coal|iron" }`
  - `{ "action": "status" }`
- 保留 V1 全部动作（`follow` / `stay` / `guard` / `attack` / `build` / `undo_build` / `chat`）与校验规则。

## 四、WebSocket 协议（多人联机权威结算）

1. **`feiyu_task`**（主人客户端 → 服务端）
   - `{ type: 'feiyu_task', action: 'enqueue'|'pause'|'resume'|'skip'|'stop'|'status', requestId, tasks?, resource? }`
   - `enqueue` 校验 `tasks` 长度 `1..5`，每个 `gather` 项分配唯一 `taskId`、`earned: 0`、`target: count`。
2. **`feiyu_task_sync`**（服务端 → 主人 & 房间主机）
   - `{ type: 'feiyu_task_sync', ownerKey, hostId, queue, activeTask, state, revision, message? }`
   - 主机切换（`host_change`）时向新主机重新下发全房活跃任务列表。
3. **`feiyu_harvest`**（房间主机 → 服务端）
   - `{ type: 'feiyu_harvest', requestId, ownerKey, taskId, x, y, z, resource }`
   - 服务端校验：
     - `player.id === room.hostId` 且 `ownerKey` 对应存活活跃主人与肥鱼
     - `taskId` 为该 `ownerKey` 当前未完成 `activeTask` 且未暂停
     - 肥鱼与目标方块 3D 距离 ≤ `HARVEST_REACH`（默认 `5.5` 格，兼容台阶误差）
     - 每只肥鱼最小挖掘间隔 ≥ `HARVEST_MIN_INTERVAL_MS`（默认 `350ms`）
     - `room.blockChanges` 不包含该坐标（确保天然且双肥鱼抢块仅结算一次）
     - `naturalBlockId(x, y, z, wildPreserve)` 匹配 `resource`
     - `canAutoHarvestCell` 返回 `{ ok: true }`
   - 原子结算：
     - `room.blockChanges.set(key, { x, y, z, blockId: 0 })`
     - `appendSalvageLedger(profile.salvageLedger, { [resource]: 1 })`
     - `profile.inventory[resource] += 1`
     - `saveRoom()` 落盘；失败则完整回滚 `blockChanges`、`profile`、`salvageLedger`、`earned`
     - 全房广播 `{ type: 'block_change', x, y, z, blockId: 0 }`
     - 返回 `{ type: 'feiyu_harvest_result', requestId, ok, ownerKey, taskId, resource, earned, target, reason?, salvageLedger?, completed? }`（`salvageLedger` 仅发送给主人）

## 五、任务拆解与文件归属

1. **`v2-harvest-core`**：`scripts/feiyuAi/{harvestRules,worldPerception,taskManager,gatherSkill}.js` + `tests/feiyuAiV2Core.test.js`
2. **`v2-planner-server`**：`scripts/feiyuAi/planner.js`、`scripts/server/feiyuAiModel.js`、`scripts/server/feiyuGatherServer.js`、`scripts/server/mpServerPlugin.js` + `tests/feiyuAiV2Server.test.js`（并保持 `tests/feiyuAiPlanner.test.js` 与 `tests/feiyuAiServer.test.js` 全绿）
3. **`v2-client-integration`**：`scripts/feiyuAi/{executor,hostGatherRunner,controller,panel}.js`、`scripts/feiyuAi/panel.css`、`scripts/multiplayer/mpClient.js`、`scripts/main.js` + `tests/feiyuAiV2Client.test.js`（并保持全部 V1 测试全绿）
4. **`integration`**：合并以上 3 个任务与 `docs/feiyu-ai-v2/`，跑全量 `node --test tests/*.test.js` 与 `npm run build`，逐条验收 `V2-1` ~ `V2-8`，合并推送到 `main`。
