// D1 参数客户端：运行时参数来自 campaign（content/params.json），经 BFF GET /api/params 下发。
//
// 正常路径由服务端下发；BFF/campaign 不可用时用内置 FALLBACK_PARAMS 兜底（必须与
// content/params.json 一致，由 e2e/params_web.test.mjs 校验）。热重载：
// POST /api/params/reload -> campaign 重新读盘并校验（不重启服务/不重编 overlay）。

export const FALLBACK_PARAMS = {
  schema_version: 1,
  world: {
    size: 4000,
    army_home: { x: 2000, y: 2000 },
    contact_radius: 100,
    march_formation_spacing: 40,
    stage_anchors: [
      { x: 2600, y: 2000 },
      { x: 3100, y: 1200 },
      { x: 3000, y: 3000 },
    ],
  },
  rewards: {
    win: { gold: 100, exp: 30 },
    lose: { gold: 30, exp: 10 },
    draw: { gold: 50, exp: 15 },
  },
  battle: {
    player_anchors: [[1200, 1800], [1200, 2000], [1300, 2200]],
    enemy_anchors: [[2800, 1800], [2800, 2000], [2700, 2200]],
    player_formation: [[8, 12], [8, 18], [9, 22]],
    garrison_formation: [[19, 7], [19, 13], [19, 19]],
    enemy_lineup: [
      { unit_id: 4, row: 2, col: 6 },
      { unit_id: 5, row: 4, col: 6 },
      { unit_id: 6, row: 6, col: 6 },
    ],
    formations: [
      { id: "defense", lineup: "1,0,2;2,4,2;3,8,2" },
      { id: "balanced", lineup: "1,4,1;2,2,2;3,6,2" },
      { id: "aggressive", lineup: "1,4,3;2,2,3;3,6,3" },
    ],
    default_formation: "defense",
    lineup_initial_placement: [
      { unit_id: 1, row: 4, col: 1 },
      { unit_id: 2, row: 2, col: 2 },
      { unit_id: 3, row: 6, col: 2 },
    ],
  },
  limits: {
    battle_result_wait_sec: 60,
    battle_retry_ms: 4000,
    battle_deadline_ms: 120000,
    pending_ttl_ms: 900000,
    events_poll_ms: 1400,
    army_poll_ms: 5200,
    pending_tick_ms: 1000,
    ws_reconnect_ms: 5000,
  },
};

function toState(data) {
  return {
    params: data.params,
    source: data.source || "server",
    file: data.file || "",
    reloads: Number(data.reloads) || 0,
    loadedMs: Number(data.loaded_ms) || 0,
  };
}

export function fallbackParamsState(error) {
  const state = { params: FALLBACK_PARAMS, source: "fallback", file: "", reloads: 0, loadedMs: 0 };
  if (error) state.error = String(error);
  return state;
}

export async function fetchParamsState() {
  const res = await fetch("/api/params", { cache: "no-store" });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.ok === false || !data.params) {
    throw new Error(data.error || `HTTP ${res.status}`);
  }
  return toState(data);
}

export async function reloadParamsState() {
  const res = await fetch("/api/params/reload", { method: "POST" });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.ok === false || !data.params) {
    throw new Error(data.error || `HTTP ${res.status}`);
  }
  return toState(data);
}

export async function loadParamsState() {
  try {
    return await fetchParamsState();
  } catch (err) {
    return fallbackParamsState(err && err.message ? err.message : err);
  }
}

/** 阵型预设：id 映射到宿主 i18n 的 wt.table.formation.<id> / <id>Sub。 */
export function formationList(params, t) {
  const list = (params && params.battle && params.battle.formations) || [];
  return list.map((f) => {
    const nameKey = `wt.table.formation.${f.id}`;
    const subKey = `wt.table.formation.${f.id}Sub`;
    const name = t(nameKey);
    const sub = t(subKey);
    return {
      id: f.id,
      name: name === nameKey ? f.id : name,
      sub: sub === subKey ? "" : sub,
      lineup: f.lineup,
    };
  });
}

export function defaultFormationLineup(params) {
  const battle = (params && params.battle) || {};
  const list = battle.formations || [];
  for (const f of list) {
    if (f.id === battle.default_formation) return f.lineup;
  }
  return list.length ? list[0].lineup : FALLBACK_PARAMS.battle.formations[0].lineup;
}

export function enemyLineup(params) {
  const list = (params && params.battle && params.battle.enemy_lineup) || [];
  return list.map((c) => ({ unitId: c.unit_id, row: c.row, col: c.col }));
}

export function initialPlacement(params) {
  const list = (params && params.battle && params.battle.lineup_initial_placement) || [];
  const placed = {};
  for (const c of list) placed[c.unit_id] = { row: c.row, col: c.col };
  return placed;
}
