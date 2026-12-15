// WAR TABLE · P1.3 战争桌：Three.js 沙盘 + worldsim 世界流 + 军团行军/布阵开战。
//
// 职责边界（B 方案）：
//   - 数据源：登录 / 军团轮询 / world 流 / 行军 / 开战 / 领奖（BFF 与 WS）；
//   - L0 世界层：Three.js 场景、相机、实体 mesh、旗帜与选中环；
//   - 适配器：把领域状态投影成屏幕的 (state, view-model)，把屏幕 intent 翻译成 BFF 调用。
//   HUD 的骨架、样式、渲染器都来自 vendor/simple-ui（simple-ui 的 war-table.hud 屏幕），
//   本文件不手写任何 HUD DOM。
//
// 分类约定（worldsim 事实，见 deploy/world/p1.initial.json 与 battle_orch 投影）：
//   玩家军团 c===0 && lv===1；守军 c===1 && lv===1；城市 c===0 && lv>=2；NPC c>=4。
// delta 契约：op 0=update（按 mask 位合并）/1=enter（全量）/2=leave；keyframe 全量重建。
import * as THREE from "three";
import { bind } from "/vendor/simple-ui/screens/war-table.hud/war-table.hud.js";
import { createIntentBus } from "/vendor/simple-ui/runtime/intents.js";
import { createI18n } from "/vendor/simple-ui/screens/i18n.js";
import { createL1Renderer } from "/vendor/simple-ui/runtime/l1/renderer.js";
import { createWorldTable, projectWorldViewModel, classifyEntity as classify } from "./world-projection.js";
import { createSfx } from "./audio.js";
import { messages } from "./messages.zh-CN.js";
import { loadParamsState, reloadParamsState, formationList, defaultFormationLineup } from "./params.js";
import { createStageRecorder, createDebugOverlay, bindDebugHotkeys, applyReplayDebug, replayDebugState } from "./debug.js";

const SCREEN_BASE = "/vendor/simple-ui/screens/war-table.hud";
const ROUTES = { lineup: "/lineup.html", battle: "/index.html", world: "/world.html" };
// ?debug=1：显示开发指标（role / 同步帧 / 异常计数），默认只给玩家看必要状态。
const DEBUG = new URLSearchParams(location.search).get("debug") === "1";
const timings = createStageRecorder();
timings.mark("page_start");

// 文案目录合并了 vendor 的屏幕目录：bind({ t }) 与本文件的 t 用同一个语言切换点。
const t = createI18n(messages);
const sfx = createSfx();

// D1 参数来自 campaign（/api/params）；加载失败时用内置兜底，页面仍可用。
const bootParams = await loadParamsState();
let params = bootParams.params;
let paramsMeta = {
  source: bootParams.source,
  file: bootParams.file || "",
  reloads: bootParams.reloads || 0,
  loadedMs: bootParams.loadedMs || 0,
  error: bootParams.error || "",
};
timings.mark("params_loaded", { source: paramsMeta.source });

// 浏览器自动播放策略：首次用户手势后创建 AudioContext；M 切换静音（本地持久化）。
window.addEventListener("pointerdown", () => sfx.unlock(), { once: true });
window.addEventListener("keydown", () => sfx.unlock(), { once: true });
window.addEventListener("keydown", (e) => {
  if (e.key === "m" || e.key === "M") {
    const muted = sfx.toggleMuted();
    log(t(muted ? "wt.table.log.audioOff" : "wt.table.log.audioOn"));
  }
});

// 阵型是数据而不是 HTML：屏幕按 view-model 渲染按钮，清单来自 params.battle.formations。
let FORMATIONS = formationList(params, t);

// ---------- 通用状态 / 错误收集（e2e 用 __wt） ----------
const errors = [];
const logLines = [];
let api = null; // 屏幕渲染器，mount 之后才有

window.addEventListener("error", (e) => pushError("window: " + (e.message || e.type)));
window.addEventListener("unhandledrejection", (e) => pushError("promise: " + (e.reason)));
function pushError(text) {
  errors.push(String(text).slice(0, 300));
  if (errors.length > 50) errors.shift();
  if (DEBUG) log(String(text).slice(0, 300));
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
  engaging: false,     // 开战请求在途
  engageStartedAt: 0,  // pending 计时起点（玩家可见“已等待 Ns”）
  engagedBattle: 0,
  report: null,        // 战报（投影给屏幕的 battleReport）
  claimed: false,
  resultMsg: "",
  replayUrl: "",
  replayError: "",
  replaySkipped: false,
  lastError: "",
};
let lineup = defaultFormationLineup(params);

function log(text) {
  logLines.push(new Date().toLocaleTimeString() + "  " + text);
  while (logLines.length > 14) logLines.shift();
  render();
}

// ---------- 屏幕挂载：vendor 骨架 + 渲染器 ----------
const skeleton = await (await fetch(`${SCREEN_BASE}/war-table.hud.html`)).text();
// 用 DOMParser + importNode 注入自有可信骨架，不走 innerHTML
const parsed = new DOMParser().parseFromString(skeleton, "text/html");
const root = document.importNode(parsed.body.firstElementChild, true);
document.getElementById("screen").replaceChildren(root);
api = bind(root, { onIntent, routes: ROUTES, t });

// ---------- 适配器：领域状态 → 屏幕 (state, view-model) ----------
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

// 军团是否停在"还没打下来的据点"旁：决定能否（再）开战
function engageReady() {
  const near = nearestGarrison();
  return !!near && near.dist <= params.world.contact_radius && !near.g.defeated && state.army?.status === "idle";
}

function deriveState() {
  if (!state.session) return state.lastError ? "error" : "loading";
  if (!state.connected) return "stale";
  if (state.report) return "settled";
  if (state.engaging || state.army?.status === "battle") return "pending";
  if (engageReady()) return "staging";
  return "ready";
}

