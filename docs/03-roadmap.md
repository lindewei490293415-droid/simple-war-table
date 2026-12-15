# 03 · 路线图

> 顺序是"表现/验证优先"，不是成本优先。每个里程碑都要有可复跑的判据。

## P0 · 3D 战役（先让回路成立）

目标：选阵容 → 真实 6v6 → `battle3d` 全帧播放 → 奖励落库；可重复玩 3 关。

| 任务 | 内容 | 验收 |
|---|---|---|
| P0.1 overlay hello（已完成 2026-12-01） | `build/ts/src/{framework,pb,service,share,game}` 共同根；hello `campaign_srv` | tslua 全量编译 210 Lua；容器 `[CAMPAIGN] BOOT_OK` + `CAMPAIGN_READY` |
| P0.2 BFF 登录/世界（已完成 2026-12-01） | `bridge/` 登录 gate、连 gateway、WS 推 world；公共包 `simple-client cc36dfb` | role 26045；world 72 实体；WS 关键帧 + 增量，frames 4→19 |
| P0.3 battle3d 静态回放（已完成 2026-12-01） | BFF 把 `.skrp` 动态转成 `server_replay_data.js`（D15）；`web/` iframe + `__b3d` | `go_replay_920` 20 单位/295 帧；`__b3dReady=true`、`errors=[]`、`lit=9216/9216` |
| P0.4 真实 6v6（已完成 2026-12-01） | 上游 `battle_orch` 扩 N 单位；`campaign_srv` 播种 3+3 → 开战 → 读 `battle_reports`；产出 `.skrp` | `battle_reports` 6 单位/2 阵营/4 击杀；battle3d 播这场（units 6 / frames 112 / errors 0） |
| P0.5 布阵 + 奖励（已完成 2026-12-02） | 9×9 布阵页；`POST /api/battle/start` → campaign 播种/开战/等战报；`POST /api/claim` 幂等发奖；回放热切换 | 点选布阵 → 开战 → battle3d 播新战报 → 领奖；重复 claim 不入账（900031：胜/101 帧，金 130→230） |
| P0.6 e2e（已完成 2026-12-02） | 一键脚本：起服务 → 布阵开战 → 转 battle3d → 浏览器验收 | `e2e/p0.ps1` PASS：900037 胜/113 帧，`lit=9216/9216`，重复 claim 不入账，截图落 `build/e2e/` |

> **P0 已完成（2026-12-02）**：布阵 → 真实 6v6 → battle3d 全帧播放 → 结算发奖（幂等），
> `e2e/p0.ps1` 一键复跑；下一阶段是 P1 战争桌。

### P0 的关键上游改动

- `simple-server`：`battle_orch` 开战入口支持 N 个单位——已完成（`dda65dd`：`OnStartBattle`
  接 N 个 source、`SortOrchUnits` 按 camp/source 排序、`pair_key` 用排序列表、`rec.units`
  按 camp 排序、gate GM 多参数）。
- `simple-battle-go`：录制器每帧 Flush / `--replay-live`（P0.3 可先离线，P2 再实时）；
  P0.4 用的 battle-service 需带 `-replay-dir`（旧镜像二进制没有，已重编安装）。
- `simple-client`：公共包已完成（`cc36dfb`：login + `streamclient`；D4/D14）。
- `simple-art`：P0.3 已用 BFF 动态数据文件，不改 battle3d；实时/注入 API 留 P2。

## P1 · 战争桌

目标：3D 沙盘 + worldsim 行军 + 据点/遭遇 + 回桌。**路线 2 已拍板（D19）**：
世界权威在 worldsim，gateway 只读快照；玩家军团由 campaign 投影并行军。
设计与接口见 [07-p1-wartable.md](07-p1-wartable.md)。

