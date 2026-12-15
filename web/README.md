# web — 产品客户端（Three.js）

## 组成

1. **战争桌**：3D/2.5D 沙盘；城市/据点/资源点/军团；相机环绕/缩放；点击行军。
2. **布阵**：9×9 斜俯视板；英雄池拖放；职业/技能/克制提示；提交阵容。
3. **战斗**：同源 iframe 嵌入 `battle3d`，父页读 `window.__b3d` 做 HUD/验收；
   P0.3 用 BFF 动态数据文件（D15），实时注入 API 留 P2。
4. **HUD/结算**：资源/等级/目标/战报/领奖/回放控制。

## 边界

- 不复制 `battle3d`/`arena3d` 源码；从 `upstream/simple-art` 静态服务资产与页面。
- 战争桌/布阵的玩法交互在本仓；渲染管线/英雄资产复用 simple-art。
- 数据只从 BFF 拿（JSON/WS），不直连 gate/gateway。

## 资产

- `upstream/simple-art/experiments/heroes3d/assets/<hero>/`：38 英雄（.mesh/anim/tex）。
- `battle3d` 页：`upstream/simple-art/experiments/battle3d/index.html`。
- 由 BFF 以 `/art/**` 静态服务；本仓不放 32MB 资产副本。

## 已实现（P0.2，2026-12-01）

- `world.html` / `world.js` / `world.css`：gate 登录 + BFF WS `world` 流 + 4000×4000 画布。
- HUD 显示 role / pack / frame / entities / keys / notices。
- 实测 role 26045、72 实体、2 个关键帧、frames 4→19，浏览器 console 零错误。
- 入口：`http://127.0.0.1:18080/world.html`，账号 `gui1` / token `tok-1`。

## 已实现（P0.3，2026-12-01）

- `index.html` / `app.js` / `style.css`：HUD + 全屏 iframe。
- HUD 读 `iframe.contentWindow.__b3d`：`READY / units / frames / errors`。
- BFF 提供 `/`、`/art/**` 和动态 `server_replay_data.js`；实测 20 单位/295 帧、
  `__b3dErrors=[]`、`checkRendered().lit=9216/9216`。
- 启动：`.\bin\wtbridge.exe -root .`，打开 `http://127.0.0.1:18080/`。

## 已实现（P0.4，2026-12-01）

- `index.html` 接入真实 6v6 战报：battle 900027 = 6 单位 / 112 帧 / 零错误；
  `checkRendered().lit=9216/9216`。
- 顶部新增「布阵」入口（`/lineup.html`）。

## 已实现（P0.5，2026-12-02）

- `lineup.html` / `lineup.js` / `lineup.css`：9×9 棋盘（左 4 列我方，右 5 列敌方），
  点选英雄 → 点格放置/移动、点已放置格撤下、占位格互换、随机布阵。
- 「开战」→ `POST /api/battle/start`（role + request_id + 3 格阵型）→ campaign 播种/开战
  → BFF 取回放 → iframe 播 battle3d → 结算面板（胜负/帧数/单位/存活/奖励）。
- 「领取奖励」→ `POST /api/claim`；重复点击/重复请求返回 `replayed=true`，不重复入账。
- 开战重试：慢战斗或网关抖动时，同一 `request_id` 每 4s 重试（≤120s），
  `localStorage["wt.pending"]` 保存请求，刷新后自动续取；504 `pending` 时显示 battle id。
- 档案（金/经验/战绩）来自 `GET /api/profile?role=`；实测 900031：胜利 / 101 帧 /
  `__b3dErrors=[]` / lit 9216/9216；金 130→230、经验 40→70。
- 入口：`http://127.0.0.1:18080/lineup.html`（BFF 需带 `-campaign`，见 bridge/README）。

## 已实现（P1.3，2026-12-03）

- `table.html` / `table.js` / `table.css`：3D 战争桌（P1 路线 2 的前端竖切）。
  - Three.js（CDN importmap，与 battle3d 同源 0.160.0）+ 自写轨道相机（拖拽旋转/
    滚轮缩放）+ raycast 点选（拖拽阈值区分点击）；
  - 登录 → `GET /api/world/stream`（WS）→ 实体分类（军团 `c=0&&lv=1` / 守军
    `c=1&&lv=1` / 城市 `c=0&&lv>=2` / NPC `c>=4`；BFF omitempty 按 `(d.c||0)` 判零）；
  - 点军团 → 点地面 `POST /api/march` → 旗标插值 + 目的地环；
    `/api/army/events` 轮询（1.4s）确认到达；`/api/army` 轮询（5.2s，只读）刷新据点；
  - 到达据点出布阵面板（3 预设阵型）→ `POST /api/engage` → 结果 + battle3d iframe
    → `POST /api/claim`；`window.__wt` 供 e2e（含 `probe()` canvas 探针）。
