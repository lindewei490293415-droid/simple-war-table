// web/messages.zh-CN.js — 宿主适配器文案（wt.* 命名空间）。
//
// 合并 vendor 的屏幕目录后一起交给 createI18n / bind({ t })：两页共用一个语言切换点。
// 屏幕侧文案在 vendor 的 screens/messages.zh-CN.js；这里的 key 只被 table.js / lineup.js 使用。
// 约定：渲染输出必须与 key 化之前逐字一致（e2e 断言与验收截图都不因 i18n 变化）。
// `ui test:product` 的宿主模式会拦适配器里的硬编码中文（AGENTS 规则 16）。
import { messages as screen } from "/vendor/simple-ui/screens/messages.zh-CN.js";

export const messages = {
  ...screen,

  // ---- 两页共用 ----
  "wt.intent.unhandled": "未处理的 intent：{name}",
  "wt.waited": "已等待 {seconds}s",

  // ---- table.js（战争桌） ----
  // L1 世界域名牌（docs/18 S4；D3-b 短期按实体事实映射，worldsim name_key 落地后替换）
  "wt.world.name.army": "军团",
  "wt.world.name.garrison": "守军",
  "wt.world.name.city": "城市",
  "wt.world.name.city2": "城市 Lv2",
  "wt.world.name.city3": "城市 Lv3",
  "wt.world.name.city4": "城市 Lv4",
  "wt.world.name.npc": "野怪",
  "wt.world.name.other": "单位",

  "wt.table.formation.defense": "守阵 · 实测可胜",
  "wt.table.formation.balanced": "均衡 · P0.5",
  "wt.table.formation.aggressive": "激进 · 前压",
  "wt.table.hint.loading": "正在登录，建立 world 流…",
  "wt.table.hint.loginFailed": "登录失败：{error}",
  "wt.table.hint.stale": "流已断连，画面数据已过期；恢复前禁止下令。",
  "wt.table.hint.pending": "开战中，等待战报…",
  "wt.table.hint.settled": "战报已出。领取奖励后可继续行军。",
  "wt.table.hint.staging": "军团已抵达据点，选择阵型开战（9×9 格，我方左 4 列）。",
  "wt.table.hint.selected": "军团已选中：点击地面下令行军（轮询确认到达后出现据点战面板）。",
  "wt.table.hint.selectFirst": "登录后：点击蓝色军团 → 点击地面行军。",
  "wt.table.army": "军团",
  "wt.table.log.selectFirst": "先点击蓝色军团选中，再点地面下令。",
  "wt.table.log.arrived": "军团到达 ({x},{y})",
  "wt.table.log.marching": "军团已在行军中。",
  "wt.table.log.inBattle": "军团在战斗中，等待结算。",
  "wt.table.log.marchAccepted": "行军受理 {requestId} → ({x},{y}) eta={eta}ms",
  "wt.table.log.engageFailed": "开战失败：{error}",
  "wt.table.claim.replayed": "重复领取已忽略（幂等）。",
  "wt.table.claim.done": "已入账 +{gold} 金 / +{exp} 经验",
  "wt.table.claim.failed": "领取失败：{error}",

  // ---- lineup.js（布阵） ----
  "wt.lineup.hero.1.name": "铁卫",
  "wt.lineup.hero.1.glyph": "铁",
  "wt.lineup.hero.1.role": "前排 / 承伤",
  "wt.lineup.hero.2.name": "弓手",
  "wt.lineup.hero.2.glyph": "弓",
  "wt.lineup.hero.2.role": "中排 / 输出",
  "wt.lineup.hero.3.name": "术士",
  "wt.lineup.hero.3.glyph": "术",
  "wt.lineup.hero.3.role": "后排 / 爆发",
  "wt.lineup.msg.enemyCell": "敌方半场不能布阵。",
  "wt.lineup.msg.randomized": "随机布阵完成",
  "wt.lineup.hint.loading": "正在加载档案…",
  "wt.lineup.hint.error": "档案不可用，先刷新档案。",
  "wt.lineup.hint.pending": "开战中，布阵已锁定。",
  "wt.lineup.hint.settled": "战报已出。领取后可重新布阵。",
  "wt.lineup.hint.placed": "已就位：{lineup}",
  "wt.lineup.hint.editing": "选左侧英雄，然后点亮我方区域（左 4 列）。",
  "wt.lineup.record": "{wins} 胜 / {battles} 场",
  "wt.lineup.msg.resuming": "正在取回上一场战斗的结果…",
  "wt.lineup.msg.starting": "开战中：播种 → battle_orch → battle-service（约 10~30 秒）…",
  "wt.lineup.msg.reconnecting": "连接中断，重试中… {elapsed}",
  "wt.lineup.msg.settling": "{battle}结算中… {elapsed}",
  "wt.lineup.msg.claimReplayed": "重复领取已忽略：本场奖励此前已入账。",
  "wt.lineup.msg.claimDone": "已入账：+{gold} 金 / +{exp} 经验",
  "wt.lineup.msg.claimFailed": "领取失败：{error}",
  "wt.lineup.msg.timeout": "战斗仍未返回结果；刷新页面会用同一 request_id 继续取回。",
  "wt.lineup.msg.engageFailed": "开战失败：{error}",
  "wt.lineup.msg.reportClaimed": "本场奖励已入账（幂等）。",
  "wt.lineup.msg.replayError": "战报已出，但回放装载失败：{error}",
  "wt.lineup.msg.profileFailed": "档案读取失败：{error}",
};
