# content — 游戏内容（xlsgen）

## 表（计划）

| 表 | 内容 |
|---|---|
| `hero` | 英雄 id/职业/初始属性/成长/技能组/解锁 |
| `stage` | 章节/关卡/敌方阵容（unit_id/gx/gy）/地形/奖励 |
| `chapter` | 章节顺序/解锁条件/首通奖励 |
| `reward` | 经验/资源/掉落权重 |

- 战斗单位/技能基础数值继续用
  `upstream/simple-battle-go/configs/battle/v0.15.0`；
  本目录只做 `hero → unit_id/skill/stage` 的映射与玩法数值，不复制内核表。
- 源：TSV + YAML schema（`simple-xlsgen`）。
- 生成：JSON/Lua/d.ts；P0 先出 JSON 给 campaign_srv/web 共用。

## 纪律

- 源文件入库；生成物按约定入库或构建（P0 定）。
- 改数值必须能重跑 `xlsgen check`；关卡要能被 e2e 选中。
- 不在代码里硬编码关卡/奖励数值。

## 第一个任务

1. 定义 `hero`/`stage` 两张最小表（3 英雄、3 关）；
2. `xlsgen check` 通过；
3. campaign_srv 能加载并回给 BFF。
