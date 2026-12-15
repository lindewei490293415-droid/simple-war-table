# 04 · 交接（2026-12-02）

> 新会话请先读完本文，再读 [02-repo-and-build.md](02-repo-and-build.md) 与
> [05-decisions.md](05-decisions.md)。本仓已有 **P0.1~P0.6 完整回路**（overlay、world 流、
> battle3d 回放、真实 6v6、布阵/结算、一键 e2e），其余能力仍在 `upstream/`。
> **P1 已拍板路线 2**（worldsim 世界权威），设计见 [07-p1-wartable.md](07-p1-wartable.md)。

## 1. 本轮做了什么

1. 完成两轮调研：
   - v1 推荐 Fyne/2D SLG（错误：漏看 `simple-art` 的 battle3d/arena3d/heroes3d）。
   - v2 改为 **WAR TABLE · 3D 远征**：战争桌 + 布阵 + battle3d + 元游戏。
   - 调研源头：`upstream/simple-server/docs/governance/proposals/2026-12-01-war-table-3d.md`。
2. 确认仓库前提：
   - 新建 **`simple-war-table`** 产品/装配仓（不是 monorepo/fork）。
   - 游戏逻辑用 **overlay**（共同根）编译，留在产品仓。
   - BFF 用上游 **公共包（login + stream）**（不 import `internal`；D14）。
3. 建仓：目录骨架、README/AGENTS、设计文档、`versions.json`、六个上游 submodule。
4. P0.1 overlay hello 跑通（2026-12-01）：
   - `build.ps1`：复制上游 `src/{framework,pb,service,share}` + 本仓 `game`，tslua 全量编译；
   - `campaign_srv` hello + `deploy/dev.ps1`（build/sync/start/stop/status）在 `gsvip` 启动。
5. P0.3 battle3d 静态回放跑通（2026-12-01）：
   - `bridge/` Go BFF：启动时把 `go_replay_920.skrp` 转成 `server_replay_data.js` 并动态提供；
   - `web/` 同源 iframe + HUD；浏览器实测 20 单位/295 帧、零错误、canvas 全亮。
6. P0.2 BFF 登录/世界跑通（2026-12-01）：
   - `simple-client cc36dfb` 公共包 `pkg/gateclient`/`pkg/streamclient`；
   - `bridge/` 登录 gate、订阅 gateway `world`，WS 推 hello/关键帧/增量；
   - 浏览器 `world.html`：role 26045、72 实体、frames 4→19、console 零错误。
7. P0.4 真实 6v6 跑通（2026-12-01）：
   - 上游 `simple-server dda65dd`：`battle_orch` 开战入口接 N 个 source（两阵营）、
     `SortOrchUnits` 按 camp/source 排序、`pair_key` 用排序列表；产品 bump `ff0242d`；
   - `game/ts/src/core/battle_core.ts`（纯逻辑：3+3 播种计划、payload、战报摘要）+
     `campaign_srv` 调试命令；`node --test` 3/3、overlay 编译 211 Lua；
   - 实跑：`CAMPAIGN_6V6` → battle 900027，`CAMPAIGN_REPORT` 6 单位/2 阵营/4 击杀/
     112 帧/finalHash `0235e51d`；`build/replay/900027.skrp` 41 KB（badRecords=0）；
   - battle3d：`http://127.0.0.1:18080/`（BFF `-skrp build/replay/900027.skrp`）
     units 6 / frames 112 / `__b3dErrors=[]` / `checkRendered().lit=9216/9216`，末帧 111 可渲染。
8. P0.5 布阵 + 结算跑通（2026-12-02）：
   - `battle_core.ts`：9×9 阵型校验/解析、阵型→6 单位计划（世界锚点不动，只改 gx/gy）、
     奖励表；`node --test` 8/8；
   - `campaign_srv`：`CAMPAIGN_FIGHT`（request_id 幂等）/`CLAIM`/`PROFILE`/`RESET`/`REPLAY`
     （6 KB 分块），档案写 `campaign_profiles`；overlay 211 Lua；
   - `bridge/`：`POST /api/battle/start`、`POST /api/claim`、`GET /api/profile`；
     开战后分块取回 `.skrp` → 转码 → 热切换 `server_replay_data.js`；
   - `web/lineup.html`：9×9 棋盘（左 4 列）+ 3 英雄 + 随机 + 开战 + 结算 + 领奖；
   - 实测 900031：胜利 / 101 帧 / 6 单位；lineup 页金 130→230、经验 40→70；
     重复 claim `replayed=true` 且数值不变；分块 `.skrp` md5 与容器一致。
   - 慢战斗修复（2026-12-02）：216 帧那场耗时 ~22s，原 20s 上限误报 `report_timeout`；
     campaign 等待改 `campaign_result_wait=60`，BFF 对 pending/timeout 返回 504 + `battle_id`，
     lineup 页用同一 `request_id` 每 4s 重试（最长 120s），并把请求存 localStorage，
     刷新后自动续取。实测同阵型 20.3s 成功；刷新中途页面能取回 900042。
