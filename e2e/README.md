# e2e — 全回路验收

## P0 验收（已完成 2026-12-02）

```text
起全栈 → 登录 → 选阵容（3v3）→ 开战
→ battle-service 产出 .skrp → battle3d 全帧播放
→ 奖励落库（幂等）→ 截图/指标
```

判据：

- `battle_reports` 有 6 单位结果（camp/hp/alive/final_hash）。
- `.skrp` 帧数 > 0、事件 > 0；battle3d 载入后逐帧零 JS 异常、canvas 非空。
- 领奖重复请求不重复发；服务重启后档案可恢复。
- 输出：`[WT-E2E] PASS frames=... events=... reward=...`。

## 已跑通（P0.2，2026-12-01）

- gate 登录 role 26045；BFF `/api/world/stream` 收到 72 实体 / 2 关键帧；
- 浏览器 `world.html`：frames 4→19 持续增长，console 零错误。

## 已跑通（P0.3，2026-12-01）

- `bridge/` + `web/`：`go_replay_920.skrp` 20 单位 / 295 帧全帧播放；
- 浏览器：`__b3dReady=true`、`__b3dErrors=[]`、`checkRendered().lit=9216/9216`；
- 播放中 idx 204→216，`runtime.playing=true`。

## 已跑通（P0.4，2026-12-01）

- `CAMPAIGN_6V6`：`battle_orch` 播种 3+3（source 8801~8806）→ 开战，battle 900027；
- `battle_reports`（world DB）6 单位 / 2 阵营 / `alive=2` / 4 击杀 / 112 帧 /
  `final_hash=0235e51d` / `ok=true`；
- `.skrp` 41 KB，`server_replay.mjs --json` 自检 `badRecords=0`；
- BFF `-skrp build/replay/900027.skrp` → battle3d：`units 6`、`frames 112`、
  `__b3dErrors=[]`、`checkRendered().lit=9216/9216`；seek 末帧（111）仍可渲染（15 draw）。

## 已跑通（P0.5，2026-12-02）

- 布阵页 `web/lineup.html`：9×9（81 格 / 我方 36 格）、3 英雄、
  `POST /api/battle/start` → battle 900031（胜 / 101 帧 / 6 单位 / `alive=2`）；
- iframe battle3d：`__b3dReady=true`、`__b3dErrors=[]`、`checkRendered().lit=9216/9216`，
  播放到末帧 idx=100；
- 结算：`POST /api/claim` 金 130→230、经验 40→70；重复 claim `replayed=true` 且数值不变；
- 幂等：同一 `request_id` 重放开战返回原 battle（900028/900032 均验证 `replayed=true`）；
- 回放取回：`CAMPAIGN_REPLAY` 6 KB 分块重组后 md5 与容器 `.skrp` 一致。

## 布阵页自动化复跑（2026-12-09）

```bash
node e2e/lineup_check.mjs --base http://127.0.0.1:18080 \
  --screenshot build/e2e/lineup.png --json-out build/e2e/lineup.json
```

零依赖 CDP 驱动，覆盖：profile → 开战 → 战报（6 单位 / 帧数）→ battle3d iframe → 领奖；
同时断言 console 异常为零、资源无 4xx/5xx。`p1.ps1` 的浏览器分支会在 table 检查后自动跑这一项
（`-SkipBrowser` 时两项都跳过）。实测 battle 900065 / 113 帧 / `alive=2` / 领奖 +100 金 +30 经验。

> 2026-12-09 复跑备注：`Start-Bff` 的 `-root` / `-node` 参数补了引号（路径含空格时 BFF 起不来）。
> 本机全量 `p1.ps1` 仍会先停在既有 table 检查（world 流 `connected` 未 true），与 lineup 无关；
> `-SkipBrowser` 的 API 回路另有既有「garrison 1 not defeated after win」断言问题（服务/平衡）。
> lineup 检查可单独运行并通过。

### 同屏整帧测量（`--measure`，2026-12-09）

```bash
node e2e/lineup_check.mjs --base http://127.0.0.1:18080 --measure \
  --screenshot build/e2e/same-frame.png --json-out build/e2e/same-frame.json \
  --log build/e2e/same-frame.log
```

在原有链路断言之外，把 battle3d 从 `setFrame(0)` 重播（`#reset` 只置 `playing=true`
不 kick `requestAnimationFrame`，所以用 `setFrame` + 点 `#play`），再用**父页面 rAF**
采帧到播放结束或 360 帧，得到 battle3d canvas + DOM HUD 同屏的整帧成本：

- 断言：硬件 GPU（renderer 不含 `swiftshader/software/llvmpipe`）、fps ≥ 58、
  frame p95 ≤ 20 ms、`__b3dErrors` 为空、`checkRendered().draws > 0`；
