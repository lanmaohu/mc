# AI 大肥鱼跟班 MVP 架构说明

## 一、设计基线与策略

- **基线提交**：`c736a32`（桌面端 `#btn-feiyu-ai` 置于 `#hud-desktop-actions`，与重构后 HUD 对齐；原 `#btn-feiyu-summon` 位于隐藏的 `#hud-service-controls`）
- **分层策略**：「大脑（本地中文解析 / 服务端 DeepSeek 或 OpenAI 结构化 JSON 规划）+ 小脑（2.5D A* 寻路、参数化与受限体素逐块建造、追击攻击怪物与动物）」。模型只负责输出受限的 `{ reply, plan }` JSON，永不生成或执行任意脚本。

## 二、视觉稿引用

- [VISUAL-DESIGN.html](VISUAL-DESIGN.html)（静态自包含 HTML，纯内联 CSS，零 `<script>`、零事件处理器、零外部依赖）
- SHA-256：`f04c338f59e69c4186770997b7ce027183cbd37dc06cc80f9c251fad972a99b8`

## 三、统一计划 Schema（`feiyu-ai-core` ↔ `feiyu-ai-server` ↔ `feiyu-ai-client`）

```json
{
  "reply": "1–120 字大肥鱼幽默人设回复",
  "plan": [
    { "action": "follow" },
    { "action": "stay" },
    { "action": "guard" },
    { "action": "undo_build" },
    { "action": "chat", "text": "..." },
    { "action": "attack", "targetKind": "mob|animal|player", "targetId": "可选", "species": "可选(pig|cow|chicken|sheep)" },
    { "action": "build", "template": "house|tower|bridge|stairs|wall|heart", "material": "tree|stone|dirt|sand|snow|glowstone", "size": 5, "anchor": "player_front|feiyu_front" },
    { "action": "build", "anchor": "player_front|feiyu_front", "material": "tree|stone|dirt|sand|snow|glowstone", "ops": [
      { "op": "box|hollow_box", "from": [0,0,0], "to": [2,2,2], "material": "可选" },
      { "op": "line", "from": [0,0,0], "to": [0,4,0], "material": "可选" },
      { "op": "voxel", "at": [0,0,0], "material": "可选" }
    ]}
  ]
}
```

- `plan` 长度：`0..3`；若超过 3 或含非法动作/未知字段/原型键/超限坐标（`x,z ∈ [-8,8], y ∈ [0,12]`）/展开 > 180 格，严格拒绝或 fail-closed。
- 通信协议（WS `type: 'feiyu_ai'`）：
  - `action: 'status'` 请求 `{ type:'feiyu_ai', action:'status', requestId }` → 响应 `{ type:'feiyu_ai', action:'status', requestId, enabled, remaining, provider? }`
  - `action: 'command'` 请求 `{ type:'feiyu_ai', action:'command', requestId, text, context }` → 响应 `{ type:'feiyu_ai', action:'command', requestId, enabled, remaining, provider?, reply?, plan?, error? }`

## 四、任务与模块边界

### 1. `feiyu-ai-core`（纯 JS 模块，零 DOM / 零 Three.js 依赖）
- `scripts/feiyuAi/planner.js`：`FEIYU_MATERIALS`、`FEIYU_TEMPLATES`、`FEIYU_QUICK_COMMANDS`、`MAX_BUILD_BLOCKS`（180）、`MAX_PLAN_STEPS`（3）、`validateFeiyuPlan(raw)`、`parseFeiyuLocal(text, context)`、`summarizeContext(snapshot)`。
- `scripts/feiyuAi/blueprints.js`：`MATERIAL_BLOCK_IDS`（与 `voxelTerrain.js` 严格一致：`tree:6, stone:3, dirt:2, sand:8, snow:10, glowstone:22` 或动态对齐）、`MATERIAL_INVENTORY_KEYS`、`compileBlueprint(spec, origin, facingYaw)`（按 `y` 升序排列、去重、硬上限 180）。
- `scripts/feiyuAi/pathfinding.js`：`findVoxelPath(world, from, to, opts)`（有界 2.5D A*，默认节点上限 160，支持绕墙和 ±1 格台阶）。
- `scripts/feiyuAi/executor.js`：`FeiyuTaskExecutor`（管理任务队列、约 0.14s/块施工、撤回栈最多 5 批、3 秒防卡死脱困、生存房扣背包与撤回不返物、PvP 安全拒绝）。
- 测试：`tests/feiyuAiPlanner.test.js`、`tests/feiyuAiBlueprints.test.js`、`tests/feiyuAiExecutor.test.js`。

### 2. `feiyu-ai-server`
- `scripts/server/feiyuAiModel.js`：`FEIYU_AI_SYSTEM_PROMPT`、`parseFeiyuModelReply(content)`、`createFeiyuAiService({ saveDir, sendJson, modelOptions })`。复用 `openArcadeDatabase`、`beijingDay`、`canUseWorkshopAI`、`guestWorkshopMessage`、`validWorkshopId`、`WORKSHOP_PROVIDER`/`WORKSHOP_API_KEY`/`WORKSHOP_MODEL` 与 `workshop_generations` SQLite 每日额度表（与创造工坊共享额度、防并发与重放）。DeepSeek 传 `thinking:{type:'disabled'}`；OpenAI 传 `max_completion_tokens`/`store:false`；响应体限长、`redirect:'error'`、重复键拒绝。
- `scripts/server/mpServerPlugin.js`：实例化 `createFeiyuAiService`，在 `world_workshop` 旁路由 `msg.type === 'feiyu_ai'`，竞技场/决斗期间拦截，断线/关服时 abort。
- 测试：`tests/feiyuAiServer.test.js`。

### 3. `feiyu-ai-client`
- `scripts/feiyuAi/panel.js`、`scripts/feiyuAi/panel.css`、`scripts/feiyuAi/controller.js`：内联面板 `#feiyu-ai-panel`（10 快捷指令、IME 保护输入框、对话记录、额度徽章、未召唤引导）、局内气泡 `#feiyu-ai-bubble`（进度条 + 停止 + 撤回）。
- 现有文件最小接线：`scripts/mobs/mobManager.js`（`attackWithCompanion` 支持 `this.animals.get(mob?.mobId) === mob`）、`scripts/feiyuNpc.js`（可选任务驱动，兼容原 `battle`/`defense`）、`scripts/multiplayer/mpClient.js`、`scripts/main.js`、`scripts/touchControls.js`、`scripts/arenaControls.js`（拦截 `F6` 与 3 个新按钮）、`scripts/player.js`（`nonLockKeys` 加 `'F6'`）、`index.html`。
- 测试：`tests/feiyuAiClient.test.js`。

### 4. `integration`
- 汇总三份经 `gpt-review` 批准的改动与 `docs/feiyu-ai-mvp/`，在独立工作树执行全量 `node --test tests/*.test.js` 与 `npm run build`。

## 五、关键安全不变量

1. 绝不执行任意代码，不绕过 `world.canEditTerrain`、生存背包或房间友伤规则。
2. 生存房建造仅消耗主人背包对应基础材料；撤回不返还物品杜绝刷物。
3. `attackWithCompanion` 严格保持 `this.isHost` 与 `this.#canHitMob(mob)` 校验；未开启友伤时拒绝攻击玩家。
4. 现有 `F`/`H`/`E` 肥鱼功能、商店与地标零回归。
