# 虫子的世界 · 局内界面极简重设计架构说明

## 1. 关联视觉稿与校验信息

- 静态视觉设计稿：[VISUAL-DESIGN.html](VISUAL-DESIGN.html)
- SHA-256：`aa04693660bfbafbc201624a59288202aeb034b7bff16b1e598df2c24acb44f5`
- 说明：纯静态 HTML + 内联 CSS，无 `<script>`、无内联事件处理器、无外部资源或网络请求。

## 2. 模块与文件改动规划

| 文件 | 变更类型 | 职责与说明 |
| --- | --- | --- |
| `index.html` | 修改 | 重构 `#survival-top`、桌面快捷栏（新增 `#btn-hud-menu`）、`#toolbar` 分组分隔符、`#hud-key-hints`、分组 `#touch-more-drawer`、分层 `#overlay #instructions`（含默认折叠 `<details>`）、`#backpack-dialog` 跳转工作台入口、`#forge-modal` 标题与分段选项卡语义结构。 |
| `scripts/gameUiPrefs.js` | 新增 | 轻量纯偏好与摘要同步模块（~80 行）：管理 `localStorage` 中的 `bugworld_hud_hints_hidden` 与 `bugworld_show_coords`；驱动 `#hud-key-hints` 显隐、`body.show-coords` 类名、暂停菜单两个开关状态；将 `#score-kills` / `#score-points` / `#res-coal` / `#res-iron` / `#info-player-position` 实时镜像到暂停菜单摘要栏。 |
| `scripts/main.js` | 修改 | 初始化 `gameUiPrefs`；绑定 `#btn-hud-menu` -> `player.pauseGame()`、`#btn-pause-forge` -> `forgeUI.open()`、`#btn-backpack-go-forge` -> 关闭背包并打开工作台、`#btn-pause-tp` / `#btn-pause-feiyu` 快捷代理；确保关闭 `#hud-key-hints` 不会冒泡触发游戏点击锁。 |
| `scripts/hud.js` | 修改 | 优化 `#survival-top` 阶段文字简洁度，保持全部既有元素更新逻辑不变，并在状态变更时兼容摘要读取。 |
| `scripts/guestPanel.js` | 修改 | 调整 `#guest-hud.w-hud` 紧凑状态条排版与 `.g-menu` 在新版暂停菜单联机条内的排列；**严格保留**全部 `[data-progress]`、`[data-count]`、`[data-share]`、`[data-bind]`、`[data-manage]`、`[data-leave]`、`[data-home]`、`[data-original]`、`[data-retry]` 等既有属性。 |
| `scripts/arenaControls.js` | 修改 | 将新增的游戏功能按钮 `#btn-pause-forge`、`#btn-backpack-go-forge`、`#btn-pause-tp`、`#btn-pause-feiyu` 加入竞技场锁定列表；确保 `#btn-hud-menu` 不被锁定（允许打开菜单退出或查看）。 |
| `style.css` | 修改 | 统一暮蓝磨砂 × 暖蜜金 × 薄荷绿 CSS 变量；重写桌面顶栏/底部生存栏/工具栏分隔/新手提示条样式；优化触屏顶栏、分组抽屉、分层暂停菜单、背包弹窗与工作台弹窗视觉和响应式断点（`320px–1440px`）；完善 `body.snow-riding`、`body.aiming-throw`、`body.show-coords`、`body:has(#touch-more-drawer:not([hidden]))` 兼容规则。 |
| `scripts/worldViews.css` | 修改 | 对齐 `#guest-hud.w-hud` 在桌面与触屏下的紧凑尺寸、圆角、暖蜜金邀请按钮与间距，防止与指南针/Boss 血条重叠。 |
| `scripts/accountEntry.css` | 修改 | 协同调整 `#guest-hud` 和 `.g-menu` 在新版暂停菜单中的排版与移动端适配。 |
| `tests/gameUiRedesign.test.js` | 新增 | 覆盖 `UI-1`~`UI-7`：核心 DOM 结构与 ID 保留校验、`gameUiPrefs` 读写与异常容错、`arenaControls` 锁定校验、CSS 关键状态规则校验以及 `! 背包` 清除检查。 |

## 3. 既有 DOM ID 兼容契约（零破坏）

为保证 `main.js`、`hud.js`、`touchControls.js`、`forgeUI.js`、`backpackUI.js`、`saveManager.js`、`feiyuShop.js`、`arenaControls.js`、`guestPanel.js`、`snow/park.css`、`mpClient.js`、`ui.js` 零断裂，以下 ID 均原样保留（仅调整容器归属与视觉样式）：

