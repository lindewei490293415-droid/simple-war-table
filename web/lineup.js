// WAR TABLE · 布阵页宿主：9x9 lineup -> real 6v6 -> battle3d -> claim.
//
// 职责边界（B 方案）：
//   - 数据源：档案 / 开战（幂等重试）/ 领奖；
//   - 布阵规则：选将、落子（含换位/撤回）、随机布阵、敌方固定阵型；
//   - 适配器：把领域状态投影成屏幕的 (state, view-model)，把屏幕 intent 翻译成调用。
//   布阵屏的骨架、样式、渲染器都来自 vendor/simple-ui（simple-ui 的 war-table.lineup 屏幕），
//   本文件不手写任何界面 DOM。
import { bind } from "/vendor/simple-ui/screens/war-table.lineup/war-table.lineup.js";
import { createIntentBus } from "/vendor/simple-ui/runtime/intents.js";
import { createI18n } from "/vendor/simple-ui/screens/i18n.js";
import { createSfx } from "./audio.js";
import { messages } from "./messages.zh-CN.js";

const SCREEN_BASE = "/vendor/simple-ui/screens/war-table.lineup";
const ROUTES = { replay: "/", world: "/world.html" };

// 文案目录合并了 vendor 的屏幕目录：bind({ t }) 与本文件的 t 用同一个语言切换点。
const t = createI18n(messages);
const sfx = createSfx();

// 首次手势解锁音频；M 切换静音（本地持久化）。
window.addEventListener("pointerdown", () => sfx.unlock(), { once: true });
window.addEventListener("keydown", () => sfx.unlock(), { once: true });
window.addEventListener("keydown", (e) => {
  if (e.key === "m" || e.key === "M") {
    const muted = sfx.toggleMuted();
    setMsg(t(muted ? "wt.lineup.msg.audioOff" : "wt.lineup.msg.audioOn"));
  }
});

const ROWS = 9;
const PLAYER_MAX_COL = 3;
const ROLE = 26045;

const HEROES = [
  { id: 1, name: t("wt.lineup.hero.1.name"), glyph: t("wt.lineup.hero.1.glyph"), tone: "info", role: t("wt.lineup.hero.1.role") },
  { id: 2, name: t("wt.lineup.hero.2.name"), glyph: t("wt.lineup.hero.2.glyph"), tone: "ok", role: t("wt.lineup.hero.2.role") },
  { id: 3, name: t("wt.lineup.hero.3.name"), glyph: t("wt.lineup.hero.3.glyph"), tone: "accent", role: t("wt.lineup.hero.3.role") },
];

// Fixed P0 opponent (mirrors campaign_srv BuildEnemyLineup).
const ENEMY = [
  { unitId: 4, row: 2, col: 6 },
  { unitId: 5, row: 4, col: 6 },
  { unitId: 6, row: 6, col: 6 },
];

const state = {
  profile: null,
  profileError: "",
  busy: false,
  report: null,
  claimed: false,
  claimMsg: "",
  replayUrl: "",
  replayError: "",
  replaySkipped: false,
  msg: "",
  msgTone: null,
};
let selected = 1;
let placed = {
  1: { row: 4, col: 1 },
  2: { row: 2, col: 2 },
  3: { row: 6, col: 2 },
};
let api = null;

// ---------- 屏幕挂载：vendor 骨架 + 渲染器 ----------
const skeleton = await (await fetch(`${SCREEN_BASE}/war-table.lineup.html`)).text();
// 用 DOMParser + importNode 注入自有可信骨架，不走 innerHTML
const parsed = new DOMParser().parseFromString(skeleton, "text/html");
const root = document.importNode(parsed.body.firstElementChild, true);
document.getElementById("screen").replaceChildren(root);
api = bind(root, { onIntent, routes: ROUTES, t });

// ---------- 布阵规则 ----------
function heroOf(id) {
  return HEROES.find((h) => h.id === id);
}

function occupantOf(row, col) {
  for (const id of [1, 2, 3]) {
    const cell = placed[id];
    if (cell && cell.row === row && cell.col === col) return id;
  }
  return 0;
}

function allPlaced() {
  return [1, 2, 3].every((id) => placed[id]);
}

function setMsg(text, tone = null) {
  state.msg = text;
  state.msgTone = tone;
}

function onCell(row, col) {
  if (col > PLAYER_MAX_COL) {
    setMsg(t("wt.lineup.msg.enemyCell"));
    render();
    return;
  }
  const occupant = occupantOf(row, col);
  if (occupant === selected) {
    delete placed[selected];
    sfx.play("click");
    render();
    return;
  }
  if (occupant > 0) {
    const mine = placed[selected];
    placed[occupant] = mine ? { ...mine } : null;
    if (!placed[occupant]) delete placed[occupant];
  }
  placed[selected] = { row, col };
  sfx.play("select");
  setMsg("");
  render();
}

