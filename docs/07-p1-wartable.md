# 07 · P1 战争桌（路线 2：worldsim 世界权威）

> 状态：**accepted**（2026-12-03，用户拍板路线 2）。
> 本文是 P1 的设计与任务拆解；实现按 §10 的批次推进，判据写在 §9。

## 1. 目标与非目标

**目标（P1 竖切）**：3D 战争桌 → 选中军团 → 点目的地行军 → 到达据点 →
9×9 布阵 → 真实 6v6 → battle3d 播放 → 结算 → 回桌，可重复打 3 个据点。

**非目标**：实时 3D 战斗（P2）、多玩家同世界、完整 world-sim 玩法
（资源/领土/生产）、把 worldsim 的战斗规则搬进本仓。

## 2. 决策

| 编号 | 决策 | 理由 |
|---|---|---|
| **D19** | 世界权威 = **worldsim**；gateway 只读 `--world-data` 快照；玩家军团由 campaign 用 `BattleOrchSpawn` 投影到 worldsim，行军走 `WorldSimMove` | 与 `docs/01` 的权威划分一致；worldsim 已有 state/WAL/A*/事件/接触事实；gateway 的 `--world-data` 已在 P0.4 验证 |
| **D20** | 遭遇后的 6v6 由 **campaign 显式触发**；`battle_orch_auto_encounter=0` | 自动遭遇只支持 **1v1**（`StartBattle([a,b])`），会抢在布阵前开战；6v6 走 `BattleOrchStart` 的 N source 入口 |
| **D21** | 阵型用上游新增 `BattleOrchDeploy` 更新 idle 单位的 `gx/gy`；产品不直接写 `world_units` | `BattleOrchSpawn` 按 `request_id` 幂等，不能改阵型；直接写库会绕过 battle_orch 权威 |

## 3. 权威与数据流

```text
浏览器（web/ 3D 战争桌）
  │ JSON：GET /api/army · POST /api/march · POST /api/engage
  ▼
BFF（bridge/）── biz gRPC 21039（P1.5 正式 API）──► campaign_srv（game/）
                                                ├─ WorldSimMove / WorldSimEvents ──► worldsim:50061
                                                ├─ BattleOrchSpawn / Deploy / Start ─► battle_orch
                                                └─ Mongo：campaign_profiles / world_units / battle_reports
worldsim ── --out world.live.json ──► gateway --world-data --world-reload 1s
                                          │
                                          └─ world 流 ──► BFF WS ──► 浏览器
```

| 关注点 | 权威 | 说明 |
|---|---|---|
| 单位位置/路线/到达事实 | **worldsim** | `WorldSimMove`/`WorldSimEvents`；`--out` 是 gateway 的输入 |
| 战斗可用性/阵营/阵型/战斗态 | **battle_orch `world_units`** | `BattleOrchSpawn`/`Deploy`/`Start`；`status=idle/battle_hold` |
| 角色 → 军团归属/据点/奖励 | **campaign_srv** | 本仓 Mongo 集合（D8） |
| 世界呈现 | gateway `world` 流 | 只读 worldsim 快照，不模拟 |

> 客户端索引 ≠ worldsim source index：gateway 会把 source 重映射成稠密的
> client index。P1 的 `/api/march` 只收世界坐标，source 映射留在 campaign；
> 前端用 `/api/army` 的 `pos` 画“我的军团”，WS 实体作环境呈现。
> **P1.3 补充**：WS 实体可按 color/level 分类（玩家军团 `c=0&&lv=1`、守军
> `c=1&&lv=1`、城市 `c=0&&lv>=2`、NPC `c>=4`；worldsim spawn 固定 level=1，
> BFF 对 color/state 用 omitempty，前端按 `(d.c||0)` 判零）。

## 4. 单位模型与 source 分配

| 实体 | source | 阵营 | unit_id | 数量 |
|---|---|---|---|---|
| 玩家军团 | `900000 + role*4 + slot`（slot 1..3） | 0 | 1..3 | 3 |
| 据点守军 | `800000 + stage*4 + slot`（slot 1..3） | 1 | 4..6 | 3 |

- P0 的 `8801..8806` 保留给 `CAMPAIGN_6V6`/`CAMPAIGN_FIGHT`，不与 P1 复用。
- 同一 role 的 source 稳定（重登幂等）；`BattleOrchSpawn` 的
  `request_id = bos-<world>-<source>` 天然幂等。
