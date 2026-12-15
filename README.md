# simple-war-table

> **WAR TABLE · 3D 远征** —— 基于 `simple-*` 技术栈的可玩 3D SLG 竖切。
> 当前阶段：**P0.1~P0.6 完整回路已跑通**（overlay、world 流、battle3d 回放、真实 6v6、
> 9×9 布阵/结算、一键 e2e）；**P1 路线 2 的 P1.0 接线 / P1.1 行军 / P1.2 到达 6v6 /
> P1.3 战争桌 / P1.4 一键 e2e 已跑通**（`/api/army`、`/api/march`、`/api/engage`、
> `web/table.html`、`e2e/p1.ps1`）。**L1 世界名牌（S1~S4）已落地**：
> `web/world-projection.js` + `web/vendor/simple-ui/runtime/l1/`，战争桌实体名牌/状态渲染，
> e2e G3 通过（见 `docs/04-handover.md` 与 simple-ui `docs/18-l1-contract.md`）。
> **D1 参数外置（`content/params.json` 热重载）与 D2 `?debug=1` 调试模式/耗时观测已落地**
> 设计见 [docs/07-p1-wartable.md](docs/07-p1-wartable.md)；Demo 评审见 [docs/09-demo-review.md](docs/09-demo-review.md)。

## 这是什么

一张桌面沙盘式的 3D 远征游戏：

1. **战争桌**：3D/2.5D 沙盘上的城市、据点、资源点与军团；点击行军，世界流实时推进。
2. **布阵**：9×9 斜俯视板，从英雄池选择单位、拖放站位。
3. **战斗**：真实 Go 战斗内核自动结算，用 `battle3d` 以 Cinema 2.5D / HD / 像素画风播放；
   可回放、可实时观战；镜头从战争桌俯冲进战场。
4. **元游戏**：招募/升级/资源/章节/奖励，全部持久化。

目标不是"再做一个战斗 demo"，而是把现有技术栈里**已经跑通但没连成游戏**的资产
（世界模拟、串流/AOI、战斗编排、确定性战斗、全语义录像、3D 战斗表现）串成一条
**能实际玩一回**的 SLG 回路。

## 仓库定位

**产品/装配仓，不是 monorepo，也不是 fork。**

- 本仓只写：游戏规则、内容、Web 客户端、BFF、部署、端到端验收。
- 能力仓以 **git submodule** 钉在 `upstream/`，保持独立开发；本仓按需 bump。

| 上游 | 作用 | 钉住的提交 |
|---|---|---|
| `simple-server` | 框架、gate、stream、battle_orch、存储 | 见 `versions.json` |
| `simple-battle-go` | battle-service、worldsim、gateway、SKRP2 | 见 `versions.json` |
| `simple-art` | battle3d、arena3d、heroes3d、渲染 R&D | 见 `versions.json` |
| `simple-client` | Go 串流库、Fyne 客户端、探针 | 见 `versions.json` |
| `simple-protocols` | 协议唯一源 | 见 `versions.json` |
| `simple-xlsgen` | 配置表工具链 | 见 `versions.json` |

## 文档

| 文档 | 内容 |
|---|---|
| [docs/00-overview.md](docs/00-overview.md) | 产品愿景、四层结构、为什么是它 |
| [docs/01-architecture.md](docs/01-architecture.md) | 组件、权威划分、数据流、现有资产、缺口 |
| [docs/02-repo-and-build.md](docs/02-repo-and-build.md) | 仓库边界、overlay 构建、BFF、客户端、内容、部署 |
| [docs/03-roadmap.md](docs/03-roadmap.md) | P0~P3 里程碑与验收 |
| [docs/04-handover.md](docs/04-handover.md) | **本次交接：现状/下一步/环境/风险** |
| [docs/05-decisions.md](docs/05-decisions.md) | D1~D12 决策记录 |
| [docs/06-upstream.md](docs/06-upstream.md) | submodule 版本、bump 流程、跨仓改动归属 |
| [docs/07-p1-wartable.md](docs/07-p1-wartable.md) | **P1 战争桌（路线 2）设计与任务拆解** |
| [docs/08-p15-campaign-api.md](docs/08-p15-campaign-api.md) | P1.5 BFF↔campaign 正式服务 API（biz gRPC + token） |
| [docs/09-demo-review.md](docs/09-demo-review.md) | **Demo 全面评审（sakurai-skill 视角）：问题、原则与落地路线** |
| [AGENTS.md](AGENTS.md) | 给 AI/新协作者的硬规则与踩坑 |

