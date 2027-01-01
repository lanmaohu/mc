# AI 创造工坊的通用作品

玩家输入由已有的生成服务转换为候选数据。免费模式提供可改的中文句式。候选、手调、作品库、启动、表决都经过相同结构校验。只实现通用行为，渲染、计时和结算不根据物品名称选择实现。保留原先的服务端额度、超时和错误提示。输入或模型输出不会成为代码、资源地址、HTML 或任意地图编辑命令。

WorldRules 处理个人触发、条件与药水。房间主循环接受真实放置、击杀、生命、昼夜、投票和饮用请求。临时方块由 encounters 推进，服务端发送只读外观和计时快照，客户端用几何体绘制，不注册永久地形 ID。停止、切换游戏、成员变化清理。作品库只保存定义与勾选，不保存运行快照。新客户端继续读原版和 V2 数据。旧客户端存在时，不发起新版共享。

验证以事件时钟、真实 WebSocket、桌面与触屏模拟、隔离生成和完整构建为准。沿用主世界发布流程，先验证独立候选、主世界存档和恢复检查。仅在验收通过后切换正式服。若需回退，保留新数据并恢复前一版应用。
## 研发接口

沿用现有 format:2、trigger、condition、effect 四字段卡与同一作品库。只有 effect.kind 为 block、potion 或 combo 时用下列扩展，全部 isShared，单机与自由试玩可用，联机须 worldInventions:true，全员同意，生存房仅预览保存。每件作品仍最多五张卡，同一底材限一个方块，最多两瓶药水，发明名称在作品内不重复。

- 方块 trigger={kind:"build",target:"sand"|"stone"|"tree"|"dirt", count:1}。condition="any"。effect={kind:"block",name,color,shape,delay,duration,rest,radius,effects}。shape=cube|crystal|plant|pillar|ring，delay 0–60 整秒，duration 1–120 整秒加 rest 1–60 整秒，或两者均 0 为常开。radius 1–4 整格。按建造事件坐标与材料产生暂态方块。最长 20 个同时存在。生长、激活、休眠含凋谢。持续停留仅一次，离开再进入或新一轮激活可重触发。保护区和头顶空间限制。近距效果作用于进入者。
- 药水 trigger={kind:"use"}，condition="any"。effect={kind:"potion",name,color,shape,cooldown,effects}。shape=round|flask|tall。cooldown 5–60 整秒。作者使用 F7，第二瓶 Shift+F7，手机点局内瓶子。指令 {type:"world_workshop",action:"drink",runId,requestId,index}，index 是作品内 0 起的卡索引，校验身份、运行号、在玩状态、去重与冷却，禁止代喝。WorldRules.drink(index,snapshot) 返回 boolean。状态 state.potions 为 [{index,name,color,shape,remaining}]，剩余整秒。面板创建接收 onDrink(index)。
- 玩法 effect={kind:"combo",name,effects}，trigger 为 V2 支持的计数、定时、入夜、天亮、受伤之一或 {kind:"drink",count:1到5} 表示每喝几瓶工坊药水。condition=any|half|night|day（后两者为夜间/白天）。不能间接触发饮用。单卡中同一事件驱动多个效果，仍可组合原有天气或刷怪卡。
- name 为安全的 1–16 字中英文、数字、空格、_、-、·，去除首尾空格。color 为 #RRGGBB 十六进制。effects 数组含 1–3 个不重复种类的效果，沿用 {kind:"speed"或"jump",percent:10到50每档5,duration:1到30整秒}、{kind:"vision",duration:1到30整秒}、{kind:"heal",amount:5到20每档5}，方块额外支持 {kind:"damage",amount:1到20整数}。不允许回血与伤害同时出现。只运行白名单数据。支持从中文合理补齐没有指明的外观、时间等默认值，预览明确展示，越界和能力外需求须提示。
- scripts/worldWorkshop/inventions.js 公开 inventionExamples = [{name,text},…] 顺序方块、药水、玩法；用 rules.js 的 parseLocal(example.text) 生成有效卡。所有自造文字用 textContent。服端 AI 与旧协议通过 worldInventions 能力协商。
- 运行时调用 encounters.apply(effect,{runId,player,event})，event.target 是底材。快照 {type:"workshop_objects",objects:[{x,y,z,name,color,shape,stage:"waiting"|"active"|"rest",remaining,radius}]}，坐标位于底材上方格，常开 remaining 为 0。近距增益单独发送 {type:"workshop_aura",effects:[{effect,percent,remaining}]} 至受影响的玩家，solo 走相同回调。控制器合并个人和区域增益取较高者。停止立即清空。

[视觉设计](VISUAL-DESIGN.html) 由 gemini-4-neon-high 规划调用 a17e03d9 生成，经玩法文案核对，SHA-256 为 888b6642748d12449a019c8eed63be4b52f067064a0e80962c7e5509e4f60f4c。
