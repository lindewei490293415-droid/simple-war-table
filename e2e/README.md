# e2e — 全回路验收

## P0 验收（目标）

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

## 手段

- 复用上游：`simple-battle-go/scripts/e2e-replay.ps1`（录制+转码+页面检查）、
  `simple-art/tools/check_battle3d.mjs`（53 场逐帧验收）。
- 本仓新增：全栈编排、游戏 API 断言、battle3d 嵌入页验收。
- 浏览器检查用 Edge/Chrome CDP，零第三方依赖；缺浏览器时 SKIP 不判红。

## 下一步

1. P0.3 静态回放已用本仓 `bridge/` 跑通；把浏览器断言固化成脚本（P0.6）。
2. 本仓 `p0.ps1` 在此基础上加 campaign_srv/BFF/奖励断言；
3. 输出统一 PASS 行与截图路径。
