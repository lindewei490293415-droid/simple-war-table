# 02 · 仓库边界与构建

> 本仓是**产品/装配仓**；能力仓在 `upstream/`（submodule，只读）。
> 本文定义"什么放哪、怎么编、怎么部署、两条线怎么走"。

## 1. 能力仓 vs 产品仓

| 类型 | 仓库 | 职责 | 谁改 |
|---|---|---|---|
| 能力 | `simple-server` | 框架、gate、stream、battle_orch、存储 | 上游线 |
| 能力 | `simple-battle-go` | battle-service、worldsim、gateway、SKRP2 | 上游线 |
| 能力 | `simple-art` | battle3d、arena3d、heroes3d、渲染 R&D | 上游线 |
| 能力 | `simple-client` | Go 串流库、Fyne、探针 | 上游线 |
| 能力 | `simple-protocols` | 协议唯一源 | 上游线 |
| 能力 | `simple-xlsgen` | 配置表工具链 | 上游线 |
| **产品** | **`simple-war-table`（本仓）** | **游戏规则、内容、Web 客户端、BFF、部署、e2e** | 产品线 |

- 本仓**不复制**能力仓源码；只通过 submodule 钉版本。
- 游戏规则/内容/客户端不"借道"改上游；通用能力先上游实现。
- 产品版本 = `versions.json` 的上游 SHA + 内容版本。

## 2. 目录

```text
simple-war-table/
├─ upstream/              # submodules（只读）
├─ game/ts/src/           # campaign_srv + 游戏核心（TS）
├─ web/                   # Three.js 产品客户端
├─ bridge/                # Go BFF
├─ content/               # xlsgen 源
├─ deploy/                # 镜像/compose/脚本
├─ e2e/                   # 全回路/浏览器验收
├─ docs/                  # 设计与交接
├─ build/                 # overlay 工作区（gitignore）
└─ versions.json
```

## 3. 游戏逻辑的 overlay 构建

### 3.1 为什么需要 overlay

tslua 的 `rootDir` 只接受同一棵树内的源文件。实测：从项目 `rootDir` 外导入会报
`TS6059: File ... is not under 'rootDir'`。因此游戏 TS 不能直接 import
`upstream/simple-server/logic/ts/src`。

但**共同根目录**可以编译：把两棵树放进同一个 `rootDir`，tslua 会输出
`__MODULE__.Import("framework.foo")`，运行时解析到上游 Lua。实测通过。

### 3.2 构建步骤（`build.ps1` 已实现）

```text
build/
├─ ts/
│  ├─ src/
│  │  ├─ framework/...   ← upstream src（复制）
│  │  ├─ pb/...          ← upstream pb/gen（ServiceApp 依赖）
│  │  ├─ service/...     ← upstream service（ServiceApp 在 service/framework）
│  │  ├─ share/...       ← upstream share 源（xls/logger 类型）
│  │  └─ game/...        ← game/ts/src
│  ├─ types/all          ← upstream logic/ts/types
│  └─ tsconfig.tslua-go.json ← 与上游同配置
└─ lua/
   ├─ framework/... pb/... service/... share/...  # 生成但不部署
   └─ game/...           # 部署到运行时 logic/lua/game/**
```

要点：

- 只复制 `framework+game` 会缺 `service/framework/service_app`、`pb/gen`、`share/lib/xls`；
  `build.ps1` 复制上游整个 `logic/ts/src`，保证首次编译就是真实 framework 全量编译。
- 每次构建前清空 `build/`（不用 tslua 增量缓存，避免跨模块 self 参数陷阱）。
- 工具链自动探测：`-Toolchain` / `TSLUA_GO` / `upstream/simple-server/toolchains/...`
  / 本机共享路径；构建前打印并核对版本。
- 产物只部署 `build/lua/game/**`；框架 Lua 来自上游的 `logic/lua`，两者必须同一 pin。
- 服务配置（`deploy/config/campaign.ini`）：
  `start = "game/service/campaign_srv.lua"`，`lualoader = "boot/loader.lua"`，
  `lua_path/luaservice` 沿用上游；游戏模块通过 `__MODULE__.Import` 解析。

```powershell
powershell -NoProfile -File build.ps1
powershell -NoProfile -File deploy\dev.ps1 -Action all
```

### 3.3 最小验收（M0）

1. 写一个 `hello` 服务，import 一个 framework 模块，启动并打日志。
2. 真实 framework 全量第一次 overlay 编译通过（这是 M0 的硬判据，探针只验证机制）。
3. 用上游 `logic/lua` + `build/lua/game` 启动服务成功。

> 2026-12-01 已通过：tslua `7.1.0+da9ae99` 全量编译 210 个 Lua（P0.4 后为 211）；容器日志
> `[CAMPAIGN] BOOT_OK`、`init world=2105 db=... mongo=1`、`CAMPAIGN_READY`。

> 如果真实 framework 的 overlay 编译出现无法短期解决的依赖环，退路是把
> `campaign_srv` 暂放 `simple-server/service/game_*`，产品仓仍保留内容/客户端/部署；
> 但目标态是 overlay（D2）。

## 4. BFF（`bridge/`，Go）

职责：浏览器唯一入口；把 gate/gateway/SKRP2/campaign_srv 包成简单 API。

**P0.2 已实现（登录/世界）**：`POST /api/login` → gate `Login`；`GET /api/world/stream`
（WS：hello/关键帧/增量/notice）；`GET /api/world/state` 统计。公共包为
`simple-client cc36dfb` 的 `pkg/gateclient` / `pkg/streamclient`。

**P0.3 已实现（静态/回放）**：`GET /api/health`、`GET /api/replay`；`/` → `web/`；
`/art/**` → `simple-art`；battle3d 的 `replay_data.js` 返回空数组、`server_replay_data.js`
由启动时转码的 `.skrp` 提供（D15）。开发端口 18080（8080 被 IDE 占用）。