function hintText(screenState) {
  switch (screenState) {
    case "loading":
      return t("wt.table.hint.loading");
    case "error":
      return t("wt.table.hint.loginFailed", { error: state.lastError });
    case "stale":
      return t("wt.table.hint.stale");
    case "pending":
      return t("wt.table.hint.pending", { seconds: waitedSeconds() });
    case "settled":
      return state.report?.grade
        ? t("wt.table.hint.settledGrade", { praise: t("wt.praise." + state.report.grade) })
        : t("wt.table.hint.settled");
    case "staging":
      return t("wt.table.hint.staging", { stage: nearestGarrison()?.key ?? "—" });
    default:
      return state.selected
        ? t("wt.table.hint.selected")
        : t("wt.table.hint.selectFirst");
  }
}

function waitedSeconds() {
  return state.engageStartedAt ? Math.max(0, Math.round((Date.now() - state.engageStartedAt) / 1000)) : 0;
}

function armyStatusText(status) {
  if (status === "idle") return t("wt.table.armyState.idle");
  if (status === "marching") return t("wt.table.armyState.marching");
  if (status === "battle") return t("wt.table.armyState.battle");
  return "—";
}

function stageLabel(near) {
  if (!near) return t("wt.table.stage.empty");
  const keys = Object.keys(state.garrisons || {});
  const cleared = keys.filter((k) => state.garrisons[k]?.defeated).length;
  return t("wt.table.stage.label", { stage: near.key, cleared: cleared, total: keys.length });
}

function viewModel(screenState) {
  const a = state.army;
  const near = nearestGarrison();
  return {
    hint: hintText(screenState),
    session: {
      connected: state.connected,
      roleId: state.roleId || null,
      frames: state.frames || null,
      keyFrames: state.keyFrames || null,
    },
    profile: { gold: state.profile?.gold ?? null, exp: state.profile?.exp ?? null },
    armies: a ? [{ name: t("wt.table.army"), status: a.status, statusText: armyStatusText(a.status), pos: a.pos }] : [],
    errors: errors.length,
    stage: { key: stageLabel(near), canEngage: engageReady() },
    formations: FORMATIONS,
    selectedFormation: lineup,
    battleReport: state.report,
    claimed: state.claimed,
    replayUrl: state.replayUrl,
    replayError: state.replayError,
    replaySkipped: state.replaySkipped,
    resultMsg: state.resultMsg,
    debug: DEBUG,
    log: logLines,
  };
}

// 只在 view-model 真的变了才重绘：world 流每帧都会调 render()，
// 全量重绘会打断 hover/焦点，也会白烧 CPU。
let lastSig = "";
function render() {
  if (!api) return;
  const screenState = deriveState();
  const vm = viewModel(screenState);
  const sig = screenState + "|" + JSON.stringify(vm);
  if (sig === lastSig) return;
  lastSig = sig;
  api.render(screenState, vm);
}

// ---------- 屏幕 intent → BFF ----------
function onIntent(name, payload) {
  switch (name) {
    case "battle.selectFormation":
      lineup = payload.lineup;
      sfx.play("click");
      render();
      break;
    case "battle.engage":
      engage();
      break;
    case "battle.claim":
      claim();
      break;
    case "app.reload":
      location.reload();
      break;
    case "battle.skipReplay":
      state.replaySkipped = true;
      sfx.play("click");
      render();
      break;
    case "nav.goto":
      break; // 真实地址由 routes 注入，保留原生跳转语义
    default:
      log(t("wt.intent.unhandled", { name }));
  }
}

// ---------- Three.js 场景 ----------
const WORLD = 4000;
const HALF = WORLD / 2;
const host = root.querySelector('[data-ui="hud.canvas"]');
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
const shake = { amp: 0 };
function addShake(amp) {
  shake.amp = Math.max(shake.amp, amp);
}
function applyCamera() {
  const sinPhi = Math.sin(orbit.phi);
  const sx = shake.amp > 0 ? (Math.random() * 2 - 1) * shake.amp : 0;
  const sy = shake.amp > 0 ? (Math.random() * 2 - 1) * shake.amp : 0;
  const sz = shake.amp > 0 ? (Math.random() * 2 - 1) * shake.amp : 0;
  camera.position.set(
    Math.cos(orbit.theta) * sinPhi * orbit.radius + sx,
    Math.cos(orbit.phi) * orbit.radius + sy,
    Math.sin(orbit.theta) * sinPhi * orbit.radius + sz,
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
if (grid.material) {
  grid.material.transparent = true;
  grid.material.opacity = 0.45;
}
scene.add(grid);

// ---------- B2 交互提示 / 行军路径 / 轻量演出 ----------
// 判定物（军团/守军/城市）用 hover 环提示可点；行军画一条路径线；
// 到达/攻破/领奖用零素材几何演出（不引入模型/贴图）。
const hoverRing = new THREE.Mesh(
  new THREE.RingGeometry(66, 80, 32),
  new THREE.MeshBasicMaterial({
    color: tok('--color-text-primary'),
    transparent: true,
    opacity: 0.7,
    side: THREE.DoubleSide,
    depthWrite: false,
  }),
);
hoverRing.rotation.x = -Math.PI / 2;
hoverRing.visible = false;
scene.add(hoverRing);

const pathLine = new THREE.Line(
  new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]),
  new THREE.LineBasicMaterial({ color: tok('--color-status-ok'), transparent: true, opacity: 0.8 }),
);
pathLine.visible = false;
scene.add(pathLine);

const fxStats = { bursts: 0, toasts: 0 };
const effects = [];
const perf = { frames: 0, lastAt: 0, samples: [] };

