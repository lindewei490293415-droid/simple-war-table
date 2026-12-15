# bridge — Go BFF

## 定位

浏览器唯一入口；把 gate/gateway/SKRP2/campaign_srv 包成简单 JSON/WS API。
它是**产品边界**：浏览器不碰 TCP/protobuf（登录/世界流由 BFF 代持）。

## 已实现（P0.2 / P0.3，2026-12-01）

### 登录 / world 流（P0.2）

- `POST /api/login`：gate `Login` → 保存 roleId/gate_addr/stream_token，并建立 `world` 订阅。
- `GET /api/world/stream?session=...`：WebSocket；先发 `hello` + 关键帧/历史，再转发增量与 notice。
- `GET /api/world/state?session=...`：frames/keyFrames/entities/lastPack 统计。
- `-gate` 默认 `127.0.0.1:20031`；gate 在容器内，本地经 SSH 隧道。
- 实测：role 26045，world 72 实体；浏览器 WS 收到 2 个关键帧，frames 4→19 持续增长。

### 静态 / battle3d（P0.3）

- 默认 `127.0.0.1:18080`（8080 被 IDE 占用；可用 `-addr` 覆盖）。
- 启动时调用 `upstream/simple-art/tools/server_replay.mjs`，把 `-skrp` 转成
  `build/replay/server_replay_data.js`。
- `GET /api/health`、`GET /api/replay`；`/` → `web/`；`/art/**` → `upstream/simple-art`。
- battle3d 页的 `replay_data.js` 返回空数组，`server_replay_data.js` 返回这一场转码数据。
- 实测 `go_replay_920.skrp`：20 单位 / 295 帧；`__b3dReady=true`、`errors=[]`、
  `checkRendered().lit=9216/9216`。

## 构建与运行

```powershell
cd bridge
go build -o ../bin/wtbridge.exe .
cd ..
.\bin\wtbridge.exe -root . -gate 127.0.0.1:20031
# battle3d: http://127.0.0.1:18080/
# world:    http://127.0.0.1:18080/world.html
```

| flag | 默认 | 说明 |
|---|---|---|
| `-root` | `.` | 仓库根 |
| `-addr` | `127.0.0.1:18080` | 监听地址 |
| `-gate` | `127.0.0.1:20031` | gate 地址（登录） |
| `-skrp` | `battle3d/testdata/go_replay_920.skrp` | 回放输入 |
| `-node` | `node` | Node 可执行 |
| `-art` / `-web` / `-cache` | 仓库内默认目录 | 覆盖路径 |

## 本地联调

```powershell
# gate（容器内）
ssh -i D:/ssh_key/id_rsa -p 1000 root@127.0.0.1 `
  "cd /app/simple-server && setsid -f bash launcher/gate > log/gate.out 2>&1 < /dev/null"

# 20031 隧道（宿主机）
ssh -i D:/ssh_key/id_rsa -p 1000 -N -L 127.0.0.1:20031:127.0.0.1:20031 root@127.0.0.1

# gateway（宿主机；world-synth 便于无 worldsim 联调）
cd upstream/simple-battle-go
go build -o ../../bin/wtgateway.exe ./cmd/gateway
cd ../..
.\bin\wtgateway.exe --listen 127.0.0.1:20035 --secret ss-local-dev-4f8c1e2a `
  --battle-secret ss-local-dev-4f8c1e2a --world-synth --world-cities 50 --world-npcs 20
```

> gateway 即使只跑 world-synth 也要求 `--battle-secret` >=16 字符。

## API

