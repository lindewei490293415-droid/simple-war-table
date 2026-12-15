# 08 · P1.5 BFF→campaign 正式服务 API（偿还 D16）

> 2026-12-14 · 状态：已实现
> 方案：沿用上游 sngo **业务 gRPC 通道**（`/sngo.bridge.Business/Call` + 自定义 JSON codec
> `sno-json`）——campaign 侧 `Sngo.GrpcServiceStart` 起服务端，BFF 侧 grpc-go 客户端直连；
> BFF 删除 21038 调试控制台客户端（D16 的偿还项）。

## 1. 背景与目标

D16（2026-12-02）让 P0.5 先用 skynet 调试控制台打通「布阵→开战→回放→发奖」：文本协议、
无鉴权、需 21038 SSH 隧道，仅 dev。当时否决「campaign 自建 HTTP/JSON 监听」，是因为框架
没有现成的 TS 服务端能力。

现状已变化：sngo-bridge v0.10.0 提供了**业务 gRPC 服务端**（TS 侧 `Sngo.GrpcServiceStart` +
`RegisterGrpcBizMethod`，ServiceApp 基类 dispatch 内置 `HandleGrpcBizPush` 分发），上游
battle_orch 已用同一模式对外暴露 `BattleOrchSpawn/BattleOrchStart/...`（campaign 跨节点
调用它走的就是这条链）。P1.5 把 BFF↔campaign 换成同款正式通道，并偿还 D16。

## 2. 方案

### 2.1 通道

- 通用 unary RPC `/sngo.bridge.Business/Call`，自定义 JSON codec `sno-json`
  （按 per-call content-subtype 选中，与 health 服务共存同一 server）。
- 请求信封 `{"method":"...","payload":"..."}`（均为字符串），响应 `{"ok":true,"data":"..."}`；
  未知 method → gRPC `NotFound`；宿主错误回包 `ERR|grpc_biz|...` → gRPC `Aborted`。
- 服务端由 campaign 在容器内监听 `grpc_port`（**21039**）；宿主机 BFF 经 SSH 隧道访问
  （端口语义与 gate 20031/gateway 20035 相同，但通道有 token）。

### 2.2 方法面（18 个，与调试命令 1:1；D1 追加 2 个）

| gRPC method | 调试命令 | 语义 |
|---|---|---|
| `CampaignSixV6` | `CAMPAIGN_6V6` | 固定 3+3 播种开一场（回归用例） |
| `CampaignFight` | `CAMPAIGN_FIGHT` | 布阵→播种→开战→等战报→奖励预览 |
| `CampaignClaim` | `CAMPAIGN_CLAIM` | 结算入账（按 battle 幂等） |
| `CampaignProfile` | `CAMPAIGN_PROFILE` | 档案查询 |
| `CampaignReset` | `CAMPAIGN_RESET` | 清空角色档案（e2e 用） |
| `CampaignReplay` | `CAMPAIGN_REPLAY` | `.skrp` base64 分块取回 |
| `CampaignReport` | `CAMPAIGN_REPORT` | 战报摘要 |
| `CampaignWait` | `CAMPAIGN_WAIT` | 轮询等待战报 |
| `CampaignStatus` | `CAMPAIGN_STATUS` | 服务状态 |
| `ArmyEnsure` | `ARMY_ENSURE` | 投影军团+据点守军 |
| `ArmyState` | `ARMY_STATE` | 军团/守军状态（只读） |
| `ArmyMarch` | `ARMY_MARCH` | 行军（request_id 幂等） |
| `ArmyEvents` | `ARMY_EVENTS` | worldsim 事实拉取 |
| `ArmyEngage` | `ARMY_ENGAGE` | 到达→布阵→6v6 |
| `ArmyReset` | `ARMY_RESET` | 清军团/据点记账（e2e 用） |
| `GarrisonEnsure` | `GARRISON_ENSURE` | 幂等投影据点守军 |
| `CampaignParams` | `CAMPAIGN_PARAMS` | 当前运行时参数 + `source/file/reloads/loaded_ms`（D1） |
| `CampaignParamsReload` | `CAMPAIGN_PARAMS_RELOAD` | 重读 `content/params.json` 并校验（失败保留旧值） |

