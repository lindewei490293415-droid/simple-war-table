# AGENTS.md — simple-war-table 的硬规则

> 先读 `docs/04-handover.md` 与 `docs/05-decisions.md` 再动手。
> 本仓是**产品/装配仓**：游戏规则、内容、客户端、BFF、部署、e2e 在这里；
> 框架/战斗/世界/渲染/协议能力在 `upstream/` 的独立仓库里。

## 一、不能碰的东西

| 路径 | 原因 | 正确做法 |
|---|---|---|
| `upstream/**` | 六个能力仓的 submodule，独立版本/CI | 改动回对应仓库；本仓只 bump 提交 |
| `build/**` | overlay 生成式工作区，随时重建 | 改生成脚本，不改产物 |
| `content/gen/**`（约定后） | 由 `simple-xlsgen` 生成 | 改 `content/` 源文件后重新生成 |
| `.gitmodules` 手写 | 版本契约 | 用 `git submodule`/bump 脚本维护 |

## 二、代码落点

- 游戏逻辑：`game/ts/src/`
  - 纯逻辑放 `game/ts/src/core/<名>_core.ts`（零运行时依赖，Node 可直接测）。
  - 服务装配放 `game/ts/src/service/<名>_srv.ts`（可用 framework/DB/sngo）。
  - 通过 overlay 构建（见 `docs/02-repo-and-build.md`）；**不要**把游戏代码塞进
    `upstream/simple-server/logic/ts/src`。
- Web 客户端：`web/`（Three.js；战争桌/布阵/战斗壳）。
- BFF：`bridge/`（Go；对外 JSON/WS；对内 gate/gateway/campaign_srv）。
- 内容：`content/`（xlsgen TSV/YAML）。
- 部署：`deploy/`（镜像/compose/启停）。
- 验收：`e2e/`。

## 三、构建与依赖规则

1. **overlay 共同根**：`build/ts/src/{framework,game}` 必须在同一个 `rootDir` 下；
   tslua 跨 rootDir 导入会报 `TS6059`（已实测）。
2. 游戏 Lua 部署到运行时的 `logic/lua/game/**`；服务配置
   `start = "game/service/<name>_srv.lua"`，框架 Lua 用上游那份。
3. **不要 import `simple-client/internal/**`**：Go internal 规则不允许跨模块。
   用上游公开的 `streamclient` 包（D4）；没有就先在上游补。
4. **不要复制 `battle3d`/`arena3d` 源码**：以 iframe/`postMessage` 或上游注入 API 消费；
   需要改渲染器就上游改（D5/D6）。
5. **不为每个游戏动作改 `simple-protocols`**：浏览器侧走 BFF 的 JSON/WS；
   只有原生客户端或核心 gate/stream 变更才动协议仓（D12）。

## 四、门禁（P0 起逐步落地）

| 门禁 | 说明 |
|---|---|
| `game` core 单测 | `node --test`；纯逻辑零依赖 |
| overlay 编译 | 共同根 + tslua 全量编译；真实 framework 首次编译是 M0 验收 |
| 游戏服务启动 | 与 gate/battle_orch/worldsim 通信 |
| e2e | 布阵 → 6v6 → SKRP2 → battle3d 全帧播放 → 领奖；`e2e\p0.ps1` 一键复跑 |
| 浏览器验收 | 零控制台错误、canvas 非空、效果/事件真的发生 |

## 五、提交纪律

- 每批次 = 功能/修复主题；完成即 commit + push。
- **精确 `git add <路径>`**，禁止 `git add -A`。
- 提交信息中文，写清**判据怎么验证**（命令 + 实测数字）。
- 跨仓改动：先上游 commit/push，再本仓 `git submodule` bump + e2e。
- 子模块 bump 单独提交，不夹带业务代码。

## 六、环境与已知坑

- Docker 容器 `gsvip` 空闲会 Exited：先 `docker start gsvip`。
- 端口（参考）：gate 20031、stream 20035、battle-service 50051/ops 50052、
  worldsim 50060/50061、gateway 50062/50063、battle_orch 20037/21037。
- tslua 工具链不在 git；按 `simple-server/shell/setup_toolchain.cmd` 同步，
  版本核对后再全量编译。
- 本工作区有 reparse/dedup 属性的文件：用 `statSync` 判型，不要用 `Dirent.isFile()`；
  遇到无法写入先确认是否为 `IO_REPARSE_TAG_DEDUP` 壳。
- **scp 源路径禁止带盘符冒号**：`F:\...` 会被 scp 解析成 `host F` 远端规格，在远端
  创建以完整路径为名的垃圾文件/目录且 **exit 0 静默假成功**（2026-12-14 P1.5 实测，
  `dev.ps1` 因此同步失效）。一律 Push-Location 后用相对路径（无冒号）。
- 行尾：`.md/.ps1/.cmd` CRLF；`.sh/.ts/.go/.mjs/.json` LF（见 `.gitattributes`）。
- `battle_orch` 已支持 N 单位（`simple-server dda65dd`，P0.4 6v6 实跑）；`rec.units` 按
  camp/source 排序，改多单位前先看上游排序契约。
- BFF→campaign 自 P1.5 起走正式 biz gRPC（21039 + 载荷级 token，见 `docs/08-p15-campaign-api.md`；
  调试控制台 21038 仅人工排障）。
- `battle3d` 目前只读离线 `server_replay_data.js`；实时要上游加注入 API + SKRP2 尾部
  Flush 或网关流适配。
- Fyne 客户端世界尺寸写死 4000×3000，服务端/网关是 4000×4000；它不是本仓主客户端。
