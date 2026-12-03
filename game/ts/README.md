# game/ts — 游戏逻辑

## 边界

- 只放**游戏规则**：章节/关卡、英雄/编队、资源/奖励、行军目标、战斗触发、结算。
- 不放框架/战斗/世界能力：那些在 `upstream/`。
- 不直接 import `upstream/simple-server/logic/ts/src`（tslua rootDir 限制）；用 overlay。

## 结构

```text
game/ts/src/
├─ core/                 # 零运行时依赖的纯逻辑（Node 可直测）
│  ├─ battle_core.ts     # 6v6 计划/9×9 阵型/奖励/战报摘要（P0.4/P0.5）
│  ├─ army_core.ts       # P1 军团 source/行军/到达事实/6 source（路线 2）
│  └─ stage_core.ts      # 关卡/阵容校验/奖励计算（待实现）
└─ service/
   └─ campaign_srv.ts    # 服务装配：Mongo/battle_orch/worldsim（P0.5 + P1.1）
```

- `core` 不允许 import skynet/sngo/db；用纯函数 + 注入。
- `service` 用框架的 `ServiceApp`/`MongoSession`/sngo 客户端。
- 游戏数据用本仓自己的 Mongo 集合（D8），不重载 `RoleData`。

## 构建

见 [docs/02-repo-and-build.md](../../docs/02-repo-and-build.md)：

- `build.ps1` 复制上游 `src/{framework,pb,service,share}` + `game` 到共同根，tslua 编译；
- `build/lua/game/**` 部署到运行时 `logic/lua/game/**`；
- 服务配置 `start = "game/service/campaign_srv.lua"`。

```powershell
powershell -NoProfile -File build.ps1
powershell -NoProfile -File deploy\dev.ps1 -Action all
```

## P0.1 已实现（2026-12-01）

`campaign_srv` hello 已跑通：

1. 继承 `ServiceApp`，启动打 `BOOT_OK` / `CAMPAIGN_READY`；
2. import `framework/skynet`、`framework/core/logger`，验证 overlay 运行时解析；
3. 读取 `campaign_hello` 配置（`deploy/config/campaign.ini`）；
4. 在 gsvip 容器用上游 `logic/lua` + `build/lua/game` 启动成功。
