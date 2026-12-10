/* screens\war-table.hud\war-table.hud.js — 由 simple-ui 同步，请勿手改。
   源：simple-ui/src/screens/war-table.hud/war-table.hud.js
   同步：cd simple-ui && npm run vendor:web
   校验：npm run vendor:web -- --check（不一致即失败） */
// war-table.hud · 屏幕渲染器（vanilla DOM，无框架、无依赖）。
//
// 职责边界：
//   - bind(root, { onIntent })：绑定骨架（war-table.hud.html）上的事件，事件只派发 intent；
//   - render(state, data)：把一份 state + data 打到 DOM 上，不改内部状态（单向流）；
//   - 组件样式来自 kit.css，屏幕布局来自 war-table.hud.css，本文件只做数据 → DOM 的映射。
//
// 显隐矩阵与 intent 守卫来自 screen.manifest.json v0.3，改契约要同步改这里。

const STATE_VISIBLE = {
  "brand": ["loading", "ready", "staging", "pending", "settled", "error", "stale"],
  "status.chips": ["loading", "ready", "staging", "pending", "settled", "error", "stale"],
  "nav": ["loading", "ready", "staging", "pending", "settled", "error", "stale"],
  "canvas": ["loading", "ready", "staging", "pending", "settled", "error", "stale"],
  "hint": ["loading", "ready", "staging", "pending", "settled", "error", "stale"],
  "engage": ["staging", "pending", "settled"],
  "result": ["settled"],
  "replay": ["settled"],
  "log": ["loading", "ready", "staging", "pending", "settled", "error", "stale"],
};

const FORMATION_SELECTED_MSG = "已选阵型，可开战。";
const PENDING_MSG = "开战中（等待战报，最多 60s）…";

// winnerCamp 语义以 simple-war-table/game/ts/test/battle_core.test.mjs 的 RewardFor 为准：
// 0 = 我方胜，1 = 敌方胜，其它（如 -1）= 平局。
const CAMP_WIN = 0;
const CAMP_LOSE = 1;

function q(root, sel) {
  const el = root.querySelector(sel);
  if (!el) throw new Error(`war-table.hud：骨架缺少 ${sel}（骨架与契约不同步？）`);
  return el;
}

function chipText(el, text, tone) {
  el.textContent = text;
  el.classList.remove("ui-chip--ok", "ui-chip--bad", "ui-chip--info");
  if (tone) el.classList.add(`ui-chip--${tone}`);
}

