# AI 创造工坊低门槛体验与按钮自解释 PRD

## 一、背景与范围

- **基线提交**：`7cc7064`（主世界单面板「AI 创造工坊」，已有 5 张现成玩法图、3 个经典玩法、15 条创意例句、本地作品库、自由试玩 20 秒全房投票、自创方块/药水/联动玩法及传送/变身/时间倒流）。
- **核心痛点**：
  1. 首屏顺序倒置，一上来让玩家面对空白 Prompt 框；5 张现成玩法说明藏在 `title` 属性里，手机完全看不到。
  2. 同框多模式按钮（`免费生成` / `AI 生成 · 1 次` / `免费添加` / `AI 添加 · 1 次` / `AI 修改 · 1 次`）未说明差异和计费。
  3. 点图只进草稿但无状态提示；「开始玩」回到 3D 世界后普通规则没有首步触发指引，玩家以为功能没生效。
  4. `作品`、`动态`、`新建`、`免费改`、`例子与手调`、`恢复原版` 等按钮过短或容易误解；`手动添加` 藏在 `更多例子` 里。
- **目标范围**：仅优化 `scripts/worldWorkshop/` 前端界面、文案、状态联动、局内首步提示与样式，以及对应前端单元测试。
- **明确不做**：不改 `server.js` 与 `scripts/server/*`，不改存档格式、房间权限、AI 额度或联机协议，不新增页面跳转、二层弹窗或强弹遮罩教程，不修改根目录无关文档与 `docs/workshop-guide/`。

## 二、验收标准（UX-1 ~ UX-6）

### UX-1 首屏降门槛与心智引导
- 顶栏下方新增引导条 `#ww-guide`：一句话安全承诺（`给当前世界加临时规则、新方块或魔法药水——随时可关，不改原存档。`）+ 三步轻进度（`① 选玩法或写一句` → `② 勾选/微调` → `③ 点开始玩生效`），动态标记 `data-step="compose" | "review" | "running"`。
- 空白态（`data-active="false"`）：将 `#ww-featured-wrap`（标题 `① 选一个现成玩法（点开就能玩）` + 5 张玩法卡 `#ww-featured`）置于 `#ww-compose` 上方。每张卡片直接渲染可见玩法说明（桌面显示 `playOptions.js` 的 `summary` 文案；窄屏 `<= 600px` 显示简短关键词标签），不再只藏在 `title` 里。
- 作品态（`data-active="true"`）：隐藏 `#ww-featured-wrap`，将 `#ww-current` 置于 `#ww-compose` 上方，玩家选图或生成后第一眼看到规则卡片与显眼开始按钮，续改输入框紧随其下。
- 短屏保护：`.short` 状态下隐藏 `#ww-guide`，确保手机软键盘弹起与中文选词时 `#ww-prompt` 与提交按钮完整可见。
- 模式说明：顶栏模式标签 `#ww-mode` 配套简明提示 `#ww-mode-hint`（`单机：全部玩法立即生效` / `自由试玩：个人增益立即生效，共享/自创需 20 秒全房投票` / `生存房：仅部分个人规则可用，自创物件仅预览保存`）。

### UX-2 全量 Button 自解释与防误操作
- **顶栏**：`作品` → `我的作品`；新增 `怎么玩`（`data-act="manual"`，`aria-controls="ww-manual"`，`aria-expanded`）；`动态` → `运行状态`（运行时 `查看运行中`，共享中 `共享中 · 查看`，投票中 `去投票 Ns`）。
- **输入区 `#ww-compose`**：
  - 增加清晰标题 `#ww-compose-title`（空白态：`② 或者自己写一句新规则`；作品续改态：`继续对话改这套玩法`；例句添加态：`添加一条新规则`）与 `#ww-compose-hint`（说明 AI 自然语言与按格式免费生成的区别）。
  - 将 `data-act="add"`（`手动搭规则`）从 `#ww-examples` 移至 `#ww-compose` 操作栏，与输入区并列直达。
  - `more` 按钮文案改为 `参考例句`（收起/展开箭头语义保持）。
  - `composeAction(view, append)` 返回 `{ label, localLabel, title, hint, ai, revise, length, full, disabled, placeholder }`，清晰区分文案：
    - 离线/游客空白：`免费生成规则`
    - 联机 AI 空白：`AI 生成（1 次）` + 次按钮 `按格式免费生成`
    - 联机 AI 续改：`AI 修改（1 次）`
    - 联机 AI 添加：`AI 添加（1 次）` + 次按钮 `按格式免费添加`
    - 离线/游客添加：`免费加这条`
    - 重试：`重试修改`
- **当前作品区 `#ww-current`**：
  - 作品名 `#ww-name` 旁新增状态标签 `#ww-draft-tag`（未运行：`草稿 · 点「开始玩」生效`；运行中：`生效中`）。
  - `undo` → `撤销上一步`；`new` → `换个玩法`（清空并返回 5 张推荐卡，避免误解为新增规则）。
  - 规则列表上方增加微提示：`勾选的规则才会生效，最多 5 条；点「调参数」可改数值`；每行 `编辑` → `调参数`。
  - 底部 `.play-actions`：`免费改` → `一键微调`（`#ww-quick` 标题改为 `点一下快速改数值（不扣 AI 次数）`，`恢复原版` → `重置为初始规则`）；`保存` → `存到作品库`；`开始玩` 通过 `startButtonLabel(game)` 动态显示结果：`开始玩（立即生效）` / `发起全房投票开始` / `替换并开始玩` / `只开可用规则`。
