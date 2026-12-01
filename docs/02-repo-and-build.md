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

### 3.2 构建步骤（脚本待实现）

```text
build/
├─ ts/
│  ├─ src/
│  │  ├─ framework/...   ← upstream/simple-server/logic/ts/src（junction/copy）
│  │  └─ game/...        ← game/ts/src（junction/copy）
│  ├─ types/all          ← upstream/simple-server/logic/ts/src/types
│  └─ tsconfig.json      ← rootDir ./src, paths {"*":["./src/*"]}, outDir ../lua, tstl
└─ lua/
   ├─ framework/...      # 生成但不部署（运行时用上游那份）
   └─ game/...           # 部署到运行时 logic/lua/game/**
```

要点：

- 每次构建前清空 `build/`（不用 tslua 增量缓存，避免跨模块 self 参数陷阱）。
- `tsconfig` 的 `paths`、`types`、`tstl` 与 `upstream/simple-server/logic/ts/tsconfig.tslua-go.json`
  保持一致（`luaTarget 5.3`、`noImplicitSelf` 等）。
- 工具链：用 `upstream/simple-server/toolchains/tslua/tslua-go.exe`（或共享路径）；
  构建前核对版本。
- 产物只部署 `build/lua/game/**`；框架 Lua 来自上游的 `logic/lua`，两者必须同一 pin。
- 服务配置（`config/campaign.ini` 之类的产品配置）：
  `start = "game/service/campaign_srv.lua"`，`lualoader = "boot/loader.lua"`，
  `lua_path/luaservice` 沿用上游；游戏模块通过 `__MODULE__.Import` 解析。

### 3.3 最小验收（M0）

1. 写一个 `hello` 服务，import 一个 framework 模块，启动并打日志。
2. 真实 framework 全量第一次 overlay 编译通过（这是 M0 的硬判据，探针只验证机制）。
3. 用上游 `logic/lua` + `build/lua/game` 启动服务成功。

> 如果真实 framework 的 overlay 编译出现无法短期解决的依赖环，退路是把
> `campaign_srv` 暂放 `simple-server/service/game_*`，产品仓仍保留内容/客户端/部署；
> 但目标态是 overlay（D2）。

## 4. BFF（`bridge/`，Go）

职责：浏览器唯一入口；把 gate/gateway/SKRP2/campaign_srv 包成简单 API。

- **登录/会话**：`POST /api/login` → gate `Login` → roleId + stream token。
- **世界流**：`GET /api/world/stream`（WS）→ gateway `world` 流（AOI/续传/通知）。
- **游戏指令**：`POST /api/march`、`POST /api/battle/enter`、`GET /api/profile`、
  `POST /api/claim`（幂等 `request_id`）→ campaign_srv。
- **战斗数据**：`GET /api/battle/:id/stream`（WS）→ SKRP2 尾部（推荐）或 gateway
  `battle:<id>`；同时提供 `GET /api/battle/:id/meta`。
- **静态资源**：`/` → `web/`；`/art/**` → 上游 `simple-art` 资产。

依赖：`simple-client` 的公共 `streamclient` 包（D4，需上游先加；不能 import `internal`）。

## 5. Web 客户端（`web/`）

- **战争桌**：新的 Three.js 场景；复用 `battle3d` 的 Cinema 背景/地面/后处理与
  `heroes3d` 英雄资产；城市/据点/军团用程序化低模 + 旗帜；相机环绕/缩放/点击。
- **布阵**：9×9 板（`arena3d` 视觉基座）；从英雄池拖放；职业/技能/克制提示；
  提交到 campaign_srv 校验。
- **战斗**：`battle3d` 以 iframe 嵌入，`postMessage` 传战报/控制；隐藏其侧栏，
  由产品 HUD 包裹；实时模式后续接注入 API。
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

- overlay 真实 framework 首次编译（types/paths/share junction）可能需迭代 → M0 先做。
- submodule 嵌套（simple-server 的 protocols/skynet、simple-client 的 protocols）要
  `git submodule update --init --recursive`。
- Go internal 规则：BFF 依赖上游公开 `streamclient`，否则只能把 bridge 放 simple-client。
- battle3d 实时/嵌入 API 与 SKRP2 Flush 需要上游小改；不要用复制规避。
- 两条 CI（能力仓/产品仓）都要维护；产品 e2e 是唯一可信验收。
