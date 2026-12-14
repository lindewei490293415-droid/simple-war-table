# 01 · 架构

> 本文是产品架构与权威划分；实现边界见 [02-repo-and-build.md](02-repo-and-build.md)，
> 里程碑见 [03-roadmap.md](03-roadmap.md)。

## 1. 组件

```text
┌──────────────────────────────── Web 客户端（web/，Three.js）──────────────────────────────┐
│ 战争桌（3D 沙盘） · 布阵（9×9） · battle3d 嵌入 · HUD/结算 · 回放控制                    │
└───────────────▲───────────────────────────────▲──────────────────────────────▲────────────┘
                │ JSON/WS                       │ iframe + postMessage          │ HTTP 静态
┌───────────────┴──────────────┐   ┌────────────┴──────────────┐   ┌───────────┴────────────┐
│ BFF（bridge/，Go）            │   │ battle3d（upstream/simple-art）│   │ 静态资源（heroes3d 等） │
│ 登录/会话 · 世界流 · 战斗尾随  │   │ 3D 战斗回放/实时              │   │                          │
│ 游戏 API → campaign_srv       │   └────────────▲──────────────────┘   └──────────────────────────┘
└───────▲───────────────▲───────┘                │ SKRP2 / 注入数据
        │ gRPC/JSON      │ stream                  │
┌───────┴────────┐ ┌─────┴──────────┐   ┌─────────┴──────────┐
│ campaign_srv   │ │ gateway（Go）   │   │ battle-service（Go）│
│ （game/，TS）   │ │ world/battle 流 │   │ 真实战斗 + SKRP2    │
└───▲────▲───────┘ └─────▲──────────┘   └─────────▲──────────┘
    │    │               │ world-data             │ Create/Poll
    │    │        ┌──────┴──────────┐   ┌─────────┴──────────┐
    │    └────────► worldsim（Go）   │   │ battle_orch（TS）   │
    │             │ 城市/NPC/行军    │◄──┤ 编排/结算/恢复      │
    │             └─────────────────┘   └─────────▲──────────┘
    │                                             │ Mongo
    └───────────────────────── Mongo/RoleData ────┘
```

## 2. 权威划分

| 关注点 | 权威 | 说明 |
|---|---|---|
| 世界位置/行军 | **worldsim** | 4000×4000；`WorldSimMove`/A*；gateway `world` 流只读它的快照 |
| 战斗状态 | **battle_orch `world_units`** | camp/unit_id/gx/gy/hp/alive；`battle_hold`/`idle` |
| 玩家元游戏 | **campaign_srv（本仓）** | 英雄/编队/资源/章节/奖励；自己的 Mongo 集合 |
| 战斗呈现 | **SKRP2 → battle3d** | kind 4/5/6/7；实时尾部或回放 |
| 世界呈现 | **gateway `world` 流** | AOI/续传/分片；BFF 转 WS 给浏览器 |

> `world_units.wx/wy` 只作生成/上次位置，**不追每帧移动**（P2-A 实测即如此）；
> 地图位置以 worldsim 为准。

## 3. 数据流

### 3.1 登录 / 世界

```text
浏览器 → BFF 登录 → gate（Login）→ roleId/gate_addr/stream_token
BFF → gateway（stream 连接，D22 票据）→ world 流
BFF → 浏览器（WS：world 快照/增量/通知）
```

### 3.2 行军 / 遭遇

```text
浏览器 → BFF（POST /move）→ campaign_srv → worldsim `WorldSimMove`
worldsim 事件（unit_arrived / 接触）→ campaign_srv → battle_orch `BattleOrchStart`
```

> P1 路线 2（D19）已拍板：campaign 用 `BattleOrchSpawn` 把军团投影到 worldsim，
> gateway 只读 worldsim `--out` 快照；实现/接口/判据见
> [07-p1-wartable.md](07-p1-wartable.md)。

### 3.3 战斗

```text
battle_orch → battle-service（Create/Poll/Abort；fencing）
battle-service → `<bid>.skrp`（kind 1~7，写入 --replay-dir）
battle_orch → gateway `StreamAddBattle`（世界流出现战场锚点）
BFF → 尾随 `.skrp` / 或 gateway `battle:<id>` → 浏览器 → battle3d
```

### 3.4 布阵 / 结算（P0.5 已实现）

```text
浏览器布阵（9×9，我方左 4 列）→ BFF POST /api/battle/start
→ campaign_srv CAMPAIGN_FIGHT：校验 → BattleOrchSpawn ×6（世界锚点固定，gx/gy 来自阵型）
→ BattleOrchStart → 轮询 battle_reports → 返回奖励预览（不落账）
→ BFF CAMPAIGN_REPLAY 分块取 .skrp → server_replay_data.js 热切换 → battle3d
→ 浏览器 POST /api/claim → CAMPAIGN_CLAIM（claims[battleId] 幂等）→ campaign_profiles
```

> P0 dev 通道已由 P1.5 正式服务 API 替代：BFF 经 sngo 业务 gRPC（21039）发
> `Campaign*/Army*/Garrison*`，载荷级 token 鉴权（docs/08-p15-campaign-api.md）。
> 阵型只影响 battle 的 gx/gy，世界坐标保持军队锚点，避免 worldsim spawn 幂等冲突。