// ---------- L1 世界名牌（simple-ui runtime/l1，docs/18 S4） ----------
// 宿主只做「world 流 delta → view-model」投影（./world-projection.js），
// 渲染（实例化名牌/裁剪/插值）全部在 vendor 的 l1 渲染器里；L0 的 mesh/旗标仍归本页。
const worldTable = createWorldTable();
let lastWorldVm = { frameId: 0, source: "world", labels: [], markers: [] };
const l1 = createL1Renderer({
  t,
  style: getComputedStyle(document.documentElement),
  toWorld: (x, y, out) => out.set(x - HALF, 0, y - HALF),
  capacity: { labels: 512, glyphs: 4096, markers: 256 },
  elevation: { name: 130, hp: 90, damage: 140, selection: 2, marker: 2 },
  textHeight: 56,
  hpWidth: 150,
  hpHeight: 16,
  selectionSize: 150,
  markerSize: 120,
  maxVisible: 256,
  densityCellPx: 64,
  interpolationMs: 100,
});
scene.add(l1.object);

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
  if (!pointer.down) {
    updateHover(e);
    return;
  }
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
renderer.domElement.addEventListener("pointerleave", () => {
  hoverTarget = null;
  hoverRing.visible = false;
  renderer.domElement.style.cursor = "grab";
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

function handleClick(e) {
  if (!state.army) return;
  const target = pickTarget(e);
  if (target) {
    if (target.type === "army" || (target.type === "entity" && target.rec.cls === "army")) {
      selectArmy(true);
      return;
    }
    if (target.type === "stage") {
      const g = state.garrisons[target.stage];
      if (!g || !g.pos) return;
      if (!state.selected) {
        log(t("wt.table.log.selectFirst"));
        return;
      }
      orderMarch(g.pos.x, g.pos.y);
      return;
    }
    if (target.type === "entity") {
      if (!state.selected) {
        log(t("wt.table.log.selectFirst"));
        return;
      }
      orderMarch(target.rec.w.x, target.rec.w.y);
      return;
    }
  }
  screenRay(e);
  const point = new THREE.Vector3();
  if (raycaster.ray.intersectPlane(groundPlane, point)) {
    if (!state.selected) {
      log(t("wt.table.log.selectFirst"));
      return;
    }
    const x = Math.round(point.x + HALF);
    const y = Math.round(point.z + HALF);
    const worldSize = params.world.size;
    if (x < 0 || x > worldSize || y < 0 || y > worldSize) return;
    orderMarch(x, y);
  }
}

let hoverTarget = null;
function pickTarget(e) {
  screenRay(e);
  const objs = [armyFlag];
  for (const rec of meshes.values()) objs.push(rec.mesh);
  for (const flag of stageFlags.values()) objs.push(flag);
  const hits = raycaster.intersectObjects(objs, true);
  if (!hits.length) return null;
  let node = hits[0].object;
  while (node) {
    if (node === armyFlag || node.userData?.kind === "army") return { type: "army" };
    if (node.userData?.rec) return { type: "entity", rec: node.userData.rec };
    if (node.userData?.kind === "stage") return { type: "stage", stage: node.userData.stage };
    node = node.parent;
  }
  return null;
}

function updateHover(e) {
  hoverTarget = pickTarget(e);
  let p = null;
  if (hoverTarget?.type === "army") {
    p = state.army?.pos;
  } else if (hoverTarget?.type === "entity") {
    p = hoverTarget.rec.w;
  } else if (hoverTarget?.type === "stage") {
    p = state.garrisons[hoverTarget.stage]?.pos;
  }
  hoverRing.visible = !!p;
  if (p) hoverRing.position.set(p.x - HALF, 3, p.y - HALF);
  renderer.domElement.style.cursor = hoverTarget ? "pointer" : "grab";
}

// ---------- 实体 mesh 管理 ----------
const meshes = new Map(); // entity index -> { mesh, cls, w:{x,y} }
const geoCity = new THREE.CylinderGeometry(46, 54, 1, 8);
const geoArmy = new THREE.ConeGeometry(16, 44, 6);
// 守军用四棱锥（区别于军团的六棱锥）：颜色之外再加形状差异，色觉用户也能分辨。
const geoGarrison = new THREE.ConeGeometry(20, 42, 4);
const geoNpc = new THREE.SphereGeometry(11, 10, 8);
const edgeGeos = {
  city: new THREE.EdgesGeometry(geoCity, 30),
  army: new THREE.EdgesGeometry(geoArmy, 30),
  garrison: new THREE.EdgesGeometry(geoGarrison, 30),
  npc: new THREE.EdgesGeometry(geoNpc, 60),
  other: new THREE.EdgesGeometry(geoNpc, 60),
};
const matEdge = new THREE.LineBasicMaterial({ color: 0x05080d, transparent: true, opacity: 0.85 });
const matCity = new THREE.MeshLambertMaterial({ color: 0x97a3b5 });
const matArmy = new THREE.MeshLambertMaterial({ color: tok('--color-faction-blue'), emissive: 0x04121f });
const matGarrison = new THREE.MeshLambertMaterial({ color: tok('--color-status-bad'), emissive: 0x1a0508 });
const matNpc = new THREE.MeshLambertMaterial({ color: tok('--color-status-accent') });
const matOther = new THREE.MeshLambertMaterial({ color: tok('--color-text-muted') });

// 实体分类在 ./world-projection.js（投影与 mesh 共用同一份 classify）。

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
    mesh = new THREE.Mesh(geoGarrison, matGarrison);
    mesh.rotation.y = Math.PI / 4;
    mesh.position.y = 21;
  } else if (cls === "npc") {
    mesh = new THREE.Mesh(geoNpc, matNpc);
    mesh.position.y = 11;
  } else {
    mesh = new THREE.Mesh(geoNpc, matOther);
    mesh.position.y = 10;
  }
  const edges = new THREE.LineSegments(edgeGeos[cls] || edgeGeos.other, matEdge);
  edges.scale.setScalar(1.03);
  mesh.add(edges);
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
    rec = { mesh: makeMesh(cls, d), cls: cls, w: { x: d.x, y: d.y } };
    rec.mesh.userData.rec = rec;
    rec.mesh.position.set(d.x - HALF, rec.mesh.position.y, d.y - HALF);
    meshes.set(d.i, rec);
    return;
  }
  // update：按 changed_mask 合并（bit: 1=x 2=y 4=lv 8=c 16=st 32=bid 64=hp）
  const mask = d.mask || 0;
  const p = rec.mesh.position;
  if (mask & 1) {
    p.x = d.x - HALF;
    rec.w.x = d.x;
  }
  if (mask & 2) {
    p.z = d.y - HALF;
    rec.w.y = d.y;
  }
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
  g.userData.flag = flag;
  scene.add(g);
  return g;
}

