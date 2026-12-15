# 05 · 决策记录（ADR）

> 状态：`accepted`（已确认）/ `proposed`（待验证）。日期均为 2026-12-01。

## D1 · 产品仓 `simple-war-table`

- **决策**：新建产品/装配仓，不把能力仓搬进 monorepo，也不 fork。
- **理由**：能力仓各有独立 CI/历史/职责；产品线需要独立的内容/客户端/部署/验收节奏。
- **替代**：monorepo（合并职责，否）；游戏逻辑放 simple-server（退路，见 D2）。
- **状态**：accepted（用户确认）。

## D2 · 游戏逻辑留在产品仓（overlay 构建）

- **决策**：`campaign_srv` 等游戏 TS 放 `game/ts/src`；用共同根 overlay 编译，
  不塞进 `upstream/simple-server`。
- **理由**：实测 tslua 跨 rootDir 报 `TS6059`；共同根可编译，产物
  `__MODULE__.Import("framework.foo")` 运行时解析到上游 Lua。
- **替代**：游戏服务放 simple-server（技术简单，但产品/框架同版本节奏）。
- **状态**：accepted（用户确认）；真实 framework 首次编译是 P0.1 验收。

## D3 · 上游用 submodule 钉版本

- **决策**：`upstream/` 用 git submodule 钉六个能力仓；后期可改为消费发布产物。
- **理由**：早期需要从源码构建/联调；submodule 钉 SHA 可复现，且不复制代码。
- **替代**：monorepo（否）；只消费发布产物（后期目标）。
- **状态**：accepted。

## D4 · BFF 用公共 `streamclient`

- **决策**：上游 `simple-client` 暴露公共 `streamclient` 包；本仓 `bridge/` 依赖它。
- **理由**：Go internal 规则禁止跨模块 import `internal/stream`；公共包对三方客户端
  也是通用改进。
- **替代**：把 `cmd/gamebridge` 放 simple-client（产品代码进库仓，否）。
- **状态**：accepted（用户确认）；上游实现待排。

## D5 · battle3d 只消费，不复制

- **决策**：`web/` 以 iframe + `postMessage`（或上游注入 API）消费 battle3d；
  不把 3434 行渲染器复制进本仓。
- **理由**：simple-art 是唯一渲染源；复制会双线漂移、收不回上游修复。
- **替代**：fork battle3d（否）。
- **状态**：accepted；注入 API 由上游按需提供。

## D6 · arena3d 是布阵视觉基座

- **决策**：9×9 板/英雄加载复用 arena3d 的视觉资产；拖放/职业/技能/校验在本仓 `web/`。
- **理由**：arena3d 目前只切动作，不是玩法界面；产品交互应归产品仓。
- **状态**：accepted。

## D7 · 内容用 xlsgen，产品表只做映射

- **决策**：英雄/关卡/章节/奖励用 `content/` + `simple-xlsgen`；战斗单位/技能基础表
  继续用上游 battle 配置，产品表只做 `hero → unit_id/skill/stage` 映射。
- **理由**：避免复制内核配置导致数值漂移；配置工具已有多端产出。
- **状态**：accepted。

## D8 · 游戏数据用本仓 Mongo 集合

- **决策**：玩家游戏档案/章节/奖励写本仓自己的集合（如 `wt_profile`），
  不重载 `simple-server` 的 demo `RoleData`。
- **理由**：`RoleData` 是框架演示模型；产品领域数据应独立演进，避免每次加字段都动
  上游协议/状态域。
- **状态**：accepted。

## D9 · battle_orch 多单位在上游扩展

- **决策**：6v6/20v20 需要的多单位开战能力在 `simple-server` 的 battle_orch 扩展；
  本仓不改状态机。
- **理由**：`BuildTeams` 已支持 N 单位；缺的是开战入口/持有-释放/配对键。
- **状态**：accepted；上游任务待排。

## D10 · 实时 3D 优先 SKRP2 尾部

- **决策**：战斗实时用 SKRP2 尾部（录制器每帧 Flush + BFF tail）优先；世界用
  gateway `world` 流。备选是 gateway `battle:<id>` + 名册。
- **理由**：SKRP2 kind 4~7 语义完整（职业/max_hp/逐帧伤害），与回放同源；
  gateway 战斗流缺逐条伤害/治疗。
- **状态**：accepted；上游 Flush 与 battle3d 注入 API 待排。

## D11 · 主客户端 Web 3D