9. P0.6 一键 e2e 跑通（2026-12-02）：
   - `e2e/p0.ps1`：容器/campaign/21038 隧道/BFF 自动补齐 → 开战 → 断言战报/回放/档案 →
     重复 claim 与重复 request_id 幂等 → headless battle3d → PASS 行 + 截图；
   - `e2e/battle3d_check.mjs`：零依赖 CDP（Node ≥22），断言 `__b3dReady`/`__b3dErrors`/
     scenario/units/frames/`checkRendered`/末帧可渲染/资源 4xx；
   - 实测 900036（负/103 帧）与 900037（胜/113 帧，脚本冷启动 BFF）均 PASS，
     截图 `build/e2e/9000xx.png`，汇总 `build/e2e/last.json`。
10. P1 路线 2 拍板（2026-12-03）：
   - 世界权威 = worldsim；campaign 用 `BattleOrchSpawn` 投影军团，行军走 `WorldSimMove`；
     gateway 只读 `--world-data` 快照；
   - 遭遇由 campaign 显式触发 6v6（`auto_encounter=0`）；阵型用上游 `BattleOrchDeploy`；
   - 设计/接口/判据/任务拆解见 [07-p1-wartable.md](07-p1-wartable.md)；
   - 纯逻辑 `game/ts/src/core/army_core.ts` + 8 个单测已落（`node --test` 16/16，
     overlay 212 Lua）。
11. P1.0 世界接线跑通（2026-12-03）：
   - 上游 `simple-battle-go 7e50be1`：gateway `--role-units`（默认 true；P1 传 false）；
   - `deploy/world/p1.initial.json`（6 城市 + 3 NPC）+ `deploy/p1.ps1`
     （build/sync/start/verify/status/stop/all）；
   - 实测：worldsim 9 单位 → gateway `entities=9`、`role_units=false`；
     worldsim 线控 `spawn 990001` 后 gateway `world data reloaded: entities=10`；
     快照 md5 连续变化（NPC 巡逻）。
12. P1.1 军团/行军跑通（2026-12-03）：
   - campaign 新增 `ARMY_ENSURE/STATE/MARCH/EVENTS/RESET`、`GARRISON_ENSURE`；
     `campaign_profiles.army/garrisons`；`worldsim_rpc_addr` 配置；
   - BFF 新增 `GET /api/army`、`POST /api/march`、`GET /api/army/events`；
   - 实测：sources `1004181..1004183` 从 (2000,2000) 行军到 (2200,2200)，
     events seq 8/9/10 全部 `unit_arrived`，`replayed=true`，不同 rid 行军返回
     `ERR|army_busy`；BFF 三接口均通过；`p1.ps1 -Action army` PASS。
13. P1.2 到达/6v6 跑通（2026-12-03）：
   - 上游 `simple-server 0b8c281`：`BattleOrchDeploy`/`BORCH_DEPLOY`（idle 单位 gx/gy，
     全量校验后写入）；
   - 上游 `simple-battle-go 9040a71`：worldsim request_id 指纹改规范化 JSON
     （修 cjson 键序跨进程导致的 `request_conflict`）；
   - C1：`p1.ps1 -Action battle` 备份并置 `battle_orch_auto_encounter=0`；
   - campaign `ARMY_ENGAGE`（到达校验 → Deploy 6 格 → Start 6 source → 等战报）；
     claim 后军团回 idle、据点按胜负 `defeated`；
   - BFF `POST /api/engage`（复用 `attachReplay`）；
   - 实测：900044~900048 五场 6v6（frames 96~183）；同 rid `replayed=true`、
     `claimed=true`；首胜 900048（col2 rows 0/4/8，183 帧）守军 `defeated=true`，
     再 engage 返回 `garrison_defeated`；`p1.ps1 -Action army` 回归 PASS。
14. P1.3 战争桌跑通（2026-12-03）：
   - `web/table.html/js/css`：Three.js（CDN importmap，同 battle3d）+ 自写轨道相机
     + raycast 点选；登录 → `/api/world/stream` → 实体分类（军团/守军/城市/NPC）→
     点军团 → 点地 `/api/march` → events 轮询确认到达 → 布阵面板（3 预设阵型）→
     `/api/engage` → battle3d iframe → claim；
   - 实体分类约定：军团 `c=0&&lv=1`（worldsim spawn level=1）、守军 `c=1&&lv=1`、
     城市 `c=0&&lv>=2`（world 表）、NPC `c>=4`；BFF omitempty 导致 color=0 缺字段，
     前端按 `(d.c||0)` 判零；
   - world 表更新：城市 level 升至 2~4、NPC color 改 4/5（分类互斥）；
   - `/api/army` 默认改只读（`ARMY_STATE`），`ensure=1` 才投影；`EnsureGarrison`
     只在首次创建时投影（轮询不再打 3 次 worldsim RPC）；
   - BFF campaign Call 对 dial 类失败重试一次（全部命令幂等）；
   - 实测 `e2e/table_check.mjs` PASS：15 实体分类 3/6/3/3、canvas `lit=794/4096`、
     engage 900050 胜/173 帧/iframe 嵌入、领奖 +100/+30、console 零错误、
     截图 `build/e2e/table.png`。