const armyFlag = makeFlag(tok('--color-faction-blue'));
armyFlag.userData.kind = "army";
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
  g.userData.kind = "stage";
  g.userData.stage = stage;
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
    if (p) {
      const pos = pathLine.geometry.attributes.position;
      pos.setXYZ(0, p.x - HALF, 4, p.y - HALF);
      pos.setXYZ(1, a.march.to_x - HALF, 4, a.march.to_y - HALF);
      pos.needsUpdate = true;
      pathLine.geometry.computeBoundingSphere();
      pathLine.visible = true;
    }
  } else {
    destRing.visible = false;
    pathLine.visible = false;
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
    const prevDefeated = flag ? flag.userData.defeated : undefined;
    if (!flag || prevDefeated !== !!g.defeated) {
      flag = makeStageFlag(key, !!g.defeated);
      flag.userData.defeated = !!g.defeated;
      if (prevDefeated === false && g.defeated && g.pos) {
        spawnBurst(g.pos.x, g.pos.y, tok('--color-status-bad'));
        addShake(5);
      }
    }
    if (g.pos) flag.position.set(g.pos.x - HALF, 0, g.pos.y - HALF);
    const body = flag.userData.flag;
    if (body) body.rotation.y = Math.sin(Date.now() / 260 + Number(key)) * 0.28;
  }
}

// ---------- 轻量演出（零素材：环 + 点 + 飘字 + 微震） ----------
function spawnBurst(x, y, color) {
  const now = performance.now();
  const ring = new THREE.Mesh(
    new THREE.RingGeometry(18, 26, 24),
    new THREE.MeshBasicMaterial({
      color: color,
      transparent: true,
      opacity: 0.9,
      side: THREE.DoubleSide,
      depthWrite: false,
    }),
  );
  ring.rotation.x = -Math.PI / 2;
  ring.position.set(x - HALF, 3, y - HALF);
  scene.add(ring);
  const n = 10;
  const geo = new THREE.BufferGeometry();
  const arr = new Float32Array(n * 3);
  const vel = [];
  for (let i = 0; i < n; i++) {
    arr[i * 3] = x - HALF;
    arr[i * 3 + 1] = 12;
    arr[i * 3 + 2] = y - HALF;
    const ang = (Math.PI * 2 * i) / n + Math.random() * 0.4;
    const sp = 40 + Math.random() * 60;
    vel.push([Math.cos(ang) * sp, 30 + Math.random() * 40, Math.sin(ang) * sp]);
  }
  geo.setAttribute("position", new THREE.BufferAttribute(arr, 3));
  const pts = new THREE.Points(
    geo,
    new THREE.PointsMaterial({ color: color, size: 20, transparent: true, opacity: 0.9, depthWrite: false }),
  );
  scene.add(pts);
  effects.push({ kind: "burst", ring: ring, pts: pts, vel: vel, born: now, last: now, ttl: 800 });
  fxStats.bursts += 1;
}

function spawnToast(text, x, y, color) {
  const canvas = document.createElement("canvas");
  canvas.width = 420;
  canvas.height = 96;
  const g = canvas.getContext("2d");
  if (!g) return;
  g.font = "bold 42px 'Microsoft YaHei', 'Segoe UI', sans-serif";
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.lineWidth = 10;
  g.strokeStyle = "#061018";
  g.strokeText(text, 210, 52);
  g.fillStyle = color;
  g.fillText(text, 210, 52);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  const sprite = new THREE.Sprite(
    new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false, depthWrite: false }),
  );
  sprite.scale.set(420, 96, 1);
  sprite.position.set(x - HALF, 170, y - HALF);
  scene.add(sprite);
  effects.push({ kind: "toast", sprite: sprite, born: performance.now(), last: performance.now(), ttl: 1300 });
  fxStats.toasts += 1;
}

function updateEffects(now) {
  for (let i = effects.length - 1; i >= 0; i--) {
    const e = effects[i];
    const t = (now - e.born) / e.ttl;
    if (t >= 1) {
      scene.remove(e.kind === "burst" ? e.ring : e.sprite);
      if (e.kind === "burst") {
        scene.remove(e.pts);
        e.ring.geometry.dispose();
        e.ring.material.dispose();
        e.pts.geometry.dispose();
        e.pts.material.dispose();
      } else {
        e.sprite.material.map.dispose();
        e.sprite.material.dispose();
      }
      effects.splice(i, 1);
      continue;
    }
    const dt = Math.min(0.05, (now - e.last) / 1000);
    e.last = now;
    if (e.kind === "burst") {
      const s = 0.6 + t * 1.6;
      e.ring.scale.set(s, s, s);
      e.ring.material.opacity = 0.9 * (1 - t);
      const arr = e.pts.geometry.attributes.position.array;
      for (let k = 0; k < e.vel.length; k++) {
        arr[k * 3] += e.vel[k][0] * dt;
        arr[k * 3 + 1] += e.vel[k][1] * dt;
        arr[k * 3 + 2] += e.vel[k][2] * dt;
        e.vel[k][1] -= 140 * dt;
      }
      e.pts.geometry.attributes.position.needsUpdate = true;
      e.pts.material.opacity = 0.9 * (1 - t);
    } else {
      e.sprite.position.y += 70 * dt;
      e.sprite.material.opacity = 1 - t;
    }
  }
}