- 入口：`http://127.0.0.1:18080/table.html`（需容器内 gate + 隧道 20031/20035/21038）。
- 验收：`node e2e/table_check.mjs` → `[WT-TABLE] PASS`（实测 900050 胜/173 帧、
  console 零错误、截图 `build/e2e/table.png`）。

## 宿主适配器与 intent bus（2026-12-14）

`table.js` / `lineup.js` 的命令类 intent（march / engage / start / claim）改走
`/vendor/simple-ui/runtime/intents.js` 的 `createIntentBus`：busy 串行、幂等键注入
（`request_id` 跨重试与刷新续取稳定）、可配置重试、`wt.pending` 刷新续取、guard，
全部由 bus 统一控制；两个页面各自手写的 pending/retry/localStorage 代码已删除。
一次调用怎么发（路径/字段/错误语义）仍在各页的 `attempt` 里；行为与之前一致
（`e2e/p1.ps1` 回归验证）。

文案（AGENTS 规则 16）：两页的玩家可见中文全部走 `t("key")`，目录
`web/messages.zh-CN.js`（合并 vendor 的屏幕目录；`bind(root, { t })` 与页面用同一个
语言切换点）。`ui test:product` 的宿主模式会拦适配器里的硬编码中文——扫描逻辑在
simple-ui 的 `src/cli/copy-scan.js`，与 `ui check` 共用。

## L1 世界名牌（2026-12-15，simple-ui docs/18 S4 / G3）

- 新增 `web/world-projection.js`（纯逻辑）：world 流 `frame`（keyframe/enter/update/leave，
  按 `changed_mask` 合并、generation 变大整体替换）→ L1 view-model（`source: "world"`，
  只出 `name` 标签：`w:<index>:<generation>#name`；world 域不出 hp/damage/markers，D6）。
  单测：`node --test e2e/world_projection.test.mjs`（5 条，含 `validateWorldModel` 校验）。
- 名称（D3-b 短期口径）：按实体事实（`classify` + 等级）静态映射到 `wt.world.name.*`
  文案键（`web/messages.zh-CN.js`）。说明：gateway 世界流把 worldsim `source_index` 重映射为
  稠密 client index，流里没有 `source_index`；等上游 worldsim `name_key`（D3-a）落地后替换
  `nameKeyForEntity` 即可。
- `table.js` 挂载 `/vendor/simple-ui/runtime/l1/renderer.js`：`toWorld=(x,y)→(x-HALF, 0, y-HALF)`、
  elevation 130 / textHeight 56 / density 64px；每个 world `frame` 投影后 `setViewModel`，
  rAF 里 `l1.update(now, camera, w, h)`。L0 的 mesh/旗标/选中环不变；`window.__wt` 新增
  `worldVm` / `worldTable` / `l1` 供 e2e 断言。
- 验收（G3）：`e2e/table_check.mjs` 断言军团名牌存在、id 跨行军稳定、到达后位置跟随
  （实测 `[WT-TABLE] PASS`，见 `e2e/README.md`）。

## L1 世界名牌（S4，2026-12-15）

- `web/world-projection.js`：world 流 delta → L1 view-model 的纯逻辑投影（无 DOM/Three）：
  keyframe 重建、enter 全量、update 按 `changed_mask` 合并、leave 移除、generation 变大整体替换；
  D3 短期口径 (b)：按实体事实（分类 + 等级）映射静态 `wt.world.name.*` textKey，
  worldsim `name_key` 落地后替换 `nameKeyForEntity`。
- `web/table.js` 接 `/vendor/simple-ui/runtime/l1/renderer.js`：每帧把 view-model 交给渲染器，
  rAF 里 `l1.update(now, camera, w, h)`；world 域只出 name 标签（不画血条/伤害/标记，D6）。
  `window.__wt` 暴露 `worldVm` / `worldTable` / `l1` 供 e2e。
- 验收：`node --test e2e/world_projection.test.mjs`（5/5）；`e2e/p1.ps1` 浏览器分支
  `table_check.mjs` G3 断言通过（900086：23 labels / 10 names / 6 army 名牌 id 稳定、3 个位置更新；
  `[WT-TABLE] PASS`、`[WT-P1] PASS`）。

## B1/B3 玩家引导与音效（2026-12-15）

- **B1 玩家语言/内嵌引导**：阵型、步骤、日志、结果标签全部玩家语言（第 1~5 步；
  「守势 · 稳阵 / 均衡 · 推进 / 锋矢 · 突击」）；HUD 默认只显示连接/军团/资源，
  `?debug=1` 才显示 role/同步帧/异常；pending 显示「已等待 N 秒」；据点 chip 显示
  「据点 N · 已清 x/y」。屏幕文案与可见性来自 simple-ui（commit `7539aff`）。
