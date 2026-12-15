# content — 游戏参数与内容

## D1 运行时参数（`content/params.json`）

> `docs/09-demo-review.md` P22 / #046 / #068：奖励、阵型、敌方阵容、关卡锚点、阈值与时序
> 集中在 `content/params.json`（唯一真源），不再散落在 TS/JS。

- **加载**：`campaign_srv` 启动读 env `campaign_params_file`（`deploy/config/campaign.ini`
  默认 `/app/simple-server/config/params.json`，由 `deploy/dev.ps1` 从本文件同步）；
  读盘失败/校验失败回退内置 `DEFAULT_PARAMS` 并写错误日志。
- **校验**：`game/ts/src/core/params_core.ts` 的 `NormalizeParams`（零运行时依赖）：
  缺字段、类型错、越界、未知 key 全部报错且不抛异常；`DEFAULT_PARAMS` 必须与
  `content/params.json` 逐字段一致（`game/ts/test/params_core.test.mjs` 守护）。
- **热重载**：`POST /api/params/reload`（BFF → campaign `CampaignParamsReload`）重读文件，
  成功返回新参数与 `reloads+1`，失败返回 `ERR|params_invalid:...` 并保留旧参数——
  无需重启 campaign、无需重编 overlay。`GET /api/params` 返回当前生效参数；
  调试控制台有 `CAMPAIGN_PARAMS` / `CAMPAIGN_PARAMS_RELOAD`。
- **web 读取**：`web/params.js` 启动时 `GET /api/params`（失败用内置兜底，
  单测保证兜底与文件一致）；`?debug=1` 的 F5 也走热重载；table/lineup 消费
  `formations` / `default_formation` / `enemy_lineup` / `lineup_initial_placement` /
  `limits` / `contact_radius` / `rewards`（奖励显示与 F3 测试态）。

### 字段（schema_version = 1）

| 字段 | 内容 | 消费方 |
|---|---|---|
| `world.size` | 世界边长（4000） | `ValidateMarch` / 战争桌 |
| `world.army_home` | 军团初始/归位锚点 `{x,y}` | `ArmySpawnPlan` / campaign |
| `world.contact_radius` | 到达据点可开战距离 | `InContact` / 战争桌 `engageReady` |
| `world.march_formation_spacing` | 行军/出生队形间距 | `ArmySpawnPlan` / `GarrisonSpawnPlan` / `MarchTargets` |
| `world.stage_anchors` | 据点到关卡锚点（1..N，和 `deploy/world/p1.initial.json` 城市坐标对齐） | `StageAnchor` / campaign |
| `rewards.win/lose/draw` | `{gold, exp}` 奖励表 | `RewardFor` / campaign claim 与战报预览 |
| `battle.player_anchors` / `enemy_anchors` | 6v6 世界锚点（各 3 对） | `BuildPlanFromLineup` |
| `battle.player_formation` / `garrison_formation` | 世界投影初始 gx/gy（3 对） | `ArmySpawnPlan` / `GarrisonSpawnPlan` |
| `battle.enemy_lineup` | 敌方 3 单位（`unit_id` 4..6，敌方半场 col 4..8） | `BuildEnemyLineup` / 布阵页 |
| `battle.formations` | 阵型预设 `[{id, lineup}]`（9×9，unit_id 1..3，我方半场 col 0..3） | 战争桌阵型按钮 |
| `battle.default_formation` | 战争桌默认阵型 id | 战争桌初始选择 |
| `battle.lineup_initial_placement` | 布阵页初始 3 格 | 布阵页初始棋盘 |
| `limits.battle_result_wait_sec` | campaign 等战报上限（替代旧 `campaign_result_wait`，默认 60s） | campaign `WaitReport` |
| `limits.battle_retry_ms` / `battle_deadline_ms` / `pending_ttl_ms` | 布阵页重试间隔 / 开战总上限 / 刷新续取 TTL | 布阵页 intent bus |
| `limits.events_poll_ms` / `army_poll_ms` / `pending_tick_ms` / `ws_reconnect_ms` | 战争桌事件/军团/pending 重绘/WS 重连时序 | 战争桌 |

> 新增阵型需同步宿主文案 `wt.table.formation.<id>` / `<id>Sub`（`web/messages.zh-CN.js`）。
> 改 `world.size`/`stage_anchors` 前先核对 `deploy/world/p1.initial.json` 城市坐标；
> 热重载会更新逻辑参数，但战争桌地面/网格几何取页面启动值（需刷新页面）。

### 改参判据（可复跑）

```text
node --test game/ts/test/*.test.mjs e2e/*.test.mjs
powershell -NoProfile -File e2e/p1.ps1
```

`p1.ps1` 末尾的 `Invoke-ParamsHotReloadCheck` 会把容器 `config/params.json` 的
`limits.pending_tick_ms` 改成 +111，调用 `/api/params/reload`，断言返回值与 reloads 变化、
campaign PID 不变，再恢复并再次 reload。

## 表（计划：xlsgen）

| 表 | 内容 |
|---|---|
| `hero` | 英雄 id/职业/初始属性/成长/技能组/解锁 |
| `stage` | 章节/关卡/敌方阵容（unit_id/gx/gy）/地形/奖励 |
| `chapter` | 章节顺序/解锁条件/首通奖励 |
| `reward` | 经验/资源/掉落权重 |

- 战斗单位/技能基础数值继续用
  `upstream/simple-battle-go/configs/battle/v0.15.0`；
  本目录只做 `hero → unit_id/skill/stage` 的映射与玩法数值，不复制内核表。
- 源：TSV + YAML schema（`simple-xlsgen`）。
- 生成：JSON/Lua/d.ts；当前运行时参数先走 `params.json`，后续由 xlsgen 托管生成。

## 纪律

- 源文件入库；生成物按约定入库或构建。
- 改数值必须能重跑校验单测；关卡要能被 e2e 选中。
- 不在代码里硬编码关卡/奖励数值。