**P0.5 已实现（布阵/结算）**：`POST /api/battle/start`（role + request_id + 3 格阵型）→
campaign `CAMPAIGN_FIGHT`（播种/开战/等战报）→ 分块取回 `.skrp` → 转码热切换；
`POST /api/claim`（按 battle 幂等）；`GET /api/profile`。campaign 通道自 P1.5 起是
正式服务 API（biz gRPC 21039 + 载荷级 token，见 docs/08-p15-campaign-api.md）。

- **登录/会话**：`POST /api/login` → gate `Login` → roleId + stream token。
- **世界流**：`GET /api/world/stream`（WS）→ gateway `world` 流（AOI/续传/通知）。
- **游戏指令**：`GET /api/army`、`POST /api/march`、`GET /api/army/events`、
  `POST /api/engage`（P1.1/P1.2）、`POST /api/battle/start`、`POST /api/claim`、
  `GET /api/profile` → campaign_srv。
- **战斗数据**：`GET /api/battle/:id/stream`（WS）→ SKRP2 尾部（推荐）或 gateway
  `battle:<id>`；同时提供 `GET /api/battle/:id/meta`。
- **静态资源**：`/` → `web/`；`/art/**` → 上游 `simple-art` 资产。

依赖：上游公共包（登录 + stream；D4/D14，`simple-client cc36dfb`），禁止 import `simple-client/internal/**`。

## 5. Web 客户端（`web/`）

- **战争桌**：P0.2 最小版 `world.html`（gate 登录 + WS world 流 + 4000×4000 画布）；
  P1 再升级为完整 Three.js 沙盘；复用 `battle3d` 的 Cinema 背景/地面/后处理与
  `heroes3d` 英雄资产；城市/据点/军团用程序化低模 + 旗帜；相机环绕/缩放/点击。
- **布阵**：P0.5 `lineup.html`（9×9 点选/互换/随机 + 3 英雄 + 结算/领奖）；拖放、
  英雄池、职业/克制后置；视觉基座可换 `arena3d`。
- **战斗**：`battle3d` 以同源 iframe 嵌入，父页读 `window.__b3d` 做 HUD/验收；
  P0.3 用 BFF 动态数据文件（D15），实时注入 API 留 P2。
- **资源**：从 `upstream/simple-art` 静态服务，不复制源码；需要改渲染器就上游改。

## 6. 内容（`content/`）

- 源：TSV + YAML schema（`simple-xlsgen`）。
- 表（计划）：`hero`（英雄/职业/成长）、`stage`（敌方阵容/地形/奖励）、
  `chapter`（章节/解锁）、`reward`（掉落/经验）。
- 战斗单位/技能基础表继续用 `upstream/simple-battle-go/configs/battle/v0.15.0`；
  产品表只做"英雄 → unit_id / 技能 / 关卡"的映射，避免复制内核配置。
- 生成：`xlsgen` → JSON/Lua/d.ts 到 `build/content` 或 `content/gen`（约定后定）；
  源文件入库，生成物按需入库/构建。

## 7. 部署（`deploy/`）

```text
运行时 = 上游 simple-server 底座（engine/skynet + logic/lua + 配置）
       + build/lua/game（本仓 campaign_srv）
       + battle-service / worldsim / gateway 二进制（上游）
       + battle_orch 服务（上游 simple-server）
       + web/ 静态 + bridge 二进制
```

- 开发：`deploy/dev.ps1`（待实现）→ 构建 overlay、同步容器、起服务、起 BFF、打开 Web。
- 生产/演示：`deploy/compose.yml`（待实现），密钥走 env，不进仓库。
- 端口规划见 `AGENTS.md`；同一 world 的 battle_orch 多实例必须不同端口（上游约束）。

## 8. 两条线的流程

```text
能力线：
  改 upstream/<repo> → 该仓单测/门禁 → commit/push（需要时 tag）

产品线：
  git -C upstream/<repo> checkout <新 SHA>
  → 更新 versions.json → overlay 编译 → 起全栈 → e2e（含 battle3d 浏览器）
  → git add upstream/<repo> versions.json ... → commit/push
```

- **跨线能力归属**：见 [06-upstream.md](06-upstream.md) 的矩阵。
- 不用 `latest`/浮动分支；submodule 钉 SHA。
- 后期可把 submodule 换成"上游发布镜像/二进制/静态包"，本仓只消费版本；现在先用
  submodule（D3）。

## 9. 备选与取舍

| 方案 | 结论 |
|---|---|
| 产品/装配仓 + submodule | **采用**：清晰、两条线独立、可复现 |
| monorepo | 不采用：合并历史/CI/职责 |
| 游戏逻辑放 `simple-server` | 退路：省 overlay，但产品与框架同节奏 |
| 只消费发布产物 | 后期目标：现在先 submodule |

## 10. 风险

- overlay 真实 framework 首次编译已通过（P0.1，210 Lua）；后续新增依赖仍需全量编译验证。
- submodule 嵌套（simple-server 的 protocols/skynet、simple-client 的 protocols）要
  `git submodule update --init --recursive`。
- Go internal 规则：已由公共包 `pkg/gateclient`/`pkg/streamclient` 解决（`simple-client cc36dfb`）；
  后续 battle/profile 复用，不 import `internal/**`。
- battle3d 无 `postMessage`/追加 API：P0.3 用 BFF 动态 `server_replay_data.js` 绕过；
  实时/嵌入 API 与 SKRP2 Flush 留 P2；不要用复制规避。
- 两条 CI（能力仓/产品仓）都要维护；产品 e2e 是唯一可信验收。