15. P1.4 一键 e2e 跑通（2026-12-03）：
   - `e2e/p1.ps1`：容器 → campaign → worldsim/gateway/battle-service/battle_orch
     （缺哪个补哪个）→ 20031/20035/21038 隧道 → BFF → `ARMY_RESET`（可重复跑）
     → `e2e/table_check.mjs` → `build/e2e/p1.json` + `table.png`；
   - 参数：`-SkipBrowser`（API 回路）、`-Reset`（stop → sync -Reset → start →
     battle → verify）、`-Rebuild`（dev.ps1 -Action all + p1.ps1 -Action all/battle）、
     `-KeepServices`；
   - 实测：900060/900063（浏览器，胜，145/173 帧，15 实体、`lit=708/4096`、+100/+30）；
     `-SkipBrowser` 900061/900064；`-Reset` 后 900064 PASS；
   - `table_check.mjs` 新增 `--json-out`（机器可读摘要）与 `--log`（UTF-8 日志，
     规避 WinPS 5.1 管道偶发乱码），失败时打印 `replay_error`/`claimMsg`/`lastError`；
   - `table.js` 把 `replay_error` 记进 `state.replayError` 供 e2e 断言。
16. P1.5 BFF↔campaign 正式服务 API 跑通（2026-12-14，偿还 D16）：
   - campaign `StartBizGrpc`：sngo 业务 gRPC（`grpc_port=21039` + `biz_token` 载荷级
     鉴权 fail-closed），16 方法与调试命令 1:1（`CampaignFight/ArmyEngage/...`），
     响应文本与控制台逐字节一致；框架零改动（ServiceApp 已内置 `HandleGrpcBizPush`）；
   - BFF `campaign.go` 重写为 grpc-go 客户端（`sno-json` codec，`Call(cmd,timeout)`
     签名不变 → 调用点零改动；`Unavailable` 重试一次）；`-campaign-token` 新增；
     控制台客户端删除；grpc 钉 `v1.67.1`（对齐 simple-battle-go，go 1.22 不动）；
   - e2e/deploy：隧道 21038→21039，`campaign.ini` 增 `grpc_port/biz_token`；
   - 判据与实测见 `docs/08-p15-campaign-api.md` §4。

17. L1 契约/渲染器/产品投影落地（2026-12-15，docs/18 S1–S4）：
   - simple-ui：S1 契约（`runtime/world-model.js` + 三源 fixtures + `ui check` 第 11 项）、
     S3 渲染器（`runtime/l1/` 名牌/血条/伤害数字/标记，bench 2000 实体 59.9fps /
     CPU p95 8.6~9.2ms / 7 calls，docs/16 §8）、S4 产品对接文档；经 `vendor:web` 同步到
     `web/vendor/simple-ui/runtime/l1/`；
   - 产品：`web/world-projection.js`（world 流 delta → view-model 纯逻辑，D3-b 静态名称映射）+
     `web/table.js` 接 `runtime/l1` 渲染器；`e2e/table_check.mjs` 增加 G3 断言
     （军团名牌存在 / id 跨两段行军稳定 / 位置跟随到达点）；
   - 实测：`node --test e2e/world_projection.test.mjs` 5/5；`[WT-TABLE] PASS` battle=900086
     （23 labels / 10 names / 6 army 名牌 id 稳定、3 个位置更新）；`[WT-LINEUP] PASS`
     battle=900087；`[WT-P1] PASS` gold=980 exp=300。

18. B1 玩家语言/引导 + B3 零素材音效（2026-12-15）：
   - simple-ui（`7539aff`）：HUD/lineup 文案玩家化（第 1~5 步、阵型/结果/回放标签），
     role/同步/异常收进 `?debug=1`；夹具/manifest/截图基线同步（ui check 0/0、语义 197+162、
     基线 12/12）；
   - 产品：阵型/提示/日志结果标签玩家化；pending 显示「已等待 N 秒」；据点 chip 显示
     「据点 N · 已清 x/y」；`web/audio.js`（WebAudio 合成，无音频资产，首次手势解锁，
     M 静音持久化）+ table/lineup 接入；e2e 加音效断言、lineup 战报标签兼容；
   - 实测 `e2e/p1.ps1` PASS：table 900090（战败/123 帧）、lineup 900091（胜/118 帧），
     音效 `played=1`、console/异常为零；`[WT-P1] PASS gold=1240 exp=380`。

