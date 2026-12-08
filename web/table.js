// WAR TABLE · P1.3 战争桌：Three.js 沙盘 + worldsim 世界流 + 军团行军/布阵开战。
//
// 分类约定（worldsim 事实，见 deploy/world/p1.initial.json 与 battle_orch 投影）：
//   玩家军团 c===0 && lv===1；守军 c===1 && lv===1；城市 c===0 && lv>=2；NPC c>=4。
// delta 契约：op 0=update（按 mask 位合并）/1=enter（全量）/2=leave；keyframe 全量重建。
import * as THREE from "three";

// ---------- 通用状态 / 错误收集（e2e 用 __wt） ----------
const errors = [];
window.addEventListener("error", (e) => pushError("window: " + (e.message || e.type)));
window.addEventListener("unhandledrejection", (e) => pushError("promise: " + (e.reason)));
function pushError(text) {
  errors.push(String(text).slice(0, 300));
  if (errors.length > 50) errors.shift();
  updateHud();
}

const ROLE_DEFAULT = 26045;
const state = {
  connected: false,
  roleId: 0,
  session: "",
  frames: 0,
  keyFrames: 0,
  army: null,          // /api/army 的 army 对象
  garrisons: {},
  profile: null,
  selected: false,
  marching: false,
  marchDone: false,
  engagedBattle: 0,
  claimed: false,
  replayError: "",
  lastError: "",
};
let lineup = "1,0,2;2,4,2;3,8,2";

// ---------- DOM ----------
const $ = (id) => document.getElementById(id);
const el = {
  conn: $("stConn"), role: $("stRole"), army: $("stArmy"), res: $("stRes"),
  ws: $("stWs"), err: $("stErr"), log: $("log"), hint: $("hint"),
  engage: $("engage"), stageTag: $("stageTag"), engageMsg: $("engageMsg"),
  btnEngage: $("btnEngage"), result: $("result"), verdict: $("verdict"),
  rBattle: $("rBattle"), rFrames: $("rFrames"), rUnits: $("rUnits"),
  rAlive: $("rAlive"), rReward: $("rReward"),
  btnClaim: $("btnClaim"), claimMsg: $("claimMsg"), stageWrap: $("stageWrap"),
  stage: $("stage"),
};

function log(text) {
  const line = new Date().toLocaleTimeString() + "  " + text;
  el.log.textContent = (el.log.textContent ? el.log.textContent + "\n" : "") + line;
  const lines = el.log.textContent.split("\n");
  while (lines.length > 14) lines.shift();
  el.log.textContent = lines.join("\n");
}

function updateHud() {
  el.err.textContent = "errors " + errors.length;
  el.err.className = "ui-chip" + (errors.length ? " ui-chip--bad" : "");
  el.conn.textContent = state.connected ? "READY" : state.session ? "RECONNECT" : "LOGIN";
  el.conn.className = "ui-chip" + (state.connected ? " ui-chip--ok" : "");
  el.role.textContent = "role " + (state.roleId || "—");
  const a = state.army;
  el.army.textContent = a
    ? `军团 ${a.status} @${Math.round(a.pos?.x ?? -1)},${Math.round(a.pos?.y ?? -1)}`
    : "军团 —";
  el.army.className = "ui-chip" + (a?.status === "battle" ? " ui-chip--bad" : a?.status === "idle" ? " ui-chip--ok" : "");
  el.res.textContent = `金 ${state.profile?.gold ?? "—"} / 经验 ${state.profile?.exp ?? "—"}`;
  el.ws.textContent = `ws f${state.frames}/k${state.keyFrames}`;
}

// ---------- Three.js 场景 ----------
const WORLD = 4000;
const HALF = WORLD / 2;
const host = $("canvasHost");
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(host.clientWidth, host.clientHeight);
host.appendChild(renderer.domElement);