- **B3 零素材音效**：`web/audio.js` 用 WebAudio 合成 click/select/march/arrive/engage/
  win/lose/claim，无音频资产；首次用户手势解锁 AudioContext，`M` 切换静音（localStorage）。
  `window.__wt.audio` / `window.__lineup.audio` 暴露 `stats()` 供 e2e。
- 验收：`e2e/p1.ps1` PASS；table 900090（123 帧）、lineup 900091（胜/118 帧），
  音效层 `played=1`、console/异常为零。

## B2/B4 战争桌反馈与战报评级（2026-12-15）

- **B2 可读性/反馈**：守军改四棱锥、军团六棱锥（颜色之外再加形状差异）；实体加黑色轮廓、
  网格降对比；hover 环 + 指针；点击军团/据点/城市可直接选中或行军；行军画路径线；
  到达/攻破生成环 + 粒子爆发与轻微镜头震动；领奖在据点上飘出「+金 / +经验」；
  `window.__wt.fx` 暴露 `bursts/toasts/path/hover/shake` 供 e2e。
- **B4 战报评级/再战/跳过回放**：`battle_core` 增加 `aliveByCamp` 与 `grade`（S 完胜 /
  A 大胜 / B 险胜 / C 败退，奖励暂不变）；HUD/lineup 结果显示「胜利 · 评级 B」；
  settled 且可再战时开战按钮变「再战」；回放区可「跳过回放」，结果与领奖不受影响。
  屏幕侧在 simple-ui `cbdfa56`。
- 验收：`e2e/p1.ps1` PASS；table 900094（胜/评级 B/163 帧，路径/到达演出/跳过回放/
  领奖飘字均触发）、lineup 900095（败/评级 C/80 帧）；`[WT-P1] PASS gold=1500 exp=460`。

## D1/D2 参数化与调试模式（2026-12-15）

- **参数**：`web/params.js` 启动读取 `/api/params`（失败回退内置 `FALLBACK_PARAMS`，
  单测保证与 `content/params.json` 一致）。table/lineup 消费阵型预设/默认阵型/敌方阵容/
  初始站位/接触半径/奖励（F3 测试态）/轮询与重试时序（`limits.*`）；`defaultFormationLineup`、
  `formationList`、`enemyLineup`、`initialPlacement` 为纯函数可单测。
- **`?debug=1` 覆盖层**：`web/debug.js` + `web/debug.css`；table 显示 FPS/帧时 p95/世界流帧数/
  实体分类计数/状态机/L1 stats/阶段耗时/参数源/最近错误；lineup 显示状态/耗时/参数/错误。
  普通模式（无 debug）不挂载覆盖层、不绑定 F1~F6。
- **快捷键（table）**：F1 实体/标签调试（L1 名牌切换为 `cls#idx x,y` 调试标签）；
  F2 回放 slow(0.5×)→step(暂停单帧)→normal；F3 跳到结算测试态（synthetic，不落账）；
  F4 一键向最近未攻破据点下令行军（保持 worldsim 位置权威，走真实 `/api/march`）；
  F5 调 `/api/params/reload` 热重载并重建阵型/轮询；F6 `POST /api/profile/reset`
  重置档案（e2e 用 `__wt.debugRole=26046` 隔离）。lineup 支持 F2/F3/F5/F6。
- **阶段耗时**：`createStageRecorder` 记录 `page_start/params_loaded/ready/login_done/
  world_connected/first_frame/march_ordered/march_arrived/engage_ordered/report/
  claim_ordered/claim_done`；等待（march+battle+claim）与操作时间/占比写入
  `window.__wt.timings`（lineup 为 `window.__lineup.timings`）；`__wt.setStageHook(fn)`
  暴露阶段回调，`table_check.mjs --shots-dir` 在阶段时间戳自动截图。
- **e2e 实测**（2026-12-15）：table 900100（145 帧，total 46.8s / wait 31.2s / action 15.6s /
  ratio 0.666，调试覆盖层与 F1~F6 全断言）、lineup 900101（108 帧，total 15.3s）。
- **simple-ui `8ce6e29`**：HUD/lineup 的 `replayFrame.src` 仅在 URL 变化时赋值，
  避免宿主每次 render 重载回放 iframe（F2 依赖 `__b3dReady`）。

## 下一步

1. 战争桌增强：拖放/英雄池、多套阵容、城市点击详情、镜头跟随军团。
2. C1 战前风险选择 / C4 防挫败 / C3 三关重排 / C2 轻量消费出口 / C5 挑战（docs/09）。
3. P2：battle3d 实时注入/镜头过渡。