function randomLineup() {
  const cells = [];
  while (cells.length < 3) {
    const row = Math.floor(Math.random() * ROWS);
    const col = Math.floor(Math.random() * (PLAYER_MAX_COL + 1));
    if (!cells.some((c) => c.row === row && c.col === col)) cells.push({ row, col });
  }
  placed = { 1: cells[0], 2: cells[1], 3: cells[2] };
  // 随机布阵是"重开一局"的入口：把上一场的战报清掉，回到可编辑态
  state.report = null;
  state.claimed = false;
  state.claimMsg = "";
  state.replayUrl = "";
  state.replayError = "";
  sfx.play("click");
  setMsg(t("wt.lineup.msg.randomized"));
  render();
}

// ---------- 适配器：领域状态 → 屏幕 (state, view-model) ----------
function deriveState() {
  if (state.busy) return "pending";
  if (state.report) return "settled";
  if (state.profileError) return "error";
  if (!state.profile) return "loading";
  return "ready";
}

function hintText(screenState) {
  switch (screenState) {
    case "loading":
      return t("wt.lineup.hint.loading");
    case "error":
      return t("wt.lineup.hint.error");
    case "pending":
      return t("wt.lineup.hint.pending");
    case "settled":
      return state.report?.grade
        ? t("wt.lineup.hint.settledGrade", { praise: t("wt.praise." + state.report.grade) })
        : t("wt.lineup.hint.settled");
    default:
      return allPlaced()
        ? t("wt.lineup.hint.placed")
        : t("wt.lineup.hint.editing");
  }
}

function viewModel(screenState) {
  const cells = {};
  for (const id of [1, 2, 3]) {
    const c = placed[id];
    if (c) cells[`${c.row},${c.col}`] = String(id);
  }
  return {
    session: { roleId: String(ROLE) },
    profile: {
      gold: state.profile?.gold ?? null,
      exp: state.profile?.exp ?? null,
      record: state.profile ? t("wt.lineup.record", { wins: state.profile.wins ?? 0, battles: state.profile.battles ?? 0 }) : null,
    },
    roster: HEROES.map((h) => ({
      heroId: String(h.id),
      name: h.name,
      glyph: h.glyph,
      role: h.role,
      tone: h.tone,
      placed: !!placed[h.id],
    })),
    enemy: ENEMY,
    selectedHero: selected ? String(selected) : null,
    lineup: { cells, filled: Object.keys(cells).length },
    battleReport: state.report,
    claimed: state.claimed,
    claimMsg: state.claimMsg,
    replayUrl: state.replayUrl,
    replayError: state.replayError,
    replaySkipped: state.replaySkipped,
    busy: state.busy,
    hint: hintText(screenState),
    msg: state.msg,
    msgTone: state.msgTone,
  };
}

// 只在 view-model 真的变了才重绘（开战重试循环会频繁调 render）
let lastSig = "";
let lastState = "";
function render() {
  if (!api) return;
  const screenState = deriveState();
  const vm = viewModel(screenState);
  const sig = screenState + "|" + JSON.stringify(vm);
  if (sig === lastSig) return;
  lastSig = sig;
  api.render(screenState, vm);
  if (screenState === "settled" && lastState !== "settled") {
    root.querySelector('[data-ui="lineup.replay"]')?.scrollIntoView({ behavior: "smooth", block: "start" });
  }
  lastState = screenState;
}

// ---------- 屏幕 intent → 调用 ----------
function onIntent(name, payload) {
  switch (name) {
    case "lineup.selectHero":
      selected = Number(payload.heroId);
      sfx.play("click");
      render();
      break;
    case "lineup.place":
      onCell(payload.row, payload.col);
      break;
    case "lineup.randomize":
      randomLineup();
      break;
    case "battle.start":
      startBattle();
      break;
    case "battle.claim":
      claim();
      break;
    case "battle.skipReplay":
      state.replaySkipped = true;
      sfx.play("click");
      render();
      break;
    case "profile.reload":
      loadProfile();
      break;
    case "nav.goto":
      break; // 真实地址由 routes 注入，保留原生跳转语义
    default:
      setMsg(t("wt.intent.unhandled", { name }), "bad");
      render();
  }
}

// ---------- intent bus：开战（幂等重试 + 刷新续取）/ 领奖 ----------
const PENDING_TTL_MS = 15 * 60 * 1000;
const BATTLE_DEADLINE_MS = 120 * 1000;
const waited = (ms) => t("wt.waited", { seconds: Math.round(ms / 1000) });

