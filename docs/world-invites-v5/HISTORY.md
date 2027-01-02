# 历史世界登记与恢复

在具备 Node.js 22.13 或以上版本的受控主机执行。先按[联机运维](../guest-online-v1/OPERATIONS.md)暂停新连接、发码和其他写入，确认成员最后一次保存、待写队列清空，停服并关闭全部 SQLite 连接。保留程序版本、依赖锁、构建、配置、独立密钥及外置工坊数据库的配套快照。以下命令仅复制整棵存档目录，包含其中的隐藏文件、SQLite 伴随文件和私有密钥。所有路径须为绝对路径，备份目录和清单仅限管理员访问，禁止提交、对外传输或写入公开日志。

## 先在副本演练

用 `node scripts/server/worldHistory.js copy "$SAVES" "$BACKUP"` 建立冷备，再用 `node scripts/server/worldHistory.js copy "$BACKUP" "$DRILL"` 恢复到隔离目录。两个目标目录都必须不存在，父目录提前设为 0700。命令比较每个相对路径、文件 SHA-256、数据库完整性和外键、原档冲突及私人世界登记。独立复核用 `node scripts/server/worldHistory.js verify "$BACKUP" "$DRILL"`。中途失败保留现场，排查后换新目录重做。另核对角色、位置、血量、昵称、装备、强化、背包、快捷栏、药水、积分、伙伴、领地、床、地形、建筑、箱子、告示牌、规则、工坊和未认领档。外置数据也要核对。

在受控终端核实旧档归属和所有既有授权。建立权限为 0600 的本机清单 `$ROSTER`。以下示例只适用于已确认旧档键恰为这三个值的演练副本。

```json
{
  "room": "default",
  "name": "HB 的世界",
  "hostOwner": "HB",
  "members": [{"owner":"HB"},{"owner":"HYF"},{"owner":"ST"}]
}
```

`owner` 是已有绑定的个人存档键。每一行可额外提供已核实的 `username` 交叉检查。逐个核对账号 ID、原档键和唯一归属，禁止根据显示昵称填表。其他有效绑定也必须列入。其他原图单独核对归属并单独制表。未经确认的原图保留旧绑定入口，待房主登记后才允许大厅展示和发邀。历史私人世界按原房主登记，老访客仅保留个人档，旧多人链接不授予长期权限。

```sh
umask 077
node scripts/server/worldHistory.js plan "$DRILL" "$ROSTER" "$DRILL_MAP"
node scripts/server/worldHistory.js migrate "$DRILL" "$DRILL_MAP"
```

`plan` 使用只读连接，生成含账号 ID 和原图摘要的独立新文件。命令仅输出计数或脱敏错误。核对清单后再迁移。缺档、重名冲突、禁用、重复绑定、清单不完整或摘要变化均停止。迁移事务只登记关系，原图逐字节不动，重复执行保留已撤权成员和大厅开关。验收三人原档、另有私人图的双卡、授权范围及重启后进度。演练通过后再次核对冷备与原目录一致，保持停写，为原目录重新生成独立的新清单并核对再执行。禁止将演练产生的数据库覆盖原库。

## 回退

先停止新入场，保存现有进度，另做最新冷备。尚未发生任何新写入时，可将完整旧快照恢复到新目录并校验后配套切回。若有新存档、邀请领取、撤权或公开状态改变，保留当前授权库和兼容校验层，暂停新邀请并隔离受损世界。在隔离恢复副本核对新旧差异、个人保存序号、方块、账号归属、领取记录和撤权版本。不得覆盖新进度或重新启用旧多人链接。只有已确认写入均可恢复且撤权继续生效时才重新开放。

## 启用与验收

空白测试服设置 `MC_WORLDS_ENABLED=1` 和 `MC_GUEST_ENABLED=1` 开启新版。设置 `MC_GUEST_INVITES=1` 开放房主专属邀请，`MC_GUEST_BIND=1` 开放游客绑定。对于已有历史世界的服务，先完成上述停写、冷备、恢复演练和房主登记。目录一旦存在，服务重启会持续执行世界权限校验。关闭游客入口仍允许已有账号按其当前资格登录。普通旧注册码不会增加成员，指定个人档的接回码仍可用。

验证时使用独立的临时存档和合成用户。运行 `node --test tests/worldOnline.test.js tests/worldHistory.test.js tests/worldCatalog.test.js tests/worldDirectory.test.js tests/worldViewer.test.js`。按[游客联机验收](../guest-online-v1/OPERATIONS.md)配置可选 DOM 测试环境，运行全量 `node --test` 及 `npm run build`。不得将测试凭据、存档或服务端运行记录加入仓库。