export function bind(root, { onIntent = () => {}, routes = {} } = {}) {
  const els = {
    conn: q(root, '[data-ui="hud.status.conn"]'),
    role: q(root, '[data-ui="hud.status.role"]'),
    army: q(root, '[data-ui="hud.status.army"]'),
    res: q(root, '[data-ui="hud.status.res"]'),
    ws: q(root, '[data-ui="hud.status.ws"]'),
    errors: q(root, '[data-ui="hud.status.errors"]'),
    hint: q(root, '[data-ui="hud.hint"]'),
    engage: q(root, '[data-ui="hud.engage"]'),
    stage: q(root, '[data-ui="hud.engage.stage"]'),
    formations: q(root, '[data-ui="hud.engage.formations"]'),
    engageBtn: q(root, '[data-ui="battle.engage"]'),
    engageMsg: q(root, '[data-ui="hud.engage.msg"]'),
    result: q(root, '[data-ui="hud.result"]'),
    verdict: q(root, '[data-ui="hud.result.verdict"]'),
    stats: q(root, '[data-ui="hud.result.stats"]'),
    claimBtn: q(root, '[data-ui="battle.claim"]'),
    resultMsg: q(root, '[data-ui="hud.result.msg"]'),
    replay: q(root, '[data-ui="hud.replay"]'),
    replayError: q(root, '[data-ui="hud.replay.error"]'),
    replayFrame: q(root, '[data-ui="hud.replay.stage"]'),
    log: q(root, '[data-ui="hud.log"]'),
  };

  els.formations.addEventListener("click", (e) => {
    const btn = e.target.closest('[data-lineup]');
    if (!btn) return;
    onIntent("battle.selectFormation", { lineup: btn.dataset.lineup });
  });
  let lastData = null; // 最近一次 render 的数据；事件回调从这里取值（事件不能持有闭包外局部变量）
  els.engageBtn.addEventListener("click", () => onIntent("battle.engage", { lineup: lastData?.selectedFormation ?? null }));
  els.claimBtn.addEventListener("click", () => onIntent("battle.claim", {}));
  q(root, '[data-ui="app.reload"]').addEventListener("click", () => onIntent("app.reload", {}));
  // 导航链接保留原生跳转语义（不 preventDefault），同时派发 nav.goto 让宿主可拦截。
  // routes 由宿主提供真实地址：骨架里的 #xxx 只是占位，宿主不传就保持占位。
  for (const a of root.querySelectorAll('.ui-navlink[data-ui^="nav."]')) {
    const page = a.dataset.ui.slice(4);
    if (routes[page]) a.href = routes[page];
    a.addEventListener("click", () => onIntent("nav.goto", { page }));
  }

  function render(state, data) {
    lastData = data;
    const conn = !data.session.connected ? "LOGIN" : state === "loading" ? "LOADING" : state === "stale" ? "RECONNECT" : "READY";
    chipText(els.conn, conn, conn === "READY" ? "ok" : conn === "RECONNECT" ? "bad" : null);
    chipText(els.role, data.session.roleId ? `role ${data.session.roleId}` : "role —");
    const army = data.armies?.[0];
    // 军团 chip：与产品一致地表达"状态 + 位置"，而不是只报个数——
    // 玩家看 HUD 是为了知道"我的军团现在在哪、在干什么"。
    const armyText = army
      ? `军团 ${army.status ?? "—"} @${Math.round(army.pos?.x ?? -1)},${Math.round(army.pos?.y ?? -1)}`
      : "军团 —";
    const armyTone = army?.status === "battle" ? "bad" : army?.status === "idle" ? "ok" : null;
    chipText(els.army, state === "stale" ? armyText + " · 旧" : armyText, state === "stale" ? "bad" : armyTone);
    const res = data.profile.gold == null ? "金 — / 经验 —" : `金 ${data.profile.gold} / 经验 ${data.profile.exp}`;
    chipText(els.res, state === "stale" ? res + " · 旧" : res, state === "stale" ? "bad" : null);
    chipText(els.ws, data.session.frames != null ? `ws f${data.session.frames}/k${data.session.keyFrames}` : "ws —");
    chipText(els.errors, `errors ${data.errors ?? 0}`, (data.errors ?? 0) > 0 ? "bad" : null);

    els.hint.textContent = data.hint ?? "";
    els.stage.textContent = data.stage?.key ?? "stage —";

    // engage 区域：staging / pending / settled 可见。
    // settled 也保留：战报出来后玩家可能还要再打同一据点（守军未清），
    // 能不能再打由宿主给的 canEngage 决定，而不是把面板整块收掉。
    const showEngage = state === "staging" || state === "pending" || state === "settled";
    els.engage.hidden = !showEngage;
    if (showEngage) {
      els.formations.textContent = "";
      for (const f of data.formations ?? []) {
        const btn = document.createElement("button");
        btn.type = "button";
        const active = data.selectedFormation === f.lineup;
        btn.className = "ui-button ui-button--option" + (active ? " ui-button--active" : "");
        btn.dataset.lineup = f.lineup;
        const main = document.createElement("span");
        main.textContent = f.name;
        const sub = document.createElement("small");
        sub.className = "ui-button__sub";
        sub.textContent = f.sub;
        btn.append(main, sub);
        els.formations.appendChild(btn);
      }
      els.engageBtn.disabled =
        state === "pending" || !data.selectedFormation || (state === "settled" && !data.canEngage);
      const msg = state === "pending" ? PENDING_MSG : data.selectedFormation ? FORMATION_SELECTED_MSG : "";
      els.engageMsg.textContent = msg;
      els.engageMsg.classList.toggle("hud-screen__msg--ok", state === "staging" && !!data.selectedFormation);
    }

    // result 区域：settled 可见
    const report = data.battleReport;
    const showResult = state === "settled" && report;
    els.result.hidden = !showResult;
    if (showResult) {
      const camp = report.winnerCamp;
      const verdict = camp === CAMP_WIN ? "胜利" : camp === CAMP_LOSE ? "战败" : "平局";
      els.verdict.textContent = verdict;
      els.verdict.className =
        "hud-screen__verdict" + (camp === CAMP_WIN ? " hud-screen__verdict--win" : camp === CAMP_LOSE ? " hud-screen__verdict--lose" : " hud-screen__verdict--draw");
      els.stats.textContent = "";
      const rows = [
        ["battle", report.battleId],
        ["frames", report.frames],
        ["units", report.units],
        ["alive", report.alive],
        ["reward", report.reward ? `${report.reward.gold} 金 / ${report.reward.exp} 经验` : "—"],
      ];
      for (const [label, value] of rows) {
        const row = document.createElement("div");
        row.className = "ui-row";
        const l = document.createElement("span");
        l.className = "ui-row__label";
        l.textContent = label;
        const v = document.createElement("span");
        v.className = "ui-row__value";
        // 每行一个语义锚点：测试/埋点/AI 定位都不必靠"第 N 个 div"
        v.dataset.ui = `hud.result.${label}`;
        v.textContent = String(value ?? "—");
        row.append(l, v);
        els.stats.appendChild(row);
      }
      els.claimBtn.disabled = !!data.claimed;
      els.claimBtn.textContent = data.claimed ? "已领取" : "领取奖励";
      els.resultMsg.textContent = data.resultMsg ?? "";
    }

    // replay：战报已出即可回放（胜负都看得到），回放装载失败时说明原因而不是整块消失
    const showReplay = state === "settled" && !!report;
    els.replay.hidden = !showReplay;
    const replayError = data.replayError ?? "";
    els.replayError.hidden = !replayError;
    els.replayError.textContent = replayError ? `回放装载失败：${replayError}` : "";
    els.replayFrame.hidden = !!replayError;
    // src 由 BFF 下发；夹具里为空时不设 src，避免截图基线里出现错误页
    if (showReplay && !replayError && data.replayUrl) els.replayFrame.src = data.replayUrl;

    // log：增量语义是 append，这里按 fixture 全量重绘（产品侧自己裁剪到 14 行）
    els.log.textContent = "";
    for (const line of data.log ?? []) {
      const li = document.createElement("li");
      li.className = "ui-log__line";
      li.textContent = line;
      els.log.appendChild(li);
    }
  }

  return { render };
}