- **决策**：产品客户端是 `web/`（Three.js）；Fyne 仅调试/备选。
- **理由**：battle3d/arena3d/heroes3d 都是 Web/Three.js；Fyne 视觉是验证级。
- **状态**：accepted。

## D12 · 浏览器侧走 BFF JSON/WS

- **决策**：浏览器 API 由 BFF 提供（JSON/WS）；不因每个游戏动作改
  `simple-protocols`。只有原生客户端或核心 gate/stream 变更才动协议仓。
- **理由**：减少跨仓协议 churn；BFF 是产品边界。
- **状态**：accepted。

## D13 · 版本与发布

- **决策**：产品 tag（`v0.x.y`）对应 `versions.json` 的上游 SHA + 内容版本；
  submodule 钉完整 SHA；不用 `latest`/浮动分支。
- **理由**：可复现；两条线独立升级。
- **状态**：accepted。

## D14 · BFF 公共包覆盖 login + stream

- **决策**：上游 `simple-client` 暴露公共包（暂名 `pkg/client`），同时覆盖 gate 登录/协议类型
  与 `streamclient`；本仓 `bridge/` 只依赖该公共包，不 import `internal/**`。
- **理由**：Go internal 同时挡住 `internal/pb`、`internal/frame`、`internal/client`、
  `internal/stream`；只补 `streamclient` 仍无法完成登录。
- **替代**：bridge 放 simple-client（产品代码进能力仓，否）；BFF 自生成 pb（双线产物，暂不采用）。
- **状态**：accepted（用户确认 2026-12-01）；已实现（`simple-client cc36dfb`，bridge 已接入 gate/world）。

## D15 · P0.3 用 BFF 动态生成 battle3d 数据

- **决策**：P0.3 不改 battle3d；BFF 把 `.skrp` 转成 `server_replay_data.js` 并动态提供该路径，
  battle3d 以 iframe/静态方式加载。
- **理由**：battle3d 的 `ALL = window.__BATTLES__` 在页面加载时绑定，且无 `postMessage`/
  追加 API；动态文件零上游改动，也与 P2 实时注入解耦。
- **替代**：上游加 `loadBattle/appendFrames` API（留 P2）；复制 battle3d 源码（D5 禁止）。
- **状态**：accepted（用户确认 2026-12-01）；P0.3 已实现（`bridge/` + `web/`）。

## D16 · P0.5 BFF→campaign 走调试控制台（dev-only）

- **决策**：P0.5 先让 BFF 经 skynet 调试控制台（`dbgcmd <addr> CAMPAIGN_*`）调用
  campaign_srv；服务地址每次 `list` 解析；`.skrp` 以 6 KB base64 分块走同一通道取回。
- **理由**：BFF 是宿主机 Go 进程、campaign 是容器内 Lua 服务，二者没有现成 RPC/HTTP 通道；
  调试控制台已在用（`shell/debug_cmd.sh`），零新依赖即可打通「布阵→开战→回放→发奖」。
- **代价**：文本协议、无鉴权、需 21038 SSH 隧道；只用于 dev。
- **替代**：campaign 自建 HTTP/JSON 监听（自写解析，风险高）；BFF 进容器（要同步 59 MB
  美术资产 + 容器无 Node）；Mongo 当请求总线（延迟/竞争）。
- **状态**：superseded（2026-12-14，P1.5 已落地正式服务 API——sngo 业务 gRPC
  `/sngo.bridge.Business/Call` + 载荷级 token，见 `docs/08-p15-campaign-api.md`；
  BFF 的控制台客户端已删除，21038 调试控制台仅保留人工排障用途）。

## D17 · 阵型只改 gx/gy，不动世界坐标

- **决策**：9×9 阵型映射到 battle_orch 的 `gx/gy`；6 个 source 的世界 `x/y` 保持固定锚点。
- **理由**：`BattleOrchSpawn` 用 `bos-<world>-<source>` 作 worldsim request_id，同一 source
  换坐标会触发 `request_conflict`；而 battle 的 `BuildTeams` 只消费 `gx/gy`，世界坐标与战斗
  阵型本就是两件事。
- **替代**：每场分配新 source（世界单位无限增长、旧单位残留）；worldsim 加 despawn（上游改）。
- **状态**：accepted（2026-12-02）；P0.5 已实现并被 5 场实跑验证。

## D18 · 开战结果同步等待 + 同 request_id 轮询