19. B2 战争桌反馈 + B4 战报评级/再战/跳过回放（2026-12-15）：
   - B2：实体形状+黑色轮廓、网格降对比、hover 环/指针、点击实体行军、行军路径线、
     到达/攻破环+粒子+微震、领奖飘字；`window.__wt.fx` 暴露 bursts/toasts/path/hover/shake；
   - B4：`battle_core` 增加 `aliveByCamp`/`grade`（S 完胜 / A 大胜 / B 险胜 / C 败退，奖励暂不变）；
     HUD/lineup 显示「评级」，settled 可再战时按钮「再战」，回放可跳过（simple-ui `cbdfa56`）；
   - 实测 `e2e/p1.ps1` PASS：table 900094（胜/评级 B/163 帧，路径、到达演出、跳过回放、
     领奖飘字均触发）、lineup 900095（败/评级 C/80 帧）；`[WT-P1] PASS gold=1500 exp=460`。

20. D1 参数外置 + D2 调试模式（2026-12-15）：
   - D1：`content/params.json`（world/rewards/battle/limits，schema_version=1）+
     `game/ts/src/core/params_core.ts`（`DEFAULT_PARAMS`/`NormalizeParams` 严格校验；
     缺字段/类型错/越界/未知 key 报错且不抛异常，单测守护文件与默认值逐字段一致）；
     `battle_core`/`army_core`/`campaign_srv`/`table.js`/`lineup.js` 消费参数
     （奖励、阵型预设、敌方阵容、锚点、接触半径、等待上限、轮询/重试/续取时序）；
     campaign `OnInit` 读 `campaign_params_file`，新增 `CAMPAIGN_PARAMS`/`CAMPAIGN_PARAMS_RELOAD`
     （biz gRPC 18 方法），重载失败保留旧参数；BFF 新增 `GET /api/params`、
     `POST /api/params/reload`、`POST /api/profile/reset`；`deploy/dev.ps1` 同步
     `content/params.json` 到容器 `config/params.json`；
   - D2：`web/params.js` + `web/debug.js` + `web/debug.css`；table/lineup 的 `?debug=1`
     覆盖层显示 FPS/帧时/实体分类/状态机/L1 stats/阶段耗时/参数源/最近错误；
     快捷键 F1 实体/标签调试、F2 回放 slow→step→normal、F3 跳到结算测试态（synthetic 不落账）、
     F4 一键进军最近未攻破据点（worldsim 权威位置，走真实行军）、F5 热重载参数、
     F6 重置档案；阶段时间戳与等待占比写入 `window.__wt.timings` / `window.__lineup.timings`；
     `table_check` 加 `--shots-dir` 自动阶段截图钩子（`01-ready/02-march_arrived/03-report/04-claim_done`）；
   - simple-ui `8ce6e29`：HUD/lineup 的 `replayFrame.src` 仅在 URL 变化时赋值，修复宿主每次
     world 帧 render 重设 src 导致回放 iframe 反复重载、`__b3dReady` 永不就绪的问题；
   - 实测：`build.ps1` → `total_lua=213 / game_lua=8`；
     `node --test game/ts/test/*.test.mjs e2e/*.test.mjs` → 33/33；
     simple-ui `ui check 0/0`、hud 199 / lineup 164、product 12+12、vendor 16 一致；
     `e2e/p1.ps1` PASS：table 900100（战败/评级 C/145 帧，F1/F2/F4/F5/F6/F3 与调试覆盖层全断言，
     首场耗时 total=46765ms wait=31162ms action=15603ms ratio=0.666）、lineup 900101
     （胜/评级 A/108 帧）；参数热重载 `pending_tick_ms 1000→1111`、reloads 9→10、
     campaign PID 不变后恢复；`[WT-P1] PASS gold=1760 exp=540`。

## 2. 当前状态

| 项 | 状态 |
|---|---|
| 运行代码 | **P0.1~P0.6 完整回路**（campaign/布阵/结算/e2e + world 流 + battle3d） |
| P1 | **路线 2**（worldsim 权威）；P1.0~P1.4 已完成（接线/行军/6v6/战争桌/一键 e2e）；**P1.5 已完成**（BFF↔campaign 正式服务 API，偿还 D16，见 docs/08） |
| 设计/交接文档 | 完成（本目录 + `07-p1-wartable.md`；`09-demo-review.md` 为 sakurai-skill 视角的 demo 评审） |
| L1 世界标签 | S1~S4 已落地（契约/渲染器/产品投影/G3 e2e，docs/18）；S5 评估完成：不换契约（battle3d 保持回放链自绘 HUD，见 simple-ui docs/18 §8） |
| 上游 submodule | 已钉（见 `versions.json` / `git submodule status`） |
| overlay 构建脚本 | 已实现 `build.ps1`（全量 213 Lua；tslua `7.1.0+da9ae99`） |
| BFF / Web | 登录/world、回放、6v6、布阵/发奖、L1 世界名牌、玩家引导/音效、战争桌反馈与战报评级/再战/跳过回放、D1 参数外置/热重载、D2 `?debug=1` 覆盖层/快捷键/耗时观测均已实现；章节/成长未开始 |

## 3. 上游 pin（2026-12-01）