- **顶栏与状态**：`#survival-header`、`#compass-bar`、`#compass-track`、`#compass-center`、`#survival-top`、`#phase-badge`、`#phase-timer`、`#weather-badge`、`#crouch-status`、`#nearby-mobs`、`#mob-counter`、`#castle-key-badge`、`#mp-status`、`#btn-tp-teammate`、`#btn-feiyu-summon`、`#btn-backpack-open`、`#btn-hud-mute`、`#btn-team-damage`、`#feiyu-status`、`#guest-hud`
- **底部与工具栏**：`#survival-bottom`、`#hp-wrap`、`#hp-bar-bg`、`#hp-bar-fill`、`#hp-text`、`#score-wrap`、`#score-kills`、`#score-points`、`#feiyu-personal-score`、`#resource-wrap`、`#res-coal`、`#res-iron`、`#btn-forge-open`、`#info`、`#info-player-position`、`#toolbar-container`、`#toolbar`、`#toolbar-0` ~ `#toolbar-10`、`#toolbar-count-1` ~ `#toolbar-count-10`
- **触屏层**：`#touch-controls`、`#touch-quick-bar`、`#btn-touch-forge`、`#btn-touch-backpack`、`#btn-touch-more`、`#btn-touch-pause`、`#touch-more-drawer`、`#touch-detail`、`#btn-touch-workshop`、`#line-toggle`、`#team-ping`、`#btn-touch-cam`、`#btn-touch-feiyu`、`#btn-touch-tp`、`#btn-touch-return-spawn`、`#btn-touch-night`、`#btn-touch-day`、`#btn-touch-spawn`、`#btn-touch-animals`、`#touch-joystick-zone`、`#touch-actions`、`#btn-touch-crouch`、`#btn-touch-place`、`#btn-touch-jump`、`#btn-touch-action`
- **暂停菜单**：`#overlay`、`#instructions`、`#player-name-input`、`#btn-name-hb` / `hyf` / `st` / `ts`、`#save-status-text`、`#btn-save-now`、`#btn-load-now`、`#btn-world-workshop`、`#btn-arcade`、`#btn-quests`、`#btn-pause-backpack`、`#btn-return-spawn`、`#return-spawn-status`、`#btn-pause-skip-first-night`、`#btn-replay-guide`、`#btn-toggle-debug`、`#btn-reset-save`、`#btn-sound-mute`、`#sound-volume-slider`、`#sound-volume-label`、`#btn-start-game`、`#weather-test-controls`、`.yfh-space-nav`
- **弹窗**：`#backpack-dialog` 及全部子 ID、`#forge-modal` 及全部子 ID

> 说明：被隐藏出主画面的统计节点（`#score-wrap`、`#resource-wrap`、`#btn-tp-teammate`、`#btn-feiyu-summon`、`#btn-team-damage` 等）仍保留在 DOM 中供 `hud.js`、`mpClient.js`、`feiyuShop.js`、`touchControls.js` 正常更新和读取，仅通过布局/样式收纳或镜像到菜单，不破坏任何既有逻辑与事件绑定。

## 4. 新增 ID 与偏好键

- `#btn-hud-menu`：桌面端右上角「菜单 Esc」入口按钮
- `#hud-key-hints` / `#btn-dismiss-hints`：桌面端底部可关闭操作提示条与关闭按钮
- `#btn-pause-forge`：暂停菜单内「制作工作台」卡片按钮
- `#btn-pause-tp` / `#btn-pause-feiyu`：暂停菜单内快捷「找队友」「召唤肥鱼」按钮
- `#toggle-hud-hints` / `#toggle-hud-coords`：暂停菜单内偏好开关
- `#pause-summary-meta`：暂停菜单顶部实时摘要（击杀、积分、煤、铁、坐标）
- `#btn-backpack-go-forge`：背包弹窗顶部「去制作工作台 →」按钮
- `localStorage` 键：`bugworld_hud_hints_hidden`（`'1'` 表示隐藏）、`bugworld_show_coords`（`'1'` 表示常驻显示坐标）

## 5. 特殊状态兼容

- `body.snow-riding`：同步隐藏 `#hud-key-hints`、`#btn-hud-menu` 及桌面快速入口条（复用 `style.css` / `park.css` 选择器）。
- `body.aiming-throw`：隐藏 `#hud-key-hints` 与顶部非核心条，保持准星与抛物线视野干净。
- `body.touch-mode`：强制隐藏 `#hud-key-hints`，保持触屏控件独占底部操作区。
- `body.in-arena`：通过 `arenaControls.js` 禁用新增的非战斗功能按钮，保持 `#btn-hud-menu` 可用。
- `.online-game #overlay.first-entry`：维持极简开始按钮浮层，避免遮挡刚加载好的 3D 世界。

## 6. 验证计划

- 自动化测试：`node --test tests/gameUiRedesign.test.js tests/worldViews.test.js tests/guestEntryDOM.test.js tests/bugWorldHome.test.js tests/experiencePolish.test.js tests/workbenchRules.test.js tests/armorPanelState.test.js`
- 生产构建：`npm run build`
- 人工/视觉复核：核对桌面 `1440×900` 与触屏 `390×844` / `320×640` / `844×390` 无重叠、触控区 ≥ `44×44px`、弹窗可滚动、焦点环可见。
