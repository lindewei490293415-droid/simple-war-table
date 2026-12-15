# deploy — 运行时与部署

## 组成

```text
simple-server 底座（engine/skynet + logic/lua + config）
  + build/lua/game（campaign_srv）
  + battle-service / worldsim / gateway（上游二进制）
  + battle_orch（上游服务）
  + web 静态 + bridge（本仓）
  + Mongo/Redis/etcd（按上游配置）
```

## 端口（参考）

| 服务 | 端口 |
|---|---|
| gate | 20031 |
| stream | 20035 |
| battle-service | 50051（gRPC）/ 50052（ops） |
| worldsim | 50060（line）/ 50061（RPC） |
| gateway | 20035（stream，登录路径）/ 50062（ctrl；P0.4 无登录链路用 50063） |
| battle_orch | 20037（gRPC）/ 21037（debug） |
| BFF | 18080（dev；8080 被 IDE 占用） |

> 同一 world 的 battle_orch 多实例必须不同端口（上游约束）。

## 已实现（P0.1 / P0.2 / P0.3，2026-12-01）

- `build.ps1`（仓根）：overlay 构建，复制上游 `src/{framework,pb,service,share}` + `game`；
- `deploy/dev.ps1`：`-Action build|sync|start|stop|restart|status|all`，经 SSH
  （`D:/ssh_key/id_rsa`，端口 1000）同步到容器 `/app/simple-server`；
- `deploy/config/campaign.ini`：`start = "game/service/campaign_srv.lua"`，debug console 21038；
- `deploy/launcher/campaign`：容器启动脚本；
- `bridge/`（宿主机，不部署到容器）：P0.2/P0.3 BFF，默认 `127.0.0.1:18080`；
  gate 登录 + WS world 流 + battle3d 回放数据。

```powershell
powershell -NoProfile -File build.ps1
powershell -NoProfile -File deploy\dev.ps1 -Action all

cd bridge
go build -o ../bin/wtbridge.exe .
cd ..
.\bin\wtbridge.exe -root . -gate 127.0.0.1:20031
# battle3d: http://127.0.0.1:18080/
# world:    http://127.0.0.1:18080/world.html
```

P0.2 联调还要求：容器内 gate（20031）+ 20031 SSH 隧道 + 宿主机 gateway
（`--world-synth`，20035）；完整命令见 `bridge/README.md` 的“本地联调”。

## P1 世界接线（路线 2，已完成 2026-12-03）

世界权威在 worldsim；gateway 只读 `--world-data` 快照。所有 Lua/Go 服务放容器，
宿主机只跑 BFF + 隧道（20031 / 20035 / 21038）。

```powershell
powershell -NoProfile -File deploy\p1.ps1 -Action all -Reset
```

`p1.ps1` 做四件事：交叉编译 gateway/worldsim/battle-service 并装进容器 → 下发
`deploy/world/p1.initial.json` → 起 worldsim + gateway → 验证（实体数对拍、
活体 spawn 触发 reload、快照 md5 变化）。单步可用
`-Action build|sync|start|battle|verify|army|status|stop`。

实测（2026-12-03）：worldsim 9 单位 → gateway `entities=9`、`role_units=false`；
worldsim 线控 `spawn 990001` 后 gateway `world data reloaded: entities=10`。

- `--role-units=false` 需要上游 U1（`simple-battle-go 7e50be1`，已合入）。
- `--world-battles=false`：worldsim 已持有战场行，gateway 不重复投影。
- `battle_orch_auto_encounter=0`（C1）：P1 的 6v6 由 campaign 显式触发（D20）。
- 世界初始表 `deploy/world/p1.initial.json`（6 城市 + 3 NPC）。
- 完整设计/判据见 `docs/07-p1-wartable.md`。

## P1.1 军团/行军（已完成 2026-12-03）

```powershell
powershell -NoProfile -File deploy\p1.ps1 -Action battle   # battle-service + battle_orch
powershell -NoProfile -File deploy\p1.ps1 -Action army     # ENSURE -> MARCH -> EVENTS -> 幂等
```

- campaign：`ARMY_ENSURE/STATE/MARCH/EVENTS/RESET`、`GARRISON_ENSURE`；
  `campaign_profiles.army/garrisons`；`campaign.ini` 的 `worldsim_rpc_addr`。