const scene = new THREE.Scene();
const tok = (n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
scene.background = new THREE.Color(tok('--color-surface-base'));
scene.fog = new THREE.Fog(tok('--color-surface-base'), 4200, 9000);

const camera = new THREE.PerspectiveCamera(55, host.clientWidth / host.clientHeight, 10, 12000);
const orbit = { theta: Math.PI * 0.72, phi: 0.98, radius: 3000 };
function applyCamera() {
  const sinPhi = Math.sin(orbit.phi);
  camera.position.set(
    Math.cos(orbit.theta) * sinPhi * orbit.radius,
    Math.cos(orbit.phi) * orbit.radius,
    Math.sin(orbit.theta) * sinPhi * orbit.radius,
  );
  camera.lookAt(0, 0, 0);
}
applyCamera();

scene.add(new THREE.AmbientLight(0xffffff, 0.55));
const sun = new THREE.DirectionalLight(0xfff2df, 0.9);
sun.position.set(1800, 2600, 1200);
scene.add(sun);

const ground = new THREE.Mesh(
  new THREE.PlaneGeometry(WORLD, WORLD),
  new THREE.MeshLambertMaterial({ color: 0x14202b }),
);
ground.rotation.x = -Math.PI / 2;
scene.add(ground);
const grid = new THREE.GridHelper(WORLD, 40, tok('--color-border-strong'), 0x1a2a3a);
grid.position.y = 1;
scene.add(grid);

window.addEventListener("resize", () => {
  renderer.setSize(host.clientWidth, host.clientHeight);
  camera.aspect = host.clientWidth / host.clientHeight;
  camera.updateProjectionMatrix();
});

// ---------- 轨道相机 + 点击（自写，区分拖拽与点击） ----------
const pointer = { down: false, moved: 0, x: 0, y: 0 };
const raycaster = new THREE.Raycaster();
const groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);

renderer.domElement.addEventListener("pointerdown", (e) => {
  pointer.down = true;
  pointer.moved = 0;
  pointer.x = e.clientX;
  pointer.y = e.clientY;
  renderer.domElement.setPointerCapture(e.pointerId);
});
renderer.domElement.addEventListener("pointermove", (e) => {
  if (!pointer.down) return;
  const dx = e.clientX - pointer.x;
  const dy = e.clientY - pointer.y;
  pointer.moved += Math.abs(dx) + Math.abs(dy);
  pointer.x = e.clientX;
  pointer.y = e.clientY;
  if (pointer.moved > 6) {
    orbit.theta -= dx * 0.006;
    orbit.phi = Math.min(1.35, Math.max(0.18, orbit.phi - dy * 0.004));
    applyCamera();
  }
});
renderer.domElement.addEventListener("pointerup", (e) => {
  pointer.down = false;
  if (pointer.moved <= 6) handleClick(e);
});
renderer.domElement.addEventListener("wheel", (e) => {
  e.preventDefault();
  orbit.radius = Math.min(6800, Math.max(700, orbit.radius * (1 + Math.sign(e.deltaY) * 0.12)));
  applyCamera();
}, { passive: false });

function screenRay(e) {
  const rect = renderer.domElement.getBoundingClientRect();
  const ndc = new THREE.Vector2(
    ((e.clientX - rect.left) / rect.width) * 2 - 1,
    -((e.clientY - rect.top) / rect.height) * 2 + 1,
  );
  raycaster.setFromCamera(ndc, camera);
}

function worldToScene(p) {
  return new THREE.Vector3(p.x - HALF, 0, p.y - HALF);
}

function handleClick(e) {
  if (!state.army) return;
  screenRay(e);
  // 先试军团旗 / 据点旗，再试地面。
  const flagHit = raycaster.intersectObject(armyFlag, true);
  if (flagHit.length) {
    selectArmy(true);
    return;
  }
  const point = new THREE.Vector3();
  if (raycaster.ray.intersectPlane(groundPlane, point)) {
    if (!state.selected) {
      log("先点击蓝色军团选中，再点地面下令。");
      return;
    }
    const x = Math.round(point.x + HALF);
    const y = Math.round(point.z + HALF);
    if (x < 0 || x > WORLD || y < 0 || y > WORLD) return;
    orderMarch(x, y);
  }
}

// ---------- 实体 mesh 管理 ----------
const meshes = new Map(); // entity index -> { mesh, cls }
const geoCity = new THREE.CylinderGeometry(46, 54, 1, 8);
const geoArmy = new THREE.ConeGeometry(16, 44, 6);
const geoNpc = new THREE.SphereGeometry(11, 10, 8);
const matCity = new THREE.MeshLambertMaterial({ color: 0x97a3b5 });
const matArmy = new THREE.MeshLambertMaterial({ color: tok('--color-faction-blue') });
const matGarrison = new THREE.MeshLambertMaterial({ color: tok('--color-status-bad') });
const matNpc = new THREE.MeshLambertMaterial({ color: tok('--color-status-accent') });
const matOther = new THREE.MeshLambertMaterial({ color: tok('--color-text-muted') });