## 4. 现有资产（可直接用）

| 资产 | 现状 | 位置 |
|---|---|---|
| 3D 战斗回放 | 53 场 / 1470 单位 / 15485 帧；三画风；自动验收 | `upstream/simple-art/experiments/battle3d` |
| 3D 棋盘 | 9×9 斜俯视、48°、6 单位、HD/像素 | `upstream/simple-art/experiments/arena3d` |
| 英雄资产 | 38 英雄、32.04 MiB、全动作 | `upstream/simple-art/experiments/heroes3d` |
| 真实战斗 | battle-service；SKRP2 kind 4~7 | `upstream/simple-battle-go/internal/battle/{service,replay}` |
| 2D 回放 | `player.html` 13 场/2373 帧 | `upstream/simple-battle/tools/player.html` |
| 战斗编排 | battle_orch N 单位（P0.4，`dda65dd`）；租约/fencing/恢复/outbox | `upstream/simple-server/logic/ts/src/service/battle_orch_srv.ts` |
| 世界模拟 | 城市/NPC/多航点/A*/碰撞/事件/state/WAL | `upstream/simple-battle-go/cmd/worldsim` |
| 世界流 | AOI/断点续传/分片 | `upstream/simple-battle-go/internal/gateway` |
| 战斗对拍 | 37 case / 12701 帧（TS 规格 ↔ Go） | `upstream/simple-battle-go/testdata/conformance` |
| 配置工具 | TSV/YAML → Lua/d.ts/JSON | `upstream/simple-xlsgen` |

## 5. 关键缺口

| # | 缺口 | 影响 | 归属 |
|---|---|---|---|
| 1 | 3D 战争桌场景/美术 | 战略层表现 | 本仓 `web/`（复用 Cinema 管线/英雄资产） |
| 2 | 布阵交互 | 玩家决策 | 已完成 P0.5（`web/lineup.html` 点选/互换/随机）；拖放/英雄池后置 |
| 3 | campaign_srv | 游戏规则/成长 | P0.5 已有布阵/开战/档案/发奖；章节/成长待做 |
| 4 | 实时 3D 战斗 | 最大亮点 | 上游 `simple-battle-go`（Flush）+ 本仓 BFF + 上游 `simple-art`（注入 API） |
| 5 | ~~battle_orch 多单位~~ | 6v6 已通（P0.4）；20v20/101 单位待验 | 已完成（`simple-server dda65dd`） |
| 6 | BFF / 公共 streamclient | Web 接入 | 上游 `simple-client`（公开包）+ 本仓 `bridge/` |
| 7 | 世界权威一致性 | 位置/战斗态 | 按 §2 分工，不强行合并 |
| 8 | Fyne 世界尺寸 4000×3000 vs 4000×4000 | 若用 Fyne | 上游 `simple-client`；本仓主客户端是 Web |

### battle_orch 多单位：已完成（P0.4）

- 上游 `dda65dd`：`OnStartBattle` 接 N 个 source（两阵营）；`SortOrchUnits` 按 camp/source
  排序；`pair_key` 用排序后的 unit 列表；`rec.units` 按 camp 排序，`MapBattleResult` 映射对齐。
- `battle_orch_core.ts` `BuildTeams` 本来就按 camp 聚合 N 个单位，未改状态机。
- 实跑：campaign_srv 播种 3+3 → `BattleOrchStart` 8 个参数 → battle 900027 6 单位 112 帧。

### 实时 3D 的三条路

1. **SKRP2 实时尾部（推荐）**：录制器当前 `bufio.Writer` 只在 `Close` Flush
   （`internal/battle/replay/replay.go`）；加每帧 Flush / `--replay-live`，BFF tail
   kind 4/5/6/7，增量转 battle3d 帧，0.5~1s 延迟。语义完整，与回放同源。
2. **gateway `battle:<id>` 流 + 名册**：用 `StreamFrame`/`BattleEffectDelta`，名册来自
   kind 4/7 或 BattleInfo；复用串流/AOI，但缺逐条伤害/治疗。
3. **混合**：世界走 gateway 流（AOI/续传），战斗走 SKRP2 尾部（全语义）。

## 6. 技术力矩阵

| 层 | 能力 | 观众看到 |
|---|---|---|
| 战争桌 | worldsim + gateway AOI/续传 + 协议 | 实时行军/视野/断线恢复 |
| 布阵 | arena3d + heroes3d + 配置 | 9×9 拖放、职业/技能/克制 |
| 战斗 | battle-service + battle_orch + SKRP2 + battle3d | 真实自动战斗、3D 技能/死亡/战损 |
| 实时 | SKRP2 尾部/网关流 + BFF | 边打边看、镜头切换 |
| 元游戏 | campaign_srv + Mongo + xlsgen | 招募/升级/章节/奖励/存档 |
| 跨语言 | TS 规格 ↔ Go 运行时 37 case 对拍 | 确定性、可回放、可验证 |

> 调研与证据源头：`upstream/simple-server/docs/governance/proposals/2026-12-01-war-table-3d.md`。