| 仓库 | SHA | 关键能力 |
|---|---|---|
| `simple-server` | `0b8c281` | 框架/gate/stream/battle_orch/存储；battle_orch N 单位 + `BattleOrchDeploy`（P1） |
| `simple-battle-go` | `9040a71` | battle-service/worldsim/gateway + SKRP2 回放消费；gateway `--role-units`、worldsim 台账规范化（P1） |
| `simple-art` | `eb468d4` | battle3d/arena3d/heroes3d |
| `simple-client` | `cc36dfb` | Go 串流库/Fyne + 公共 `pkg/gateclient`/`pkg/streamclient`（D14） |
| `simple-protocols` | `39a8254` | 协议 |
| `simple-xlsgen` | `71a566c` | 配置表工具链 |

> submodule 持有完整 SHA；`versions.json` 是易读摘要。

## 4. 下一步（严格按顺序）

1. **overlay hello**：已完成（2026-12-01，见 §1/§2）。
2. **P0.3 battle3d 静态回放**：已完成（2026-12-01）：
   - `bridge/` 启动时转码 `go_replay_920.skrp`，动态提供 `server_replay_data.js`；
   - `web/` iframe + HUD；20 单位/295 帧、零错误、canvas 全亮。
3. **P0.2 BFF 登录/世界**：已完成（2026-12-01）：
   - 公共包 `cc36dfb`；`bridge/` 登录 gate、订阅 gateway `world`，WS 推 hello/关键帧/增量；
   - 浏览器 `world.html`：role 26045、72 实体、frames 4→19。
4. **P0.4 6v6 真实战斗**：已完成（2026-12-01）：
   - 上游 `battle_orch` N 单位（`dda65dd`）；`campaign_srv` 播种 3+3 → 开战 → 读
     `battle_reports`；`.skrp` 由 battle3d 全帧播放（units 6 / frames 112）。
   - 命令见 §5「P0.4 6v6 联调」；发奖/幂等仍属 P0.5。
5. **P0.5 布阵 + 奖励**：已完成（2026-12-02）：
   - 9×9 棋盘（左 4 列）3 英雄；`POST /api/battle/start` → campaign 播种/开战/等战报；
   - `POST /api/claim` 幂等（`campaign_profiles.claims[battleId]`）；回放分块取回并热切换；
   - 命令/接口见 §5「P0.5 布阵联调」。
6. **P0.6 e2e**：已完成（2026-12-02）：
   - `powershell -NoProfile -File e2e\p0.ps1` 一键跑「布阵 → 开战 → 播放 → 领奖」；
   - 自动起 campaign/隧道/BFF，输出 `[WT-E2E] PASS ...` 与 `build/e2e/<bid>.png`；
   - 无浏览器时 `-SkipBrowser` 或自动 SKIP（不判红）。
7. **P1 战争桌**（下一步，路线 2）：
   - P1.0 世界接线（已完成 2026-12-03）：`deploy/world/p1.initial.json`、
     `deploy/p1.ps1`、worldsim `--out` → gateway `--world-data --world-reload`、
     gateway `--role-units=false`（上游 U1 `7e50be1`）；
   - P1.1 军团/行军（已完成 2026-12-03）：campaign `ARMY_ENSURE/MARCH/EVENTS` +
     `campaign_profiles.army`；BFF `/api/army`、`/api/march`、`/api/army/events`；
   - P1.2 到达/6v6（已完成 2026-12-03）：上游 `BattleOrchDeploy`（U2 `0b8c281`）、
     campaign `ARMY_ENGAGE`、BFF `/api/engage`、`battle_orch_auto_encounter=0`（C1）；
   - P1.3 3D 战争桌（已完成 2026-12-03）：`web/table.*` + `e2e/table_check.mjs`；
   - P1.4 一键 e2e（已完成 2026-12-03）：`e2e/p1.ps1`（浏览器/`-SkipBrowser`/`-Reset`）。
   - 细节/判据/跨仓任务见 [07-p1-wartable.md](07-p1-wartable.md)。

## 5. 环境

- Docker Desktop + 容器 `gsvip`（Exited 不是坏了，`docker start gsvip`）。
- Node 18+（建议 24）、Go 1.22+、PowerShell 5.1、OpenSSH。
- tslua 工具链：`upstream/simple-server/toolchains/` 不入库；本机用
  `F:\workspace_github\simple-server\toolchains\tslua\tslua-go.exe`（`7.1.0+da9ae99`）。
  `build.ps1` 自动探测，也可用 `-Toolchain` / `TSLUA_GO` 指定。
- 端口（参考）：gate 20031、stream 20035、battle 50051/ops 50052、
  worldsim 50060（line）/50061（RPC）、gateway 20035（stream）/50062（ctrl；
  P0.4 无登录链路用 50063）、battle_orch 20037/21037、campaign 21038（调试控制台，
  人工排障）/21039（P1.5 biz gRPC）、
  BFF 18080（dev；8080 被 IDE 占用）。