| 状态 | 方法 | 路径 | 说明 |
|---|---|---|---|
| 已实现 | POST | `/api/login` | 账号/token → roleId + session |
| 已实现 | GET | `/api/world/stream` | WS：world hello/关键帧/增量/notice |
| 已实现 | GET | `/api/world/state` | world 流统计 |
| 已实现 | GET | `/api/health`、`/api/replay` | 健康 / SKRP 回放统计（P0.3/P0.4/P0.5） |
| 已实现 | POST | `/api/battle/start` | 布阵开战：`{role, request_id, lineup[3]}` → 战报 + 回放；慢战斗 504 `pending` + `battle_id`（同 `request_id` 重试） |
| 已实现 | POST | `/api/claim` | 领奖：`{role, battle_id}`；同一 battle 只入账一次 |
| 已实现 | GET | `/api/profile` | 档案：`?role=` → 金/经验/战绩 |
| 已实现 | GET | `/api/army` | P1.1 军团/守军：默认只读 `ARMY_STATE`；`?ensure=1` 首次投影 |
| 已实现 | POST | `/api/march` | P1.1 行军：`{role,request_id,to:{x,y}}` → `WorldSimMove` ×3 |
| 已实现 | GET | `/api/army/events` | P1.1 到达事实：`?role=&since=` → `events/arrived` |
| 已实现 | POST | `/api/engage` | P1.2 布阵开战：`{role,request_id,stage,lineup[3]}` → Deploy + 6v6 + 回放 |
| 已实现 | GET | `/api/params` | D1 当前参数（透传 campaign `CampaignParams`，含 source/reloads） |
| 已实现 | POST | `/api/params/reload` | D1 热重载 `content/params.json`（透传 `CampaignParamsReload`；失败 409 保留旧值） |
| 已实现 | POST | `/api/profile/reset` | 调试 F6：`{role}` → `CAMPAIGN_RESET` → `{ok, role}` |
| 已实现 | GET | `/` `/art/**` | 静态 Web / simple-art 资产 |
| 计划 | POST | `/api/march` | 军团 → 目的地；幂等 `request_id` |
| 计划 | GET | `/api/battle/:id/stream` | WS：SKRP2 尾部/网关战斗流 |

## 依赖

- `simple-client` 公共包 `pkg/gateclient` / `pkg/streamclient`（cc36dfb，D14）；
  禁止 import `internal/**`。
- gateway 的 `world` / `battle:<id>` 流。
- campaign_srv 的内部 API（P0.4 已接入；`battle_reports` 由 campaign_srv 直接读 Mongo）。

## P0.4 真实 6v6（已完成）

BFF 本身不需要新接口：campaign_srv 打出真实 6v6 后，`.skrp` 用 `-skrp` 指给 BFF 即可。

```powershell
.\bin\wtbridge.exe -root . -gate 127.0.0.1:20031 -skrp build/replay/900027.skrp
# 浏览器 http://127.0.0.1:18080/ → units 6 / frames 112 / errors 0
```

- 启动时把 `.skrp` 转 `build/replay/server_replay_data.js`（D15），`/api/replay` 为统计。
- 实跑 battle 900027：6 单位 / 2 阵营 / 112 帧 / 4 击杀 / finalHash `0235e51d`，
  `checkRendered().lit=9216/9216`。
- 待办（P0.6）：战斗触发走正式 API 的兜底、battle 流、一键 e2e。

## P0.5 布阵 + 结算（已完成 2026-12-02）

```powershell
.\bin\wtbridge.exe -root . -gate 127.0.0.1:20031 -campaign 127.0.0.1:21039 -campaign-token wt-dev-token-1
# 布阵页 http://127.0.0.1:18080/lineup.html
```

- `POST /api/battle/start`：BFF 校验 role/request_id/3 格，转 `CAMPAIGN_FIGHT`
  （campaign 播种 6 单位 → battle_orch → 等 `battle_reports`），再用
  `CAMPAIGN_REPLAY` 按 6 KB 分块取回 `.skrp`，转码后热切换 `server_replay_data.js`。
- `POST /api/claim`：转 `CAMPAIGN_CLAIM`；campaign 的 `campaign_profiles.claims[battleId]`
  是幂等键，重复请求返回 `replayed=true`、金币/经验不重复加。
- 实测：battle 900031 胜利 / 101 帧 / 6 单位；lineup 页金 130→230、经验 40→70；
  重复 claim 后仍 230/70；分块取回的 `.skrp` md5 与容器文件一致。
- 慢战斗：campaign 同步等 `limits.battle_result_wait_sec`（`content/params.json`，默认 60s；旧 `campaign_result_wait` 已迁移），超时/待定返回 504
  `{code:"pending",battle_id}`；`pair_busy`/`world_unit_busy` 返回 409 `{code:"busy"}`，
  客户端用同一 `request_id` 重试即可（campaign 按 request_id 幂等）。