- 摘要写入 `--json-out` 的 `frame` 字段（fps / medianMs / p95Ms / dropped / renderer /
  idx / draws / lit），并打印 `同屏 59.9fps · p95 16.8ms ...`；
- 同时移除了启动参数里的 `--enable-unsafe-swiftshader` / `--use-angle=swiftshader`
  （此前这两项让 Edge 走软件渲染，整帧数字没有参考价值）。
- 实测（GTX 1050 Ti / D3D11，battle 900070 / 133 帧 / 6 单位 / `alive=2`）：
  **59.9 fps · p95 16.8 ms · dropped 0 · idx 60/133 · draws 16 · lit 9216**，
  `[WT-LINEUP] PASS`，领奖 +100 金 +30 经验。

## 已跑通（P0.6，2026-12-02）

```powershell
powershell -NoProfile -File e2e\p0.ps1                # 全量（含 headless battle3d）
powershell -NoProfile -File e2e\p0.ps1 -SkipBrowser    # 只跑 API 链路
powershell -NoProfile -File e2e\p0.ps1 -Rebuild        # 先 build+sync+重启 campaign
```

- 脚本自动处理：容器 `gsvip` → campaign（未跑则 `deploy/dev.ps1` 起）→ 21038 隧道 →
  BFF（未跑则自起，退出时停掉自己起的进程；`-KeepServices` 保留）。
- 断言：开战 `units=6` / `camps=[0,1]` / `frames>0`；回放转码 `units=6`、
  `badRecords=0`、`<bid>.skrp` 落盘；`/api/health` 已切到新战报；首领金币/经验/场次
  精确增加；重复 claim `replayed=true` 且数值不变；同一 `request_id` 重放开战
  `replayed=true`、battleId 不变。
- 浏览器：`e2e/battle3d_check.mjs` 启 headless Edge（swiftshader），断言
  `__b3dReady`、`__b3dErrors=[]`、scenario/units/frames 匹配、`checkRendered().lit>0`、
  末帧可渲染、无 4xx（favicon 除外），并截 60% 帧到 `build/e2e/<bid>.png`。
- 输出：`[WT-E2E] PASS battle=... frames=... units=6 gold=... exp=... screenshot=...`
  与 `build/e2e/last.json`；无浏览器时打印 `[WT-E2E] SKIP browser` 不判红。
- 实测：900036（负/103 帧）、900037（胜/113 帧，脚本冷启动 BFF 后跑通），
  `lit=9216/9216`、末帧可渲染、重复领奖不入账。

## 已跑通（P1.3，2026-12-03）

- `e2e/table_check.mjs`：零依赖 CDP 战争桌验收（headless Edge/Chrome + swiftshader）。
  断言链：`__wt.ready` → BFF 登录 + world 流连接 → 帧到达 → 实体分类
  （army3/city6/npc3/garrison3，共 15）→ canvas `probe()` `lit>0` →
  行军（select → `/api/march` → marching → 到达 pos 精确匹配）→ 布阵面板出现 →
  `/api/engage` → 战报 + battle3d iframe → claim（幂等）→ console/异常零、
  无 4xx（favicon 与 events 轮询瞬时 5xx 豁免）→ 截图 `build/e2e/table.png`。
  实测：900050 胜 / 173 帧，`lit=794/4096`，`[WT-TABLE] PASS`。

## 已跑通（P1.4，2026-12-03）

```powershell
powershell -NoProfile -File e2e\p1.ps1                 # 全量（含 headless 战争桌）
powershell -NoProfile -File e2e\p1.ps1 -SkipBrowser    # 只跑 API 回路
powershell -NoProfile -File e2e\p1.ps1 -Reset          # 先把 worldsim 状态清回 p1.initial.json
powershell -NoProfile -File e2e\p1.ps1 -Rebuild        # 先重编 overlay/二进制并重启
```

- 编排：容器 `gsvip` → campaign → worldsim/gateway/battle-service/battle_orch
  （缺哪个补哪个）→ 20031/20035/21038 隧道 → BFF（自起的退出时停，`-KeepServices` 保留）。
- `ARMY_RESET` 清军团/据点记账后再投影，因此可反复跑；`-Reset` 额外把 worldsim
  状态重建（stop → sync -Reset → start → battle → verify）。
- 断言：`/api/army` 3 source、军团回 home、据点未清除 → 浏览器行军/到达/开战/
  battle3d iframe/领奖（或 `-SkipBrowser` 的 API 版本，含同 `request_id` 重放与
  `defeated` 校验）→ 输出 `[WT-P1] PASS ...` + `build/e2e/p1.json`；截图
  `build/e2e/table.png`，`table.json`/`table.log` 为战争桌摘要与 UTF-8 日志。