### 2.3 载荷与鉴权

- **payload = `{"token":"...","arg":"..."}`（JSON）**。`arg` 与调试命令参数完全同构
  （如 `"26045|e2e-1|1,4,1;2,2,2;6,2,2"`），业务解析零改动。
- **为什么 token 在载荷里而不是 gRPC metadata**：sngo-bridge 的 `LuaBizHandler` 只向宿主
  转发 `typ/method/payload/trace` 四键（v0.10.1），`authorization` metadata 不下传；改桥属
  跨仓改动（需重建 sngo.so 并全链回归），收益不匹配——载荷级共享 token + 幂等命令足够。
- **fail-closed**：campaign 的 `biz_token` 未配置 → 所有业务调用回
  `ERR|biz_token_not_configured`；token 不匹配 → `ERR|bad_token`。未知命令字 → 客户端侧
  直接报错（不发请求）。

### 2.4 响应语义

- handler 返回值与调试命令**逐字节一致**（`OK|...` / `ERR|...` / JSON 文本）——BFF 各
  端点解析逻辑零改动，只换传输层。
- 业务级错误（`ERR|...`）在 gRPC 层仍是 `ok=true + data`，与控制台时代的行文本等价；
  传输级失败（连接/超时）才表现为 Go error。

## 3. 改动清单

### 3.1 campaign（product：`game/ts/src/service/campaign_srv.ts`）

- `OnStart()` 新增 `StartBizGrpc()`：env `grpc_port`（0=关闭，对齐 battle_orch 的
  console-only 模式）+ `biz_token`；18 方法注册（`GrpcServiceStart` + `RegisterGrpcBizMethod`；D1 追加 `CampaignParams`/`CampaignParamsReload`）。
- `OnBizCall(method, payload)`：`codec.decode` → token 校验 → `DispatchBiz(method, arg)`
  → 返回与调试命令同构的字符串。
- **框架零改动**：ServiceApp dispatch 已调 `HandleGrpcBizPush`（pinned 上游已含）。

### 3.2 BFF（`bridge/`）

- `campaign.go` 重写为 grpc-go 客户端：`grpc.NewClient`（惰性连接 + 自动重连，campaign
  重启无感）、`encoding.RegisterCodec("sno-json")`、`Invoke("/sngo.bridge.Business/Call")`。
- 对外签名保持 `Call(cmd, timeout)`：内部按首个空格拆 `CMD arg`，查 CMD→method 映射表，
  **调用点（army.go / battle.go）零改动**；`fetchReplay` 逻辑不变。
- `Unavailable`（campaign 重启窗口）重试一次——与旧控制台客户端的 dial 重试语义一致，
  全部命令幂等所以安全。
- `main.go`：`-campaign` 默认值改 `127.0.0.1:21039`，新增 `-campaign-token`
  （默认读 env `CAMPAIGN_TOKEN`）。
- 依赖：`google.golang.org/grpc v1.67.1`（对齐 simple-battle-go，复用模块缓存）。

### 3.3 部署 / e2e

- `deploy/config/campaign.ini`：`grpc_port = 21039` + `biz_token = "wt-dev-token-1"`
  （dev 值，其它环境必须更换；**必须带引号**——skynet config 是 Lua 语法，裸
  `wt-dev-token-1` 会被当算术表达式启动即崩）。
- `deploy/launcher/campaign`：`export SNGO_BIZ_TIMEOUT_MS=60000`——sngo-bridge 等
  Lua 回包的护栏默认 3s，而 `CampaignFight`/`ArmyEngage` 同步等战报最长
  `limits.battle_result_wait_sec`（`content/params.json`，默认 60s）；60000 是桥侧钳制上限。