- P1 是单玩家竖切：守军 source 按 stage 共享；多玩家同世界前要改成
  `(stage, role)` 维度（P3）。

## 5. campaign 数据模型（`campaign_profiles` 扩展）

```js
{
  role, world_id, gold, exp, battles, wins,
  army: {
    sources: [s1, s2, s3],
    home: { x, y },
    pos: { x, y },                 // 最后一次已知位置（事件/快照）
    status: "idle" | "marching" | "battle" | "defeated",
    march: { request_id, to_x, to_y, started_ms },
    cursor: 0,                     // worldsim 事件游标
    battle_id: 0
  },
  garrisons: {
    "1": { stage: 1, sources: [...], pos: { x, y }, defeated: false, battle_id: 0 }
  },
  requests: { ... },               // 已有：request_id → battle_id
  claims: { ... }                  // 已有：battle_id → reward
}
```

`SaveProfile` 目前 `$set` 固定字段，需要把 `army`/`garrisons` 一并写入
（缺省时补空对象，兼容 P0 档案）。

## 6. 接口

### 6.1 BFF（浏览器唯一入口）

| 方法 | 路径 | 请求 | 返回 |
|---|---|---|---|
| GET | `/api/army` | `?role=&stage=&ensure=1`（默认只读 `ARMY_STATE`；`ensure=1` 首次投影） | `{ok, army, garrisons, profile}` |
| POST | `/api/march` | `{role, request_id, to:{x,y}}` | `{ok, request_id, sources, eta_ms, army}` |
| GET | `/api/army/events` | `?role=&since=` | `{ok, events, next_seq, army}` |
| POST | `/api/engage` | `{role, request_id, stage, lineup:[3]}` | 复用 P0.5 的 `report/reward/skrp/play/profile` |
| GET | `/api/params` | —（campaign `CampaignParams`） | `{ok, source, file, reloads, loaded_ms, params}`（D1 当前参数） |
| POST | `/api/params/reload` | `{}`（campaign `CampaignParamsReload`） | 热重载 `content/params.json`，失败 409 保留旧值 |
| POST | `/api/profile/reset` | `{role}`（campaign `CampaignReset`） | 调试 F6：`{ok, role}` |

错误：`409 busy`（军团在战斗/已行军）、`400 bad_request`、`504 pending`
（同 `request_id` 重试，沿用 D18）。

### 6.2 campaign 调试命令（dev 通道，P1 暂留）

| 命令 | 参数 | 说明 |
|---|---|---|
| `ARMY_ENSURE` | `role\|[stage]` | 幂等投影玩家 3 单位 + 该关守军（`BORCH_SPAWN`） |
| `ARMY_STATE` | `role` | 返回 army/garrisons JSON（无副作用） |
| `ARMY_MARCH` | `role\|rid\|x\|y` | 3 次 `WorldSimMove`（`<rid>.1..3`），按 rid 幂等 |
| `ARMY_EVENTS` | `role\|[since]` | 拉 `WorldSimEvents`，推进 cursor/位置/到达 |
| `ARMY_ENGAGE` | `role\|rid\|stage\|lineup` | `Deploy` → `BattleOrchStart` 6 source → 等战报（已完成） |
| `ARMY_RESET` | `role` | 清 army/garrisons 记账（不删除 worldsim 单位） |
| `GARRISON_ENSURE` | `role\|stage` | 幂等投影据点守军 |
| `CAMPAIGN_PARAMS` | — | 当前参数 + `source/file/reloads/loaded_ms` |
| `CAMPAIGN_PARAMS_RELOAD` | — | 重读 `campaign_params_file` 并校验（失败保留旧值） |

> `ARMY_ENSURE` 只在军团首次创建时投影（之后行军会改变位置，重发 home 载荷会撞
> worldsim `request_conflict`）；守军 `defeated=true` 或在战斗中时跳过重投影。

> `ARMY_*` 与 `CAMPAIGN_*` 的正式通道是 P1.5 biz gRPC（docs/08-p15-campaign-api.md）；
> 21038 调试控制台保留为人工排障入口。

## 7. 时序

### 7.1 首次进入 / 出征准备

```text
BFF GET /api/army?role=26045
→ campaign ARMY_STATE：无 army 则 ARMY_ENSURE
→ BattleOrchSpawn ×3（camp 0，home=(2000,2000)）
→ GARRISON_ENSURE ×3（camp 1，据点=(2600,2000)）
→ worldsim 生成 unit_spawned → --out → gateway → world 流
```