- BFF：`GET /api/army`、`POST /api/march`、`GET /api/army/events`。
- 实测：sources `1004181..1004183` 从 (2000,2000) → (2200,2200)，
  events seq 8/9/10 全部 `unit_arrived`；同 rid `replayed=true`；
  不同 rid 行军返回 `ERR|army_busy`。

## P1.2 到达/6v6（已完成 2026-12-03）

- 上游：`simple-server 0b8c281`（`BattleOrchDeploy`）、`simple-battle-go 9040a71`
  （worldsim 台账规范化，修 cjson 键序 `request_conflict`）。
- `p1.ps1 -Action battle`：同步 `battle_orch` Lua → 备份并置
  `battle_orch_auto_encounter=0` → 起 battle-service/battle_orch。
- gateway 带 `--battle-addr 127.0.0.1:50051 --battle-secret ...`（`Start-Gateway` 已带），
  否则 `StreamAddBattle` unsupported。
- campaign `ARMY_ENGAGE`：到达校验（pos 距据点 ≤100）→ `Deploy` 6 格 →
  `BattleOrchStart` 6 source → 等战报；claim 后军团回 idle、据点按胜负 `defeated`。
- BFF `POST /api/engage {role,request_id,stage,lineup[3]}`；复用 `attachReplay`。
- 实测：900044~900048 五场（frames 96~183）；同 rid `replayed=true`、`claimed=true`；
  首胜 900048（`1,0,2;2,4,2;3,8,2`，183 帧）守军 `defeated=true`；
  再 engage 返回 `garrison_defeated`。
- 若 BFF 报 `replay_error`，用 `-node <绝对路径>` 启动（PATH 里的 node 可能是 shim）。

## P1.3 战争桌（已完成 2026-12-03）

- 页面 `web/table.html`（`http://127.0.0.1:18080/table.html`）：Three.js 沙盘 +
  点军团 → 点地行军 → 到达出布阵面板 → `/api/engage` → battle3d iframe → claim。
- 前置（P1 栈拓扑）：容器内 gate（`launcher/gate`，20031，`stream_addr=20035` 对齐
  容器内 gateway）+ 宿主机隧道 **20031 / 20035 / 21038**（登录与 WS 都要 20035）。
- 实体分类约定（worldsim 事实）：军团 `c=0&&lv=1`、守军 `c=1&&lv=1`、
  城市 `c=0&&lv>=2`（world 表 level 已升到 2~4）、NPC `c>=4`。
- 验收：`node e2e/table_check.mjs --stage-x 2600 --stage-y 2000
  --screenshot build/e2e/table.png` → `[WT-TABLE] PASS`（登录/WS/分类/canvas/
  行军到达/engage/claim/console 零错误）。
- 世界重置后：军团/守军 bookkeeping 仍在 Mongo；`ARMY_RESET 26045` →
  `GET /api/army?ensure=1` 重新投影（`p1.ps1 -Action all -Reset` 不清 Mongo）。

## D1 参数同步（2026-12-15）

- `deploy/dev.ps1 -Action sync|all` 会把 `content/params.json` 同步到容器
  `/app/simple-server/config/params.json`；`deploy/config/campaign.ini` 新增
  `campaign_params_file`（原 `campaign_result_wait` 迁入参数文件
  `limits.battle_result_wait_sec`，默认 60s）。
- 运行中改参数：先同步/覆盖文件，再 `POST http://127.0.0.1:18080/api/params/reload`
  （campaign `CAMPAIGN_PARAMS_RELOAD`），无需重启 campaign 或重编 overlay；
  `e2e/p1.ps1` 的 `Invoke-ParamsHotReloadCheck` 自动验证并恢复。
- 详细字段与校验见 `content/README.md` 与 `docs/04-handover.md` §1 item 20。

## 待实现

1. P1.4：`e2e/p1.ps1` 一键回路（起全栈 → 行军 → engage → 战争桌断言 → 截图）。
2. P3：守军/玩家数值与阵容调参（当前 4/5/6 强于 1/2/3，col2 rows 0/4/8 可胜）。

## 纪律

- 密钥（HMAC/stream secret）走 env，不入库；示例值只用于本地。
- 部署脚本 `.ps1`/`.sh` 保持 ASCII（上游同类脚本的编码坑）。
- 不把 `engine/`、二进制、日志入库。