> 调研源头是 `simple-server` 的
> `docs/governance/proposals/2026-12-01-war-table-3d.md`；从本仓开始，产品设计以本仓
> `docs/` 为准。

## 目录

```text
upstream/          # 六个能力仓（submodule，只读）
game/ts/src/       # campaign_srv + 游戏核心逻辑（TS，overlay 编译）
web/               # Three.js 产品客户端（战争桌 / 布阵 / battle3d 嵌入）
bridge/            # Go BFF（登录、世界流、战斗尾随、游戏 API）
content/           # xlsgen TSV/YAML + 生成物
deploy/            # 运行时镜像 / compose / 启停
e2e/               # 全回路与浏览器验收
build/             # 生成式 overlay 工作区（gitignore）
versions.json      # 上游提交清单 + 产品版本
```

## 新会话从这里开始

```bash
git clone --recurse-submodules <本仓地址>
cd simple-war-table
git submodule update --init --recursive
```

1. 先读 [docs/04-handover.md](docs/04-handover.md)（现状与下一步）。
2. 再读 [docs/02-repo-and-build.md](docs/02-repo-and-build.md)（overlay/BFF/客户端边界）。
3. 环境：Docker `gsvip`、Node 18+、Go 1.22+、tslua 工具链（见 handover）。
4. 第一个里程碑：**P0 3D 战役**（布阵 + 真实 6v6 战斗 + battle3d + 奖励）。

## 快速验证（P0.1 ~ P0.6）

P0.1（overlay + campaign_srv）：

```powershell
powershell -NoProfile -File build.ps1
powershell -NoProfile -File deploy\dev.ps1 -Action all
```

P0.2 / P0.3 / P0.4（BFF；P0.2 需先起 gate + gateway + 20031 隧道，见 docs/04 §5）：

```powershell
cd bridge
go build -o ../bin/wtbridge.exe .
cd ..
.\bin\wtbridge.exe -root . -gate 127.0.0.1:20031
# battle3d: http://127.0.0.1:18080/
# world:    http://127.0.0.1:18080/world.html  (gui1 / tok-1)

# P0.4：播真实 6v6 战斗录像（先按 docs/04 §5 用 CAMPAIGN_6V6 打一场）
.\bin\wtbridge.exe -root . -gate 127.0.0.1:20031 -skrp build/replay/900027.skrp

# P0.5：布阵 → 开战 → 播放 → 领奖（先建 21039 隧道，见 docs/04 §5）
ssh -N -L 21039:127.0.0.1:21039 -p 1000 -i D:/ssh_key/id_rsa root@127.0.0.1
.\bin\wtbridge.exe -root . -gate 127.0.0.1:20031 -campaign 127.0.0.1:21039 -campaign-token wt-dev-token-1
# 布阵页: http://127.0.0.1:18080/lineup.html
```

一键 e2e（P0.6，自动补齐容器/campaign/隧道/BFF，跑完停掉自己起的进程）：

```powershell
powershell -NoProfile -File e2e\p0.ps1              # 含 headless battle3d + 截图
powershell -NoProfile -File e2e\p0.ps1 -SkipBrowser  # 只跑 API/结算
```

P1.0 世界接线（worldsim → gateway；P1 路线 2）：

