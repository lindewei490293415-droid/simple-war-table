# 04 · 交接（2026-12-01）

> 新会话请先读完本文，再读 [02-repo-and-build.md](02-repo-and-build.md) 与
> [05-decisions.md](05-decisions.md)。本仓目前**没有运行代码**，只有设计/交接文档与
> 上游 submodule。

## 1. 本轮做了什么

1. 完成两轮调研：
   - v1 推荐 Fyne/2D SLG（错误：漏看 `simple-art` 的 battle3d/arena3d/heroes3d）。
   - v2 改为 **WAR TABLE · 3D 远征**：战争桌 + 布阵 + battle3d + 元游戏。
   - 调研源头：`upstream/simple-server/docs/governance/proposals/2026-12-01-war-table-3d.md`。
2. 确认仓库前提：
   - 新建 **`simple-war-table`** 产品/装配仓（不是 monorepo/fork）。
   - 游戏逻辑用 **overlay**（共同根）编译，留在产品仓。
   - BFF 用上游 **公共 `streamclient`** 包（不 import `internal`）。
3. 建仓：目录骨架、README/AGENTS、设计文档、`versions.json`、六个上游 submodule。

## 2. 当前状态

| 项 | 状态 |
|---|---|
| 运行代码 | **无**（P0 未开始） |
| 设计/交接文档 | 完成（本目录） |
| 上游 submodule | 已钉（见 `versions.json` / `git submodule status`） |
| overlay 构建脚本 | 未实现（机制已探针验证） |
| BFF / Web / campaign_srv | 未实现 |

## 3. 上游 pin（2026-12-01）

| 仓库 | SHA | 关键能力 |
|---|---|---|
| `simple-server` | `68d849b` | 框架/gate/stream/battle_orch/存储（含产品仓指针） |
| `simple-battle-go` | `3315a5b` | battle-service/worldsim/gateway + SKRP2 回放消费 |
| `simple-art` | `eb468d4` | battle3d/arena3d/heroes3d |
| `simple-client` | `40708d8` | Go 串流库/Fyne |
| `simple-protocols` | `39a8254` | 协议 |
| `simple-xlsgen` | `71a566c` | 配置表工具链 |

> submodule 持有完整 SHA；`versions.json` 是易读摘要。

## 4. 下一步（严格按顺序）

1. **overlay hello**：
   - 建 `build/` 生成脚本：`upstream/simple-server/logic/ts/src` + `game/ts/src` → 共同根；
   - 写 `game/ts/src/service/campaign_srv.ts`（最小 ServiceApp，import 一个 framework 模块）；
   - tslua 全量编译；把 `build/lua/game/**` 部署到运行时 `logic/lua/game/**`；
   - 起服务成功（M0 硬判据：真实 framework 编译通过）。
2. **BFF 登录/世界**：
   - 上游 `simple-client` 暴露公共 `streamclient`（或先临时把 bridge 放 simple-client）；
   - `bridge/` 登录 gate、连 gateway、WS 推 world；
   - 最小浏览器页能收关键帧/增量。
3. **battle3d 静态回放**：
   - 用一份真实 `.skrp`（battle-service `--replay-dir`）跑 `simple-art/tools/server_replay.mjs`；
   - `web/` iframe 打开 battle3d，确认全帧/零异常。
4. **6v6 真实战斗**：
   - 上游 `battle_orch` 支持 N 单位（`BuildTeams` 已支持，改开战入口/持有-释放）；
   - campaign_srv 播种 3+3、开战、读 `battle_reports`、发奖（幂等）。
5. **布阵 + 奖励**：9×9 UI、提交阵容、结算面板。
6. **e2e**：一键起服务 → 打一场 → battle3d → 浏览器验收 → 截图/指标。

## 5. 环境

- Docker Desktop + 容器 `gsvip`（Exited 不是坏了，`docker start gsvip`）。
- Node 18+（建议 24）、Go 1.22+、PowerShell 5.1、OpenSSH。
- tslua 工具链：`upstream/simple-server/toolchains/tslua/tslua-go.exe`
  （不入库；用 `shell/setup_toolchain.cmd` 同步并核对版本）。
- 端口（参考）：gate 20031、stream 20035、battle 50051/ops 50052、
  worldsim 50060/50061、gateway 50062/50063、battle_orch 20037/21037。
- 数据库：Mongo/Redis/etcd 按上游 `config/*.ini`；演示可复用现有实例。

## 6. 已知风险 / 阻塞

| 风险 | 说明 | 处理 |
|---|---|---|
| overlay 真实编译 | 探针只验证机制；真实 framework 的 share/types/paths 可能需迭代 | P0.1 第一件事；失败退路见 02 §3.3 |
| Go internal | BFF 不能 import `simple-client/internal` | 上游加公共 `streamclient`（D4） |
| battle_orch 1v1 | `OnStartBattle` 只收两个 source | 上游扩 N 单位（D9） |
| battle3d 只离线 | 无实时/注入 API | 上游加 API + SKRP2 Flush（D10） |
| 世界权威 | worldsim 位置、battle_orch 战斗态 | 按 01 §2 分工，不合并 |
| Fyne 尺寸 | 4000×3000 vs 4000×4000 | 本仓主客户端是 Web；Fyne 仅调试 |
| 两条 CI | 能力仓/产品仓 | 产品 e2e 是唯一可信验收 |

## 7. 待拍板 / 开放问题

- 战争桌是**节点式战役沙盘**还是**连续 3D 地形**？（建议先节点式，可读性更好）
- 6v6 是常规、20v20 Boss，还是直接 101 单位大场面？（battle3d 已验证 101）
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
