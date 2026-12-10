// WAR TABLE · 布阵页宿主：9x9 lineup -> real 6v6 -> battle3d -> claim.
//
// 职责边界（B 方案）：
//   - 数据源：档案 / 开战（幂等重试）/ 领奖；
//   - 布阵规则：选将、落子（含换位/撤回）、随机布阵、敌方固定阵型；
//   - 适配器：把领域状态投影成屏幕的 (state, view-model)，把屏幕 intent 翻译成调用。
//   布阵屏的骨架、样式、渲染器都来自 vendor/simple-ui（simple-ui 的 war-table.lineup 屏幕），
//   本文件不手写任何界面 DOM。
import { bind } from "/vendor/simple-ui/screens/war-table.lineup/war-table.lineup.js";

const SCREEN_BASE = "/vendor/simple-ui/screens/war-table.lineup";
const ROUTES = { replay: "/", world: "/world.html" };

const ROWS = 9;
const PLAYER_MAX_COL = 3;
const ROLE = 26045;

const HEROES = [
  { id: 1, name: "铁卫", glyph: "铁", tone: "info", role: "前排 / 承伤" },
  { id: 2, name: "弓手", glyph: "弓", tone: "ok", role: "中排 / 输出" },
  { id: 3, name: "术士", glyph: "术", tone: "accent", role: "后排 / 爆发" },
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
api = bind(root, { onIntent, routes: ROUTES });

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

function lineupText() {
  return [1, 2, 3]
    .filter((id) => placed[id])
    .map((id) => `${id},${placed[id].row},${placed[id].col}`)
    .join(";");
}

function setMsg(text, tone = null) {
  state.msg = text;
  state.msgTone = tone;
}

function onCell(row, col) {
  if (col > PLAYER_MAX_COL) {
    setMsg("敌方半场不能布阵。");
    render();
    return;
  }
  const occupant = occupantOf(row, col);
  if (occupant === selected) {
    delete placed[selected];
    render();
    return;
  }
  if (occupant > 0) {
    const mine = placed[selected];
    placed[occupant] = mine ? { ...mine } : null;
    if (!placed[occupant]) delete placed[occupant];
  }
  placed[selected] = { row, col };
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
  setMsg("随机布阵完成");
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
      return "正在加载档案…";
    case "error":
      return "档案不可用，先刷新档案。";
    case "pending":
      return "开战中，布阵已锁定。";
    case "settled":
      return "战报已出。领取后可重新布阵。";
    default:
      return allPlaced()
        ? `已就位：${lineupText()}`
        : "选左侧英雄，然后点亮我方区域（左 4 列）。";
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
      record: state.profile ? `${state.profile.wins ?? 0} 胜 / ${state.profile.battles ?? 0} 场` : null,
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
    case "profile.reload":
      loadProfile();
      break;
    case "nav.goto":
      break; // 真实地址由 routes 注入，保留原生跳转语义
    default:
      setMsg(`未处理的 intent：${name}`, "bad");
      render();
  }
}

// ---------- 开战（幂等重试 + 刷新续取） ----------
const PENDING_KEY = "wt.pending";
const PENDING_TTL_MS = 15 * 60 * 1000;
const BATTLE_DEADLINE_MS = 120 * 1000;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function savePending(requestId, body) {
  try {
    localStorage.setItem(PENDING_KEY, JSON.stringify({ requestId, body, at: Date.now() }));
  } catch {
    /* private mode */
  }
}

function loadPending() {
  try {
    const raw = localStorage.getItem(PENDING_KEY);
    if (!raw) return null;
    const value = JSON.parse(raw);
    if (!value || !value.requestId || !value.body) return null;
    if (Date.now() - Number(value.at || 0) > PENDING_TTL_MS) return null;
    return value;
  } catch {
    return null;
  }
}

function clearPending() {
  try {
    localStorage.removeItem(PENDING_KEY);
  } catch {
    /* ignore */
  }
}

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
  if (!allPlaced()) return;
  const requestId = `web-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  const body = {
    role: ROLE,
    request_id: requestId,
    lineup: [1, 2, 3].map((id) => ({
      unit_id: id,
      row: placed[id].row,
      col: placed[id].col,
    })),
  };
  await runBattle(requestId, body, false);
}

async function runBattle(requestId, body, resumed) {
  state.busy = true;
  setMsg(resumed
    ? "正在取回上一场战斗的结果…"
    : "开战中：播种 → battle_orch → battle-service（约 10~30 秒）…");
  render();
  savePending(requestId, body);
  const startedAt = Date.now();
  const deadline = startedAt + BATTLE_DEADLINE_MS;

  while (Date.now() < deadline) {
    let fatal = null;
    try {
      const res = await fetch("/api/battle/start", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = await res.json();
      if (res.ok && data.ok) {
        clearPending();
        applyReport(data);
        state.busy = false;
        render();
        return;
      }
      const text = data.error || `HTTP ${res.status}`;
      const retryable = res.status === 504 || data.code === "pending" || data.code === "busy";
      if (!retryable) {
        fatal = text;
      } else {
        const battle = data.battle_id ? `battle ${data.battle_id} · ` : "";
        const waited = Math.round((Date.now() - startedAt) / 1000);
        setMsg(`${battle}结算中… 已等待 ${waited}s`);
        render();
      }
    } catch {
      // 网络抖动/网关重启：同一个 request_id 重试是幂等的。
      const waited = Math.round((Date.now() - startedAt) / 1000);
      setMsg(`连接中断，重试中… 已等待 ${waited}s`);
      render();
    }
    if (fatal !== null) {
      clearPending();
      state.busy = false;
      setMsg(`开战失败：${fatal}`, "bad");
      render();
      return;
    }
    await sleep(4000);
  }

  state.busy = false;
  setMsg("战斗仍未返回结果；刷新页面会用同一 request_id 继续取回。", "bad");
  render();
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
  };
  state.claimed = !!data.claimed;
  state.claimMsg = data.claimed ? "本场奖励已入账（幂等）。" : "";
  state.replayError = data.replay_error || "";
  state.replayUrl = data.replay_error ? "" : `/art/experiments/battle3d/index.html?battle=0&t=${Date.now()}`;
  if (data.profile) state.profile = data.profile;
  setMsg(data.replay_error ? `战报已出，但回放装载失败：${data.replay_error}` : "", data.replay_error ? "bad" : null);
}

async function claim() {
  if (!state.report || state.claimed) return;
  try {
    const res = await fetch("/api/claim", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ role: ROLE, battle_id: state.report.battleId }),
    });
    const data = await res.json();
    if (!res.ok || !data.ok) throw new Error(data.error || `HTTP ${res.status}`);
    state.claimed = true;
    state.claimMsg = data.replayed
      ? "重复领取已忽略：本场奖励此前已入账。"
      : `已入账：+${data.reward.gold} 金 / +${data.reward.exp} 经验`;
    if (data.profile) state.profile = data.profile;
  } catch (err) {
    state.claimMsg = `领取失败：${err.message}`;
  }
  render();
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
    setMsg(`档案读取失败：${state.profileError}`, "bad");
  }
  render();
}

// ---------- 启动 ----------
render();
loadProfile();
const pending = loadPending();
if (pending) {
  applyLineup(pending.body.lineup);
  runBattle(pending.requestId, pending.body, true);
}