```powershell
powershell -NoProfile -File deploy\p1.ps1 -Action all -Reset
# 实测：worldsim 9 → gateway entities=9、role_units=false；spawn 后 entities=10
```

P1.1 军团/行军（campaign `ARMY_*` + BFF `/api/army`/`/api/march`）：

```powershell
powershell -NoProfile -File deploy\p1.ps1 -Action battle
powershell -NoProfile -File deploy\p1.ps1 -Action army
# 实测：1004181..1004183 → (2200,2200)，3 个 unit_arrived，同 rid replayed=true
```

P1.2 到达布阵 6v6（`/api/engage`，上游 `BattleOrchDeploy` + `auto_encounter=0`）：

```powershell
curl -X POST http://127.0.0.1:18080/api/engage -H "Content-Type: application/json" `
  -d '{"role":26045,"request_id":"p12-x","stage":1,"lineup":[{"unit_id":1,"row":0,"col":2},{"unit_id":2,"row":4,"col":2},{"unit_id":3,"row":8,"col":2}]}'
# 实测：900048 胜 / 183 帧 / play units=6；claim 后守军 defeated=true
```

P1.3 战争桌（`web/table.html`：点军团 → 点地行军 → 到达出布阵面板 → 开战 → 领奖）：

```powershell
# 前置：容器内 gate（launcher/gate）+ 隧道 20031/20035/21039 + BFF
node e2e/table_check.mjs --stage-x 2600 --stage-y 2000 --screenshot build/e2e/table.png
# 实测：[WT-TABLE] PASS（15 实体分类、engage 900050 胜/173 帧、console 零错误）
```

P1.4 一键回路（容器/campaign/世界栈/隧道/BFF 自动补齐 → 战争桌 → `[WT-P1] PASS`）：

```powershell
powershell -NoProfile -File e2e\p1.ps1              # 浏览器全回路 + 截图
powershell -NoProfile -File e2e\p1.ps1 -SkipBrowser # 只跑 API 断言
powershell -NoProfile -File e2e\p1.ps1 -Reset       # 先把 worldsim 状态清回初始表
```

- `build.ps1`：overlay 全量编译（上游 `src/{framework,pb,service,share}` + `game`）。
- `deploy\dev.ps1`：`build|sync|start|stop|restart|status|all`，经 SSH 同步到容器 `gsvip`。
- P0.1 成功标志：容器日志出现 `[CAMPAIGN] BOOT_OK` 与 `CAMPAIGN_READY`。
- P0.2 成功标志：world 页 `READY`，role 26045，entities 72，frames 持续增长。
- P0.3 成功标志：battle3d HUD `READY / units 20 / frames 295 / errors 0`。
- P0.4 成功标志：`CAMPAIGN_REPORT` 返回 `units 6 / camps [0,1] / ok true`；battle3d 播
  `900027` 为 `units 6 / frames 112 / errors 0`，`checkRendered().lit=9216/9216`。
- P0.5 成功标志：`/lineup.html` 开战返回 `ok=true`、`report.units=6`；iframe `frames>0`、
  `errors=[]`；claim 后档案金/经验增加，重复 claim 返回 `replayed=true` 且数值不变。
- P0.6 成功标志：`e2e\p0.ps1` 输出 `[WT-E2E] PASS battle=... frames=... units=6 ...`，
  `build/e2e/<bid>.png` 非空；重复 claim / 重复 request_id 均 `replayed=true`。

## 纪律

- **不改 `upstream/**`**：能力仓的改动回各自仓库，本仓 bump submodule。
- **不改 `build/**`**：生成式工作区，随时可重建。
- **精确 `git add <路径>`**，禁止 `git add -A`；提交信息中文，写清判据。
- 每批次完成 = 自测 + 文档 + commit + push。
- 游戏规则/内容/客户端不向上游"借道修改"；跨线能力先上游实现。