function selectArmy(on) {
  if (state.selected === on) return;
  state.selected = on;
  if (on) sfx.play("select");
  render();
}

// ---------- 登录 / 军团 / 轮询 ----------
async function api_(method, path, body) {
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
    const data = await api_("POST", "/api/login", { account: "gui1", token: "tok-1" });
    state.session = data.session;
    state.roleId = data.roleId;
    log(t("wt.table.log.enter"));
    openStream(data.session);
    await loadArmy(true);
    selectArmy(false);
    startPolling();
    timings.mark("login_done");
  } catch (err) {
    state.lastError = String(err);
    pushError("login: " + err);
    log(t("wt.table.hint.loginFailed", { error: err.message }));
  }
}

async function loadArmy(ensure) {
  const q = `role=${ROLE_DEFAULT}` + (ensure ? "&ensure=1" : "&state=1");
  const data = await api_("GET", "/api/army?" + q);
  state.army = data.army && data.army.sources ? data.army : null;
  state.garrisons = data.garrisons || {};
  state.profile = data.profile || state.profile;
  render();
  return data;
}

let pollTimers = [];
let pollingStarted = false;
function stopPolling() {
  for (const id of pollTimers) clearInterval(id);
  pollTimers = [];
}
function startPolling() {
  stopPolling();
  pollingStarted = true;
  const lim = params.limits;
  pollTimers.push(setInterval(async () => {
    try {
      const data = await api_("GET", `/api/army/events?role=${ROLE_DEFAULT}`);
      const before = state.army?.status;
      state.army = data.army;
      if (before !== "idle" && data.army?.status === "idle") {
        state.marching = false;
        timings.endWait("march");
        timings.mark("march_arrived");
        sfx.play("arrive");
        if (data.army.pos) {
          spawnBurst(data.army.pos.x, data.army.pos.y, tok("--color-status-ok"));
          addShake(4);
        }
        log(t("wt.table.log.arrived", { x: Math.round(data.army.pos?.x), y: Math.round(data.army.pos?.y) }));
        loadArmy(false).catch(() => {});
      }
      render();
    } catch (err) {
      // 轮询失败不打断渲染，记一条即可
      state.lastError = String(err);
    }
  }, lim.events_poll_ms));
  pollTimers.push(setInterval(() => {
    loadArmy(false).catch(() => {});
  }, lim.army_poll_ms));
  // pending 期间重绘“已等待 Ns”，让等待有进展感
  pollTimers.push(setInterval(() => {
    if (state.engaging || state.army?.status === "battle") render();
  }, lim.pending_tick_ms));
}

// ---------- intent bus：行军 / 开战 / 领奖 ----------
// 控制流（busy 串行 / 幂等键 / 错误回调）在 vendor 的 runtime/intents.js；
// 这里只描述"一次调用怎么发、结果怎么落到领域状态"。
const bus = createIntentBus({
  commands: {
    "army.march": {
      idempotent: { prefix: "m-" },
      guard: () => {
        const a = state.army;
        if (!a) return false;
        if (a.status === "marching") {
          log(t("wt.table.log.marching"));
          return false;
        }
        if (a.status === "battle") {
          log(t("wt.table.log.inBattle"));
          return false;
        }
        return true;
      },
      attempt: async ({ payload }) => {
        const data = await api_("POST", "/api/march", {
          role: ROLE_DEFAULT,
          request_id: payload.request_id,
          to: payload.to,
        });
        state.army = data.army;
        state.marching = true;
        state.marchDone = false;
        timings.beginWait("march");
        timings.mark("march_ordered");
        sfx.play("march");
        log(t("wt.table.log.marchAccepted", {
          x: payload.to.x,
          y: payload.to.y,
          eta: Math.round((data.eta_ms || 0) / 1000),
        }));
        render();
        return { done: true, result: data };
      },
    },
    "battle.engage": {
      idempotent: { prefix: "e-" },
      guard: () => !!lineup && !!nearestGarrison(),
      attempt: async ({ payload }) => {
        state.replayError = "";
        state.engageStartedAt = Date.now();
        timings.beginWait("battle");
        timings.mark("engage_ordered");
        sfx.play("engage");
        addShake(3);
        const near = nearestGarrison();
        const data = await api_("POST", "/api/engage", {
          role: ROLE_DEFAULT,
          request_id: payload.request_id,
          stage: parseInt(near.key, 10),
          lineup: parseLineupText(lineup),
        });
        state.engagedBattle = data.battleId;
        applyReport(data);
        loadArmy(false).catch(() => {});
        return { done: true, result: data };
      },
    },
    "battle.claim": {
      guard: () => !!state.engagedBattle && !state.claimed,
      attempt: async () => {
        timings.beginWait("claim");
        timings.mark("claim_ordered");
        const data = await api_("POST", "/api/claim", {
          role: ROLE_DEFAULT,
          battle_id: state.engagedBattle,
        });
        state.claimed = true;
        sfx.play(data.replayed ? "click" : "claim");
        if (!data.replayed && data.reward) {
          const p = nearestGarrison()?.g?.pos || state.army?.pos;
          if (p) {
            spawnToast(t("wt.table.claim.toast", { gold: data.reward.gold ?? 0, exp: data.reward.exp ?? 0 }), p.x, p.y, tok("--color-status-ok"));
            addShake(3);
          }
        }
        state.resultMsg = data.replayed
          ? t("wt.table.claim.replayed")
          : t("wt.table.claim.done", { gold: data.reward?.gold ?? 0, exp: data.reward?.exp ?? 0 });
        timings.endWait("claim");
        timings.mark("claim_done");
        if (data.profile) state.profile = data.profile;
        loadArmy(false).catch(() => {});
        return { done: true, result: data };
      },
    },
  },
  onBusy: (name, isBusyNow) => {
    if (name === "battle.engage") state.engaging = isBusyNow;
    render();
  },
  onError: (name, err) => {
    if (name === "battle.engage") {
      state.engageStartedAt = 0;
      timings.endWait("battle");
      timings.mark("engage_failed");
    }
    if (name === "army.march") {
      timings.endWait("march");
      timings.mark("march_failed");
    }
    if (name === "battle.claim") {
      timings.endWait("claim");
      timings.mark("claim_failed");
      state.resultMsg = t("wt.table.claim.failed", { error: err.message });
    } else {
      state.lastError = String(err);
      log(name === "army.march"
        ? t("wt.table.log.marchFailed", { error: err.message })
        : t("wt.table.log.engageFailed", { error: err.message }));
    }
    render();
  },
});