| 任务 | 内容 | 验收 |
|---|---|---|
| P1.0 世界接线（已完成 2026-12-03） | `deploy/world/p1.initial.json`；`deploy/p1.ps1`；worldsim `--out` → gateway `--world-data --world-reload`；gateway `--role-units=false`（U1 `7e50be1`） | 实测 worldsim 9 → gateway `entities=9`；活体 spawn → `entities=10`；`role_units=false`；快照 md5 连续变化 |
| P1.1 军团/行军（已完成 2026-12-03） | campaign 持久军团（`ARMY_ENSURE/MARCH/EVENTS`）+ `campaign_profiles.army`；BFF `/api/army`、`/api/march`、`/api/army/events` | `p1.ps1 -Action army` PASS：3 source 到达 (2200,2200)、`replayed=true`、`army_busy` |
| P1.2 到达/6v6（已完成 2026-12-03） | 上游 `BattleOrchDeploy`（U2 `0b8c281`）；campaign `ARMY_ENGAGE`；BFF `/api/engage`；`battle_orch_auto_encounter=0`（C1） | 900044~900048 五场 6v6；同 rid `replayed=true`；首胜 900048 守军 `defeated=true`；`p1.ps1 -Action army` 回归 PASS |
| P1.3 3D 战争桌（已完成 2026-12-03） | `web/table.*`（Three.js 沙盘 + world WS + 点选/下令）+ `e2e/table_check.mjs` | headless PASS：分类 army3/city6/npc3/garrison3、engage 900050 胜/173 帧、console 零错误、截图 |
| P1.4 一键回路（已完成 2026-12-03） | `e2e/p1.ps1`：编排容器/campaign/世界栈/隧道/BFF → `ARMY_RESET` 清记账 → 战争桌浏览器检查（行军→到达→布阵→6v6→battle3d→领奖）→ `build/e2e/p1.json` | `[WT-P1] PASS` + 截图；实测 900060/900063（胜，145/173 帧）、`-SkipBrowser` 900061/900064、`-Reset` 900064 均 PASS |

| P1.6 L1 世界名牌（已完成 2026-12-15） | `web/world-projection.js`（world 流 → simple-ui view-model，D3-b 静态名称表）+ `table.js` 挂载 vendor `runtime/l1` 渲染器 + `e2e/table_check.mjs` G3 断言 + `e2e/world_projection.test.mjs` 5 条单测 | `p1.ps1` PASS：L1 名牌绘制 names=10/glyphs=36、军团名牌 id 跨行军稳定、到达后位置跟随；battle 900086 / lineup 900087 |
| P1.7 战争桌反馈 + 战报评级（已完成 2026-12-15） | B2：实体形状/轮廓、hover/路径、到达/攻破演出、领奖飘字、微震；B4：`battle_core` 评级（S/A/B/C）、HUD 评级/再战/跳过回放（simple-ui `cbdfa56`） | `e2e/p1.ps1` PASS：table 900094（胜/评级 B/163 帧，`fx.path/bursts/toasts` 全触发）、lineup 900095（败/评级 C/80 帧） |
| P1.8 参数外置 + 调试模式（已完成 2026-12-15，docs/09 D1/D2） | D1：`content/params.json` + `params_core` 校验；battle/army core 与 table/lineup 消费参数（奖励/阵型/敌方/锚点/阈值/时序）；campaign 启动加载 + `CAMPAIGN_PARAMS(_RELOAD)` 热重载；BFF `/api/params`、`/api/params/reload`、`/api/profile/reset`。D2：`?debug=1` 覆盖层（FPS/帧时/实体分类/状态机/L1/耗时/最近错误）+ F1~F6（实体标签/回放 slow-step-normal/结算测试态/进军据点/重载参数/重置档案）+ `__wt.timings`/`__lineup.timings` 等待占比 + e2e 自动截图钩子 | 单测 33/33；`e2e/p1.ps1` PASS：table 900100（145 帧，total 46.8s / wait 31.2s / ratio 0.666）、lineup 900101（108 帧）；热重载 `pending_tick_ms` 1000→1111 且 campaign PID 不变；simple-ui `8ce6e29`（回放 src 仅变化时赋值） |

> P0.5 的 `CAMPAIGN_FIGHT`（固定 8801~8806）保留为回归用例；`e2e/p0.ps1` 继续守护 P0。

## P2 · 实时 / 无缝

目标：战斗中 0.5~1s 延迟 3D 观战；镜头俯冲；战损/旗帜回写。

- SKRP2 实时尾部（上游 Flush）+ BFF 增量转 battle3d。
- 战争桌 → 战场镜头过渡（同场景或切场景）。
- 战斗结束战损/焦痕/旗帜回到桌面。
- 验收：真实战斗中页面持续播放；延迟 ≤1s；回桌状态一致。

## P3 · 元游戏 / 内容

目标：3 章/15 关可通；英雄招募/升级；内容表可调。

- `content/` 英雄/关卡/章节/奖励表 + xlsgen。
- 英雄池/编队/升级/资源；章节解锁。
- 存档恢复；平衡调参；可选异步 PvP（打对手快照）。

## 非本阶段

- 实时逐单位操作、MMO 开放世界、第二个 3D 渲染器、把上游代码复制进本仓。
- 原生客户端协议（浏览器先走 BFF JSON/WS；有原生客户端再进 `simple-protocols`）。

> 现状/下一步见 [04-handover.md](04-handover.md)。
