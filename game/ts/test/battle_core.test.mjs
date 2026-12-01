import test from "node:test";
import assert from "node:assert/strict";
import {
    BuildSixV6Plan,
    SpawnPayload,
    StartPayload,
    SummarizeReport,
} from "../src/core/battle_core.ts";

test("6v6 plan：固定 3+3，source 连续且两阵营", () => {
    const plan = BuildSixV6Plan();
    assert.equal(plan.length, 6);
    assert.deepEqual(plan.map((u) => u.camp), [0, 0, 0, 1, 1, 1]);
    assert.deepEqual(plan.map((u) => u.source), [8801, 8802, 8803, 8804, 8805, 8806]);
    assert.equal(SpawnPayload(plan[0]), "8801|0|1|1200|1800|8|12|100");
    assert.equal(StartPayload(plan), "8801|8802|8803|8804|8805|8806");
});

test("report summary：6 单位 / 2 阵营 / source 排序 / 存活计数", () => {
    const plan = BuildSixV6Plan();
    const units = plan.map((u, i) => ({
        source_index: u.source,
        camp: u.camp,
        hp: i === 0 ? 0 : 10,
        max_hp: 10,
        alive: i !== 0,
    }));
    const summary = SummarizeReport({
        battle_id: 900123,
        status: 1,
        winner_camp: 0,
        frames: 240,
        final_hash: "abc",
        units,
    });
    assert.equal(summary.ok, true);
    assert.equal(summary.battleId, 900123);
    assert.equal(summary.frames, 240);
    assert.equal(summary.units, 6);
    assert.equal(summary.alive, 5);
    assert.deepEqual(summary.camps, [0, 1]);
    assert.deepEqual(summary.sources, [8801, 8802, 8803, 8804, 8805, 8806]);
});

test("report summary：缺单位或单阵营时 ok=false", () => {
    assert.equal(SummarizeReport({ battle_id: 1, units: [] }).ok, false);
    assert.equal(SummarizeReport({
        battle_id: 1,
        units: [
            { source_index: 8801, camp: 0, alive: true },
            { source_index: 8802, camp: 0, alive: true },
        ],
    }).ok, false);
});
