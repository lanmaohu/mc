# 新手小白专属魔改开发指南（小虫子的世界）

这份项目基于 GitHub 开源仓库 **[dgreenheck/minecraft-threejs-clone](https://github.com/dgreenheck/minecraft-threejs-clone)** 构建，并为你加装了**昼夜循环、守夜刷怪、3 种自定义方块亡灵怪物、铁剑战斗与生命值系统**。

即使你完全没有写过 3D 游戏，也可以按照下面这份说明书，改几个数字或复制几行代码就能创造自己的新怪物和新玩法！

---

## 一、如何运行与试玩

在项目目录 `/Users/harryyfhu/geminigame` 打开终端运行：

```bash
npm run dev
```

然后用浏览器打开终端显示的地址（通常是 `http://127.0.0.1:5173/`）。

### 操作按键一览
| 按键 | 功能 |
| --- | --- |
| `W A S D` | 前后左右移动 |
| `Shift` / `Space` | 冲刺 / 跳跃 |
| `1 - 8` | 选择不同材质的建筑方块（左键/右键放置） |
| `0` | 切换**铁镐**（左键挖方块，也可以近战敲怪） |
| `9` | 切换**铁剑**（高伤害、大范围、强击退，专门打怪！） |
| `鼠标滚轮` | 快速切换快捷栏 |
| 回车键（`Enter` / `Return`） | 回到主世界出生点，保留血量、背包和床的绑定 |
| `N` | **立刻进入黑夜**（马上体验入夜刷怪） |
| `G` | **立刻回到白天**（看亡灵怪物在太阳下着火掉血） |
| `B` | **在前方生成 1 只随机测试怪物** |
| `U` | 打开/隐藏右上角调试面板（里面也有一键刷怪按钮） |
| `M` | 静音 / 开启游戏音效 |
| `F1 / F2` | 保存世界 / 读取存档 |

> **iPad / 平板触屏说明**：用 iPad Safari 打开时会自动开启触屏模式——左下角虚拟摇杆控制移动（推到底自动冲刺）、右半屏单指滑动转动视角、右下角按钮控制跳跃/挥砍/放置，并可直接点按底部工具栏切换道具；桌面浏览器可在网址末尾加上 `?touch=1` 预览触屏界面。

---

## 二、代码目录地图（每个文件管什么）

你可以把项目想象成一个积木工厂，每个文件只干一件事：

- `index.html` & `style.css`：屏幕上的按钮、血条、顶部倒计时和快捷栏样式。
- `scripts/main.js`：游戏总指挥官。负责把世界、玩家、昼夜、怪物串在一起，每帧更新画面。
- `scripts/dayNightCycle.js`：太阳、月亮、星空、天色变化与白天/黑夜计时器。
- `scripts/player.js`：玩家移动、鼠标点击、切换工具、铁剑挥砍、血量与复活逻辑。
- `scripts/swordModel.js`：用小方块拼装出来的 3D 铁剑模型。
- `scripts/sound.js`：用代码合成的游戏音效（无需下载音频文件）。
- `scripts/hud.js`：控制血条宽度、上方提示横幅、阵亡界面。
- `scripts/mobs/mobRegistry.js`：**最重要！怪物数据仓库**。所有怪物的血量、速度、颜色、武器都在这里定义。
- `scripts/mobs/voxelMob.js`：单只怪物的 3D 方块建模、头顶血条、AI 追击/射箭与地形翻越。
- `scripts/mobs/mobManager.js`：怪物军团大管家。控制夜晚刷多少怪、弓箭飞行、击中特效和加分。
- `scripts/world.js` & `scripts/worldChunk.js` & `scripts/blocks.js`：地形生成和方块定义。

---

## 三、手把手魔改教程（4 个零基础实验）

### 实验 1：让玩家跑得更快、跳得更高、铁剑伤害翻倍
打开 `scripts/player.js`：
- 找到第 `11-13` 行左右：
  ```js
  maxSpeed = 5;    // 改成 8 就能飞奔
  jumpSpeed = 10;  // 改成 14 就能跳上两层高墙
  ```
- 找到铁剑挥砍那一段（搜索 `activeSlot === 9`）：
  ```js
  const result = this.combatHandler?.({ damage: 30, reach: 4.5, knockback: 9.5 });
  ```
  把 `damage: 30` 改成 `60`，你就能一剑秒杀普通巡逻兵！

---

### 实验 2：修改现有怪物的血量、速度和颜色
打开 `scripts/mobs/mobRegistry.js`，你会看到 `patrolZombie`（亡灵巡逻兵）、`boneArcher`（暗影骨弓手）、`ironWarden`（铁甲重盾亡灵）。

比如你想把 **亡灵巡逻兵** 改成一只“跑得超快的小绿人”：
```js
  patrolZombie: {
    id: 'patrolZombie',
    name: '极速小绿人',       // 头顶显示的名字
    attackType: 'melee',
    maxHealth: 40,           // 改低血量
    speed: 4.8,              // 改高移动速度！
    ...
    visual: {
      scale: 0.75,           // 变矮 0.75 倍
      skinColor: 0x22ff66,   // 亮绿色皮肤（0x 后面跟 6 位网页十六进制颜色码）
```
保存文件后，刷新浏览器按 `B` 键就能立刻看到效果！

---

### 实验 3：创造你的第 4 个全新怪物（例如：烈焰骑士）
打开 `scripts/mobs/mobRegistry.js`，文件最底部已经给你写好了注释模板。
你只需要把下面这段加到 `MOB_TYPES = { ... }` 的最后面（记得上一只怪物 `ironWarden` 的 `}` 后面补一个逗号 `,`）：

```js
  fireKnight: {
    id: 'fireKnight',
    name: '烈焰骑士',
    attackType: 'melee',
    maxHealth: 95,
    speed: 3.5,
    damage: 16,
    attackRange: 2.1,
    attackCooldown: 1.0,
    detectRange: 24,
    knockbackForce: 8.5,
    knockbackResistance: 0.35,
    scoreValue: 75,
    healOnKill: 12,
    burnInSunlight: false, // false 表示它不怕太阳，白天也能活！
    minNight: 1,
    spawnWeight: 2,
    visual: {
      scale: 1.1,
      skinColor: 0xc94a29,
      torsoColor: 0x4a1912,
      legColor: 0x2b1210,
      eyeColor: 0xffcc33,
      helmetColor: 0xf28c28,
      weaponType: 'greatsword',
      hasShield: false
    }
  }
```
如果想按 `B` 键时也能随机刷出 `fireKnight`，打开 `scripts/main.js` 找到：
```js
const MOB_KEYS = ['patrolZombie', 'boneArcher', 'ironWarden'];
```
改成：
```js
const MOB_KEYS = ['patrolZombie', 'boneArcher', 'ironWarden', 'fireKnight'];
```
保存即可体验你的原创怪物！

---

### 实验 4：调整白天/黑夜时长和刷怪难度
- **修改昼夜长度**：打开 `scripts/dayNightCycle.js` 第 `18-19` 行（当前默认白天 2 分钟、夜晚 30 秒）：
  ```js
  dayDuration = 120;   // 白天秒数
  nightDuration = 30;  // 黑夜秒数
  ```
- **修改同时刷出多少只怪**：打开 `scripts/mobs/mobManager.js` 第 `228` 行左右：
  ```js
  const cap = Math.min(16, 5 + dayNight.dayCount * 2);      // 场上最多怪物数
  const interval = Math.max(2.2, 4.8 - dayNight.dayCount * 0.3); // 几秒刷一只
  ```
- **地层矿脉与自动迈步**：
  - 地下分层规则在 `scripts/worldChunk.js` 的 `generateResourceIfNeeded`（前 3 格为泥土/沙子，第 4 层往下是石头与煤/铁矿脉）；
  - 1 格台阶自动迈步开关在 `scripts/physics.js` 的 `autoStep = true`。

---

## 四、接下来可以继续探索的方向
等你熟悉了上面的改法，随时可以让我继续帮你加这些玩法：
1. **自爆苦力怕 / 冰霜法师怪**：在 `voxelMob.js` 增加 `explode` 或减速特效攻击。
2. **自定义功能方块**：在 `scripts/blocks.js` 增加“回血图腾方块”、“加速跑酷地板”或“尖刺陷阱”。
3. **弓箭远程武器**：让玩家除了第 `9` 格的铁剑，还能按另一个按键射箭反击暗影骨弓手。
4. **多人联机 IO 模式**：引入 WebSocket（如 Socket.io），让你的朋友也能连进来一起守夜打怪。