// 控制流（串行 / 幂等键 / 重试 / 持久化续取）在 vendor 的 runtime/intents.js；
// 这里只描述"一次调用怎么发、结果怎么落到领域状态"。
const bus = createIntentBus({
  commands: {
    "battle.start": {
      idempotent: { prefix: "web-" },
      guard: () => allPlaced(),
      persist: { key: "wt.pending", ttlMs: PENDING_TTL_MS },
      deadlineMs: BATTLE_DEADLINE_MS,
      intervalMs: 4000,
      // 刷新续取：先恢复布阵与文案，再沿用同一 request_id 继续等结果
      onResume: ({ payload }) => {
        applyLineup(payload.lineup);
        setMsg(t("wt.lineup.msg.resuming"));
        render();
      },
      onProgress: ({ note }) => {
        setMsg(note);
        render();
      },
      attempt: async ({ payload, elapsedMs, attempt: nth, resumed }) => {
        if (nth === 1 && !resumed) {
          sfx.play("engage");
          setMsg(t("wt.lineup.msg.starting"));
          render();
        }
        let res, data;
        try {
          res = await fetch("/api/battle/start", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload),
          });
          data = await res.json();
        } catch {
          // 网络抖动/网关重启：同一 request_id 重试是幂等的
          return { retry: true, note: t("wt.lineup.msg.reconnecting", { elapsed: waited(elapsedMs) }) };
        }
        if (res.ok && data.ok) {
          applyReport(data);
          return { done: true, result: data };
        }
        const text = data.error || `HTTP ${res.status}`;
        const retryable = res.status === 504 || data.code === "pending" || data.code === "busy";
        if (!retryable) return { fatal: text };
        const battle = data.battle_id ? `battle ${data.battle_id} · ` : "";
        return { retry: true, note: t("wt.lineup.msg.settling", { battle, elapsed: waited(elapsedMs) }) };
      },
    },
    "battle.claim": {
      guard: () => !!state.report && !state.claimed,
      attempt: async () => {
        const res = await fetch("/api/claim", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ role: ROLE, battle_id: state.report.battleId }),
        });
        const data = await res.json();
        if (!res.ok || !data.ok) return { fatal: data.error || `HTTP ${res.status}` };
        state.claimed = true;
        sfx.play(data.replayed ? "click" : "claim");
        state.claimMsg = data.replayed
          ? t("wt.lineup.msg.claimReplayed")
          : t("wt.lineup.msg.claimDone", { gold: data.reward.gold, exp: data.reward.exp });
        if (data.profile) state.profile = data.profile;
        return { done: true, result: data };
      },
    },
  },
  onBusy: (_name, isBusyNow) => {
    state.busy = isBusyNow;
    render();
  },
  onError: (name, err) => {
    if (name === "battle.claim") {
      state.claimMsg = t("wt.lineup.msg.claimFailed", { error: err.message });
    } else if (err.timeout) {
      setMsg(t("wt.lineup.msg.timeout"), "bad");
    } else {
      setMsg(t("wt.lineup.msg.engageFailed", { error: err.message }), "bad");
    }
    render();
  },
});

function applyLineup(lineup) {
  if (!Array.isArray(lineup) || lineup.length !== 3) return;
  const next = {};
  for (const cell of lineup) {
    next[cell.unit_id] = { row: cell.row, col: cell.col };
  }
  if (next[1] && next[2] && next[3]) {
    placed = next;
    render();
  }
}

async function startBattle() {
  await bus.dispatch("battle.start", {
    role: ROLE,
    lineup: [1, 2, 3].map((id) => ({ unit_id: id, row: placed[id].row, col: placed[id].col })),
  });
}

function applyReport(data) {
  const report = data.report || {};
  state.report = {
    battleId: data.battleId,
    frames: report.frames,
    units: report.units,
    alive: report.alive,
    reward: data.reward || null,
    winnerCamp: report.winnerCamp,
    grade: report.grade,
  };
  state.claimed = !!data.claimed;
  state.claimMsg = data.claimed ? t("wt.lineup.msg.reportClaimed") : "";
  state.replaySkipped = false;
  state.replayError = data.replay_error || "";
  state.replayUrl = data.replay_error ? "" : `/art/experiments/battle3d/index.html?battle=0&t=${Date.now()}`;
  sfx.play(report.winnerCamp === 0 ? "win" : report.winnerCamp === 1 ? "lose" : "click");
  if (data.profile) state.profile = data.profile;
  setMsg(data.replay_error ? t("wt.lineup.msg.replayError", { error: data.replay_error }) : "", data.replay_error ? "bad" : null);
}

async function claim() {
  await bus.dispatch("battle.claim");
}

async function loadProfile() {
  try {
    const res = await fetch(`/api/profile?role=${ROLE}`);
    const data = await res.json();
    if (!res.ok || !data.ok) throw new Error(data.error || `HTTP ${res.status}`);
    state.profile = data.profile;
    state.profileError = "";
    setMsg("");
  } catch (err) {
    state.profileError = String(err.message || err);
    setMsg(t("wt.lineup.msg.profileFailed", { error: state.profileError }), "bad");
  }
  render();
}

// ---------- 启动 ----------
window.__lineup = {
  audio: sfx,
  get state() {
    return state;
  },
};
render();
loadProfile();
bus.resume(); // 有未完成的开战（wt.pending）时，同一 request_id 继续取回
