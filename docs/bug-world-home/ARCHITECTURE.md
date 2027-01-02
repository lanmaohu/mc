# 《虫子的世界》首页重设计、去单机与非游戏流程架构设计

> 设计阶段文档（基线 `aae5034`）。配套文件：[PRD](PRD.md) · [视觉稿](VISUAL-DESIGN.html)。本方案为**纯前端视图与交互收口**，零服务端协议与数据库改动。

## 一、方案 A 边界与架构原则

- **零服务端改动**：继续复用现有 `/api/account/*`、`world-list`、`world-lobby`、`world-invite`、`world-manage`、`world-visibility`、`world-revoke`、`world-remove`、`world-leave`、`enter`、`bind`、`login`、`reset`、`preview`、`register`、`forget-guest` 接口与 `worldsEnabled` / `guestEnabled` / `inviteEnabled` / `bindEnabled` 开关。
- **方案 A 去单机边界**：彻底移除面向用户的「本机单机」入口、按钮、文案与 `accountEntry.js` 的 `solo()` 启动分支；保留底层 `main.js` / `saveManager.js` / `worldWorkshop` 的 `offline`/`solo` 历史运行时和无关单测，避免破坏现有测试或服务端回归。
- **默认多世界 + 参观大厅**：以 `worldsEnabled` 路径作为主体验与主视觉；当 `worldsEnabled === false` 时，回退视图同样使用「虫子的世界」品牌名、无「本机单机」文案及统一的账号弹窗体验。
- **XSS 与输入法安全**：继续坚持所有昵称、世界名、服务端消息与邀请链接通过 `textContent` / `value` 写入，不拼接进 `innerHTML`；所有表单保留 IME `compositionstart` / `compositionend` 保护与 `Esc` / `Tab` 焦点陷阱。

---

## 二、模块改动清单

| 文件 | 职责与改动 | 对应验收 |
| --- | --- | --- |
| `index.html` | `<title>` 与暂停菜单 `<h1>` 改为 **「虫子的世界」**；其余游戏内功能保持不动 | BW-1 |
| `README.md` | 标题与介绍统一为 **「虫子的世界」**，同步移除“本机单机”作为主入口的说明 | BW-1 / BW-2 |
| `scripts/worldViews.js` & `scripts/worldViews.css` | 1. 统一顶栏：左「虫子的世界」徽标，右未登录 `登录`、已登录/游客 `[头像 · 昵称 ▾]` 轻菜单（`aria-haspopup="menu"`、`aria-expanded`、`Esc`/点击外部收起）；2. 首访 Hero 重排：居中主视觉 + Slogan + 单一主按钮 **`开始游戏`**（可恢复游客时 `继续游玩`）+ 轻量次入口 **`大厅逛逛`** / **`粘贴邀请链接`**；3. 回访页：游客顶部单行轻绑定条、`我创建的世界` / `我加入的世界` 卡片精简、底部 `大厅逛逛` + `粘贴邀请链接`；4. 彻底移除 `localButton` 与「本机单机」文案；5. 优化桌面与 `390px` / `320px` / `844×390` 布局 | BW-1 / BW-2 / BW-3 / BW-5 / BW-6 |
| `scripts/guestViews.js` | 品牌名改为「虫子的世界」；删除 `solo` 按钮与所有“本机单机”文案；新增统一 2 标签账号弹窗模板（`登录` / `注册保留进度`，底部次链 `忘记密码` / `老玩家原档找回`）；简化邀请落地卡与异常卡文案（断网仅给 `重试` / `回首页`）；`firstVisit` 断网状态仅显示 **`重新连接`** | BW-1 / BW-2 / BW-3 / BW-4 / BW-5 |
| `scripts/accountEntry.js` & `scripts/accountEntry.css` | 1. 品牌 `aria-label` 与 `art` 标题改为「虫子的世界」；2. 删除 `solo()` 函数及全部 `[data-solo]` 绑定；3. 接入统一 2 标签弹窗状态切换（`login` / `register` / 底部次链切 `codeForm`），游客切到 `login` 标签时保留温和不合并提示；4. 接入顶栏 `[头像 · 昵称 ▾]` 菜单（换角色/改昵称、绑定账号、退出/切换、折叠的忘记设备身份）；5. `select()` 顶部直接显示昵称输入框并放入 `查看角色展台 ↗`（从登录页移走）；6. 更新 `boot()` / `disconnected()` 断网文案，去除“或进入本机单机” | BW-1 / BW-2 / BW-3 / BW-4 / BW-5 / BW-6 |
| `scripts/wonders/rules.js` | **不改动**（按决策保留 `黄金小虫子` 原名） | BW-1 |

---

## 三、测试与回归计划

| 测试文件 | 更新内容 |
| --- | --- |
| `tests/worldViews.test.js` | 更新断言：品牌名「虫子的世界」、零「本机单机」、新首访 Hero 主/次按钮、顶栏账号轻菜单与游客单行绑定条、统一 2 标签账号弹窗及原有 V5 邀请/管理/XSS 回归 |
| `tests/guestEntry.test.js` | 更新 `solo` 移除相关断言、断网文案与 `BW-1`/`BW-2` 检查 |
| `tests/guestEntryDOM.test.js` | 更新登录/注册/绑定切换、游客不合并提示、选角昵称直编与 `preview.html` 迁移断言 |
| `npm run build` | 确认 Vite 生产构建退出码 0，无缺失资源或死引用 |

---

## 四、权衡与风险控制

- **权衡**：方案 A 保留底层 `offline`/`solo` 历史代码，换来最小改动面与零后端/回归风险；所有用户可见路径仍彻底告别「本机单机」。
- **兼容性**：老账号 `hasOriginal`、`worldsEnabled=false`、`guestEnabled=false` 均保留可用路径，不破坏老玩家接回原存档。
- **视觉稿核验**：
  - [视觉稿](VISUAL-DESIGN.html)（纯静态 HTML + 内联 CSS，零 `<script>`、零外部请求）
  - SHA-256：`9d4e63ca1544df37a2f9b72148dbf394d84dc52b56a8e4717efa2430aa55ab88`