- **决策**：`POST /api/battle/start` 同步等战报，campaign 最长 `limits.battle_result_wait_sec`（默认 60s，D1 起在 `content/params.json`）；
  超时/待定返回 504 `{code:"pending",battle_id}`，客户端用**同一 request_id** 重试
  （campaign 按 request_id 幂等，已结算则直接返回原战报）。
- **理由**：6v6 帧数波动大（实测 80~216 帧，216 帧约 22s），原 20s 上限会误报失败；
  同 request_id 重试不需要新接口、不会重复开战/发奖，且刷新页面也能续取。
- **替代**：异步任务 + `GET /api/battle/result`（更正规，P1 可演进）；把等待改成无限
  （HTTP 连接不可控）。
- **状态**：accepted（2026-12-02）；P0.5 修复已实现（900038 误报、900041 同阵型 20.3s 成功）。

## D19 · P1 世界权威 = worldsim（路线 2）

- **决策**：玩家军团由 campaign 通过 `BattleOrchSpawn` 投影到 worldsim；位置/路线/到达事实
  以 worldsim 为准；gateway 只读 worldsim `--out` 快照（`--world-data --world-reload`），
  不模拟世界。行军走 `WorldSimMove`。
- **理由**：与 01 §2 的权威划分一致；worldsim 已有 state/WAL/A*/接触事实；
  gateway `--world-data` 已在 P0.4 实跑（`/tmp/borch/world.json` + reload）。
- **替代**：gateway `--world-synth` + 自带玩家军团（路线 1，否：世界真相在 gateway，
  与 battle_orch 的 `world_units` 脱节）。
- **代价**：多一条 campaign→worldsim 通道；快照 1s 级延迟；gateway 自带军团要关闭（U1）。
- **状态**：accepted（2026-12-03，用户拍板路线 2）；设计见 `07-p1-wartable.md`。

## D20 · P1 遭遇由 campaign 显式触发 6v6

- **决策**：到达据点后由 campaign `ARMY_ENGAGE` 先 `BattleOrchDeploy` 再
  `BattleOrchStart` 6 个 source；`battle_orch_auto_encounter=0`。
- **理由**：自动遭遇只支持 **1v1**（`StartBattle([a,b])`），会抢在 9×9 布阵前开战；
  6v6 必须走 N source 入口。
- **替代**：`auto_encounter=1` + 1v1 遭遇（放弃布阵，否）；contact 后 campaign 再补
  6v6（双开，否）。
- **状态**：accepted（2026-12-03）；配置落地（C1）在 P1.2。

## D21 · 阵型用上游 `BattleOrchDeploy` 更新

- **决策**：上游 `simple-server` 新增 `BattleOrchDeploy`（按 source 列表更新 idle 单位的
  `gx/gy`，幂等）；产品不直接写 `world_units`。
- **理由**：`BattleOrchSpawn` 以 `request_id` 幂等，不能改阵型；直接写库会绕过
  battle_orch 权威，状态机可能覆盖。
- **替代**：每场重新 spawn（source 泄漏/世界单位增长）；阵型固定（失去 9×9，否）。
- **状态**：accepted（2026-12-03）；上游任务 U2（P1.2）。

## D22 · 运行时参数源 = content/params.json；调试观测归 ?debug=1（D1/D2）

- **背景**：`docs/09-demo-review.md` P22（参数硬编码）/ P23（缺调试模式与耗时观测）。
- **决策**：
  - `content/params.json`（schema_version=1）是奖励/阵型/敌方/锚点/阈值/时序的唯一真源；
    `params_core.ts::NormalizeParams` 严格校验；campaign 启动加载，`POST /api/params/reload`
    热重载（失败保留旧值），BFF `/api/params` 透传；web 启动与 F5 读取。
  - 调试能力由宿主在 `?debug=1` 挂载（覆盖层/F1~F6/阶段时间戳），不改变玩家模式 UI；
    F4 受路线 2 约束（worldsim 管位置）走真实 `orderMarch` 到最近未攻破据点。
  - 阶段耗时口径：wait = march + battle + claim（等世界/服务器），action = elapsed - wait；
    写入 `window.__wt.timings` / `window.__lineup.timings` 供 e2e 设阈值。
- **影响**：新增参数先改 `DEFAULT_PARAMS` + `content/params.json` + 单测；`world.size` 等
  几何参数热重载后需刷新页面，其余时序/阵型/奖励在运行中生效。
- **状态**：accepted（2026-12-15）；已实现并 e2e 验证（`docs/04-handover.md` §1 item 20）。
