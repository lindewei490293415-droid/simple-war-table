/* screens\war-table.lineup\war-table.lineup.js — 由 simple-ui 同步，请勿手改。
   源：simple-ui/src/screens/war-table.lineup/war-table.lineup.js
   同步：cd simple-ui && npm run vendor:web
   校验：npm run vendor:web -- --check（不一致即失败） */
// war-table.lineup · 屏幕渲染器（vanilla DOM，无框架、无依赖）。
//
// 与 war-table.hud 的分工一致：
//   bind(root, { onIntent })：绑定事件，只派发 intent；
//   render(state, data)：数据 → DOM，纯映射，不持有状态。
//
// 棋盘 9×9 = 81 格，由 render 生成/复用；我方为左四列（col 0-3）。
// 玩家可见文案一律走 t("key")，目录在 src/screens/messages.zh-CN.js。
import { t as defaultT } from "../i18n.js";

const BOARD_SIZE = 9;
const OWN_COLS = 4;

// winnerCamp 语义以 simple-war-table/game/ts/test/battle_core.test.mjs 的 RewardFor 为准：
// 0 = 我方胜，1 = 敌方胜，其它（如 -1）= 平局。
const CAMP_WIN = 0;
const CAMP_LOSE = 1;

const STATE_VISIBLE = {
  brand: ["loading", "ready", "pending", "settled", "error"],
  profile: ["loading", "ready", "pending", "settled", "error"],
  nav: ["loading", "ready", "pending", "settled", "error"],
  board: ["ready", "pending", "settled", "error"],
  // 选将只在 ready 生效（intent guard），pending/settled 保留列表但整列禁用
  roster: ["ready", "pending"],
  hint: ["ready", "pending", "settled", "error"],
  // loading/error 也显示：禁用态开战 + msg 说明为什么不能打
  engage: ["loading", "ready", "pending", "error"],
  result: ["settled"],
  replay: ["settled"],
};

function q(root, sel) {
  const el = root.querySelector(sel);
  if (!el) throw new Error(`war-table.lineup：骨架缺少 ${sel}（骨架与契约不同步？）`); /* ui-allow: 开发者错误信息（不面向玩家） */
  return el;
}

