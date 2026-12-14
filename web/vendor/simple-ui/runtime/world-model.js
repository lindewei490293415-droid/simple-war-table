/* runtime\world-model.js — 由 simple-ui 同步，请勿手改。
   源：simple-ui/src/runtime/world-model.js
   同步：cd simple-ui && npm run vendor:web
   校验：npm run vendor:web -- --check（不一致即失败） */
// runtime/world-model · L1 view-model 契约（docs/18 §3）。
//
// 单一权威：宿主把协议事实投影成"每名义帧"的纯数据快照，L1 渲染器只消费这份快照。
// validateWorldModel 是它的机器判定；fixtures 在 world-model.fixtures.json（三源各一），
// ui check 第 11 项会跑。规则依据：stream.proto（mask/op/generation 纪律）+
// battle.proto（hp/max_hp/shield/state 枚举）+ docs/18 §3.2 硬语义表。
//
// 语义要点：
//   - textKey 而非 text：玩家可见文案走 i18n 目录（AGENTS 规则 16），渲染器用注入的 t 解析；
//   - hp 标签必须有 maxHp > 0（D1 上游落地前直播链拿不到分母，宁可报错不猜）；
//   - damage / markers 只允许出现在 battle/replay 域（world 域无事件与效果事实）；
//   - id 按域编码：实体锚定标签 `<entity>#<kind>`，事件派生 `dmg:<bid>:<frame>:<src>`、
//     效果 `fx:<bid>:<effect_id>`——同实体的 name/hp/selection 并存而不冲突。

export const SOURCE_PATTERN = /^(world|battle:\d+|replay:\d+)$/;
export const LABEL_KINDS = ["name", "hp", "damage", "selection"];
export const MARKER_KINDS = ["projectile", "aoe", "summon"]; // proto BattleEffect.kind 1/2/3
export const SHAPES = ["circle", "sector", "line", "cross"]; // proto shape_id 1/2/3/4
export const WORLD_STATES = ["static", "marching", "battle"];
export const BATTLE_STATES = ["idle", "move", "attack", "cast", "hit", "dead"];

const isInt = (v) => Number.isInteger(v);
const isCoord = (v) => isInt(v) && v >= 0; // 标签锚点是单值坐标（x / y 各一字段）
const isXY = (v) => Array.isArray(v) && v.length === 2 && isInt(v[0]) && isInt(v[1]) && v[0] >= 0 && v[1] >= 0; // 效果路径 [x,y]

function domainOf(source) {
  if (source === "world") return "world";
  return source.startsWith("battle:") ? "battle" : "replay";
}

function idOf(source, domain) {
  if (domain === "world") return 0;
  return Number(source.split(":")[1]);
}

function checkRef(vm, label, path, errors) {
  const ref = label.ref;
  if (!ref || typeof ref !== "object") {
    errors.push(`${path}: 缺 ref（{index, generation[, battleId]}）`);
    return;
  }
  if (!isInt(ref.index) || ref.index < 0) errors.push(`${path}: ref.index 必须是非负整数`);
  if (!isInt(ref.generation) || ref.generation < 1) errors.push(`${path}: ref.generation 必须 ≥1`);
  const domain = domainOf(vm.source);
  if (domain !== "world") {
    if (!isInt(ref.battleId) || ref.battleId < 1) errors.push(`${path}: ref.battleId 必须 ≥1`);
    else if (ref.battleId !== idOf(vm.source, domain)) {
      errors.push(`${path}: ref.battleId ${ref.battleId} 与 source ${vm.source} 不一致`);
    }
  } else if ("battleId" in ref) {
    errors.push(`${path}: world 域 ref 不应有 battleId`);
  }
}