function classify(d) {
  // BFF 的 worldEntity 用 omitempty：color/state 为 0 时字段缺失（proto3 零值）。
  const c = d.c || 0;
  const lv = d.lv || 0;
  if (c === 0 && lv === 1) return "army";
  if (c === 1 && lv === 1) return "garrison";
  if (c === 0) return "city";
  if (c >= 4) return "npc";
  return "other";
}

function makeMesh(cls, d) {
  let mesh;
  if (cls === "city") {
    const h = 26 + (d.lv || 2) * 10;
    mesh = new THREE.Mesh(geoCity, matCity);
    mesh.scale.set(1, h, 1);
    mesh.position.y = h / 2;
  } else if (cls === "army") {
    mesh = new THREE.Mesh(geoArmy, matArmy);
    mesh.position.y = 22;
  } else if (cls === "garrison") {
    mesh = new THREE.Mesh(geoArmy, matGarrison);
    mesh.position.y = 22;
  } else if (cls === "npc") {
    mesh = new THREE.Mesh(geoNpc, matNpc);
    mesh.position.y = 11;
  } else {
    mesh = new THREE.Mesh(geoNpc, matOther);
    mesh.position.y = 10;
  }
  scene.add(mesh);
  return mesh;
}

function applyDelta(d, full) {
  if (d.op === 2) {
    const rec = meshes.get(d.i);
    if (rec) {
      scene.remove(rec.mesh);
      meshes.delete(d.i);
    }
    return;
  }
  let rec = meshes.get(d.i);
  if (!rec || full || d.op === 1) {
    const cls = classify(d);
    if (rec) {
      scene.remove(rec.mesh);
    }
    rec = { mesh: makeMesh(cls, d), cls };
    rec.mesh.position.set(d.x - HALF, rec.mesh.position.y, d.y - HALF);
    meshes.set(d.i, rec);
    return;
  }
  // update：按 changed_mask 合并（bit: 1=x 2=y 4=lv 8=c 16=st 32=bid 64=hp）
  const mask = d.mask || 0;
  const p = rec.mesh.position;
  if (mask & 1) p.x = d.x - HALF;
  if (mask & 2) p.z = d.y - HALF;
  if (mask & 16) d.st = d.st; // st 仅记录（当前不驱动动画）
}

// ---------- 军团旗 / 据点旗 / 目的地环 ----------
function makeFlag(bodyColor) {
  const g = new THREE.Group();
  const pole = new THREE.Mesh(
    new THREE.CylinderGeometry(3, 3, 96, 6),
    new THREE.MeshLambertMaterial({ color: tok('--color-border-strong') }),
  );
  pole.position.y = 48;
  const flag = new THREE.Mesh(
    new THREE.BoxGeometry(52, 30, 4),
    new THREE.MeshLambertMaterial({ color: bodyColor }),
  );
  flag.position.set(30, 78, 0);
  g.add(pole, flag);
  scene.add(g);
  return g;
}

const armyFlag = makeFlag(tok('--color-faction-blue'));
const ringGeo = new THREE.RingGeometry(58, 74, 32);
const selectRing = new THREE.Mesh(
  ringGeo,
  new THREE.MeshBasicMaterial({ color: 0x6aa9ff, side: THREE.DoubleSide, transparent: true, opacity: 0.9 }),
);
selectRing.rotation.x = -Math.PI / 2;
selectRing.visible = false;
scene.add(selectRing);

const destRing = new THREE.Mesh(
  new THREE.RingGeometry(56, 72, 32),
  new THREE.MeshBasicMaterial({ color: 0x53c08a, side: THREE.DoubleSide, transparent: true, opacity: 0.85 }),
);
destRing.rotation.x = -Math.PI / 2;
destRing.visible = false;
scene.add(destRing);

const stageFlags = new Map(); // stage -> flag group
function makeStageFlag(stage, defeated) {
  const old = stageFlags.get(stage);
  if (old) scene.remove(old);
  const g = makeFlag(defeated ? 0x5a6470 : 0xe06c75);
  stageFlags.set(stage, g);
  return g;
}

