# 《小虫子的世界》视觉与体验全面升级产品设计（v1）

基于当前仓库主分支（基线 `aa8c619`），在不破坏既有 42 组自动化回归测试及已锁定玩法规则（床认主/沙地炸床/压床困住、小城堡 8/10 格提示、10% 联机助攻、拳头数值与归属规则、大城堡 5 刷怪点 25 上限、怪兽方块与室内火把防刷规则）的前提下，从**稳定性/性能、光影视觉、挖建与战斗手感、UI/触屏瘦身、音效舒适度、探索导航与联机体验**六个维度进行系统打磨。

---

## 1. 关键稳定性、性能与基础操控修复（UX-01）

1. **怪物寻床逻辑修复**（`scripts/mobs/voxelMob.js`）：
   - 移除 `#updateFlight` 中误写的 `bedGoal` 分支及未声明变量 `moveDirX / moveDirZ / moveSpeed`，杜绝严格模式 `ReferenceError`；
   - 将 `this.bedGoal` 寻路正确接入地面怪巡逻分支，使地面怪在夜间可正常走向无主空床。
2. **250Hz 物理循环降耗**（`scripts/physics.js`、`scripts/player.js`）：
   - 仅当 `this.helpers.visible === true` 时创建碰撞/接触点调试 Mesh；
   - 将坐标栏 `#info-player-position` 的 DOM 写入从 250Hz 的 `applyInputs()` 移至每帧 `player.update()` 且仅在文本变化时更新。
3. **移动、攀爬与音效缺陷修复**（`scripts/player.js`、`scripts/touchControls.js`、`scripts/mobs/mobManager.js`）：
   - WASD 改为按键状态追踪，松开反向键不清空另一侧按键输入；斜向移动向量归一化，消除 `1.41×` 斜跑加速；
   - 触屏跳跃键按住/松开同步维护 `player.holdingJump`，修复触屏按跳键无法爬梯子的问题；
   - 消除觉醒武器命中怪物时 `sound.playCritHit()` 重复播放两次的问题。
4. **存档与联机健壮性修复**（`scripts/multiplayer/mpClient.js`、`scripts/saveManager.js`、`scripts/multiplayer/remotePlayer.js`、`scripts/mobs/voxelMob.js`）：
   - 昵称输入框改为在 `change` / `blur` / 回车确认时切换角色，不再在 `input` 每敲一字就触发切档与垃圾存档写入；
   - 离线状态下点击「重置角色」的二次确认文案明确提示会重置本地世界；`ensureSafePosition()` 统一使用体素中心 `Math.floor(pos + 0.5)`；在线备份世界只保留主备份键避免 `localStorage` 双倍占用；`#flushOnLeave` 使用当前真实房间号 `mpClient.gameplayRoomKey`；
   - 修复远端队友睡床时位置/姿态被 `remotePlayer.update` 与 `bedController.update` 每帧互抢导致的四肢抖动；补齐 `remotePlayer.js` 和 `voxelMob.js` 在 `dispose()` 时的材质释放。

## 2. 渲染光影、天空与水面视觉升级（UX-02）

1. **立体光照与抗闪烁**（`scripts/main.js`、`scripts/dayNightCycle.js`、`scripts/blocks.js`、`scripts/worldChunk.js`）：
   - 桌面端开启 `antialias: true`，启用 `THREE.ACESFilmicToneMapping` 并校准 `toneMappingExposure` 保证色彩明快通透；
   - 新增随昼夜与天气联动的 `THREE.HemisphereLight`（天空主色 + 地面暖/暗反光），拉开方块顶面、侧面、背光面明暗层次；
   - 方块贴图设为 `magFilter = THREE.NearestFilter` + `minFilter = THREE.NearestMipmapLinearFilter`（开启 mipmap），兼顾近景像素锐利与远景防闪烁；
   - 太阳阴影相机位置对齐阴影纹素网格（texel snapping），减少移动时阴影边缘抖动；
   - 关闭云块、火把、梯子的 `castShadow`；云块材质随昼夜与天气自动调暗/着色，夜晚不再惨白刺眼。
2. **天空渐变与第三人称相机修复**（`scripts/dayNightCycle.js`、`scripts/player.js`）：
   - 增加平滑地平线渐变天空球（Sky Dome，白天晴空渐变、黄昏暖橙霞光、夜晚深蓝星夜，雨雪阴天柔和过渡）；
   - 为 `thirdPersonCamera` 开启 `layers.enable(1)`，修复第三人称和睡床视角下水面消失的问题；
   - 修正第三人称相机墙体遮挡采样为体素中心 `Math.round`，并将相机高度微调纳入遮挡检测防止穿入低矮天花板。

## 3. 挖掘、建造与第一人称手持表现（UX-03）

1. **第一人称手持方块与快捷栏名称提示**（`scripts/player.js`、`scripts/hud.js`、`index.html`、`style.css`）：
   - 第一人称选择 `1~8` 号可放置物品时，在右下角显示对应方块的 3D 迷你手持模型，并带轻微行走起伏与放置挥动动画；
   - 切换快捷栏时在工具栏上方显示约 `1.6s` 自动淡出的物品名称标签（`#held-item-label`）。