async function orderMarch(x, y) {
  await bus.dispatch("army.march", { to: { x, y } });
}

function parseLineupText(text) {
  return text.split(";").map((part) => {
    const [unitId, row, col] = part.split(",").map((n) => parseInt(n, 10));
    return { unit_id: unitId, row: row, col: col };
  });
}

async function engage() {
  await bus.dispatch("battle.engage");
}

function applyReport(data) {
  timings.endWait("battle");
  timings.mark("report");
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
  state.resultMsg = "";
  state.engageStartedAt = 0;
  state.replaySkipped = false;
  state.replayError = data.replay_error || "";
  state.replayUrl = data.replay_error ? "" : `/art/experiments/battle3d/index.html?battle=0&t=${Date.now()}`;
  sfx.play(report.winnerCamp === 0 ? "win" : report.winnerCamp === 1 ? "lose" : "click");
  addShake(report.winnerCamp === 0 ? 8 : 5);
  if (data.replay_error) log(t("wt.table.log.replayError", { error: data.replay_error }));
  if (data.profile) state.profile = data.profile;
}

async function claim() {
  await bus.dispatch("battle.claim");
}

// ---------- world 流 ----------
let ws = null;
const entities = new Map();
function openStream(session) {
  const proto = location.protocol === "https:" ? "wss" : "ws";
  ws = new WebSocket(`${proto}://${location.host}/api/world/stream?session=${encodeURIComponent(session)}`);
  ws.onopen = () => {
    state.connected = true;
    timings.mark("world_connected");
    log(t("wt.table.log.connected"));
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
    render();
  };
  ws.onclose = () => {
    state.connected = false;
    log(t("wt.table.log.disconnected"));
    setTimeout(() => {
      if (state.session) openStream(state.session);
    }, params.limits.ws_reconnect_ms);
  };
}

function handleStream(msg) {
  if (msg.type === "hello") {
    log(t("wt.table.log.world"));
  } else if (msg.type === "frame") {
    state.frames += 1;
    if (state.frames === 1) timings.mark("first_frame");
    if (msg.key) {
      state.keyFrames += 1;
      entities.clear();
      for (const [idx, rec] of [...meshes]) {
        scene.remove(rec.mesh);
        meshes.delete(idx);
      }
    }
    worldTable.applyFrame(msg);
    for (const d of msg.deltas || []) {
      if (d.op === 2) entities.delete(d.i);
      else entities.set(d.i, d);
      applyDelta(d, !!msg.key);
    }
    const frameId = typeof msg.frame === "number" && msg.frame > 0 ? msg.frame : lastWorldVm.frameId + 1;
    lastWorldVm = projectWorldViewModel(worldTable, frameId);
    l1.setViewModel(lastWorldVm, performance.now());
    render();
  } else if (msg.type === "notice") {
    log(t("wt.table.log.notice"));
  } else if (msg.type === "stream_closed") {
    log(t("wt.table.log.streamClosed"));
  }
}

// ---------- 渲染循环 ----------
function tick() {
  const now = performance.now();
  if (perf.lastAt > 0) {
    const dt = now - perf.lastAt;
    if (dt > 0 && dt < 1000) {
      perf.samples.push(dt);
      if (perf.samples.length > 120) perf.samples.shift();
    }
  }
  perf.lastAt = now;
  perf.frames += 1;
  if (shake.amp > 0.05) {
    applyCamera();
    shake.amp *= 0.86;
  } else if (shake.amp !== 0) {
    shake.amp = 0;
    applyCamera();
  }
  refreshMarkers();
  updateEffects(now);
  l1.update(now, camera, host.clientWidth, host.clientHeight);
  renderer.render(scene, camera);
  requestAnimationFrame(tick);
}
tick();

// ---------- D2 调试模式（?debug=1）：覆盖层 + 快捷键 + 阶段耗时 ----------
const debugState = {
  entityDebug: false,
  replayMode: "normal",
  lastHotkey: "",
  lastResetRole: 0,
  lastReplay: null,
  lastMarch: null,
};
const dbgGroup = new THREE.Group();
dbgGroup.visible = false;
scene.add(dbgGroup);
let debugOverlay = null;
let debugRole = ROLE_DEFAULT;

function perfStats() {
  const samples = perf.samples.slice().sort((a, b) => a - b);
  if (!samples.length) return { fps: 0, frameMs: 0, p95Ms: 0, samples: 0, renderedFrames: perf.frames };
  let sum = 0;
  for (const v of samples) sum += v;
  const avg = sum / samples.length;
  const p95 = samples[Math.min(samples.length - 1, Math.ceil(samples.length * 0.95) - 1)];
  return {
    fps: Number((1000 / avg).toFixed(1)),
    frameMs: Number(avg.toFixed(2)),
    p95Ms: Number(p95.toFixed(2)),
    samples: samples.length,
    renderedFrames: perf.frames,
  };
}