function flagPos() {
  const a = state.army;
  if (!a) return null;
  if (a.status === "marching" && a.march && a.march.dispatched) {
    const from = a.pos || { x: a.march.to_x, y: a.march.to_y };
    const eta = Math.max(1, a.march.eta_ms || 1);
    const elapsed = Date.now() - (a.march.started_ms || Date.now());
    const t = Math.min(1, Math.max(0, elapsed / eta));
    return {
      x: from.x + (a.march.to_x - from.x) * t,
      y: from.y + (a.march.to_y - from.y) * t,
    };
  }
  return a.pos;
}

function refreshMarkers() {
  const a = state.army;
  const p = flagPos();
  if (p) armyFlag.position.set(p.x - HALF, 0, p.y - HALF);
  const marching = a?.status === "marching";
  if (marching && a.march) {
    destRing.visible = true;
    destRing.position.set(a.march.to_x - HALF, 2, a.march.to_y - HALF);
    const pulse = 1 + 0.12 * Math.sin(Date.now() / 180);
    destRing.scale.set(pulse, pulse, pulse);
  } else {
    destRing.visible = false;
  }
  selectRing.visible = state.selected && !!p;
  if (state.selected && p) {
    selectRing.position.set(p.x - HALF, 2, p.y - HALF);
    const pulse = 1 + 0.1 * Math.sin(Date.now() / 220);
    selectRing.scale.set(pulse, pulse, pulse);
  }
  const garrisons = state.garrisons || {};
  for (const key of Object.keys(garrisons)) {
    const g = garrisons[key];
    let flag = stageFlags.get(key);
    if (!flag || flag.userData.defeated !== !!g.defeated) {
      flag = makeStageFlag(key, !!g.defeated);
      flag.userData.defeated = !!g.defeated;
    }
    if (g.pos) flag.position.set(g.pos.x - HALF, 0, g.pos.y - HALF);
  }
}

function selectArmy(on) {
  state.selected = on;
  el.hint.innerHTML = on
    ? "军团已选中：<b>点击地面</b>下令行军（轮询确认到达后出现据点战面板）。"
    : "登录后：点击蓝色军团 → 点击地面行军。";
}