### 7.2 行军

```text
POST /api/march {request_id, to}
→ campaign 校验：idle、目标在世界内、无进行中的 march
→ WorldSimMove ×3（request_id=<rid>.1/.2/.3，目标 y+40*i 保持队形）
→ army.status=marching, march={...}, 保存档案
→ 返回 eta_ms（worldsim remain_ms）
```

### 7.3 到达

```text
BFF GET /api/army/events?since=<cursor>
→ campaign WorldSimEvents {since_seq, limit}
→ 记 unit_arrived；3 个 source 全到 → army.status=idle, pos=目标
→ 返回 events + next_seq；前端据此打开“布阵”入口
```

### 7.4 布阵 → 6v6 → 结算

```text
POST /api/engage {request_id, stage, lineup}
→ campaign 校验 lineup（复用 battle_core.ValidateLineup）
→ BattleOrchDeploy：把 3+3 个 idle 单位的 gx/gy 更新为阵型
→ BattleOrchStart：6 个 source（3+3，两阵营）
→ 等 battle_reports（≤60s，D18）
→ 返回 report/reward/skrp；BFF 分块取回放并热切换
→ POST /api/claim：claims[battleId] 幂等发奖
→ campaign：army.status=idle、garrison.defeated=true（P1 只记状态）
```

### 7.5 回桌

```text
claim 成功 → 前端回战争桌
→ GET /api/army 刷新（军团位置/据点状态/资源）
→ 下一个据点
```

## 8. 世界流接线（P1 栈）

所有 Lua/Go 服务放容器 `gsvip`；宿主机只跑 BFF + 三条 SSH 隧道。

**一键（P1.0 已实现）**：

```powershell
powershell -NoProfile -File deploy\p1.ps1 -Action all -Reset
# build: 交叉编译 gateway/worldsim 到容器；sync: 下发 deploy/world/p1.initial.json
# start: worldsim(50060/50061) + gateway(20035/50062)
# verify: 实体数对拍 + 活体 spawn 触发 reload + 快照移动
```

**P1.1 军团/行军验收**：

```powershell
powershell -NoProfile -File deploy\p1.ps1 -Action battle   # battle-service + battle_orch
powershell -NoProfile -File deploy\p1.ps1 -Action army     # ENSURE → MARCH → EVENTS → 幂等
```

> `-Action battle` 会：同步上游 `battle_orch` Lua（含 `BattleOrchDeploy`）→ 备份并置
> `battle_orch_auto_encounter=0` → 起 battle-service/battle_orch。gateway 需要
> `--battle-addr`（`Start-Gateway` 已带），否则 `StreamAddBattle` 会 unsupported。

**P1.4 一键 e2e（推荐入口）**：

```powershell
powershell -NoProfile -File e2e\p1.ps1                 # 浏览器全回路
powershell -NoProfile -File e2e\p1.ps1 -SkipBrowser    # 只跑 API 断言
powershell -NoProfile -File e2e\p1.ps1 -Reset          # 先重建 worldsim 状态
powershell -NoProfile -File e2e\p1.ps1 -Rebuild        # 先重编 overlay/二进制
```

> 脚本自动补齐：容器 → campaign → worldsim/gateway/battle-service/battle_orch
> （缺哪个补哪个）→ 20031/20035/21039 隧道 → BFF；随后 `ARMY_RESET` 清掉
> 军团/据点记账（不重启 worldsim，可反复跑）→ 战争桌浏览器检查 → `[WT-P1] PASS`。
> 自带起停的隧道/BFF 在退出时停掉（`-KeepServices` 保留）。

手动等价命令（容器内，二进制在 `/app/simple-battle-go/bin`）：

```bash
worldsim \
  --init /app/simple-server/p1/world.initial.json \
  --out  /app/simple-server/p1/world.live.json \
  --state /app/simple-server/p1/world.state.json \
  --tick 100ms --npc-speed 100 --contact-radius 10 \
  --ctrl-listen 127.0.0.1:50060 --rpc-listen 127.0.0.1:50061

gateway \
  --listen 127.0.0.1:20035 \
  --secret ss-local-dev-4f8c1e2a --battle-secret ss-local-dev-4f8c1e2a \
  --battle-addr 127.0.0.1:50051 --ctrl-listen 127.0.0.1:50062 \
  --world-data /app/simple-server/p1/world.live.json --world-reload 1s \
  --world-battles=false --role-units=false
```