function checkLabel(vm, label, path, errors, seen) {
  if (!label || typeof label !== "object") return errors.push(`${path}: label 必须是对象`);
  const kind = label.kind;
  if (!LABEL_KINDS.includes(kind)) return errors.push(`${path}: kind "${kind}" 非法（${LABEL_KINDS.join("/")}）`);
  if (typeof label.id !== "string" || !label.id) return errors.push(`${path}: 缺 id`);
  if (seen.has(label.id)) errors.push(`${path}: id "${label.id}" 重复`);
  seen.add(label.id);
  if (label.text !== undefined) errors.push(`${path}: 禁止 text（用 textKey，AGENTS 规则 16）`);
  const domain = domainOf(vm.source);
  const states = domain === "world" ? WORLD_STATES : BATTLE_STATES;

  if (kind === "damage") {
    if (domain === "world") return errors.push(`${path}: damage 只允许出现在 battle/replay 域（world 域无事件事实）`);
    if (!label.id.startsWith(`dmg:${idOf(vm.source, domain)}:${vm.frameId}:`)) {
      errors.push(`${path}: damage id 必须是 dmg:<battleId>:<frameId>:<src>`);
    }
    if (!isInt(label.value) || label.value === 0) errors.push(`${path}: value 必须是非零整数`);
    const wantTone = label.value < 0 ? "bad" : "ok";
    if (label.tone !== wantTone) errors.push(`${path}: tone 必须是 "${wantTone}"（value ${label.value}）`);
    if (!isInt(label.ttlFrames) || label.ttlFrames < 1) errors.push(`${path}: ttlFrames 必须 ≥1`);
    if (!isCoord(label.x)) errors.push(`${path}: 缺合法 x`);
    if (!isCoord(label.y)) errors.push(`${path}: 缺合法 y`);
    checkRef(vm, label, path, errors);
    return;
  }

  if (!isCoord(label.x)) return errors.push(`${path}: 缺合法 x`);
  if (!isCoord(label.y)) return errors.push(`${path}: 缺合法 y`);
  if (label.priority !== undefined && (!Number.isFinite(label.priority) || label.priority < 0)) {
    errors.push(`${path}: priority 必须 ≥0`);
  }

  if (kind === "name") {
    if (typeof label.textKey !== "string" || !label.textKey) errors.push(`${path}: 缺 textKey`);
    if (!states.includes(label.state)) {
      errors.push(`${path}: state "${label.state}" 非法（${domain} 域可选 ${states.join("/")}）`);
    }
    if (label.camp !== undefined && !isInt(label.camp)) errors.push(`${path}: camp 必须是整数`);
    checkRef(vm, label, path, errors);
    return;
  }

  if (kind === "hp") {
    if (domain === "world") return errors.push(`${path}: hp 只允许出现在 battle/replay 域（world 域军团血量在 L2 chip）`);
    if (!isInt(label.hp) || label.hp < 0) errors.push(`${path}: hp 必须是非负整数`);
    if (!isInt(label.maxHp) || label.maxHp <= 0) {
      return errors.push(`${path}: 缺合法 maxHp（分母；D1 上游未落地前直播链拿不到，宁可报错不猜）`);
    }
    if (label.hp > label.maxHp) errors.push(`${path}: hp ${label.hp} > maxHp ${label.maxHp}`);
    if (label.shield !== undefined && (!isInt(label.shield) || label.shield < 0)) {
      errors.push(`${path}: shield 必须是非负整数`);
    }
    if (!states.includes(label.state)) {
      errors.push(`${path}: state "${label.state}" 非法（${domain} 域可选 ${states.join("/")}）`);
    }
    checkRef(vm, label, path, errors);
    return;
  }

  // selection：位置锚定，无文案
  checkRef(vm, label, path, errors);
}

function checkMarker(vm, marker, path, errors, seen) {
  if (!marker || typeof marker !== "object") return errors.push(`${path}: marker 必须是对象`);
  if (domainOf(vm.source) === "world") return errors.push(`${path}: markers 只允许出现在 battle/replay 域`);
  const kind = marker.kind;
  if (!MARKER_KINDS.includes(kind)) return errors.push(`${path}: kind "${kind}" 非法（${MARKER_KINDS.join("/")}）`);
  if (typeof marker.id !== "string" || !marker.id) return errors.push(`${path}: 缺 id`);
  if (seen.has(marker.id)) errors.push(`${path}: id "${marker.id}" 重复`);
  seen.add(marker.id);
  if (!marker.id.startsWith(`fx:${idOf(vm.source, "battle")}:`)) {
    errors.push(`${path}: marker id 必须是 fx:<battleId>:<effect_id>`);
  }
  if (!SHAPES.includes(marker.shape)) errors.push(`${path}: shape "${marker.shape}" 非法（${SHAPES.join("/")}）`);
  for (const k of kind === "projectile" ? ["from", "to", "at"] : kind === "aoe" ? ["at"] : ["at"]) {
    if (!isXY(marker[k])) errors.push(`${path}: 缺合法 ${k}`);
  }
  if (!isInt(marker.total) || marker.total < 1) errors.push(`${path}: total 必须 ≥1`);
  if (!isInt(marker.remain) || marker.remain < 0 || marker.remain > marker.total) {
    errors.push(`${path}: remain 必须落在 [0, total]`);
  }
  if (!isInt(marker.camp)) errors.push(`${path}: camp 必须是整数`);
}

export function validateWorldModel(vm) {
  const errors = [];
  const path = "vm";
  if (!vm || typeof vm !== "object") return { ok: false, errors: [`${path}: 必须是对象`] };
  if (!isInt(vm.frameId) || vm.frameId < 0) errors.push(`${path}.frameId: 必须是非负整数`);
  if (typeof vm.source !== "string" || !SOURCE_PATTERN.test(vm.source)) {
    errors.push(`${path}.source: "${vm.source}" 非法（world / battle:<id> / replay:<id>）`);
  }
  const seen = new Set();
  if (!Array.isArray(vm.labels)) errors.push(`${path}.labels: 必须是数组`);
  else vm.labels.forEach((l, i) => checkLabel(vm, l, `${path}.labels[${i}]`, errors, seen));
  if (vm.markers !== undefined) {
    if (!Array.isArray(vm.markers)) errors.push(`${path}.markers: 必须是数组`);
    else vm.markers.forEach((m, i) => checkMarker(vm, m, `${path}.markers[${i}]`, errors, seen));
  }
  return { ok: errors.length === 0, errors };
}