- 实测：900060、900063（浏览器，145/173 帧，15 实体、`lit=708/4096`、+100/+30）；
  900061、900064（`-SkipBrowser`）；`-Reset` 后 900064 PASS。

## 宿主化后复跑（2026-12-14）

产品页改成薄宿主（屏幕来自 `web/vendor/simple-ui/`）后第一次复跑全栈 e2e，修掉三处：

1. **gate 不在编排里**：`p1.ps1` 只保证 worldsim/gateway/battle-service/battle_orch，
   gate 没起时 `/api/login` 返回 `connection closed`，table 检查卡满 90s。
   现在 `Ensure-Gate` 用 `pgrep -f config/gate.ini` 探测、缺则 `setsid bash launcher/gate` 并等
   `GATE_READY`（脚本退出后 gate 留在容器里，不随 `-KeepServices` 回收）。
2. **`lineup_check.mjs` 语法错误**：B 方案把断言从 id 迁到 `data-ui` 时留下未转义的嵌套引号
   （`querySelector('[data-ui="lineup.replay.stage"]')`），Node 直接 `SyntaxError`；
   之前没复跑所以一直没暴露。已改成 `\"` 转义。
3. **`/api/army` 瞬时 5xx 口径**：BFF→campaign 是同步单通道，开战等待期间并发轮询会被挡住；
   `table_check` 原来只豁免 `/api/army/events`，现在把 GET `/api/army` 的 5xx 也归入瞬时，
   但**次数会写进报告**（不静默），4xx 与其它 5xx 仍然判红。

复跑结果：

```text
[WT-TABLE] PASS  battle=900074 胜利 171 帧 6 单位 iframe 已嵌入 领奖 +100/+30
[WT-LINEUP] PASS battle=900075 胜利 113 帧 6 单位 alive=2 领奖 +100/+30
[WT-P1] PASS role=26045 stage=1 battle=900074 frames=171 units=6 gold=300 exp=90
```

> 说明：本次 gate 是手工先在容器里起的，随后才补进 `p1.ps1`；下一次从冷机跑应当由脚本自动拉起。
> 全栈 e2e 依赖 `gsvip` 容器与 `D:/ssh_key/id_rsa`，属本机开发环境，不在 CI 内。

## L1 世界名牌验收（2026-12-15，simple-ui docs/18 S4 / G3）

`e2e/table_check.mjs` 新增断言（在原有实体分类/canvas 探针之后、开战链路之前/到达之后）：

- **军团名牌存在**：`window.__wt.worldVm.labels` 有 `kind=name` 且 `textKey=wt.world.name.army`
  的标签；`window.__wt.l1.stats()` 的 `names > 0 && glyphs > 0`（渲染器真的画了名牌）；
  id 形如 `w:<index>:<generation>#name`。
- **id 在行军前后稳定**：先走到中转点 `(stageX-600, stageY+400)`（worldsim 跨 run 不自动回
  home，先离开据点保证下一段确有位移），记录军团名牌 id/坐标；再走到据点 `(stageX, stageY)`，
  到达后同名 id 全部仍在且 generation 不变。
- **位置跟随更新**：到达后等待 world 流（gateway reload 1s）把名牌坐标追到 `state.army.pos`
  （±2 世界单位），并断言至少一个军团名牌坐标发生变化。

投影纯逻辑单测：`node --test e2e/world_projection.test.mjs`（5 条）。

复跑（`powershell -NoProfile -File e2e\p1.ps1`，2026-12-15，全栈 browser 分支）：

```text
  ok  L1 世界名牌已绘制 {"labels":23,"names":10,"glyphs":36,"bars":0,"markers":0,"overflow":0}
  ok  军团名牌存在：w:18:15#name, w:22:21#name, w:26:17#name, w:27:28#name, w:29:12#name, w:33:20#name
  ok  军团名牌 id 稳定（6 个）且位置已更新（3 个，state=static/static/static/static/static/static）
  ok  开战 battle=900086 verdict=战败 frames=121 iframe=已嵌入
[WT-TABLE] PASS
[WT-LINEUP] PASS battle=900087 frames=108
[WT-P1] PASS role=26045 stage=1 battle=900086 frames=121 units=6
```

> 注：当前 worldsim 里还留着历史 `CAMPAIGN_6V6` 单位（8801..8806，分类同为 army/garrison），
> 所以「军团名牌」断言看到 6 个 id、位移的是玩家军团 3 个；不影响 G3 判据（id 全稳定、有位移）。

## L1 世界名牌验收（S4 / G3，2026-12-15）

- 新增 `e2e/world_projection.test.mjs`（5 条纯逻辑单测）：分类/名称键/priority、`worldTable` 的
  keyframe/enter/update mask/leave/generation、view-model 契约字段与坐标整数化。
