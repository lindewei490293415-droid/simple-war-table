# 04 · 交接（2026-12-01）

> 新会话请先读完本文，再读 [02-repo-and-build.md](02-repo-and-build.md) 与
> [05-decisions.md](05-decisions.md)。本仓已有 **P0.1 运行代码**、**P0.2 BFF world 流**、
> **P0.3 battle3d 回放壳**（`bridge/` + `web/`），其余能力仍在 `upstream/`。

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

## 2. 当前状态

| 项 | 状态 |
|---|---|
| 运行代码 | **P0.1 `campaign_srv` + P0.2 world 流 + P0.3 battle3d 壳** |
| 设计/交接文档 | 完成（本目录） |
| 上游 submodule | 已钉（见 `versions.json` / `git submodule status`） |
| overlay 构建脚本 | 已实现 `build.ps1`（全量 210 Lua；tslua `7.1.0+da9ae99`） |
| BFF / Web | P0.2 登录/world 流与 P0.3 静态回放已实现；6v6 未开始 |

## 3. 上游 pin（2026-12-01）

| 仓库 | SHA | 关键能力 |
|---|---|---|
| `simple-server` | `dda65dd` | 框架/gate/stream/battle_orch/存储（battle_orch N 单位） |
| `simple-battle-go` | `3315a5b` | battle-service/worldsim/gateway + SKRP2 回放消费 |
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
4. **P0.4 6v6 真实战斗**（进行中）：
   - 上游 `battle_orch` N 单位已完成（`dda65dd`：开战入口/排序后的 pair key/`rec.units` camp 排序）；
   - campaign_srv 播种 3+3、开战、读 `battle_reports`、发奖（幂等）。
5. **布阵 + 奖励**：9×9 UI、提交阵容、结算面板。
6. **e2e**：一键起服务 → 打一场 → battle3d → 浏览器验收 → 截图/指标。

## 5. 环境

- Docker Desktop + 容器 `gsvip`（Exited 不是坏了，`docker start gsvip`）。
- Node 18+（建议 24）、Go 1.22+、PowerShell 5.1、OpenSSH。
- tslua 工具链：`upstream/simple-server/toolchains/` 不入库；本机用
  `F:\workspace\github\simple-server\toolchains\tslua\tslua-go.exe`（`7.1.0+da9ae99`）。
  `build.ps1` 自动探测，也可用 `-Toolchain` / `TSLUA_GO` 指定。
- 端口（参考）：gate 20031、stream 20035、battle 50051/ops 50052、
  worldsim 50060/50061、gateway 50062/50063、battle_orch 20037/21037、
  BFF 18080（dev；8080 被 IDE 占用）。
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

## 6. 已知风险 / 阻塞

| 风险 | 说明 | 处理 |
|---|---|---|
| overlay 真实编译 | 已通过 P0.1 全量编译（210 Lua）；新增依赖仍需全量编译 | 每次改动跑 `build.ps1` |
| Go internal | 公共包已就绪（`cc36dfb`），BFF 已接入 gate/world 流 | 后续 battle/profile 复用（D4/D14） |
| battle_orch 1v1 | 已扩 N 单位（`dda65dd`）；`rec.units` 按 camp/source 排序，`MapBattleResult` 映射对齐 | campaign_srv 播种/开战/读战报 |
| battle3d 只离线 | P0.3 已用 BFF 动态数据文件绕过；无实时/追加 API | 实时注入留 P2（D10/D15） |
| gate 在容器 | 20031 未映射到宿主机 | 本地 SSH 隧道（见 §5 / `bridge/README.md`） |
| 世界权威 | worldsim 位置、battle_orch 战斗态 | 按 01 §2 分工，不合并 |
| Fyne 尺寸 | 4000×3000 vs 4000×4000 | 本仓主客户端是 Web；Fyne 仅调试 |
| 两条 CI | 能力仓/产品仓 | 产品 e2e 是唯一可信验收 |

## 7. 待拍板 / 开放问题

- **BFF 依赖**：已实现（`simple-client cc36dfb` 公共包，D14）。
- **P0.3 注入**：已实现（`bridge/` 动态生成 `server_replay_data.js`，D15）。
- **6v6**：已拍板 P0 先常规 6v6；20v20/101 单位后置（battle3d 已验证 101）。
- 战争桌是**节点式战役沙盘**还是**连续 3D 地形**？（建议先节点式，可读性更好）
- 布阵是**全手动拖放**还是自动推荐 + 微调？
- 战斗实时是**必须**还是 P0 先离线回放？
- 产品是否公开仓库/是否加 License？

## 8. 新会话检查清单

```bash
git status -sb
git submodule status
git submodule update --init --recursive    # 含 simple-server 的 protocols/skynet
node -v && go version
docker ps | grep gsvip || docker start gsvip
curl -s http://127.0.0.1:18080/api/health    # BFF（P0.2/P0.3，可选）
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