2. **破坏反馈、虚影预览与便捷操作**（`scripts/player.js`、`scripts/toolEffects.js`）：
   - 破坏方块时在方块位置生成 6~8 颗对应方块色调的迷你破碎粒子；
   - 优化瞄准选框为清晰线框高亮，并在手持床（2 格）或木门（2 格高）时显示半透明占位预览（绿色可放 / 红色受阻）；
   - 桌面端手持铁镐按住鼠标左键支持连续挖掘（约 `0.26s` 节拍，保持单击即挖的轻快感）；新增 `Q` 键在武器（9）、铁镐（0）与上次建筑格间快捷切换。

## 4. 战斗打击感、武器演化与怪物可读性（UX-04）

1. **战斗反馈升级**（`scripts/player.js`、`scripts/mobs/mobManager.js`、`scripts/hud.js`、`scripts/toolEffects.js`）：
   - 玩家命中怪物时显示 3D 飘字伤害数字（普通白字、暴击/背刺金字、护盾格挡蓝灰 `格挡`、火焰灼烧橙字）；
   - 玩家受击、重击命中或近距爆炸时加入克制的相机微震（遵循 `prefers-reduced-motion`）；受击时在屏幕边缘显示短暂受击方向红弧指示；
   - 武器 `0 阶` / `1 阶` 增加轻度基础击退（`3.5` / `4.5`，保留 `2 阶` 强击退顶飞和 `3 阶` 灼烧阶梯，不再低于空手与铁镐）。
2. **武器阶数视觉区分与联机同步**（`scripts/characterModels.js`、`scripts/swordModel.js`、`scripts/player.js`、`scripts/multiplayer/mpClient.js`、`scripts/multiplayer/remotePlayer.js`）：
   - 区分 0 / 1 / 2 / 3 阶神兵与铁剑视觉效果（1 阶金光微芒、2 阶强光环/刃芒、3 阶炽焰光效与微粒）；
   - 联机 `player_update` 同步 `weaponTier`，远端队友同步展示真实武器阶数外观。
3. **怪物动作与 Boss 血条**（`scripts/mobs/voxelMob.js`、`scripts/mobs/mobManager.js`、`scripts/hud.js`）：
   - 持盾怪（重甲铁卫、大小城堡之王）正面减伤时触发金属格挡音效 + 蓝白火花粒子；
   - 飞翼炸弹怪引信倒数时显示醒目地面/周身红色预警光环并播放加速倒数提示音；
   - 普通近战怪攻击前加入短促举臂前摇（约 `0.24s`），提升躲避与反击可读性；
   - 玩家接近并与城堡之王 / 大城堡守厅王怪交战时，在屏幕上方展示专属 Boss 血条（名称 + 血量进度与数值）。

## 5. HUD 瘦身、操作入口与移动端优化（UX-05）

1. **屏幕减负与提示防重叠**（`index.html`、`style.css`、`scripts/hud.js`、`scripts/main.js`、`scripts/ui.js`）：
   - 非显式开启时默认隐藏 `Stats` FPS 面板与 `lil-gui` 调试面板，按 `U` 或从暂停菜单可随时开关；
   - 将屏幕中央准星下方的语境提示（床、肥鱼、拳头方块、木门/TNT）统一归入一个垂直提示堆栈容器，彻底避免叠字；
   - 优化 `#survival-top` 在窄屏折行时的圆角与排版，给 `hud.update()` 增加脏检查避免 60fps 无效 DOM 写入；
   - 普通资源拾取采用轻量聚合提示（如连续拾取同种材料合并计数），不覆盖高优先级提示。
2. **核心弹窗与交互顺手度**（`scripts/main.js`、`scripts/forgeUI.js`、`scripts/backpackUI.js`、`scripts/feiyuShop.js`、`scripts/blocks.js`）：
   - **肥鱼商店入口**：保留原有 9 号武器点击，同时支持准星对准肥鱼按 `E` / 右键（触屏点按钮）直接打开商店，并在靠近肥鱼的提示中明确写出商店入口；弹窗内展示肥鱼当前血量/状态及按钮禁用原因；
   - **工作台**：顶部材料栏补全 7 种常用材料（原木、石头、泥土、树叶、沙子、煤炭、铁矿石）；增量更新制作卡片不重建 `innerHTML` 避免失焦；造出不在快捷栏的物品后提供便捷的「装备到快捷栏 / 打开背包」引导或自动填入空位；补齐 iOS 弹窗 `touch-action: pan-y`；
   - **背包**：0 数量材料置灰显示，已装备到快捷栏的物品标注 `#1~#8` 槽位号，选中材料时高亮可放置的快捷格，支持双击快装，并展示所选物品的一行玩法说明；完善工作台拳头方块说明文字（写明自动打怪炮台与认主方式）。
