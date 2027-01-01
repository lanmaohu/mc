# 天空守床大战 · 研发责任与验证

对应 [PRD](PRD.md) 和 [评审画面](VISUAL-DESIGN.html)。基线 `lanmaohu/mc@bdfc6e2`。机器可核对的任务内容见 [tasks.json](tasks.json)。

| 工作包 | 负责范围 | 依赖 | 对照验收 |
| --- | --- | --- | --- |
| sky-rules | 六项规则、时间序列、边界测试 | 先行 | SKY-02、03、04 |
| sky-model | 服务端 AI 接口与额度 | 按约定接口先行，联调需规则 | SKY-02、03、09 |
| sky-match | 服务器对局和模拟时钟 | 规则 | SKY-04、07 |
| sky-panel | 工坊独立视图与交互状态 | 用样例先行，联调需规则 | SKY-01、02、03、05、06、10 |
| integration | 联机、存储、结算、集成与发布 | 协议可先行，最终依赖以上四项 | SKY-01 至 10 全部，尤其 05 至 08 |

## sky-rules

原生 GPT gpt-6.3-astra / xhigh。无前置。仅 scripts/sky/workshopRules.js 与 tests/workshopRules.test.js。纯函数实现 6 项默认值、严格范围步长、相对差异、宝箱表及同秒事件排序。专项 node --test 覆盖边界、未知键、3 轮、5/6/12 分钟、不可变性。无自动备用。

## sky-model

原生 GPT gpt-6.3-astra / xhigh。无前置，按冻结接口先用样例，联调依赖 sky-rules。仅负责服务端模型适配、输出检查、输入最小化、限额、并发去重、超时取消及其专项测试，路由接线留 integration。模拟错误返回、超时、并发与无密钥，隔离环境用真实模型验证中文和多轮，核对日志脱敏。无自动备用。

## sky-match

原生 GPT gpt-6.3-astra / xhigh。依赖 sky-rules。负责 scripts/sky 内战斗逻辑、服务端 arcadeGame.js 及对应场景测试。含消床预警、箭塔床盾夺旗、拆床、宝箱、机器人和时间线。用可控时钟验证示例和极值、相邻时刻、暂停恢复、普通局与自定义局并行。无自动备用。

## sky-panel

原生 GPT gpt-6.3-astra / xhigh。以冻结视觉稿和示例数据并行设计，联调依赖 sky-rules。限 scripts/arcade/workshop* 独立视图、样式、草稿状态和对应测试，公共入口与传输留 integration。验证六项、逐轮反馈、撤销、保存冲突、版本恢复、邀请状态，检查 1366 和 390 宽下无溢出。无自动备用。

## integration

原生 GPT gpt-6.3-astra / xhigh。可先建协议和存储，最终依赖上述四项审查。负责账户授权、SQLite 版本和回执、邀请与对局快照、重连再战、结算隔离、前后端接线、HUD 与交互、评审合入、规格归档和发布。跑专项、node --test、npm run build、git diff --check，桌面/触屏、双局并行和旧档恢复，逐项交 Gemini 独立验收，全部通过后按项目流程核验 GitHub、CI 与线上。无自动备用。

## 执行约定

- 全部五项研发任务均走 Codex 原生 GPT 会话，不设备用执行模型。已核对当前回合模型和推理强度。每阶段开工复核，若与冻结值不符先恢复设置，确需调整则重新冻结确认。
- 规划及产品验收由 Gemini `gemini-4-neon-high`（High）执行，验收依据逐条测试记录、构建、截图及失败项，主控核查结论。没有其他指定备用。研发模型不决定玩家账号调用哪个模型，不使用研发凭据提供线上服务。
- 独立实现以同一基线和冻结接口为准。依赖任务在独立目录使用已审的前置补丁。共享文件由主控串行合入。只有全量通过才发布并核验线上。