- `--listen 20035` 与 `gate.ini` 的 `stream_addr` 对齐（登录响应直接可用）；
  P0.4 的 50063 是无登录的纯服务端链路，两者不冲突。
- `--world-battles=false`：worldsim 已持有战场行（`WorldSimBattle` 写入
  `battle_id`），gateway 不再重复投影。
- `--role-units=false`：关闭 gateway 自带的 2 个玩家军团（上游 U1），
  否则世界流会同时出现 gateway 军团和 campaign 投影的军团。
- 世界初始表 `p1/world.initial.json` 由本仓 `deploy/world/` 提供
  （城市 kind=0、NPC kind=1、state=0/1），P1.0 落。

宿主机：

```powershell
ssh -N -L 20031:127.0.0.1:20031 -p 1000 -i D:/ssh_key/id_rsa root@127.0.0.1
ssh -N -L 20035:127.0.0.1:20035 -p 1000 -i D:/ssh_key/id_rsa root@127.0.0.1
ssh -N -L 21039:127.0.0.1:21039 -p 1000 -i D:/ssh_key/id_rsa root@127.0.0.1
.\bin\wtbridge.exe -root . -gate 127.0.0.1:20031 -campaign 127.0.0.1:21039 -campaign-token wt-dev-token-1
```

## 9. 验收判据

| 阶段 | 判据 |
|---|---|
| P1.0 世界接线（已完成 2026-12-03） | worldsim `--out` 单位数 = gateway `/api/health` 世界实体数（扣除 gateway 自己的角色军团，应为 0）；`world.html` 位置随 worldsim tick 变化。实测：worldsim 9 → gateway `entities=9`、`role_units=false`；活体 spawn 后 gateway `entities=10`；快照 md5 连续变化 |
| P1.1 军团/行军（已完成 2026-12-03） | `/api/army` 3 单位 camp 0；`/api/march` 后 3 个 source 位置单调接近目标；同 `request_id` 重放 `replayed=true`。实测：sources `1004181..1004183` → (2200,2200)，events seq 8/9/10 全部 `unit_arrived`，`army_busy` 生效，BFF 三接口通过 |
| P1.2 到达/6v6（已完成 2026-12-03） | 实测：`ARMY_MARCH` 到据点 → `/api/engage`（900044/45/46/47/48 五场）`units=6/camps=[0,1]/frames=96~183`；同 rid 重放 `replayed=true` 且 `claimed=true`；claim 后军团回 idle；胜场（900048，col2 rows 0/4/8）守军 `defeated=true`，再 engage 返回 `garrison_defeated`；回放 `play units=6` |
| P1.3 3D 战争桌（已完成 2026-12-03） | `web/table.html/js/css`（Three.js + CDN importmap，同 battle3d）：登录 → world WS → 实体分类 → 点选军团 → 点地行军（`/api/march`）→ events 轮询确认到达 → 布阵面板 → `/api/engage` → battle3d iframe → claim。实测 `e2e/table_check.mjs` PASS：15 实体分类 army3/city6/npc3/garrison3、canvas `lit=794/4096`、engage 900050 胜/173 帧/iframe 嵌入、领奖 +100/+30、console 零错误、截图 `build/e2e/table.png` |
| P1.4 一键回路（已完成 2026-12-03） | `e2e/p1.ps1` 一键：容器/campaign/世界栈/三条隧道/BFF 自动补齐 → `ARMY_RESET` 清军团/据点记账 → `e2e/table_check.mjs` 浏览器全回路 → `[WT-P1] PASS` + `build/e2e/{p1,table}.json` + `table.png`。实测：900060/900063（胜，145/173 帧，`lit=708/4096`，15 实体，领奖 +100/+30）；`-SkipBrowser` 走 API 回路（900061/900064）；`-Reset` 全量重建 worldsim 状态后 900064 PASS |

## 10. 任务拆解（每批一个 commit）

