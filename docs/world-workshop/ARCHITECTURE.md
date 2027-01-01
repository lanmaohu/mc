# 主世界个人规则的实现

[玩家流程](PRD.md) · [静态视觉稿](VISUAL-DESIGN.html)

## 数据边界

- 在 scripts/worldWorkshop 下拆分共享规则、运行引擎和界面。rules.js 导出 checkCard(value) 和 checkCards(value)，分别返回干净的卡、卡数组或 null。卡片严格为 {when, interval, half, effect, percent, duration}，四个触发 every、night、dawn、hurt，every 以外 interval 为 0。half 为布尔值，判定生命百分比 ≤ 50%。effect 为 speed、jump 或 vision，vision 的 percent 为 0。数字均为整数，按 PRD 限制。空数组是合法空稿，不能启用。上限 5，拒绝完全重复。describeCard(card) 提供完整中文语句。parseLocal(text) 返回 {cards, issues}，按完整分句识别示例，歧义提示手调。
- 建议、草稿、启用快照三者互相独立。勾选建议后批量追加到草稿，支持撤销、手动增删改和逐卡选择。只有启用才复制已勾选的合法草稿，运行时再次启用会替换整套。只在本机按单机或账号及房间分开保存有版本的数据，不保存用户输入或运行中状态。
- 使用主世界独立消息 type: world_workshop，action 为 status 或 suggest，字段 requestId、text、cards。响应同类型含 requestId、enabled、remaining，生成另有 cards、issues 或 error。客户端 mpClient.sendWorldWorkshop(payload) 返回布尔值，接收由 mpClient.worldWorkshop?.receive(msg) 分派。服务端核验已登录的本人连接，使用工坊已有模型通道和同一配额，独立的主世界提示和严格数据校验。只发固定说明、本次描述与匿名草稿。AI 只返回追加建议，名称、身份、存档和聊天不进入请求。输入变化、关闭、断线及超时后丢弃旧回复。禁止动态执行模型内容。

## 主循环与界面

- runtime.js 导出 WorldRules 类。new WorldRules() 创建未运行的实例。start(cards, {night,health}) 校验并复制至少一条，返回是否成功。stop() 立即清空。tick(dt,{night,health,maxHealth}) 仅由当前可探索帧调用，dt 单位秒，首个周期等待完整间隔，检测昼夜变化、存活时生命损失。state() 返回 {running:boolean, next:number|null, effects:[{effect,percent,remaining}]}，剩余秒数向上取整，next 为最近一次周期还剩几秒。相同增益只取还有效的最大值，强效果消失时可以回到弱效果。
- panel.js 导出 createWorldPanel({onStart,onStop,onClose,send,scope,online})。由主循环控制器调用 open(state)、close()、receive(msg)、update(state)，close 仅隐藏并废弃请求。onStart(选中卡数组) 同步返回布尔值，成功后面板调用 onClose()，停止按钮调用 onStop()。send(payload) 返回发送是否成功。scope() 返回当前存储分区字符串，online() 判断可否尝试云端生成。面板提供独立样式和 HUD，无活动时 HUD 隐藏。主循环控制器负责主菜单、更多入口、弹窗外围输入隔离、焦点恢复、转发网络数据及向面板更新状态。
- 运行时只向 player 叠加临时水平速度、跳跃高度系数（初速按平方根），给昼夜照明增加本地环境光。保持装备、药水和天气效果。挂起、背景或菜单不补算，竞技场、冰雪竞速、小游戏、死亡、账号切换或断线停止，不持久化、不同步规则到他人。关闭时还原临时系数。

## 验证与交付

以 Node 测试覆盖解析、边界、模型失败、互斥、时序、隔离和存储。构建并在真实浏览器实测桌面和手机交互及主世界效果，回归现有小游戏。通过审查和产品验收后才从已核对提交发布，按既有流程验证公开资源和游戏服务，保留存档和可回退版本。

视觉稿 SHA-256 为 b4f7b571c32b764b9512d3c881fbeee70eff41320fc7700bb74fa75dacda571a。