3. **触屏端瘦身与人体工学**（`index.html`、`style.css`、`scripts/touchControls.js`）：
   - 触屏模式隐藏重复的 `#btn-tp-teammate` 和 `#btn-forge-open`；
   - 将触屏快捷栏中的测试按钮（入夜、白天、刷怪、刷动物）收纳进可展开的「更多」折叠菜单，防止手机上半屏拥挤与误触；
   - 区分拿方块时的主按钮与放置/交互按钮文案（不再出现两个「放置」），支持长按连续放置方块；
   - 动态按元素尺寸计算摇杆最大半径并加入 10% 死区；视角拖动排除所有 HUD 按钮与 `<dialog>`。

## 6. 音效舒适度与探索/联机便利性（UX-06 & UX-07）

1. **音频品质与控制**（`scripts/sound.js`、`index.html`、`scripts/main.js`）：
   - 在暂停菜单及界面提供静音开关与主音量滑块（持久化到 `localStorage`），触屏玩家可随时静音；
   - 总线接入 `DynamicsCompressorNode` 防削波，柔和滤波方波/锯齿波并加 `±8%` 音高随机抖动；复用预分配噪声缓冲并柔和雨声频谱；
   - 补齐按材质区分的方块挖放音（木/石/土/沙雪）、轻量脚步落地音、盾牌格挡音、拳头出拳音、工作台与商店点击音、飞翼怪引信提示音（保持既有 `setRain` / `playThunder` 接口与行为完全兼容）。
2. **顶部轻量罗盘与掉落/队友体验**（`scripts/hud.js`、`scripts/main.js`、`scripts/dropManager.js`、`scripts/tntController.js`、`scripts/player.js`、`scripts/multiplayer/mpClient.js`、`scripts/multiplayer/remotePlayer.js`）：
   - 顶部增加极简方向罗盘（N/E/S/W 及小城堡、大石城堡、队友方位标识），不改动原有 `castleGuidance` 8/10 格文字提示逻辑；
   - TNT 爆炸掉落物补充平滑磁吸视觉与拾取音效；仙桃在满血时不强制浪费自动消耗（未满血自动拾取回血，满血保持或轻提示）；
   - 队友 12 格光柱在距玩家 `< 10` 格时淡出、近距离时自动隐藏 2D 浮标防止与 3D 铭牌叠字；
   - 修复「找队友」在队友处于室内或城堡底层时被传送到屋顶的问题：优先在队友所在高度 `±2` 格寻找安全落点，再回退地表搜索。

---

## 验收标准

| 编号 | 验收项 | 验证方式 |
| --- | --- | --- |
| UX-01 | `voxelMob.js` 地面怪可正常走床且飞行怪无未声明变量；`physics.js` 隐藏辅助时不创建调试 Mesh；WASD 切步与斜跑归一化正确；触屏跳键可爬梯；昵称失焦/回车才切档；`ensureSafePosition` 对齐 `+0.5`；远端睡床不抖动；材质正确释放 | 单元测试 + 代码审查 + 浏览器实测 |
| UX-02 | 桌面端具备 `HemisphereLight`、天空渐变、mipmap 防闪烁、阴影纹素对齐、云/火把/梯子不投阴影且夜云变暗；第三人称与睡床可见水面且不穿低矮天花板 | 代码审查 + 浏览器桌面/第三人称截图 |
| UX-03 | 第一人称拿 `1~8` 号方块可见手持 3D 方块模型；切栏显示 1.6s 淡出名称；破坏方块有同色破碎粒子；床/门有 2 格预览虚影；铁镐长按连挖与 `Q` 快捷切换可用 | 代码审查 + 浏览器实测 |
| UX-04 | 命中出现 3D 伤害飘字；重击/受伤微震屏与受击方向指示生效；武器 0~3 阶外观可辨（含铁剑与联机同步）且 0/1 阶具基础击退；持盾格挡有火花音效；飞翼怪有预警环与倒数音；近战怪有短前摇；王怪战斗顶部显示 Boss 血条 | 单元测试 + 浏览器实测 |
| UX-05 | 默认隐藏 `Stats` 与 `lil-gui`（按 `U` 或菜单可开）；中央提示合并堆栈不叠字；肥鱼支持 `E`/右键/触屏按钮开商店；工作台显示 7 种材料且不重绘失焦、支持装槽引导；背包 0 数量置灰、带槽位角标与双击快装；触屏测试按钮收进折叠菜单、无重复按钮、长按放块与摇杆死区生效 | 桌面（1380px）+ 触屏（`?touch=1`, 390px）浏览器实测 |
| UX-06 | 暂停菜单/界面支持主音量与静音持久化；总线带压缩防爆音与音高抖动；材质挖放音、格挡音、拳头音、商店音、脚步音生效，且既有天气音频测试全部通过 | `tests/weatherAudio.test.js` + 浏览器实测 |
| UX-07 | 顶部轻量罗盘正确指示方位与城堡/队友方向；TNT 掉落物磁吸与音效正常；满血不误吃仙桃；队友近距无叠字与光柱遮挡；「找队友」优先落在同层安全格 | 单元测试 + 代码审查 + 浏览器实测 |
| UX-08 | 既有全部 42 个测试文件与新增单元测试 `node --test tests/*.test.js` 100% 通过，`npm run build` 零错误，桌面与触屏端控制台零报错 | `node --test tests/*.test.js` + `npm run build` + 浏览器控制台检查 |