- `e2e/p0.ps1` / `e2e/p1.ps1`：隧道 21038 → **21039**；BFF 增加 `-campaign-token`
  （`$CampaignToken = "wt-dev-token-1"`，与 ini 一致）。
- `deploy/dev.ps1` 同步修复：**scp 源路径禁止盘符冒号**——`F:\...` 被 scp 解析成
  `host F` 远端规格，在远端创建以完整路径为名的垃圾文件且 exit 0 假成功（本次实测
  踩中：game/ini/launcher 三个 scp 全部静默失败）。改 Push-Location + 相对路径。
- 调试控制台**保留**（人工排障 `shell/debug_cmd.sh` 用，不经 BFF；e2e 的 `ARMY_RESET` 仍走
  容器内 debug_cmd.sh，不需要本地隧道）。

## 4. 验收判据（2026-12-14 实测）

1. overlay 全量编译通过：`build.ps1` → `total_lua=212 / game_lua=6`。
2. campaign 启动日志 `biz grpc port=21039 methods=16 auth=token`；容器内
   `ss -ltn | grep 21039` → `LISTEN *:21039`。
3. 负向：错 token → HTTP `{"code":"campaign","error":"bad_token","ok":false}`
   （18082 实测）；未知命令字 → BFF 客户端直接报错。
4. 正向：**21038 隧道不存在**，仅 21039 隧道 + BFF `curl /api/profile?role=26045` →
   `{"profile":{"gold":690,...},"ok":true}`（gRPC 全链 + Mongo 往返实测）。
5. e2e 回归（均无 21038 隧道）：
   - `e2e/p0.ps1 -SkipBrowser` → `[WT-E2E] PASS battle=900083 frames=97 units=6
     gold=720 exp=220`（开战/回放分块取回/领奖/重复 claim 与重复 request_id 幂等）；
   - `e2e/p1.ps1 -SkipBrowser` → `[WT-P1] PASS role=26045 stage=1 battle=900084
     frames=163 units=6 gold=820 exp=250`（march→arrive→engage→claim 全链）。
6. bridge：`go build` + `go test ./...` PASS（grpc `v1.67.1`，go 1.22 不动）。
7. D1/D2 追加（2026-12-15）：启动日志 `methods=18`；`GET /api/params` 返回 file/r1 默认参数；
   `POST /api/params/reload` 改文件后返回 `reloads+1` 且 campaign PID 不变；BFF `go test ./...` 仍通过。

## 5. 已知边界

- 鉴权为**载荷级单共享 token**，非 per-caller 身份；metadata 级鉴权等 sngo-bridge 转发
  `authorization` 后再升级（跨仓）。
- **桥侧回包护栏**：`SNGO_BIZ_TIMEOUT_MS=60000`（launcher 导出，桥侧钳制上限）仍小于
  理论最坏值（`limits.battle_result_wait_sec=60s` + spawn/Mongo 开销）。极端慢战斗（>~58s）会先
  收到 `DeadlineExceeded`——但 Lua 侧 handler 继续跑完并落账（`requests[rid]=bid`），
  BFF/前端用同一 `request_id` 重试即命中 `duplicate_request_pending` → 504 → 轮询取回，
  幂等语义保证不重复开战/重复发奖（既有 pending 流，实测链路）。e2e 实际战斗 96~183 帧
  （约 10~25s），远低于护栏。
- `REPLAY_CHUNK` 维持 6144（分块多但已验证够快）；gRPC 64MiB 上限允许后续改一次性传输。
- etcd 注册（grpc 复合地址 `host:21039@svcAddr`）不在本期：BFF 用静态 flag，与 gateway /
  battle 的接入方式一致；后续多实例再做发现。
- 21038 调试控制台继续存在（人工排障 + stop.sh 发现钩子），只是 BFF 不再依赖它。