- **P1 栈拓扑**：Lua/Go 服务全在容器 `gsvip`（worldsim 与 gateway 同容器，共享
  `/app/simple-server/p1/world.live.json`）；宿主机只跑 BFF + 三条 SSH 隧道
  （20031 / 20035 / **21039**）。worldsim→gateway 的 `--world-data --world-reload 1s`
  是 P1 的世界流来源。
- 数据库：Mongo/Redis/etcd 按上游 `config/*.ini`；演示可复用现有实例。
- 容器：`/app/simple-server` 是运行时底座；`logic/lua/game` 初始不存在，由 `deploy/dev.ps1` 同步。
- P0.2 联调：gate 容器 `launcher/gate` + 20031 SSH 隧道 + 宿主机 gateway `--world-synth`；
  完整命令见 `bridge/README.md` 的“本地联调”。
- 开发命令（SSH key `D:/ssh_key/id_rsa`，端口 1000）：

```powershell
powershell -NoProfile -File build.ps1
powershell -NoProfile -File deploy\dev.ps1 -Action all
powershell -NoProfile -File deploy\dev.ps1 -Action status
powershell -NoProfile -File deploy\dev.ps1 -Action stop
powershell -NoProfile -File deploy\p1.ps1 -Action all -Reset   # P1 worldsim→gateway 接线
powershell -NoProfile -File deploy\p1.ps1 -Action battle        # battle-service + battle_orch
powershell -NoProfile -File deploy\p1.ps1 -Action army          # 军团/行军/到达/幂等
powershell -NoProfile -File e2e\p1.ps1                          # P1.4 一键回路（含战争桌）
# 战争桌单跑：容器内 gate（launcher/gate）+ 隧道 20031/20035/21038 + BFF 后
node e2e/table_check.mjs --stage-x 2600 --stage-y 2000 --screenshot build/e2e/table.png
```

P0.2 / P0.3 BFF：

```powershell
cd bridge
go build -o ../bin/wtbridge.exe .
cd ..
.\bin\wtbridge.exe -root . -gate 127.0.0.1:20031
# battle3d: http://127.0.0.1:18080/
# world:    http://127.0.0.1:18080/world.html
```

P0.4 6v6 联调（debug console 在容器内；宿主机经 SSH）：

```powershell
ssh -n -i D:/ssh_key/id_rsa -p 1000 root@127.0.0.1 "bash /app/simple-server/shell/debug_cmd.sh campaign 'dbgcmd :21038 CAMPAIGN_6V6'"
ssh -n -i D:/ssh_key/id_rsa -p 1000 root@127.0.0.1 "bash /app/simple-server/shell/debug_cmd.sh campaign 'dbgcmd :21038 CAMPAIGN_REPORT 900027'"
ssh -n -i D:/ssh_key/id_rsa -p 1000 root@127.0.0.1 "bash /app/simple-server/shell/debug_cmd.sh campaign 'dbgcmd :21038 CAMPAIGN_WAIT 900027|30'"
ssh -n -i D:/ssh_key/id_rsa -p 1000 root@127.0.0.1 "bash /app/simple-server/shell/debug_cmd.sh campaign 'dbgcmd :21038 CAMPAIGN_STATUS'"
```

- `CAMPAIGN_6V6` 每次新开一场，返回 `OK|<battle_id>|<sources>|units=6`；后续命令用这个 id。
- 判据：`CAMPAIGN_REPORT` 返回 `{"units":6,"camps":[0,1],"alive":2,"frames":112,
  "kills":4,"ok":true,"finalHash":"0235e51d"}`（900027 本批实测）。
- `.skrp`：容器 `/app/simple-server/log/replay/<battle_id>.skrp`（battle-service `-replay-dir`）；
  取回本机 `build/replay/`（gitignore，可用 `CAMPAIGN_6V6` 重新生成），BFF 用
  `-skrp build/replay/900027.skrp` 起。
- 复跑前若 `worldsim_spawn_request_conflict`：worldsim 无 `--state` 但 request ledger 残留，
  重启 worldsim 即可；`battle_orch` 报 `usage_source_a` 则是容器 Lua 旧，重跑 `deploy\dev.ps1`。

P0.5 布阵联调（BFF 经调试控制台找 campaign，先建 21038 隧道）：

```powershell
ssh -N -L 21038:127.0.0.1:21038 -p 1000 -i D:/ssh_key/id_rsa root@127.0.0.1   # 单独窗口常驻
.\bin\wtbridge.exe -root . -gate 127.0.0.1:20031 -campaign 127.0.0.1:21038
# 布阵页 http://127.0.0.1:18080/lineup.html
```

```bash
curl -s -X POST http://127.0.0.1:18080/api/battle/start -H 'Content-Type: application/json' \
  -d '{"role":26045,"request_id":"e2e-1","lineup":[{"unit_id":1,"row":4,"col":1},{"unit_id":2,"row":2,"col":2},{"unit_id":3,"row":6,"col":2}]}'
curl -s -X POST http://127.0.0.1:18080/api/claim -H 'Content-Type: application/json' \
  -d '{"role":26045,"battle_id":900031}'
curl -s "http://127.0.0.1:18080/api/profile?role=26045"
```