| 批次 | 内容 | 验证 |
|---|---|---|
| **P1-doc**（已完成 2026-12-03） | 本文 + D19~D21 + 路线图/交接/端口文档 | 文档一致性检查 |
| **P1-core**（已完成 2026-12-03） | `game/ts/src/core/army_core.ts` + 单测（source/行军/事件/接触/6 source） | `node --test` 16/16、overlay 212 Lua |
| P1.0 | `deploy/world/p1.initial.json`、`deploy/p1.ps1`、gateway `--role-units=false`（上游 U1）、worldsim→gateway 实跑 | 已完成：9 → 9、spawn → 10、`role_units=false` |
| P1.1 | campaign `ARMY_ENSURE/MARCH/EVENTS` + `campaign_profiles.army`；BFF `/api/army`、`/api/march`、`/api/army/events` | 已完成：`p1.ps1 -Action army` PASS；3 source 到达 + rid 幂等 + `army_busy` |
| P1.2 | 上游 `BattleOrchDeploy`（U2）；campaign `ARMY_ENGAGE`；BFF `/api/engage`；`battle_orch_auto_encounter=0`（C1） | 已完成：5 场 6v6 + 幂等 + 首胜清据点 |
| P1.3 | `web/` Three.js 战争桌（城市/据点/军团/相机/点选/下令）+ `e2e/table_check.mjs` | 已完成：分类 army3/city6/npc3/garrison3、engage 900050 胜、console 零错误 |
| P1.4 | `e2e/p1.ps1` 一键回路 + 截图 | 已完成：`[WT-P1] PASS`（浏览器 900063；API 900064） |
| P1.8 | D1 参数外置（`content/params.json` + `params_core` + campaign/BFF 热重载）+ D2 `?debug=1` 覆盖层/F1~F6/阶段耗时/自动截图钩子 | 已完成：单测 33/33；`e2e/p1.ps1` PASS（table 900100 / lineup 900101 / 热重载 PID 不变） |

### 跨仓任务

| 编号 | 仓库 | 内容 |
|---|---|---|
| U1 | `simple-battle-go` | gateway `--role-units`（默认 true；P1 传 false，登录不再建自带军团）。**已完成 `7e50be1`** |
| U2 | `simple-server` | `BattleOrchDeploy`：批量更新 idle 单位的 `gx/gy`（按 source 列表，幂等），供 9×9 阵型使用。**已完成 `0b8c281`** |
| U3（可选） | `simple-battle-go` | worldsim `WorldSimDespawn`：据点清除后移除守军（P1 可先只记 `defeated`，不删单位） |
| C1 | 本仓部署 | `battle_orch_auto_encounter=0` 的配置落地方式（产品 `deploy/config` 覆盖，或上游加开关）。**已完成：`p1.ps1 -Action battle` 备份并 sed 容器配置** |

## 11. 风险与开放问题

- **gateway 自带军团**：已解决（U1 `7e50be1`，P1.0 实测 `role_units=false`）。
- **阵型更新**：已解决（U2 `0b8c281`，`BattleOrchDeploy`）。
- **自动遭遇**：已解决（C1，`p1.ps1 -Action battle` 落地 `auto_encounter=0`）。
- **worldsim 幂等键序**：Lua cjson 键序跨进程不稳定，曾致 `request_conflict`；
  上游 `9040a71` 已改规范化 JSON 指纹（升级前旧台账需清一次，`p1.ps1 -Action build/start` 时处理）。
- **守军平衡**：守军 4/5/6（guard/priest/assassin）强于玩家 1/2/3，col1~3 多数阵型为负；
  实测 col2 rows 0/4/8 可胜（183 帧）。数值/阵容调参留 P3 内容表。
- **快照延迟**：worldsim `--out` 默认 1s 级，行军视觉有约 1s 滞后；P1 可接受，P2 换实时尾部。
- **守军残留**：P1 不删单位，`defeated` 只影响 campaign 逻辑；前端要隐藏/灰化。
- **多玩家**：守军 source 共享、`world_units` 单 world；P1 明确单玩家。
- **dev 通道**：已由 P1.5 正式 API 替代（biz gRPC 21039 + 载荷级 token，
  docs/08-p15-campaign-api.md）；21038 调试控制台仅供人工排障。
- **客户端索引**：world 流的 client index 与 source 不同；前端不要用 source 画单位，
  用 `/api/army.pos` 画自己的军团。

## 12. 与 P0 的关系

P0.5 的 `CAMPAIGN_FIGHT`（固定 8801~8806、每次新开）保留为回归用例；
P1 的 `ARMY_*` 是新的持久军团路径。`e2e/p0.ps1` 继续守护 P0 回路，
`e2e/p1.ps1` 守护 P1 回路，两者互不替代。