// ---------- 登录 / 军团 / 轮询 ----------
async function api(method, path, body) {
  const res = await fetch(path, {
    method,
    headers: body ? { "content-type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || data.code || `HTTP ${res.status}`);
  if (data.ok === false) throw new Error(data.error || data.code || "campaign error");
  return data;
}

async function login() {
  try {
    const data = await api("POST", "/api/login", { account: "gui1", token: "tok-1" });
    state.session = data.session;
    state.roleId = data.roleId;
    log(`login ok role=${data.roleId}`);
    openStream(data.session);
    await loadArmy(true);
    selectArmy(false);
    startPolling();
  } catch (err) {
    state.lastError = String(err);
    pushError("login: " + err);
    log("login failed: " + err);
  }
}

async function loadArmy(ensure) {
  const q = `role=${ROLE_DEFAULT}` + (ensure ? "&ensure=1" : "&state=1");
  const data = await api("GET", "/api/army?" + q);
  state.army = data.army && data.army.sources ? data.army : null;
  state.garrisons = data.garrisons || {};
  state.profile = data.profile || state.profile;
  updateHud();
  refreshEngagePanel();
  return data;
}

function startPolling() {
  setInterval(async () => {
    try {
      const data = await api("GET", `/api/army/events?role=${ROLE_DEFAULT}`);
      const before = state.army?.status;
      state.army = data.army;
      if (before !== "idle" && data.army?.status === "idle") {
        state.marching = false;
        log(`军团到达 (${Math.round(data.army.pos?.x)},${Math.round(data.army.pos?.y)})`);
        loadArmy(false).catch(() => {});
      }
      updateHud();
      refreshEngagePanel();
    } catch (err) {
      // 轮询失败不打断渲染，记一条即可
      state.lastError = String(err);
    }
  }, 1400);
  setInterval(() => {
    loadArmy(false).catch(() => {});
  }, 5200);
}

function nearestGarrison() {
  const a = state.army;
  if (!a || !a.pos) return null;
  let best = null;
  for (const key of Object.keys(state.garrisons || {})) {
    const g = state.garrisons[key];
    if (!g || !g.pos) continue;
    const dx = a.pos.x - g.pos.x;
    const dy = a.pos.y - g.pos.y;
    const dist = Math.sqrt(dx * dx + dy * dy);
    if (!best || dist < best.dist) best = { key: key, g: g, dist: dist };
  }
  return best;
}

function refreshEngagePanel() {
  const a = state.army;
  const near = nearestGarrison();
  const show = !!a && a.status === "idle" && near && near.dist <= 100 && !near.g.defeated;
  // 结果展示中不收起面板（据点清除后 garrison.defeated 会翻转，避免盖掉战报）。
  el.engage.hidden = !show && el.result.hidden;
  if (show) {
    el.stageTag.textContent = "stage " + near.key;
    el.engageMsg.textContent = "";
    el.btnEngage.disabled = !lineup;
  }
}

// ---------- 行军 / 开战 / 领奖 ----------
async function orderMarch(x, y) {
  const a = state.army;
  if (!a) return;
  if (a.status === "marching") {
    log("军团已在行军中。");
    return;
  }
  if (a.status === "battle") {
    log("军团在战斗中，等待结算。");
    return;
  }
  const requestId = "m-" + Date.now();
  try {
    const data = await api("POST", "/api/march", {
      role: ROLE_DEFAULT,
      request_id: requestId,
      to: { x: x, y: y },
    });
    state.army = data.army;
    state.marching = true;
    state.marchDone = false;
    log(`行军受理 ${requestId} → (${x},${y}) eta=${data.eta_ms}ms`);
    updateHud();
  } catch (err) {
    state.lastError = String(err);
    log("march failed: " + err);
  }
}

function parseLineupText(text) {
  return text.split(";").map((part) => {
    const [unitId, row, col] = part.split(",").map((n) => parseInt(n, 10));
    return { unit_id: unitId, row: row, col: col };
  });
}

async function engage() {
  if (!lineup) return;
  const near = nearestGarrison();
  if (!near) return;
  const requestId = "e-" + Date.now();
  el.btnEngage.disabled = true;
  state.replayError = "";
  el.engageMsg.textContent = "开战中（等待战报，最多 60s）…";
  try {
    const data = await api("POST", "/api/engage", {
      role: ROLE_DEFAULT,
      request_id: requestId,
      stage: parseInt(near.key, 10),
      lineup: parseLineupText(lineup),
    });
    state.engagedBattle = data.battleId;
    state.claimed = !!data.claimed;
    showResult(data);
    loadArmy(false).catch(() => {});
  } catch (err) {
    state.lastError = String(err);
    el.engageMsg.textContent = "";
    el.engageMsg.className = "msg bad";
    el.engageMsg.textContent = "开战失败：" + err;
    el.btnEngage.disabled = false;
  }
}

function showResult(data) {
  const report = data.report || {};
  const reward = data.reward || {};
  const win = report.winnerCamp === 0;
  el.result.hidden = false;
  el.verdict.textContent = win ? "胜利" : report.winnerCamp === 1 ? "战败" : "僵持";
  el.verdict.className = "verdict " + (win ? "win" : report.winnerCamp === 1 ? "lose" : "draw");
  el.rBattle.textContent = data.battleId;
  el.rFrames.textContent = report.frames ?? "—";
  el.rUnits.textContent = report.units ?? "—";
  el.rAlive.textContent = report.alive ?? "—";
  el.rReward.textContent = `${reward.gold ?? "—"} 金 / ${reward.exp ?? "—"} 经验`;
  el.btnClaim.disabled = state.claimed;
  el.btnClaim.textContent = state.claimed ? "已领取" : "领取奖励";
  el.claimMsg.textContent = "";
  el.claimMsg.className = "msg";
  el.engageMsg.textContent = "";
  state.replayError = data.replay_error || "";
  el.stageWrap.hidden = !!data.replay_error;
  if (!data.replay_error) {
    el.stage.src = `/art/experiments/battle3d/index.html?battle=0&t=${Date.now()}`;
  } else {
    log("replay_error: " + data.replay_error);
  }
  if (state.profile && data.profile) state.profile = data.profile;
  updateHud();
}

async function claim() {
  if (!state.engagedBattle || state.claimed) return;
  el.btnClaim.disabled = true;
  el.btnClaim.textContent = "领取中…";
  try {
    const data = await api("POST", "/api/claim", {
      role: ROLE_DEFAULT,
      battle_id: state.engagedBattle,
    });
    state.claimed = true;
    el.btnClaim.textContent = "已领取";
    el.claimMsg.className = "msg ok";
    el.claimMsg.textContent = data.replayed
      ? "重复领取已忽略（幂等）。"
      : `已入账 +${data.reward?.gold ?? 0} 金 / +${data.reward?.exp ?? 0} 经验`;
    if (data.profile) state.profile = data.profile;
    loadArmy(false).catch(() => {});
  } catch (err) {
    el.btnClaim.disabled = false;
    el.btnClaim.textContent = "领取奖励";
    el.claimMsg.className = "msg bad";
    el.claimMsg.textContent = "领取失败：" + err;
  }
}

// ---------- world 流 ----------
let ws = null;
const entities = new Map();
function openStream(session) {
  const proto = location.protocol === "https:" ? "wss" : "ws";
  ws = new WebSocket(`${proto}://${location.host}/api/world/stream?session=${encodeURIComponent(session)}`);
  ws.onopen = () => {
    state.connected = true;
    updateHud();
    log("websocket open");
  };
  ws.onmessage = (ev) => {
    try {
      handleStream(JSON.parse(ev.data));
    } catch (err) {
      pushError("ws message: " + err);
    }
  };
  ws.onerror = () => {
    state.connected = false;
    updateHud();
  };
  ws.onclose = () => {
    state.connected = false;
    updateHud();
    log("websocket closed, reconnect in 5s");
    setTimeout(() => {
      if (state.session) openStream(state.session);
    }, 5000);
  };
}

function handleStream(msg) {
  if (msg.type === "hello") {
    log(`hello pack=${msg.stats?.lastPack} entities=${msg.stats?.entities}`);
  } else if (msg.type === "frame") {
    state.frames += 1;
    if (msg.key) {
      state.keyFrames += 1;
      entities.clear();
      for (const [idx, rec] of [...meshes]) {
        scene.remove(rec.mesh);
        meshes.delete(idx);
      }
    }
    for (const d of msg.deltas || []) {
      if (d.op === 2) entities.delete(d.i);
      else entities.set(d.i, d);
      applyDelta(d, !!msg.key);
    }
    updateHud();
  } else if (msg.type === "notice") {
    log("notice reason=" + msg.notice?.reason + " " + (msg.notice?.detail || ""));
  } else if (msg.type === "stream_closed") {
    log("stream closed: " + (msg.detail || ""));
  }
}

// ---------- 渲染循环 ----------
function tick() {
  refreshMarkers();
  renderer.render(scene, camera);
  requestAnimationFrame(tick);
}
tick();

// ---------- 事件绑定 ----------
for (const btn of document.querySelectorAll(".formation")) {
  btn.addEventListener("click", () => {
    for (const b of document.querySelectorAll(".formation")) b.classList.remove("active");
    btn.classList.add("active");
    lineup = btn.dataset.lineup;
    el.btnEngage.disabled = false;
  });
}
document.querySelector('.formation[data-lineup="1,0,2;2,4,2;3,8,2"]').classList.add("active");
el.btnEngage.addEventListener("click", engage);
el.btnClaim.addEventListener("click", claim);
$("reload").addEventListener("click", () => location.reload());

// ---------- e2e 句柄 ----------
function probe() {
  // 渲染一帧并读取中央 64x64 像素：canvas 非空断言（背景 ≈ rgb(11,17,24)）。
  renderer.render(scene, camera);
  const gl = renderer.getContext();
  const w = gl.drawingBufferWidth;
  const h = gl.drawingBufferHeight;
  const px = new Uint8Array(4 * 64 * 64);
  gl.readPixels(Math.floor(w / 2) - 32, Math.floor(h / 2) - 32, 64, 64, gl.RGBA, gl.UNSIGNED_BYTE, px);
  let lit = 0;
  for (let i = 0; i < px.length; i += 4) {
    if (px[i] > 24 || px[i + 1] > 30 || px[i + 2] > 40) lit++;
  }
  return { lit: lit, total: 64 * 64, size: [w, h] };
}

window.__wt = {
  ready: false,
  errors,
  get state() { return state; },
  get entities() { return entities; },
  get meshes() { return meshes; },
  classify,
  get armyFlag() { return armyFlag; },
  selectArmy,
  orderMarch,
  engage,
  claim,
  loadArmy,
  refreshEngagePanel,
  render: () => renderer.render(scene, camera),
  probe,
};
window.__wt.ready = true;
updateHud();
log("war table ready（P1.3）");
login();