- 判据：`/api/battle/start` 返回 `ok=true`、`report.units=6`、`play.report.stats.frames>0`；
  `skrp` 为 `<battle_id>.skrp`；`claimed=false`。
- 幂等：同一 `request_id` 再调 → `replayed=true`、不新开战；同一 `battle_id` 再 claim →
  `replayed=true`、`gold/exp` 不变（900031 实测 230/70 两次一致）。
- 慢战斗：campaign 同步等 `limits.battle_result_wait_sec`（默认 60 秒，`content/params.json`）；超时返回 `ERR|report_timeout:<bid>`，
  BFF 映射成 504 `{code:"pending",battle_id}`；UI 用同一 `request_id` 每 4s 重试（≤120s），
  `localStorage["wt.pending"]` 让刷新后继续取回。
- 服务端命令（容器内）：`CAMPAIGN_FIGHT <role>|<rid>|<u,r,c;...>`、
  `CAMPAIGN_CLAIM <role>|<bid>`、`CAMPAIGN_PROFILE <role>`、`CAMPAIGN_RESET <role>`（清档案）、
  `CAMPAIGN_REPLAY <bid>|<chunk>`（6 KB base64 分块）。
- campaign 重启后 BFF 无需重启：每次调用先 `list` 解析 `campaign_srv` 地址。
- BFF 转码用 `build/replay/next-<bid>/` 再原子换入；Windows 偶发目录占用只影响清理，不影响播放。

P0.6 一键 e2e（推荐先跑这个，失败再看上面的分步命令）：

```powershell
powershell -NoProfile -File e2e\p0.ps1                  # 全量（含 headless battle3d）
powershell -NoProfile -File e2e\p0.ps1 -SkipBrowser      # 只跑 API/结算链路
powershell -NoProfile -File e2e\p0.ps1 -Rebuild          # 先 build+sync+重启 campaign
powershell -NoProfile -File e2e\p0.ps1 -KeepServices     # 保留脚本起 BFF/隧道，便于手查
```

- 自动补齐：`docker start gsvip`（如需）→ campaign（未跑则 `deploy/dev.ps1`）→ 21038 隧道 →
  BFF（未跑则自起；默认退出时停掉自己起的进程）。
- 断言链：`units=6` / `camps=[0,1]` / `frames>0` → 回放 `badRecords=0` 且 `.skrp` 落盘 →
  `/api/health` 切到新 battle → 金/经验/场次精确增加 → 重复 claim、重复 request_id 均
  `replayed=true` → battle3d `lit>0`、末帧可渲染、无 4xx（favicon 除外）。
- 产物：`build/e2e/<battle>.png`（60% 帧截图）、`build/e2e/last.json`；PASS 行形如
  `[WT-E2E] PASS battle=900037 frames=113 units=6 gold=520 exp=160 screenshot=...`。
- 无 Edge/Chrome 时浏览器检查 SKIP（不判红）；`WT_BROWSER=<路径>` 可指定浏览器。

## 6. 已知风险 / 阻塞

