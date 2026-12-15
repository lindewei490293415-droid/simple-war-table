// 世界域投影（simple-ui docs/18 S4 / D3-b）：world 流 delta → L1 view-model。
//
// 纯逻辑（无 DOM / Three 依赖）：table.js 与 Node 单测共用。
// 契约：world-model.js（validateWorldModel）；world 域只允许 name / selection，
// 不允许 hp / damage / markers（D6：世界域血条不进 v1）。
//
// D3 短期口径（b）：世界域名称按「实体事实」静态映射到 textKey——
// gateway 会把 worldsim source_index 重映射成稠密的 client index（stream 不带
// source_index），所以这里用 classify（c/lv）+ 等级/阵营选静态内容键；
// 上游 worldsim `name_key` 落地（D3-a）后替换 nameKeyForEntity 即可。

export const WORLD_SOURCE = "world";
export const WORLD_STATE_NAMES = ["static", "marching", "battle"];

// stream.proto StreamEntityDelta.changed_mask 位（与 gateway/bridge 同口径）
export const MASK = {
  X: 1,
  Y: 2,
  LEVEL: 4,
  COLOR: 8,
  STATE: 16,
  BATTLE_ID: 32,
  HP: 64,
  MAX_HP: 128,
  SHIELD: 256,
};

// 内容表：textKey 目录在 web/messages.zh-CN.js（wt.world.name.*）
export const NAME_KEYS = {
  army: "wt.world.name.army",
  garrison: "wt.world.name.garrison",
  city: "wt.world.name.city",
  city2: "wt.world.name.city2",
  city3: "wt.world.name.city3",
  city4: "wt.world.name.city4",
  npc: "wt.world.name.npc",
  other: "wt.world.name.other",
};

// 分类约定（worldsim 事实，与 table.js 原 classify 一致；BFF omitempty 按 ||0 判零）：
//   玩家军团 c=0 && lv=1；守军 c=1 && lv=1；城市 c=0 && lv>=2；NPC c>=4。
export function classifyEntity(e) {
  const c = (e && e.c) || 0;
  const lv = (e && e.lv) || 0;
  if (c === 0 && lv === 1) return "army";
  if (c === 1 && lv === 1) return "garrison";
  if (c === 0) return "city";
  if (c >= 4) return "npc";
  return "other";
}

export function nameKeyForEntity(e) {
  const cls = classifyEntity(e);
  if (cls === "city") {
    const lv = (e && e.lv) || 0;
    if (lv >= 4) return NAME_KEYS.city4;
    if (lv === 3) return NAME_KEYS.city3;
    if (lv === 2) return NAME_KEYS.city2;
    return NAME_KEYS.city;
  }
  return NAME_KEYS[cls] || NAME_KEYS.other;
}

export function priorityForEntity(e) {
  const cls = classifyEntity(e);
  if (cls === "army" || cls === "garrison") return 2;
  if (cls === "city" || cls === "npc") return 1;
  return 0;
}

const intOr0 = (v) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.trunc(n) : 0;
};

const genOf = (d) => {
  const g = intOr0(d.g);
  return g >= 1 ? g : 1;
};

export function createWorldTable() {
  const entities = new Map();

  function replace(d) {
    entities.set(d.i, {
      i: d.i,
      g: genOf(d),
      x: intOr0(d.x),
      y: intOr0(d.y),
      lv: intOr0(d.lv),
      c: intOr0(d.c),
      st: intOr0(d.st),
      bid: intOr0(d.bid),
      hp: intOr0(d.hp),
    });
  }

  function applyDelta(d) {
    if (!d || !Number.isFinite(d.i)) return;
    const op = d.op || 0;
    if (op === 2) {
      entities.delete(d.i);
      return;
    }
    let rec = entities.get(d.i);
    if (op === 1 || !rec) {
      replace(d);
      return;
    }
    if (d.g && genOf(d) !== rec.g) {
      // generation 变大 = 新实体整体替换（stream.proto 不变量）
      replace(d);
      return;
    }
    const mask = d.mask || 0;
    if (mask === 0) return; // 0 = 存活心跳，无字段变更
    if (mask & MASK.X) rec.x = intOr0(d.x);
    if (mask & MASK.Y) rec.y = intOr0(d.y);
    if (mask & MASK.LEVEL) rec.lv = intOr0(d.lv);
    if (mask & MASK.COLOR) rec.c = intOr0(d.c);
    if (mask & MASK.STATE) rec.st = intOr0(d.st);
    if (mask & MASK.BATTLE_ID) rec.bid = intOr0(d.bid);
    if (mask & MASK.HP) rec.hp = intOr0(d.hp);
  }

  function applyFrame(msg) {
    if (!msg || msg.type !== "frame") return;
    if (msg.key) entities.clear();
    const deltas = msg.deltas || [];
    for (let i = 0; i < deltas.length; i++) applyDelta(deltas[i]);
  }

  return {
    entities,
    applyFrame,
    applyDelta,
    get: (i) => entities.get(i),
    clear: () => entities.clear(),
  };
}

export function projectWorldViewModel(table, frameId) {
  const list = [...table.entities.values()].sort((a, b) => a.i - b.i);
  const labels = [];
  for (let i = 0; i < list.length; i++) {
    const e = list[i];
    const gen = e.g >= 1 ? e.g : 1;
    labels.push({
      id: `w:${e.i}:${gen}#name`,
      kind: "name",
      ref: { index: e.i, generation: gen },
      textKey: nameKeyForEntity(e),
      state: WORLD_STATE_NAMES[e.st] || "static",
      camp: intOr0(e.c),
      x: Math.max(0, intOr0(e.x)),
      y: Math.max(0, intOr0(e.y)),
      priority: priorityForEntity(e),
    });
  }
  return {
    frameId: intOr0(frameId),
    source: WORLD_SOURCE,
    labels,
    markers: [],
  };
}