- **例句抽屉 `#ww-examples`**：清晰分区标注「经典整套玩法（点一下直接载入）」与「创意例句（点一下填入输入框，再点生成）」，6 个图示创意例句均显示一句大白话效果说明（`风门 · 放石头造传送门`、`月影 · 喝药变狼 15 秒`、`回溯 · 受伤回到 3 秒前`、`水晶塔 · 放石头获夜视`、`流星 · 喝药回血加速`、`逐风 · 喝药触发高跳夜视`）。
- **手动编辑器 `#ww-tuner`（`panelTune.js` / `panelInventionTune.js`）**：顶部新增 `#ww-category-tip` 一句话解释当前分类（普通规则 / 新方块 / 新药水 / 组合玩法）；替换术语：`放什么作为底座` → `用哪种方块生成它`，`激活方式` → `生效方式`，`激活几秒` → `生效几秒`，`休眠几秒` → `休息几秒`。
- **保持既有单面板不变量**：`markup` 内 `ww-*` ID 唯一、恰好 1 个 `<textarea>`、零 `<dialog>`/`<nav>`/`data-page=`、每个 `data-act` 恰好出现 1 次；`id="ww-slots"` 前仅含 5 个 `featured` `data-act="play"`，之后仅含 3 个 `presets` `data-act="play"`；`data-act="sample"` 维持 15 个索引（`<summary>其他例句</summary>` 前 6 个、后 9 个）；保留 `/方块会影响靠近它的所有人/`。

### UX-3 右上角「怎么玩」轻速查内联槽位
- 点击 `怎么玩`（`data-act="manual"`）在 `#ww-slots` 内互斥展开 `#ww-manual`；绝不清空输入框内容或当前草稿。
- `busy` 或 `slot === 'confirm'` 时禁用 `怎么玩` 按钮，保持危险确认优先。
- 支持 `收起`、`Esc` 或再次点击 `怎么玩` 关闭并恢复焦点到原触发元素。
- `#ww-manual` 精简 4 个速查卡（它是什么 / 3 步怎么玩 / 3 种房间区别 / 局内快捷键 `F8`、`F7`/`Shift+F7`、`F5` 与自创方块上方留空 1 格）+ 1 个可折叠 `<details>`（AI 次数与按格式免费生成区别、传送/变身/时间倒流边界）。
- 仅在空白态（`!active`）显示 `<button data-act="try-demo" class="primary">试试「超级跑酷」</button>`（必须使用 `data-act="try-demo"`，不可复用 `data-act="play"`），点击后收起手册并载入 `jump` 示例草稿；有草稿时隐藏该按钮。

### UX-4 局内首步触发指引与清晰 HUD
- `scripts/worldWorkshop/panelStatus.js` 新增并导出 `describeTriggerHint(card)` 与 `triggerHints(cards)`，`liveSummary(state, room)` 在 `state.running && !state.notice` 时覆盖全部规则类型（`build` / `mine` / `kill` / `hurt` / `night` / `dawn` / `every` / `drink` / 自创 `block` / `potion` / `combo`）给出可执行触发指引；自创方块提示仍保留底材名（如 `石头`），保证既有测试兼容。
- HUD 停止按钮文案：`停用` → `关闭玩法`；`停止共享玩法` → `停止全房玩法`（保留 `data-act="stop"`、`data-act="stop-shared"`）。
- `scripts/worldWorkshop/controller.js` 在单机 `start()` 成功或联机 `ownRun` 首次激活（`action === 'room'` 且之前未运行该 `runId`）时，调用 `this.player.hud?.showToast?.(...)` 弹出一次简明首步操作提示。

### UX-5 响应式与零服务端回归
- 桌面、窄屏（`<= 600px`、`<= 400px`、`<= 365px`）、触屏横竖屏与 `.short` 软键盘态下，顶栏 `我的作品` / `怎么玩` / `运行状态` / `×` 单行不溢出、不挤掉 `×`，核心输入框与操作按钮不被遮挡。
- `server.js` 与 `scripts/server/*` 零改动；根目录 `PRD.md`、`ARCHITECTURE.md` 与 `docs/workshop-guide/` 零改动。

### UX-6 测试与构建验收
- 更新受文案变更影响的既有测试：`tests/worldStudioView.test.js`、`tests/worldStudioActions.test.js`、`tests/guestWireClient.test.js`。
- 新增测试：`tests/worldStudioEasyUx.test.js`（覆盖 UX-1~UX-3/UX-5 状态联动、槽位互斥、焦点恢复、草稿保留、动态开始按钮与分类提示）、`tests/worldWorkshopHints.test.js`（覆盖 UX-4 全部触发提示、HUD 文案、单机/联机首次激活 Toast 与去重）。
- 全量 `node --test` 与 `npm run build` 全部通过（exit 0）。
