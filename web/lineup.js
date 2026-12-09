// P0.5 product shell: 9x9 lineup -> real 6v6 -> battle3d -> claim.
const ROWS = 9;
const COLS = 9;
const PLAYER_MAX_COL = 3;
const ROLE = 26045;

const HEROES = [
  { id: 1, name: "铁卫", glyph: "铁", tone: "info" },
  { id: 2, name: "弓手", glyph: "弓", tone: "ok" },
  { id: 3, name: "术士", glyph: "术", tone: "accent" },
];

// Fixed P0 opponent (mirrors campaign_srv BuildEnemyLineup).
const ENEMY = [
  { unitId: 4, row: 2, col: 6 },
  { unitId: 5, row: 4, col: 6 },
  { unitId: 6, row: 6, col: 6 },
];

const boardEl = document.getElementById("board");
const rosterEl = document.getElementById("roster");
const hintEl = document.getElementById("hint");
const msgEl = document.getElementById("msg");
const startBtn = document.getElementById("start");
const randomBtn = document.getElementById("random");
const resultEl = document.getElementById("result");
const claimBtn = document.getElementById("claim");
const claimMsgEl = document.getElementById("claimMsg");
const stageWrap = document.getElementById("stageWrap");
const stageEl = document.getElementById("stage");
const stageSub = document.getElementById("stageSub");

let selected = 1;
let placed = {
  1: { row: 4, col: 1 },
  2: { row: 2, col: 2 },
  3: { row: 6, col: 2 },
};
let current = null;
let claimed = false;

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

function render() {
  boardEl.textContent = "";
  for (let row = 0; row < ROWS; row++) {
    for (let col = 0; col < COLS; col++) {
      const cell = document.createElement("button");
      cell.type = "button";
      cell.className = "cell";
      cell.setAttribute("aria-label", `第 ${row + 1} 行 第 ${col + 1} 列${col <= PLAYER_MAX_COL ? "（我方）" : "（敌方）"}`);
      cell.dataset.row = String(row);
      cell.dataset.col = String(col);
      cell.dataset.cell = `${row},${col}`;
      if (col <= PLAYER_MAX_COL) cell.classList.add("own");
      if (col > PLAYER_MAX_COL) cell.classList.add("enemy");

      const heroId = occupantOf(row, col);
      if (heroId > 0) {
        const hero = heroOf(heroId);
        cell.classList.add("occ");
        cell.appendChild(piece(hero.glyph, hero.tone));
        cell.title = `${hero.name} · R${row + 1}C${col + 1}`;
      } else {
        const enemy = ENEMY.find((e) => e.row === row && e.col === col);
        if (enemy) {
          cell.classList.add("enemy-occ");
          cell.appendChild(piece("敌", "bad"));
          cell.title = `敌方单位 R${row + 1}C${col + 1}`;
        }
      }
      cell.addEventListener("click", () => onCell(row, col));
      boardEl.appendChild(cell);
    }
  }
  renderRoster();
  startBtn.disabled = !allPlaced();
  hintEl.textContent = allPlaced()
    ? `已就位：${lineupText()}`
    : "选左侧英雄，然后点亮我方区域（左 4 列）。";
}

function piece(text, tone) {
  const span = document.createElement("span");
  span.className = `piece piece--${tone}`;
  const inner = document.createElement("span");
  inner.textContent = text;
  span.appendChild(inner);
  return span;
}

function renderRoster() {
  rosterEl.textContent = "";
  for (const hero of HEROES) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "hero" + (selected === hero.id ? " active" : "");
    button.dataset.hero = String(hero.id);
    const dot = document.createElement("span");
    dot.className = `dot dot--${hero.tone}`;
    dot.textContent = hero.glyph;
    const meta = document.createElement("span");
    meta.className = "meta";
    const name = document.createElement("b");
    name.textContent = `0${hero.id} · ${hero.name}`;
    const tag = document.createElement("span");
    tag.textContent = hero.id === 1 ? "前排 / 承伤" : hero.id === 2 ? "中排 / 输出" : "后排 / 爆发";
    meta.appendChild(name);
    meta.appendChild(tag);
    const pos = document.createElement("span");
    pos.className = "pos";
    const cell = placed[hero.id];
    pos.textContent = cell ? `R${cell.row + 1}C${cell.col + 1}` : "未上阵";
    button.appendChild(dot);
    button.appendChild(meta);
    button.appendChild(pos);
    button.addEventListener("click", () => {
      selected = hero.id;
      render();
    });
    rosterEl.appendChild(button);
  }
}