| 风险 | 说明 | 处理 |
|---|---|---|
| overlay 真实编译 | 已通过 P0.1 全量编译（现 213 Lua）；新增依赖仍需全量编译 | 每次改动跑 `build.ps1` |
| Go internal | 公共包已就绪（`cc36dfb`），BFF 已接入 gate/world 流 | 后续 battle/profile 复用（D4/D14） |
| battle_orch 多单位 | 已扩 N 单位（`dda65dd`）并在 6v6 实跑验证；`rec.units` 按 camp/source 排序 | 20v20/101 单位未验；改多单位先查上游排序契约 |
| battle-service 二进制 | 容器旧二进制没有 `-replay-dir`，会静默不落 `.skrp` | 用 `simple-battle-go` 重编 `GOOS=linux` 并替换（本批已做，备份 `battle-service.pre_p04`） |
| 慢战斗 | 6v6 战报可能 >20s（216 帧实测 ~22s），同步等待时 BFF 串行处理开战 | `limits.battle_result_wait_sec=60`（content/params.json）+ 同 `request_id` 重试/刷新续取；P1 改异步通知 |
| dev 凭据入库 | `deploy/config/campaign.ini` 含私服 Mongo 账号（dev 集群） | 公开仓库/正式环境前改为独立库或凭据注入，不复用生产账号 |
| battle3d 只离线 | P0.3 已用 BFF 动态数据文件绕过；无实时/追加 API | 实时注入留 P2（D10/D15） |
| BFF↔campaign 通道 | **已解决（P1.5，2026-12-14）**：sngo 业务 gRPC 21039 + 载荷级 token（`biz_token`），fail-closed；BFF 控制台客户端已删除 | docs/08-p15-campaign-api.md；21039 不要在公网暴露 |
| 发奖幂等 | 以 `campaign_profiles.claims[battleId]` 为键；单 campaign 实例 | 多实例前改成 `FindOneAndUpdate` 原子发奖 |
| 档案增长 | `requests/claims` 无上限（每场一条） | P3 滚动归档；P0 量级无影响 |
| gate 在容器 | 20031 未映射到宿主机 | 本地 SSH 隧道（见 §5 / `bridge/README.md`） |
| 世界权威 | worldsim 位置、battle_orch 战斗态 | 按 01 §2 分工，不合并（D19） |
| P1 gateway 自带军团 | 已解决：上游 U1 `--role-units=false`（`7e50be1`），P1.0 实测 `role_units=false` | P1 栈统一传 false |
| P1 阵型更新 | 已解决：上游 U2 `BattleOrchDeploy`（`0b8c281`），campaign engage 先 Deploy 6 格 | P1.2 实测 |
| P1 自动遭遇 | 已解决：C1 `auto_encounter=0`（`p1.ps1 -Action battle` 备份+sed 容器配置） | P1.2 实测 |
| worldsim 幂等键序 | cjson 键序跨进程不稳曾致 `request_conflict` | 已修（`9040a71` 规范化 JSON）；升级前旧台账清一次 |
| P1 守军平衡 | 守军 4/5/6 强于玩家 1/2/3，多数阵型为负 | col2 rows 0/4/8 可胜；数值调参留 P3 内容表 |
| P1 快照延迟 | worldsim `--out` 1s 级 | P1 可接受；P2 换实时尾部 |
| worldsim 跨 run 不回 home | `ARMY_RESET` 只清 campaign 记账；worldsim 单位仍停在上次到达点（`p1.ps1` 默认不 `-Reset`） | e2e 断言位移时先走中转点再回据点（`table_check` 已如此）；要干净世界用 `p1.ps1 -Reset` |
| 世界域名称（D3） | gateway 世界流把 source_index 重映射成稠密 client index，流里没有 source_index | 产品按实体事实（classify+level）静态映射 `wt.world.name.*`；上游 worldsim `name_key`（D3-a）落地后替换 `nameKeyForEntity` |
| BFF 转码 exit 5 | BFF 由 **agent/CI 工具会话**拉起时，它 spawn 的 `server_replay.mjs` 可能 `exit status 5` 且无 stderr（会话结束后子进程被拦截）；同一会话内起的 BFF 正常 | 转码失败先看 `build/bff.log`；BFF 请在**普通终端**（或同一命令会话内）启动，`-node` 用绝对路径 |
| P1 行军 `eta_ms=0` | `eta_ms` 是 worldsim `remain_ms` 汇总；单位已在目标点时为 0 | 不要用 `eta_ms>0` 判到达；轮询 `/api/army/events` 看 `status=idle`+`pos` |
| Fyne 尺寸 | 4000×3000 vs 4000×4000 | 本仓主客户端是 Web；Fyne 仅调试 |
| 两条 CI | 能力仓/产品仓 | 产品 e2e 是唯一可信验收 |

## 7. 待拍板 / 开放问题

- **BFF 依赖**：已实现（`simple-client cc36dfb` 公共包，D14）。
- **P0.3 注入**：已实现（`bridge/` 动态生成 `server_replay_data.js`，D15）。
- **6v6**：已拍板 P0 先常规 6v6；20v20/101 单位后置（battle3d 已验证 101）。
- **布阵交互**：P0.5 先点选/互换 + 随机（`web/lineup.html`）；拖放/英雄池/克制提示后置。
- **战争桌世界模型**：已拍板路线 2（D19）——连续世界坐标（worldsim 4000×4000），
  3D 表现先程序化低模；节点式不再作为 P1 前提。
- 战斗实时是**必须**还是 P0 先离线回放？
- 产品是否公开仓库/是否加 License？

## 8. 新会话检查清单

```bash
git status -sb
git submodule status
git submodule update --init --recursive    # 含 simple-server 的 protocols/skynet
node -v && go version
docker ps | grep gsvip || docker start gsvip
curl -s http://127.0.0.1:18080/api/health    # BFF（P0.2~P0.5，可选）
curl -s "http://127.0.0.1:18080/api/profile?role=26045"   # campaign 通道（需 -campaign + 21039 隧道 + -campaign-token）
powershell -NoProfile -File e2e\p0.ps1 -SkipBrowser        # 一键回路（P0.6）
```

- 先读 `docs/04-handover.md`（本文）→ `docs/02-repo-and-build.md` → `docs/05-decisions.md`。
- 不要修改 `upstream/**`；需要上游改动时，先在上游仓提交，再 bump。
- 每批次完成即 commit + push（精确 `git add`，中文提交信息，写清判据）。
- 并行会话：提交前先 `git status`/`git log`，避免覆盖他人改动。

## 9. 调研源头

- `upstream/simple-server/docs/governance/proposals/2026-12-01-war-table-3d.md`
  （v2 调研 + 仓库组织建议）。
- 更早的 v1（Fyne/2D）：`2026-12-01-playable-demo-direction.md`，已被 v2 取代，保留过程。

> 产品设计从本仓开始以本目录为准；`simple-server` 的提案保留为源头留痕。