export function bind(root, { onIntent = () => {}, routes = {}, t = defaultT } = {}) {
  // 骨架静态文案由 data-i18n / data-i18n-aria 驱动；宿主可传自己的 t 覆盖（多语言/活动页）
  for (const el of root.querySelectorAll("[data-i18n]")) el.textContent = t(el.dataset.i18n);
  for (const el of root.querySelectorAll("[data-i18n-aria]")) el.setAttribute("aria-label", t(el.dataset.i18nAria));

  const els = {
    role: q(root, '[data-ui="lineup.profile.role"]'),
    gold: q(root, '[data-ui="lineup.profile.gold"]'),
    exp: q(root, '[data-ui="lineup.profile.exp"]'),
    record: q(root, '[data-ui="lineup.profile.record"]'),
    board: q(root, '[data-ui="lineup.board"]'),
    axis: q(root, ".lineup-axis"),
    sideTitle: q(root, ".lineup-side .ui-panel__title"),
    roster: q(root, '[data-ui="lineup.roster"]'),
    hint: q(root, '[data-ui="lineup.hint.text"]'),
    random: q(root, '[data-ui="lineup.hint.random"]'),
    start: q(root, '[data-ui="lineup.engage.start"]'),
    msg: q(root, '[data-ui="lineup.engage.msg"]'),
    result: q(root, '[data-ui="lineup.result"]'),
    verdict: q(root, '[data-ui="lineup.result.verdict"]'),
    battle: q(root, '[data-ui="lineup.result.battle"]'),
    frames: q(root, '[data-ui="lineup.result.frames"]'),
    units: q(root, '[data-ui="lineup.result.units"]'),
    alive: q(root, '[data-ui="lineup.result.alive"]'),
    reward: q(root, '[data-ui="lineup.result.reward"]'),
    claim: q(root, '[data-ui="lineup.result.claim"]'),
    claimMsg: q(root, '[data-ui="lineup.result.claimMsg"]'),
    replay: q(root, '[data-ui="lineup.replay"]'),
    replaySkip: q(root, '[data-ui="lineup.replay.skip"]'),
    replaySkipped: q(root, '[data-ui="lineup.replay.skipped"]'),
    replayError: q(root, '[data-ui="lineup.replay.error"]'),
    replayFrame: q(root, '[data-ui="lineup.replay.stage"]'),
    engageRoot: q(root, '[data-ui="lineup.engage"]'),
    reload: q(root, '[data-ui="lineup.nav.reload"]'),
  };

  // 事件只派发 intent；数据由宿主回灌后重新 render（单向流）
  els.board.addEventListener("click", (e) => {
    const cell = e.target.closest("[data-cell]");
    if (!cell) return;
    const [row, col] = cell.dataset.cell.split(",").map(Number);
    onIntent("lineup.place", { row, col });
  });
  els.roster.addEventListener("click", (e) => {
    const hero = e.target.closest("[data-hero]");
    if (hero) onIntent("lineup.selectHero", { heroId: hero.dataset.hero });
  });
  els.random.addEventListener("click", () => onIntent("lineup.randomize", {}));
  els.start.addEventListener("click", () => onIntent("battle.start", {}));
  els.claim.addEventListener("click", () => onIntent("battle.claim", {}));
  els.reload.addEventListener("click", () => onIntent("profile.reload", {}));
  els.replaySkip.addEventListener("click", () => onIntent("battle.skipReplay", {}));
  // routes 由宿主提供真实地址：骨架里的 #xxx 只是占位，宿主不传就保持占位。
  for (const a of root.querySelectorAll('.ui-navlink[data-ui^="lineup.nav."]')) {
    const page = a.dataset.ui.replace("lineup.nav.", "");
    if (routes[page]) a.href = routes[page];
    a.addEventListener("click", () => onIntent("nav.goto", { page }));
  }

  const cells = new Map(); // "row,col" -> button

  function ensureBoard() {
    if (cells.size) return;
    for (let row = 0; row < BOARD_SIZE; row++) {
      for (let col = 0; col < BOARD_SIZE; col++) {
        const b = document.createElement("button");
        b.type = "button";
        b.className = "lineup-cell" + (col < OWN_COLS ? " lineup-cell--own" : " lineup-cell--enemy");
        b.dataset.cell = `${row},${col}`;
        b.setAttribute(
          "aria-label",
          t("lineup.cell.aria", {
            row: row + 1,
            col: col + 1,
            side: t(col < OWN_COLS ? "lineup.cell.aria.own" : "lineup.cell.aria.enemy"),
          }),
        );
        els.board.appendChild(b);
        cells.set(`${row},${col}`, b);
      }
    }
  }

  function render(state, data) {
    // 显隐矩阵：region 的可见性由契约的 visibleIn 决定，不在各分支里散落
    const shown = (key) => (STATE_VISIBLE[key] || []).includes(state);
    for (const [key, el] of Object.entries({
      board: els.board,
      roster: els.roster,
      hint: els.hint.parentElement,
      engage: els.engageRoot,
    })) {
      el.hidden = !shown(key);
    }
    // 轴线只是棋盘的刻度说明，棋盘不在时一起收掉
    els.axis.hidden = els.board.hidden;

    // 档案
    els.role.textContent = data.session?.roleId ?? "—";
    els.gold.textContent = data.profile?.gold ?? "—";
    els.exp.textContent = data.profile?.exp ?? "—";
    els.record.textContent = data.profile?.record ?? "—";

    // 棋盘
    ensureBoard();
    const placed = data.lineup?.cells ?? {};
    const rosterById = new Map((data.roster ?? []).map((h) => [h.heroId, h]));
    const enemyAt = new Set((data.enemy ?? []).map((e) => `${e.row},${e.col}`));
    for (const [key, btn] of cells) {
      const heroId = placed[key];
      const hero = heroId ? rosterById.get(heroId) : null;
      const isEnemy = !heroId && enemyAt.has(key);
      // 敌方棋子是"看得见的威胁"，不是我方空位：玩家要能一眼看出对面摆在哪
      btn.textContent = hero ? (hero.glyph ?? hero.name?.slice(0, 1) ?? "") : isEnemy ? t("lineup.cell.enemy") : "";
      btn.classList.toggle("lineup-cell--filled", !!heroId);
      btn.classList.toggle("lineup-cell--enemy-occ", isEnemy);
      btn.disabled = state !== "ready";
      const [row, col] = key.split(",").map((n) => Number(n) + 1);
      btn.title = hero
        ? t("lineup.cell.heroTitle", { name: hero.name, row, col })
        : isEnemy
          ? t("lineup.cell.enemyTitle", { row, col })
          : "";
    }

    // 英雄列表（只有 ready 能选；pending 展示「已上阵」但整列禁用）
    const heroes = data.roster ?? [];
    els.sideTitle.textContent = heroes.length ? t("lineup.side.titleCount", { count: heroes.length }) : t("lineup.side.title");
    els.roster.textContent = "";
    const posOf = new Map(Object.entries(placed).map(([key, heroId]) => [heroId, key]));
    for (const h of heroes) {
      const b = document.createElement("button");
      b.type = "button";
      b.className =
        "lineup-hero" +
        (h.placed ? " lineup-hero--placed" : "") +
        (data.selectedHero === h.heroId ? " lineup-hero--active" : "");
      b.dataset.hero = h.heroId;
      b.disabled = state !== "ready";
      const dot = document.createElement("span");
      dot.className = `lineup-hero__dot lineup-hero__dot--${h.tone ?? "info"}`;
      dot.textContent = h.glyph ?? h.name?.slice(0, 1) ?? "";
      const meta = document.createElement("span");
      meta.className = "lineup-hero__meta";
      const name = document.createElement("span");
      name.className = "lineup-hero__name";
      name.textContent = h.name;
      meta.appendChild(name);
      if (h.role) {
        const role = document.createElement("span");
        role.className = "lineup-hero__role";
        role.textContent = h.role;
        meta.appendChild(role);
      }
      const st = document.createElement("span");
      st.className = "lineup-hero__state";
      // 阵位比"已上阵"更有信息量：玩家要据此判断站位是否合理
      const pos = posOf.get(h.heroId);
      st.textContent = pos
        ? `R${Number(pos.split(",")[0]) + 1}C${Number(pos.split(",")[1]) + 1}`
        : h.placed
          ? t("lineup.hero.placed")
          : t("lineup.hero.unplaced");
      b.append(dot, meta, st);
      els.roster.appendChild(b);
    }

    // 提示
    els.hint.textContent = data.hint ?? "";
    // 与 randomize 的 guard 一致：只有 ready 或「settled 且已领取」能重排
    els.random.disabled = !!data.busy || !(state === "ready" || (state === "settled" && data.claimed));

    // 开战
    const filled = data.lineup?.filled ?? 0;
    els.start.disabled = !!data.busy || filled < 3;
    els.msg.textContent = data.msg ?? "";
    els.msg.classList.toggle("lineup-msg--bad", data.msgTone === "bad");
    els.msg.classList.toggle("lineup-msg--ok", data.msgTone === "ok");

    // 战报
    const report = data.battleReport;
    const showResult = state === "settled" && !!report;
    els.result.hidden = !showResult;
    if (showResult) {
      const camp = report.winnerCamp;
      const v = t(camp === CAMP_WIN ? "common.verdict.win" : camp === CAMP_LOSE ? "common.verdict.lose" : "common.verdict.draw");
      const grade = report.grade ? t("common.grade", { grade: report.grade }) : "";
      els.verdict.textContent = grade ? v + " · " + grade : v;
      els.verdict.className =
        "lineup-verdict" +
        (camp === CAMP_WIN ? " lineup-verdict--win" : camp === CAMP_LOSE ? " lineup-verdict--lose" : " lineup-verdict--draw");
      els.battle.textContent = t("lineup.result.battle", { battleId: report.battleId });
      els.frames.textContent = report.frames ?? "—";
      els.units.textContent = report.units ?? "—";
      els.alive.textContent = report.alive ?? "—";
      els.reward.textContent = report.reward ? t("common.reward", { gold: report.reward.gold, exp: report.reward.exp }) : "—";
      els.claim.disabled = !!data.claimed;
      els.claim.textContent = data.claimed ? t("common.claimed") : t("common.claim");
      els.claimMsg.textContent = data.claimMsg ?? "";
    }

    // 回放：战报已出即可回放；装载失败时说明原因，而不是留一块空白
    const showReplay = state === "settled" && !!report;
    els.replay.hidden = !showReplay;
    const replayError = data.replayError ?? "";
    const skipped = data.replaySkipped === true;
    els.replayError.hidden = !replayError;
    els.replayError.textContent = replayError ? t("lineup.replay.error", { error: replayError }) : "";
    els.replayFrame.hidden = !!replayError || skipped;
    els.replaySkip.hidden = !!replayError || skipped;
    els.replaySkipped.hidden = !skipped;
    // 同一 URL 不重复赋值：状态刷新重设 src 会反复重载回放 iframe。
    if (showReplay && !replayError && !skipped && data.replayUrl) {
      if (els.replayFrame.getAttribute("src") !== data.replayUrl) els.replayFrame.src = data.replayUrl;
    }
  }

  return { render, _STATE_VISIBLE: STATE_VISIBLE };
}