function entityCounts() {
  const out = { total: 0, army: 0, city: 0, garrison: 0, npc: 0, other: 0 };
  for (const [, rec] of meshes) {
    out.total += 1;
    out[rec.cls] = (out[rec.cls] || 0) + 1;
  }
  return out;
}

function clearEntityDebug() {
  while (dbgGroup.children.length) {
    const c = dbgGroup.children.pop();
    if (c.material) {
      if (c.material.map) c.material.map.dispose();
      c.material.dispose();
    }
  }
}

function makeDebugTag(text) {
  const canvas = document.createElement("canvas");
  canvas.width = 256;
  canvas.height = 48;
  const g = canvas.getContext("2d");
  if (!g) return null;
  g.font = "bold 20px Consolas, monospace";
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.lineWidth = 4;
  g.strokeStyle = "#04080d";
  g.strokeText(text, 128, 24);
  g.fillStyle = "#ffe27a";
  g.fillText(text, 128, 24);
  const tex = new THREE.CanvasTexture(canvas);
  const sprite = new THREE.Sprite(
    new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false, depthWrite: false }),
  );
  sprite.scale.set(200, 36, 1);
  return sprite;
}

function rebuildEntityDebug() {
  clearEntityDebug();
  if (!debugState.entityDebug) {
    dbgGroup.visible = false;
    return;
  }
  dbgGroup.visible = true;
  for (const [idx, rec] of meshes) {
    const sprite = makeDebugTag(`${rec.cls}#${idx} ${Math.round(rec.w.x)},${Math.round(rec.w.y)}`);
    if (!sprite) continue;
    sprite.position.set(rec.w.x - HALF, 140, rec.w.y - HALF);
    dbgGroup.add(sprite);
  }
}

function toggleEntityDebug() {
  debugState.entityDebug = !debugState.entityDebug;
  l1.object.visible = !debugState.entityDebug;
  rebuildEntityDebug();
  log(t("wt.debug.entityMode", { mode: debugState.entityDebug ? "on" : "off" }));
  return debugState.entityDebug;
}

function replayIframe() {
  const iframe = document.querySelector('[data-ui="hud.replay.stage"]');
  if (!iframe || iframe.hidden) return null;
  return iframe;
}

function cycleReplayDebug() {
  const iframe = replayIframe();
  if (!iframe) {
    log(t("wt.debug.noReplay"));
    return null;
  }
  const order = ["slow", "step", "normal"];
  const next = order[(order.indexOf(debugState.replayMode) + 1) % order.length];
  debugState.replayMode = next;
  const res = applyReplayDebug(iframe, next);
  log(t("wt.debug.replayMode", { mode: next }));
  return res;
}

function jumpToSettled() {
  const win = params.rewards.win;
  state.report = {
    battleId: state.engagedBattle || 0,
    frames: 0,
    units: 6,
    alive: 4,
    reward: { win: true, gold: win.gold, exp: win.exp },
    winnerCamp: 0,
    grade: "A",
    synthetic: true,
  };
  state.claimed = false;
  state.resultMsg = "";
  state.replayUrl = "";
  state.replayError = "";
  state.replaySkipped = false;
  log(t("wt.debug.settled"));
  render();
  return state.report;
}

function teleportToStage() {
  const armyPos = state.army?.pos;
  let best = null;
  const garrisons = state.garrisons || {};
  for (const key of Object.keys(garrisons)) {
    const g = garrisons[key];
    if (!g || !g.pos || g.defeated) continue;
    const d = armyPos ? Math.hypot(g.pos.x - armyPos.x, g.pos.y - armyPos.y) : 0;
    if (!best || d < best.d) best = { key: key, g: g, d: d };
  }
  if (!best) {
    const near = nearestGarrison();
    if (near) best = { key: near.key, g: near.g, d: near.dist };
  }
  if (!best) {
    log(t("wt.debug.noTarget"));
    return null;
  }
  selectArmy(true);
  orderMarch(best.g.pos.x, best.g.pos.y);
  log(t("wt.debug.marchToStage", { stage: best.key }));
  return { stage: best.key, x: best.g.pos.x, y: best.g.pos.y };
}

function reloadParams() {
  return (async () => {
    try {
      const next = await reloadParamsState();
      params = next.params;
      paramsMeta = {
        source: next.source,
        file: next.file,
        reloads: next.reloads,
        loadedMs: next.loadedMs,
        error: "",
      };
      FORMATIONS = formationList(params, t);
      if (!FORMATIONS.some((f) => f.lineup === lineup)) {
        lineup = defaultFormationLineup(params);
      }
      if (pollingStarted) startPolling();
      log(t("wt.debug.paramsReloaded", { reloads: paramsMeta.reloads }));
      render();
      return { ok: true, ...paramsMeta };
    } catch (err) {
      const msg = String(err && err.message ? err.message : err);
      paramsMeta = { ...paramsMeta, error: msg };
      pushError("params reload: " + msg);
      log(t("wt.debug.paramsReloadFailed", { error: msg }));
      render();
      return { ok: false, error: msg };
    }
  })();
}

function resetProfile(role) {
  const targetRole = role > 0 ? role : debugRole;
  return (async () => {
    try {
      await api_("POST", "/api/profile/reset", { role: targetRole });
      debugState.lastResetRole = targetRole;
      if (targetRole === ROLE_DEFAULT) {
        state.report = null;
        state.claimed = false;
        state.resultMsg = "";
        state.engagedBattle = 0;
        state.profile = null;
        loadArmy(true).catch(() => {});
      }
      log(t("wt.debug.profileReset", { role: targetRole }));
      render();
      return { ok: true, role: targetRole };
    } catch (err) {
      const msg = String(err && err.message ? err.message : err);
      pushError("profile reset: " + msg);
      log(t("wt.debug.profileResetFailed", { error: msg }));
      return { ok: false, error: msg };
    }
  })();
}

