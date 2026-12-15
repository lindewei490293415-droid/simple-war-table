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

  "wt.table.formation.defense": "守势 · 稳阵",
  "wt.table.formation.defenseSub": "前排承伤，以少打多",
  "wt.table.formation.balanced": "均衡 · 推进",
  "wt.table.formation.balancedSub": "中列展开，攻守兼备",
  "wt.table.formation.aggressive": "锋矢 · 突击",
  "wt.table.formation.aggressiveSub": "前压左翼，速战速决",

  "wt.table.army": "军团",
  "wt.table.armyState.idle": "待命",
  "wt.table.armyState.marching": "行军",
  "wt.table.armyState.battle": "交战",
  "wt.table.stage.empty": "据点 —",
  "wt.table.stage.label": "据点 {stage} · 已清 {cleared}/{total}",

  "wt.table.hint.loading": "正在进入战场…",
  "wt.table.hint.loginFailed": "登录失败：{error}。请刷新页面重试。",
  "wt.table.hint.stale": "连接已中断，画面暂停更新；恢复后可继续下令。",
  "wt.table.hint.pending": "战斗结算中，已等待 {seconds} 秒…",
  "wt.table.hint.settled": "第 5 步：领取奖励，然后继续行军或挑战下一个据点。",
  "wt.table.hint.staging": "第 3 步：选择一个阵型，攻打据点 {stage}。",
  "wt.table.hint.selected": "第 2 步：点击目标据点附近的地面，下令行军。",
  "wt.table.hint.selectFirst": "第 1 步：点击场上的蓝色军团（或它的旗帜）选中军团。",
  "wt.table.log.selectFirst": "先点击蓝色军团选中，再点地面下令。",
  "wt.table.log.arrived": "军团已到达 ({x},{y})",
  "wt.table.log.marching": "军团正在行军，请等待到达。",
  "wt.table.log.inBattle": "军团正在交战，等待结算。",
  "wt.table.log.marchAccepted": "行军已出发 → ({x},{y})，预计 {eta} 秒到达",
  "wt.table.log.marchFailed": "行军命令失败：{error}",
  "wt.table.log.engageFailed": "开战失败：{error}",
  "wt.table.log.replayError": "回放加载失败：{error}",
  "wt.table.log.enter": "已进入战场",
  "wt.table.log.connected": "战况同步已连接",
  "wt.table.log.disconnected": "连接中断，5 秒后重试",
  "wt.table.log.ready": "战争桌已就绪",
  "wt.table.log.world": "战况同步：{count} 个目标",
  "wt.table.log.notice": "战况更新",
  "wt.table.log.streamClosed": "战况同步结束",
  "wt.table.log.audioOn": "音效已开启（按 M 静音）",
  "wt.table.log.audioOff": "音效已静音（按 M 开启）",
  "wt.table.claim.replayed": "奖励此前已领取（不会重复入账）。",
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
  "wt.lineup.msg.randomized": "已重新随机布阵",
  "wt.lineup.hint.loading": "正在加载档案…",
  "wt.lineup.hint.error": "档案不可用，先刷新档案。",
  "wt.lineup.hint.pending": "开战中，布阵已锁定。",
  "wt.lineup.hint.settled": "战报已出。领取后可重新布阵。",
  "wt.lineup.hint.placed": "已就位 3 个单位，可以开战或继续调整站位。",
  "wt.lineup.hint.editing": "选左侧英雄，然后点击我方区域（左 4 列）放置。",
  "wt.lineup.record": "{wins} 胜 / {battles} 场",
  "wt.lineup.msg.resuming": "正在取回上一场战斗结果…",
  "wt.lineup.msg.starting": "正在集结部队并结算（约 10~30 秒）…",
  "wt.lineup.msg.reconnecting": "连接中断，重试中… {elapsed}",
  "wt.lineup.msg.settling": "{battle}结算中… {elapsed}",
  "wt.lineup.msg.claimReplayed": "奖励此前已领取（不会重复入账）。",
  "wt.lineup.msg.claimDone": "已入账：+{gold} 金 / +{exp} 经验",
  "wt.lineup.msg.claimFailed": "领取失败：{error}",
  "wt.lineup.msg.timeout": "战斗仍未返回结果；刷新页面会用同一 request_id 继续取回。",
  "wt.lineup.msg.engageFailed": "开战失败：{error}",
  "wt.lineup.msg.reportClaimed": "本场奖励已入账（幂等）。",
  "wt.lineup.msg.replayError": "战报已出，但回放加载失败：{error}",
  "wt.lineup.msg.profileFailed": "档案读取失败：{error}",
  "wt.lineup.msg.audioOn": "音效已开启（按 M 静音）",
  "wt.lineup.msg.audioOff": "音效已静音（按 M 开启）",
};