- `table_check.mjs` 新增 G3 断言：L1 view-model 出现 `wt.world.name.army` 名牌且渲染器
  `stats().names/glyphs > 0`；军团先到中转点再回据点，名牌 id 跨两段行军稳定、位置跟随到达点。
- 实测（2026-12-15，`e2e/p1.ps1`）：`[WT-TABLE] PASS` battle=900086（23 labels / 10 names /
  6 army 名牌 id 稳定、3 个位置更新，L1 stats names=10 glyphs=36 overflow=0）；
  `[WT-LINEUP] PASS` battle=900087（胜/108 帧）；`[WT-P1] PASS` gold=980 exp=300。

## B1/B3 验收（2026-12-15）

- `table_check.mjs` 断言音效层 `window.__wt.audio.stats().played > 0`；`lineup_check.mjs`
  断言 `window.__lineup.audio`。headless 无用户手势时 AudioContext 不解锁，但播放意图仍记录，
  不报 console 错误。
- 实测 `e2e/p1.ps1` PASS：table battle=900090（战败/123 帧）、lineup battle=900091（胜/118 帧），
  `[WT-P1] PASS gold=1240 exp=380`，音效 `played=1`、console/异常为零。

## B2/B4 验收（2026-12-15）

- B2：`table_check.mjs` 断言行军路径 `fx.path=true`、到达演出 `fx.bursts>0`、领奖飘字
  `fx.toasts>0`；点击/Hover 分支由产品侧实现（画布交互，e2e 以探针与截图为准）。
- B4：战报 verdict 必须包含「评级」；table 先确认 iframe 已嵌入，再点「跳过回放」并断言
  `replaySkipped=true` 且 iframe 收起，随后领奖仍成功。
- 实测 `e2e/p1.ps1` PASS：table 900094（胜/评级 B/163 帧）、lineup 900095（败/评级 C/80 帧），
  `[WT-P1] PASS gold=1500 exp=460`。

## D1/D2 验收（2026-12-15）

- 单测：`node --test game/ts/test/*.test.mjs e2e/*.test.mjs` → 33/33：
  core（battle/army/params 校验与默认值一致）+ `world_projection.test.mjs` +
  `debug_params.test.mjs`（web 兜底参数与 `content/params.json` 一致、阶段记录器精度与等待占比）。
- `e2e/table_check.mjs` 默认以 `?debug=1` 启动（`--no-debug` 回玩家模式）：
  断言调试覆盖层（FPS/entities/L1/timings/errors）、F1 实体标签、F2 回放 slow→step→normal、
  F3 结算测试态（synthetic）、F4 一键进军据点、F5 热重载（reloads 递增）、
  F6 重置档案（role 26046 gold=0）、阶段时间戳齐全且首场 ≤ 180s、等待/操作占比合法；
  `--shots-dir` 在 `ready/march_arrived/report/claim_done` 阶段自动截图
  （`build/e2e/shots/table/01-ready.png … 04-claim_done.png`）。
- `e2e/lineup_check.mjs` 默认 `?debug=1`：断言布阵页覆盖层与 `window.__lineup.timings`
  （battle/claim 等待、total ≤ 180s）。
- `e2e/p1.ps1` 新增 `Invoke-ParamsHotReloadCheck`：把容器 `config/params.json` 的
  `limits.pending_tick_ms` 改 +111 → `POST /api/params/reload` → 断言 `/api/params` 生效、
  reloads 递增、campaign PID 不变 → 恢复并再次 reload。
- 实测（2026-12-15）：
  - table 900100（战败/评级 C/145 帧）：`阶段耗时 total=46765ms wait=31162ms action=15603ms ratio=0.666`，
    F1/F2(idx 5→6/145)/F5(reloads=8)/F6/F4(stage=1)/F3 全 PASS，console/资源零错误；
  - lineup 900101（胜/评级 A/108 帧）：`布阵页阶段耗时 total=15282ms wait=13855ms`；
  - 热重载：`pending_tick_ms 1000 → 1111, reloads=9, pid 不变`，恢复后 `1000, reloads=10`；
  - `[WT-P1] PASS role=26045 stage=1 battle=900100 frames=145 units=6 gold=1760 exp=540`。

## 手段

- 复用上游：`simple-battle-go/scripts/e2e-replay.ps1`（录制+转码+页面检查）、
  `simple-art/tools/check_battle3d.mjs`（53 场逐帧验收）；本仓 `battle3d_check.mjs`
  是面向 BFF 回放页的精简版（Node ≥22 全局 WebSocket，无第三方依赖）。
- 本仓新增：全栈编排、游戏 API 断言、battle3d 嵌入页验收。

## 下一步

1. C1 风险选择 / C4 防挫败 / C3 三关重排 / C2 轻量消费出口 / C5 挑战（docs/09）。
2. e2e 增加「服务重启后档案恢复」与浏览器 console 全量收集。
