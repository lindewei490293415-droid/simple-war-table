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

## 手段

- 复用上游：`simple-battle-go/scripts/e2e-replay.ps1`（录制+转码+页面检查）、
  `simple-art/tools/check_battle3d.mjs`（53 场逐帧验收）。
- 本仓新增：全栈编排、游戏 API 断言、battle3d 嵌入页验收。
- 浏览器检查用 Edge/Chrome CDP，零第三方依赖；缺浏览器时 SKIP 不判红。

## 第一个任务

1. 把上游 `e2e-replay.ps1` 的“录制→转码→页面”跑通，作为 P0.3 基线；
2. 本仓 `p0.ps1` 在此基础上加 campaign_srv/BFF/奖励断言；
3. 输出统一 PASS 行与截图路径。
