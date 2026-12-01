# game/ts — 游戏逻辑

## 边界

- 只放**游戏规则**：章节/关卡、英雄/编队、资源/奖励、行军目标、战斗触发、结算。
- 不放框架/战斗/世界能力：那些在 `upstream/`。
- 不直接 import `upstream/simple-server/logic/ts/src`（tslua rootDir 限制）；用 overlay。

## 结构（建议）

```text
game/ts/src/
├─ core/                 # 零运行时依赖的纯逻辑（Node 可直测）
│  ├─ stage_core.ts      # 关卡/阵容校验/奖励计算
│  └─ ...
└─ service/
   └─ campaign_srv.ts    # ServiceApp 装配：Mongo、RPC、worldsim/battle_orch 调用
```

- `core` 不允许 import skynet/sngo/db；用纯函数 + 注入。
- `service` 用框架的 `ServiceApp`/`MongoSession`/sngo 客户端。
- 游戏数据用本仓自己的 Mongo 集合（D8），不重载 `RoleData`。

## 构建

见 [docs/02-repo-and-build.md](../../docs/02-repo-and-build.md)：

- `build/ts/src/{framework,game}` 共同根；tslua 编译；
- `build/lua/game/**` 部署到运行时 `logic/lua/game/**`；
- 服务配置 `start = "game/service/campaign_srv.lua"`。

## 第一个任务

`campaign_srv` hello：

1. 继承 `ServiceApp`，启动打日志；
2. import 一个 framework 模块（验证 overlay 的运行时解析）；
3. 能连 Mongo / 读一个配置；
4. 在容器里用上游 `logic/lua` + `build/lua/game` 启动成功。

> 真实 framework 全量 overlay 编译通过，是 P0.1 的硬判据。