function onCell(row, col) {
  if (col > PLAYER_MAX_COL) {
    msg("敌方半场不能布阵。");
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
  render();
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

function msg(text, bad = false) {
  msgEl.textContent = text;
  msgEl.className = "msg" + (bad ? " bad" : "");
}

function setBusy(busy) {
  startBtn.disabled = busy || !allPlaced();
  randomBtn.disabled = busy;
  startBtn.textContent = busy ? "开战中…" : "开 战";
}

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
  setBusy(true);
  savePending(requestId, body);
  msg(resumed
    ? "正在取回上一场战斗的结果…"
    : "开战中：播种 → battle_orch → battle-service（约 10~30 秒）…");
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
        showResult(data);
        setBusy(false);
        return;
      }
      const text = data.error || `HTTP ${res.status}`;
      const retryable = res.status === 504 || data.code === "pending" || data.code === "busy";
      if (!retryable) {
        fatal = text;
      } else {
        const battle = data.battle_id ? `battle ${data.battle_id} · ` : "";
        const waited = Math.round((Date.now() - startedAt) / 1000);
        msg(`${battle}结算中… 已等待 ${waited}s`);
      }
    } catch (err) {
      // 网络抖动/网关重启：同一个 request_id 重试是幂等的。
      const waited = Math.round((Date.now() - startedAt) / 1000);
      msg(`连接中断，重试中… 已等待 ${waited}s`);
    }
    if (fatal !== null) {
      clearPending();
      setBusy(false);
      msg(`开战失败：${fatal}`, true);
      return;
    }
    await sleep(4000);
  }

  setBusy(false);
  msg("战斗仍未返回结果；刷新页面会用同一 request_id 继续取回。", true);
}

function showResult(data) {
  current = data;
  claimed = !!data.claimed;
  const report = data.report || {};
  const reward = data.reward || {};
  const win = report.winnerCamp === 0;
  const draw = report.winnerCamp !== 0 && report.winnerCamp !== 1;
  const verdict = document.getElementById("verdict");
  verdict.textContent = draw ? "平局" : win ? "胜 利" : "败 北";
  verdict.className = "verdict " + (draw ? "draw" : win ? "win" : "lose");
  document.getElementById("battle").textContent = `battle ${data.battleId}`;
  document.getElementById("frames").textContent = report.frames ?? "—";
  document.getElementById("units").textContent = report.units ?? "—";
  document.getElementById("alive").textContent = report.alive ?? "—";
  document.getElementById("reward").textContent = `${reward.gold ?? "—"} 金 / ${reward.exp ?? "—"} 经验`;
  resultEl.hidden = false;

  claimBtn.disabled = claimed;
  claimBtn.textContent = claimed ? "已领取" : "领取奖励";
  claimMsgEl.textContent = claimed ? "本场奖励已入账（幂等）。" : "";
  claimMsgEl.className = "msg";

  if (data.profile) renderProfile(data.profile);
  msg("");
  if (data.replay_error) {
    msg(`战报已出，但回放装载失败：${data.replay_error}`, true);
    return;
  }
  stageSub.textContent = `battle3d · ${data.skrp || "SKRP2"}`;
  stageEl.src = `/art/experiments/battle3d/index.html?battle=0&t=${Date.now()}`;
  stageWrap.hidden = false;
  stageWrap.scrollIntoView({ behavior: "smooth", block: "start" });
}

async function claim() {
  if (!current || claimed) return;
  claimBtn.disabled = true;
  claimBtn.textContent = "领取中…";
  try {
    const res = await fetch("/api/claim", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ role: ROLE, battle_id: current.battleId }),
    });
    const data = await res.json();
    if (!res.ok || !data.ok) throw new Error(data.error || `HTTP ${res.status}`);
    claimed = true;
    claimBtn.textContent = "已领取";
    claimMsgEl.textContent = data.replayed
      ? "重复领取已忽略：本场奖励此前已入账。"
      : `已入账：+${data.reward.gold} 金 / +${data.reward.exp} 经验`;
    claimMsgEl.className = "msg";
    if (data.profile) renderProfile(data.profile);
  } catch (err) {
    claimBtn.disabled = false;
    claimBtn.textContent = "领取奖励";
    claimMsgEl.textContent = `领取失败：${err.message}`;
    claimMsgEl.className = "msg bad";
  }
}

function renderProfile(profile) {
  document.getElementById("role").textContent = profile.role ?? ROLE;
  document.getElementById("gold").textContent = profile.gold ?? 0;
  document.getElementById("exp").textContent = profile.exp ?? 0;
  const wins = profile.wins ?? 0;
  const battles = profile.battles ?? 0;
  document.getElementById("record").textContent = `${wins} 胜 / ${battles} 场`;
}

async function loadProfile() {
  try {
    const res = await fetch(`/api/profile?role=${ROLE}`);
    const data = await res.json();
    if (!res.ok || !data.ok) throw new Error(data.error || `HTTP ${res.status}`);
    renderProfile(data.profile);
  } catch (err) {
    msg(`档案读取失败：${err.message}`, true);
  }
}

function randomLineup() {
  const cells = [];
  while (cells.length < 3) {
    const row = Math.floor(Math.random() * ROWS);
    const col = Math.floor(Math.random() * (PLAYER_MAX_COL + 1));
    if (!cells.some((c) => c.row === row && c.col === col)) cells.push({ row, col });
  }
  placed = {
    1: cells[0],
    2: cells[1],
    3: cells[2],
  };
  render();
}

startBtn.addEventListener("click", startBattle);
claimBtn.addEventListener("click", claim);
randomBtn.addEventListener("click", randomLineup);
document.getElementById("reloadProfile").addEventListener("click", loadProfile);

render();
loadProfile();
const pending = loadPending();
if (pending) {
  applyLineup(pending.body.lineup);
  runBattle(pending.requestId, pending.body, true);
}
