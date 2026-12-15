import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// 产品仓没有 package.json（web/*.js 只给浏览器当 ESM 用），Node 默认把 .js 当 CJS。
// 这里用 data: URL 加载同一份源码（world-projection.js / world-model.js 都无相对 import），
// 保证单测与浏览器执行的是同一份代码。
async function loadModule(rel) {
    const src = readFileSync(new URL(rel, import.meta.url), "utf8");
    return import("data:text/javascript;base64," + Buffer.from(src, "utf8").toString("base64"));
}

const proj = await loadModule("../web/world-projection.js");
const wm = await loadModule("../web/vendor/simple-ui/runtime/world-model.js");

const delta = (i, extra = {}) => ({ i, op: 1, g: 1, x: 100, y: 200, lv: 1, c: 0, st: 0, ...extra });
const frame = (deltas, extra = {}) => ({ type: "frame", frame: 10, key: false, deltas, ...extra });

test("classifyEntity / nameKeyForEntity / priorityForEntity", () => {
    assert.equal(proj.classifyEntity({ c: 0, lv: 1 }), "army");
    assert.equal(proj.classifyEntity({ c: 1, lv: 1 }), "garrison");
    assert.equal(proj.classifyEntity({ c: 0, lv: 2 }), "city");
    assert.equal(proj.classifyEntity({ c: 0, lv: 4 }), "city");
    assert.equal(proj.classifyEntity({ c: 4, lv: 1 }), "npc");
    assert.equal(proj.classifyEntity({}), "city"); // c=0,lv=0 → 按城市兜底（与 table.js 原 classify 一致）

    assert.equal(proj.nameKeyForEntity({ c: 0, lv: 1 }), "wt.world.name.army");
    assert.equal(proj.nameKeyForEntity({ c: 1, lv: 1 }), "wt.world.name.garrison");
    assert.equal(proj.nameKeyForEntity({ c: 0, lv: 2 }), "wt.world.name.city2");
    assert.equal(proj.nameKeyForEntity({ c: 0, lv: 3 }), "wt.world.name.city3");
    assert.equal(proj.nameKeyForEntity({ c: 0, lv: 4 }), "wt.world.name.city4");
    assert.equal(proj.nameKeyForEntity({ c: 5, lv: 1 }), "wt.world.name.npc");

    assert.equal(proj.priorityForEntity({ c: 0, lv: 1 }), 2);
    assert.equal(proj.priorityForEntity({ c: 0, lv: 2 }), 1);
});

test("worldTable：keyframe 重建、enter 全量、update 按 mask 合并、leave 移除", () => {
    const t = proj.createWorldTable();
    t.applyFrame(frame([delta(1, { x: 600, y: 700, lv: 2 }), delta(2, { x: 1400, y: 900, lv: 3 })], { key: true }));
    assert.equal(t.entities.size, 2);
    assert.deepEqual(t.get(1), { i: 1, g: 1, x: 600, y: 700, lv: 2, c: 0, st: 0, bid: 0, hp: 0 });

    // update：mask 位 0(x) | 1(y) | 16(state)；JSON 因 omitempty 缺省 st=0，必须按 mask 置零
    t.applyDelta({ i: 1, op: 0, mask: 1 | 2 | 16, x: 700, y: 800 });
    assert.equal(t.get(1).x, 700);
    assert.equal(t.get(1).y, 800);
    assert.equal(t.get(1).st, 0);
    // 未置位的字段不得读取（lv 仍为 2）
    assert.equal(t.get(1).lv, 2);

    // mask 0 心跳不改任何字段
    t.applyDelta({ i: 1, op: 0, mask: 0, x: 9999, y: 9999 });
    assert.equal(t.get(1).x, 700);

    // 行军中 state=1
    t.applyDelta({ i: 2, op: 0, mask: 16, st: 1 });
    assert.equal(t.get(2).st, 1);

    // leave
    t.applyFrame(frame([{ i: 2, op: 2 }]));
    assert.equal(t.entities.size, 1);
    assert.equal(t.get(2), undefined);

    // keyframe 清空旧实体后重建
    t.applyFrame(frame([delta(3, { x: 10, y: 20 })], { key: true }));
    assert.deepEqual([...t.entities.keys()], [3]);
});

test("worldTable：generation 变大按新实体整体替换", () => {
    const t = proj.createWorldTable();
    t.applyFrame(frame([delta(1, { g: 1, x: 100, y: 100 })]));
    t.applyDelta({ i: 1, op: 0, g: 2, mask: 1 | 2, x: 5, y: 6, lv: 1, c: 0 });
    assert.deepEqual(t.get(1), { i: 1, g: 2, x: 5, y: 6, lv: 1, c: 0, st: 0, bid: 0, hp: 0 });
});

test("projectWorldViewModel：world 域只出 name 标签，id/ref/state/camp 符合契约", () => {
    const t = proj.createWorldTable();
    t.applyFrame(
        frame(
            [
                delta(3, { x: 2600, y: 1900, lv: 2, c: 0 }),
                delta(1, { x: 900, y: 2400, lv: 1, c: 0, st: 1 }), // army marching
                delta(2, { x: 1600, y: 2800, lv: 1, c: 1, st: 2 }), // garrison in battle
                delta(4, { x: 500, y: 500, lv: 1, c: 4, st: 0 }), // npc
            ],
            { key: true },
        ),
    );
    const vm = proj.projectWorldViewModel(t, 42);
    assert.equal(vm.frameId, 42);
    assert.equal(vm.source, "world");
    assert.deepEqual(vm.markers, []);
    assert.deepEqual(vm.labels.map((l) => l.id), [
        "w:1:1#name",
        "w:2:1#name",
        "w:3:1#name",
        "w:4:1#name",
    ]);
    const [army, garrison, city, npc] = vm.labels;
    assert.equal(army.textKey, "wt.world.name.army");
    assert.equal(army.state, "marching");
    assert.equal(army.camp, 0);
    assert.equal(army.priority, 2);
    assert.deepEqual(army.ref, { index: 1, generation: 1 });
    assert.equal(garrison.textKey, "wt.world.name.garrison");
    assert.equal(garrison.state, "battle");
    assert.equal(city.textKey, "wt.world.name.city2");
    assert.equal(city.state, "static");
    assert.equal(npc.textKey, "wt.world.name.npc");
    assert.equal(vm.labels.every((l) => l.kind === "name"), true);

    const res = wm.validateWorldModel(vm);
    assert.equal(res.ok, true, res.errors.join("; "));
});

test("projectWorldViewModel：坐标取非负整数、generation 缺省兜底 1", () => {
    const t = proj.createWorldTable();
    t.applyDelta({ i: 7, op: 1, x: 123.9, y: -5, lv: 1, c: 0 });
    const vm = proj.projectWorldViewModel(t, 1);
    assert.equal(vm.labels[0].x, 123);
    assert.equal(vm.labels[0].y, 0);
    assert.equal(vm.labels[0].ref.generation, 1);
    assert.equal(vm.labels[0].id, "w:7:1#name");
    assert.equal(wm.validateWorldModel(vm).ok, true);
});
