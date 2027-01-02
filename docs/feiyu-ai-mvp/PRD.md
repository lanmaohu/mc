# AI 大肥鱼跟班 MVP PRD

## 一、背景与目标

基于现有「大肥鱼」3D 跟班模型与同步底座（`scripts/feiyuNpc.js`、`scripts/feiyuState.js`）以及现有大模型服务通道（`scripts/server/workshopModel.js`，已支持 `deepseek` 与 `openai`），打造可即开即玩的 **AI 大肥鱼跟班 MVP**：玩家无需配置环境或 API Key，通过文字对话或快捷指令即可让大肥鱼聊天、跟随/待命、攻击指定怪物或动物、在世界里 2.5D 寻路并逐块搭建建筑或小型体素作品，并支持一键撤回。

## 二、验收标准（FY-1 ~ FY-6）

### FY-1 零门槛指挥入口、快捷指令与局内气泡
- 桌面端按 **`F6`** 或点击顶栏快捷区 **`🐟 肥鱼 F6`**（`#btn-feiyu-ai`，位于 `#hud-desktop-actions`）；触屏端「更多」抽屉点击 **`💬 指挥肥鱼`**（`#btn-touch-feiyu-ai`），或靠近肥鱼点击 **`对话指挥`**（`#btn-feiyu-chat`），可打开内联面板 `#feiyu-ai-panel`。
- 打开时暂停视角控制，按 `Esc` 或关闭按钮恢复游玩；在竞技场/决斗、死亡、坐雪橇、小游戏期间自动关闭或禁用（接入 `arenaControls.js` 拦截 `F6` 和 3 个新按钮 ID；`player.js` 将 `F6` 加入 `nonLockKeys`）。
- 面板内包含：
  - **10 个一键快捷指令胶囊**：`盖个小木屋`、`造座石塔`、`搭座桥`、`铺条楼梯`、`造个爱心`、`打最近怪物`、`去打动物`、`跟我走`、`原地待命`、`撤回建筑`
  - 自然语言输入框（1–160 字，支持中文输入法 `isComposing` 保护）
  - 对话记录区（显示玩家指令、大肥鱼人设回复、执行来源标识：本地/AI）
  - 模式/额度徽章（`本地模式` 或 `AI · 今日余 N 次`）
  - 未召唤肥鱼时的引导提示与一键召唤按钮
- 局内轻量气泡/状态条 `#feiyu-ai-bubble`：实时显示大肥鱼最新台词与施工/追击进度（如 `🐟 大肥鱼：正在搭小屋 (12/45)`），附快捷 **`停止`** 与 **`撤回`** 按钮。

### FY-2 大脑层：本地中文解析 + 服务端 DeepSeek/OpenAI 结构化规划
- `scripts/feiyuAi/planner.js` 提供严格 schema 校验 `validateFeiyuPlan(raw)`、现场上下文摘要 `summarizeContext(snapshot)` 与零依赖离线中文解析 `parseFeiyuLocal(text, context)`：
  - 支持动作类型：`follow`、`stay`、`guard`、`attack`（`targetKind: 'mob'|'animal'|'player'`，可选 `targetId`、`species`）、`build`（6 种模板 `house`/`tower`/`bridge`/`stairs`/`wall`/`heart` + 6 种材质 `tree`/`stone`/`dirt`/`sand`/`snow`/`glowstone` + `size` + `anchor: 'player_front'|'feiyu_front'`；或受限自由体素原语 `ops`: `box`/`hollow_box`/`line`/`voxel`，局部坐标 `x,z ∈ [-8,8], y ∈ [0,12]`，展开总格数 ≤ 180）、`undo_build`、`chat`。
  - 单次 `plan` 最多 3 步；拒绝任何未知字段、原型键、非法坐标、重复键或超限建筑；无法执行或不支持的请求返回大肥鱼幽默人设 `chat` 回复。
- 服务端新增 `scripts/server/feiyuAiModel.js` 并接入 `scripts/server/mpServerPlugin.js`（WS 消息 `type: 'feiyu_ai'`，`action: 'status' | 'command'`），复用 `WORKSHOP_PROVIDER`（`deepseek` / `openai`）、`WORKSHOP_API_KEY`、`WORKSHOP_MODEL`、`canUseWorkshopAI` 与 `workshop_generations` SQLite 每日额度表。严格校验 `{ reply, plan }` JSON 返回，异常 fail-closed；游客/离线/未配置/超额时前端无缝降级到本地中文解析。

### FY-3 小脑层：2.5D A* 寻路、逐块建造、撤回栈与生存安全边界
- `scripts/feiyuAi/blueprints.js` 实现 `compileBlueprint(spec, origin, facingYaw)`：支持 6 种模板与 4 种自由体素原语，按 `y` 升序排列、去重并硬限制 ≤ 180 格。
- `scripts/feiyuAi/pathfinding.js` 实现有界 2.5D A* 寻路 `findVoxelPath(world, from, to, opts)`（节点上限 160，支持绕墙与 ±1 格台阶攀爬）。
- `scripts/feiyuAi/executor.js` 实现 `FeiyuTaskExecutor`：逐块施工（约 0.14s/块）、跳过玩家/肥鱼占位、`world.canEditTerrain` 禁区与已有实心方块、撤回栈最多 5 批（`undo_build` 仅移除仍匹配肥鱼放下的方块）、连续 3 秒未接近目标时触发防卡死脱困。
- **生存房安全边界**：单机与自由试玩房可直接使用基础建筑方块建造；**联机生存房**仅消耗主人背包对应基础材料（`tree`/`stone`/`dirt`/`sand`），缺料时放完可用库存并如实汇报，且生存房撤回不返还物品杜绝刷物。

### FY-4 小脑层：指定攻击怪物/动物与联机 PvP 安全边界
- 扩展 `scripts/mobs/mobManager.js` 的 `attackWithCompanion(mob, ownerActor, localPlayer, damage)` 支持 `this.animals.get(mob?.mobId) === mob`（猪/牛/鸡/羊），同时保持 `this.isHost` 与 `#canHitMob` 校验及既有怪物逻辑不变。
- 扩展 `scripts/feiyuNpc.js` 支持可选任务目标驱动（移动、追击攻击怪物/动物、待命、施工站位），在无 AI 任务时 100% 保持既有 `battle`/`defense` 商店模式行为。
- **玩家目标安全边界**：当 `targetKind === 'player'` 且为单机、和平模式或未开启友伤时，大肥鱼用幽默人设拒绝，绝不绕过服务端伤害规则攻击队友。

### FY-5 零回归与既有能力兼容
- 既有肥鱼召唤（`H`）、打招呼（`F`）、积分商店（`E`/右键）、肥鱼地标、世界存档与 AI 创造工坊全部保持完全兼容；所有现有 `tests/feiyu*.test.js`、`tests/world*.test.js` 零失败。

### FY-6 单元测试、生产构建与验收
- 新增 `tests/feiyuAiPlanner.test.js`、`tests/feiyuAiBlueprints.test.js`、`tests/feiyuAiExecutor.test.js`、`tests/feiyuAiServer.test.js`、`tests/feiyuAiClient.test.js`。
- 全量 `node --test tests/*.test.js`（0 失败）与 `npm run build`（exit 0）全部通过。

## 三、明确不做（MVP 边界）
- 不引入任意 JS/脚本执行，不允许 AI 直接写存档或绕过 `canEditTerrain` / 权限校验。
- 不修改现有肥鱼商店定价/复活冷却/地标安装逻辑，不改变已有房间存档格式。
- 不在 MVP 阶段增加语音输入或自动长期记忆数据库。