function debugSnapshot() {
  return {
    screenState: deriveState(),
    perf: perfStats(),
    entities: entityCounts(),
    l1: l1.stats(),
    replay: replayDebugState(replayIframe()),
    timings: timings.snapshot(),
    errors: errors.slice(-5),
    state: {
      connected: state.connected,
      frames: state.frames,
      keyFrames: state.keyFrames,
      selected: state.selected,
      armyStatus: state.army?.status || "",
      pos: state.army?.pos || null,
    },
    params: {
      source: paramsMeta.source,
      reloads: paramsMeta.reloads,
      events_poll_ms: params.limits.events_poll_ms,
      pending_tick_ms: params.limits.pending_tick_ms,
      battle_retry_ms: params.limits.battle_retry_ms,
      rewards_win_gold: params.rewards.win.gold,
    },
    debugState: { ...debugState, entityDebugSprites: dbgGroup.children.length },
  };
}

function debugLines(snap) {
  const l1 = snap.l1 || {};
  const waits = snap.timings.waits || {};
  const pos = snap.state.pos ? `${Math.round(snap.state.pos.x)},${Math.round(snap.state.pos.y)}` : "-";
  return [
    `DEBUG ?debug=1 state=${snap.screenState}`,
    `FPS ${snap.perf.fps} frame ${snap.perf.frameMs}ms p95 ${snap.perf.p95Ms}ms rendered=${snap.perf.renderedFrames}`,
    `world connected=${snap.state.connected} frames=${snap.state.frames} kf=${snap.state.keyFrames} army=${snap.state.armyStatus} pos=${pos} selected=${snap.state.selected}`,
    `entities total=${snap.entities.total} army=${snap.entities.army} city=${snap.entities.city} garrison=${snap.entities.garrison} npc=${snap.entities.npc} other=${snap.entities.other}`,
    `L1 names=${l1.names ?? "-"} glyphs=${l1.glyphs ?? "-"} markers=${l1.markers ?? "-"}`,
    `timings elapsed=${snap.timings.elapsedMs}ms wait=${snap.timings.waitMs}ms action=${snap.timings.actionMs}ms ratio=${snap.timings.waitRatio}`,
    `waits march=${waits.marchMs ?? 0}ms battle=${waits.battleMs ?? 0}ms claim=${waits.claimMs ?? 0}ms pending=${waits.pendingMs ?? 0}ms`,
    `params ${snap.params.source} reloads=${snap.params.reloads} events_poll=${snap.params.events_poll_ms}ms win_gold=${snap.params.rewards_win_gold}`,
    `debug entities=${snap.debugState.entityDebug ? "on" : "off"} replay=${snap.debugState.replayMode} F1/F2/F3/F4/F5/F6`,
    `errors ${snap.errors.length}${snap.errors.length ? " last=" + snap.errors[snap.errors.length - 1] : ""}`,
  ];
}

function refreshDebugOverlay() {
  if (!debugOverlay) return;
  debugOverlay.setText(debugLines(debugSnapshot()));
}

function initDebugMode() {
  debugOverlay = createDebugOverlay();
  bindDebugHotkeys({
    F1: () => { debugState.lastHotkey = "F1"; toggleEntityDebug(); },
    F2: () => { debugState.lastHotkey = "F2"; debugState.lastReplay = cycleReplayDebug(); },
    F3: () => { debugState.lastHotkey = "F3"; jumpToSettled(); },
    F4: () => { debugState.lastHotkey = "F4"; debugState.lastMarch = teleportToStage(); },
    F5: () => { debugState.lastHotkey = "F5"; reloadParams(); },
    F6: () => { debugState.lastHotkey = "F6"; resetProfile(); },
  });
  setInterval(refreshDebugOverlay, 500);
  refreshDebugOverlay();
}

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
  debug: DEBUG,
  audio: sfx,
  get state() { return state; },
  get entities() { return entities; },
  get meshes() { return meshes; },
  get worldVm() { return lastWorldVm; },
  get worldTable() { return worldTable; },
  get l1() { return l1; },
  get fx() { return { ...fxStats, shake: shake.amp, hover: !!hoverTarget, path: pathLine.visible }; },
  get params() { return params; },
  get paramsMeta() { return { ...paramsMeta }; },
  get timings() { return timings.snapshot(); },
  get perf() { return perfStats(); },
  get debugState() { return { ...debugState, entityDebugSprites: dbgGroup.children.length }; },
  get debugRole() { return debugRole; },
  set debugRole(v) { if (typeof v === "number" && v > 0) debugRole = v; },
  markStage: (name, extra) => timings.mark(name, extra),
  setStageHook(fn) { window.__wtOnStage = typeof fn === "function" ? fn : null; },
  debugSnapshot,
  debugActions: {
    toggleEntityDebug,
    cycleReplayDebug,
    replaySlow: () => applyReplayDebug(replayIframe(), "slow"),
    replayStep: () => applyReplayDebug(replayIframe(), "step"),
    replayNormal: () => applyReplayDebug(replayIframe(), "normal"),
    jumpToSettled,
    teleportToStage,
    reloadParams,
    resetProfile,
  },
  classify,
  get armyFlag() { return armyFlag; },
  selectArmy,
  orderMarch,
  engage,
  claim,
  loadArmy,
  refreshEngagePanel: render,
  render: () => renderer.render(scene, camera),
  probe,
};
if (DEBUG) initDebugMode();
timings.mark("ready");
window.__wt.ready = true;
render();
log(t("wt.table.log.ready"));
login();
