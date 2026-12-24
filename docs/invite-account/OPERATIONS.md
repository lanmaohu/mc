# 邀请注册与存档管理

玩家使用游戏首页的「邀请码注册」和「登录」。本机单机进度仅在原设备保留。管理操作只在服务器本机、游戏服务的工作目录和相同的 MC_SAVE_DIR 下执行。不要把输出贴进日志、群聊或提交记录。账号库位于存档目录的 .accounts/accounts.sqlite。

## 上线与备份

1. 使用支持内置 SQLite 的 Node 22.13+ 和锁定依赖。公网部署需要 HTTPS，代理应传递原始 Host 和客户端真实 IP。可用 MC_ORIGIN 固定允许的完整来源。先用临时 MC_SAVE_DIR 跑新建、认领、重置和恢复，再检查线上活跃连接，安排无人游戏的维护窗口。
2. 停止服务和发码，冷备完整存档目录（包括隐藏目录）及对应应用版本。校验每个文件的 SHA-256，恢复到隔离目录，比较盘点结果与 SQLite 完整性。初次上线无账号库时，在快照里注明，首次启动创建空库。禁止分开恢复账号库和房间。
3. inventory 仅读取原始房间。逐房间检查 owners、孤立引用 orphaned 及冲突 quarantine。孤立或冲突项保留并核实，不能按猜测分配。相同昵称在不同房间分别管理。服务启动前后比较未操作房间的散列。开启后先验证登录入口、匿名访问被拒绝、旧客户端不可写，再开放游戏。
4. 初检失败立即停写，保留现场并整体还原上一版和配套快照。若新服已接收任何写入，先另存增量并核对，禁止直接倒回。恢复后重做盘点及受控登录演练。

## 管理员命令

在已核实的私有终端中执行。命令里的大写参数替换为盘点得到的值。邀请码只显示一次，单独交给已核实的玩家。查看和撤销使用编号。第一批老玩家应先接回旧档，普通邀请码只用于全新进度。

```sh
node scripts/server/accountAdmin.js inventory
node scripts/server/accountAdmin.js list
node scripts/server/accountAdmin.js new default
node scripts/server/accountAdmin.js claim default 'OWNER_KEY'
node scripts/server/accountAdmin.js status
node scripts/server/accountAdmin.js revoke CODE_ID
node scripts/server/accountAdmin.js reissue CODE_ID
node scripts/server/accountAdmin.js reset ACCOUNT_ID
node scripts/server/accountAdmin.js disable ACCOUNT_ID --keep-save
```

普通码与专属码 7 天有效。重发时旧码失效。忘记密码时核实本人后用 reset 发 15 分钟有效的重置码。重置成功会使各设备重新登录。误注册时先核实两份进度和使用者，停用误建账号并保留原数据，用专属码和另一个用户名建立正确关系。没有覆盖或自动合并指令。