**campaign 通道（P1.5 正式服务 API，替代 dev 控制台）**：BFF 以 grpc-go 客户端调用
campaign 的 sngo 业务 gRPC（`-campaign`，默认 `127.0.0.1:21039`）：unary
`/sngo.bridge.Business/Call` + 自定义 JSON codec `sno-json`；请求载荷
`{"token","arg"}`（`arg` 与旧调试命令参数逐字节一致，响应文本也一致）。鉴权为载荷级
共享 token（`-campaign-token`，默认读 env `CAMPAIGN_TOKEN`；须与 campaign.ini 的
`biz_token` 一致，campaign 未配置时 fail-closed）。18 个方法与 `CAMPAIGN_*`/`ARMY_*`
调试命令一一对应（方法面见 `docs/08-p15-campaign-api.md` §2.2）；连接惰性建立、
自动重连，`Unavailable` 重试一次（全部命令幂等）。宿主机需先建隧道（容器内
21039 监听 0.0.0.0）：

```powershell
ssh -N -L 21039:127.0.0.1:21039 -p 1000 -i D:/ssh_key/id_rsa root@127.0.0.1
```

> 21038 调试控制台保留给人工排障（`shell/debug_cmd.sh`），BFF 不再依赖它。
> 设计与契约见 [../docs/08-p15-campaign-api.md](../docs/08-p15-campaign-api.md)。

## P1.1 军团/行军（已完成 2026-12-03）

- `GET /api/army?role=&stage=` → campaign `ARMY_ENSURE`（幂等投影玩家 3 单位 +
  该关守军）；返回 `army/garrisons/profile`。
- `POST /api/march {role,request_id,to:{x,y}}` → `ARMY_MARCH` → worldsim
  `WorldSimMove` ×3（`<rid>.1..3`）；同 rid 返回 `replayed=true`，行军中的新 rid
  返回 409 `{code:"busy"}`。
- `GET /api/army/events?role=&since=` → `ARMY_EVENTS` → `events/arrived/next_seq`；
  3 个 source 全 `unit_arrived` 后 `army.status=idle`。
- 实测：sources `1004181..1004183` 从 (2000,2000) → (2200,2200)，
  events seq 8/9/10；BFF 三接口均通过。
- 前置：campaign 的 `worldsim_rpc_addr=127.0.0.1:50061`；battle_orch 用于
  `BattleOrchSpawn`；BFF 需 21039 隧道（P1.5 biz gRPC）。

## P1.2 布阵开战（已完成 2026-12-03）

- `POST /api/engage {role,request_id,stage,lineup[3]}` → campaign `ARMY_ENGAGE`：
  到达校验 → `BattleOrchDeploy`（玩家 3 格 + 守军 3 格）→ `BattleOrchStart` 6 source
  → 等战报 → 取回放并热切换（复用 `attachReplay`）。
- 同 rid 返回 `replayed=true` + `claimed`；行军中返回 `army_marching`；
  据点已清除返回 `garrison_defeated`；不在据点附近返回 `not_at_stage`。
- claim 后军团回 idle、据点按胜负 `defeated`（胜=true，负=false 可再战）。
- 实测：900044~900048 五场（frames 96~183）；首胜 900048 回放 `play units=6`。
- 前置：battle_orch 需 `BattleOrchDeploy`（`simple-server 0b8c281`）且
  `auto_encounter=0`；gateway 需 `--battle-addr`。
- 提示：若 `replay_error`，用 `-node <绝对路径>` 启动 BFF。

## P1.3 战争桌（已完成 2026-12-03）

- `web/table.html`：登录 → `/api/world/stream` → 实体分类 → 点选军团 →
  `POST /api/march` → `/api/army/events` 轮询确认到达 → `POST /api/engage` →
  battle3d iframe → `POST /api/claim`。
- `/api/army` 默认只读（`ARMY_STATE`），`?ensure=1` 才投影；campaign 的
  `EnsureGarrison` 只在首次创建时投影（轮询不再打 worldsim RPC）。
- BFF `campaignClient.Call` 对 dial 类失败重试一次（产品命令全部幂等）。
- 验收：`node e2e/table_check.mjs` → `[WT-TABLE] PASS`。

## 下一步（P1.4）

1. `e2e/p1.ps1` 一键回路（容器/全栈/隧道/BFF 编排 + API + 战争桌浏览器断言 + 截图）。
2. 正式 RPC/HTTP 替换调试控制台通道（D16 偿还项）。
