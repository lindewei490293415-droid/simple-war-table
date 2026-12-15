/* screens\messages.zh-CN.js — 由 simple-ui 同步，请勿手改。
   源：simple-ui/src/screens/messages.zh-CN.js
   同步：cd simple-ui && npm run vendor:web
   校验：npm run vendor:web -- --check（不一致即失败） */
// 屏幕文案目录（zh-CN）。
//
// 约定：
//   - key 用 `屏幕.区域.语义`（common.* 为两屏共用）；
//   - 参数用 {name}，由 t("key", { name }) 填充；
//   - 屏幕代码里不得出现玩家可见的中文，新增文案先在这里加 key。
// 英文标识符（role / gold / exp / battle / frames 等）按产品现有口径保留，不进目录。
export const messages = {
  // ---- 两屏共用 ----
  "common.claim": "领取奖励",
  "common.claimed": "已领取",
  "common.verdict.win": "胜利",
  "common.verdict.lose": "战败",
  "common.verdict.draw": "平局",
  "common.reward": "{gold} 金 / {exp} 经验",
  "common.grade": "评级 {grade}",
  "common.staleSuffix": " · 旧",
  "common.nav.world": "世界流",

  // ---- war-table.hud ----
  "hud.brand.tagline": "率军远征 · 攻下据点",
  "hud.nav.lineup": "布阵",
  "hud.nav.battle": "战斗",
  "hud.nav.reload": "重载",
  "hud.status.conn.login": "登录中",
  "hud.status.conn.loading": "进入中",
  "hud.status.conn.reconnect": "重连中",
  "hud.status.conn.ready": "在线",
  "hud.status.role": "role {roleId}",
  "hud.status.role.empty": "role —",
  "hud.status.army": "军团 · {status}｜({x},{y})",
  "hud.status.army.empty": "军团 —",
  "hud.status.res": "金 {gold} / 经验 {exp}",
  "hud.status.res.empty": "金 — / 经验 —",
  "hud.status.ws": "同步 f{frames}/k{keyFrames}",
  "hud.status.ws.empty": "同步 —",
  "hud.status.errors": "异常 {count}",
  "hud.engage.title": "据点战",
  "hud.engage.submit": "开战",
  "hud.engage.retry": "再战",
  "hud.engage.stage.empty": "据点 —",
  "hud.msg.formationSelected": "已选阵型，可开战。",
  "hud.msg.pending": "战斗结算中，最多等待 60 秒…",
  "hud.result.row.battle": "战报",
  "hud.result.row.frames": "帧数",
  "hud.result.row.units": "单位",
  "hud.result.row.alive": "存活",
  "hud.result.row.reward": "奖励",
  "hud.replay.title": "战斗回放（可先领奖）",
  "hud.replay.skip": "跳过回放",
  "hud.replay.skipped": "已跳过回放；结果与奖励不受影响。",
  "hud.replay.error": "回放加载失败：{error}",

  // ---- war-table.lineup ----
  "lineup.brand.tagline": "布阵 · 开战 · 结算",
  "lineup.profile.record": "战绩",
  "lineup.nav.replay": "战斗回放",
  "lineup.nav.reload": "刷新档案",
  "lineup.board.title": "布阵 · 9×9 · 我方左四列",
  "lineup.board.axis.own": "我方后排",
  "lineup.board.axis.line": "战线",
  "lineup.board.axis.enemy": "敌方",
  "lineup.board.aria": "9x9 布阵棋盘",
  "lineup.hint.random": "随机布阵",
  "lineup.side.title": "出征",
  "lineup.side.titleCount": "出征 · {count} 个单位",
  "lineup.engage.submit": "开战",
  "lineup.result.row.frames": "帧数",
  "lineup.result.row.units": "单位",
  "lineup.result.row.alive": "存活",
  "lineup.result.row.reward": "奖励",
  "lineup.result.battle": "战报 {battleId}",
  "lineup.replay.title": "战斗回放",
  "lineup.replay.skip": "跳过回放",
  "lineup.replay.skipped": "已跳过回放；结果与奖励不受影响。",
  "lineup.replay.error": "战报已出，但回放加载失败：{error}",
  "lineup.cell.enemy": "敌",
  "lineup.cell.enemyTitle": "敌方单位 R{row}C{col}",
  "lineup.cell.heroTitle": "{name} · R{row}C{col}",
  "lineup.cell.aria": "第 {row} 行 第 {col} 列{side}",
  "lineup.cell.aria.own": "（我方）",
  "lineup.cell.aria.enemy": "（敌方）",
  "lineup.hero.placed": "已上阵",
  "lineup.hero.unplaced": "未上阵",
};
