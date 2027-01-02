# AI 创造工坊低门槛体验与按钮自解释架构说明

## 一、设计基线与策略

- **基线提交**：`7cc7064`
- **策略**：纯前端收口，**零服务端改动**（不改 `server.js` 与 `scripts/server/*`），严格沿用单面板、零页面跳转、零二层弹窗与互斥内联槽位 `#ww-slots` 架构。

## 二、视觉稿引用

- [VISUAL-DESIGN.html](VISUAL-DESIGN.html)（静态自包含 HTML，纯内联 CSS，零 `<script>`、零事件处理器、零外部依赖）
- SHA-256：`d5f11db842e60580cac729db6697adda71de22b77f3f56104f40b8998fdf0871`

## 三、模块改动边界

### 任务 1：`workshop-ux-core`（UX-1 / UX-2 / UX-3 / UX-5 / UX-6）
- `scripts/worldWorkshop/panelView.js`
  - 顶栏：`作品` → `我的作品`；新增 `怎么玩`（`data-act="manual"`，`aria-controls="ww-manual"`，`aria-expanded="false"`）；`动态` → `运行状态`。
  - `#ww-guide`：定位文案 + 三步进度条（带 `data-step`）+ `#ww-mode-hint`。
  - `#ww-featured-wrap`（标题 `① 选一个现成玩法（点开就能玩）` + 5 张含可见 `summary` 的玩法卡片）置于 `#ww-compose` 上方。
  - `#ww-current`（标题行含 `#ww-draft-tag`、`撤销上一步`、`换个玩法` + 规则区微提示 + `调参数` + `.play-actions`：`一键微调` / `存到作品库` / `开始玩（立即生效）`）在作品态下置于 `#ww-compose` 上方（通过 CSS flex `order` 或 DOM 顺序保证空白态「现成玩法 → 输入区」，作品态「当前作品 → 输入区」，并维持唯一 `<textarea>`）。
  - `#ww-compose`：标题 `#ww-compose-title`、提示 `#ww-compose-hint`、`参考例句`（`data-act="more"`）、独立直达的 `手动搭规则`（`data-act="add"`）。
  - `#ww-examples`：明确分区「经典整套玩法（点一下直接载入）」与「创意例句（点一下填入输入框，再点生成）」，6 个图示创意例句补齐一句效果说明。
  - `#ww-quick`：标题 `点一下快速改数值（不扣 AI 次数）`，`恢复原版` → `重置为初始规则`。
  - `#ww-manual`：新增于 `#ww-slots` 内，包含 4 个精简速查卡、可折叠 `<details>` 进阶说明、空白态可见的 `<button data-act="try-demo" class="primary">试试「超级跑酷」</button>`。
- `scripts/worldWorkshop/studioActions.js`
  - 扩展 `composeAction(view, append)` 返回 `{ label, localLabel, title, hint, ai, revise, length, full, disabled, placeholder }`。
  - 新增并导出 `startButtonLabel(game)`。
- `scripts/worldWorkshop/panel.js`
  - 联动 `#ww-guide[data-step]`、`#ww-mode-hint`、`#ww-draft-tag`、`#ww-compose-title`、`#ww-compose-hint`、动态 `startButtonLabel(game)`、`manual` 互斥槽位（不清空输入框/草稿、`busy || slot === 'confirm'` 时禁用、`Esc`/再点关闭并恢复 `returnFocus`）、`try-demo`（仅空白态显示，点击收起并载入 `jump`）。
- `scripts/worldWorkshop/panelTools.js`、`scripts/worldWorkshop/panelTune.js`、`scripts/worldWorkshop/panelInventionTune.js`
  - 手动编辑器新增 `#ww-category-tip` 一句话分类解释；术语口语化（`用哪种方块生成它`、`生效方式`、`生效几秒`、`休息几秒`）；按钮文案同步（`存到作品库` / `我的作品` 提示语更清晰）。
- `scripts/worldWorkshop/panel.css`、`scripts/worldWorkshop/panelTools.css`
  - 适配引导条、卡片可见摘要、输入区重排、草稿标签、`#ww-manual`、窄屏 `<= 600px / <= 400px / <= 365px` 顶栏与 `.short` 软键盘保护。
- 测试：`tests/worldStudioView.test.js`、`tests/worldStudioActions.test.js`、`tests/guestWireClient.test.js`、新增 `tests/worldStudioEasyUx.test.js`。

### 任务 2：`workshop-ingame-hints`（UX-4 / UX-6）
- `scripts/worldWorkshop/panelStatus.js`
  - 新增并导出 `describeTriggerHint(card)`、`triggerHints(cards)`。
  - `liveSummary(state, room)` 在 `state.running && !state.notice` 时给出可执行触发指引（保留自创方块底材名，兼容 `/石头/` 断言）。
  - 顶栏运行按钮状态文案：`运行中` → `查看运行中`、`共享中` → `共享中 · 查看`、`投票 Ns` → `去投票 Ns`、`动态` → `运行状态`。
  - HUD 停止按钮文案：`停用` → `关闭玩法`、`停止共享玩法` → `停止全房玩法`。
- `scripts/worldWorkshop/controller.js`
  - 单机 `start()` 与联机 `ownRun` 首次激活（`action === 'room'`）时调用 `this.player.hud?.showToast?.(...)` 弹出一次首步操作提示（使用可选链，兼容无 HUD 的测试桩）。
- 测试：新增 `tests/worldWorkshopHints.test.js`。

### 任务 3：`integration`
- 依赖 `workshop-ux-core` 与 `workshop-ingame-hints`，在独立集成工作树合入全部已评审改动与 `docs/workshop-easy-ux/`，执行全量 `node --test` 与 `npm run build`，完成 UX-1 ~ UX-6 逐项验收。

## 四、关键不变量

1. **`tests/worldStudioView.test.js` 协议**：`markup` 以 `id="ww-slots"` 分割，前段仅包含 5 个 `featured` `data-act="play"`，后段仅包含 3 个 `presets` `data-act="play"`；手册试玩按钮使用 `data-act="try-demo"`。
2. **例句索引稳定**：`<summary>其他例句</summary>` 前 6 个、后 9 个 `data-act="sample"`，15 个索引与解析结果不变。
3. **单面板唯一性**：`ww-*` ID 唯一、恰好 1 个 `<textarea>`、零 `<dialog>`/`<nav>`/`data-page=`、每个 `data-act` 恰好 1 次。
4. **Hazard 断言兼容**：保留 `/方块会影响靠近它的所有人/` 与 `data-index="<idx>" data-power="<kind>"`。
5. **自定义方块 HUD 断言兼容**：`liveSummary({running:true,details:[{card:block}]},{}).activity` 仍匹配 `/石头/`。
