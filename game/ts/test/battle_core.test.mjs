import test from "node:test";
import assert from "node:assert/strict";
import {
    BuildEnemyLineup,
    BuildPlanFromLineup,
    BuildSixV6Plan,
    FormatLineup,
    GradeFor,
    ParseLineup,
    ParseIntStrict,
    RewardFor,
    SpawnPayload,
    StartPayload,
    SummarizeReport,
    ValidateLineup,
    ValidateRequestId,
} from "../src/core/battle_core.ts";
import { DEFAULT_PARAMS } from "../src/core/params_core.ts";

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
    assert.deepEqual(summary.aliveByCamp, [2, 3]);
    assert.equal(summary.grade, "A");
});

test("grade：S 完胜 / A 主力尚存 / B 险胜 / C 败退", () => {
    const plan = BuildSixV6Plan();
    const report = (ownAlive, enemyAlive, winnerCamp) => SummarizeReport({
        battle_id: 1,
        status: 1,
        winner_camp: winnerCamp,
        frames: 100,
        final_hash: "",
        units: plan.map((u, i) => ({
            source_index: u.source,
            camp: u.camp,
            hp: 10,
            max_hp: 10,
            alive: u.camp === 0 ? i < ownAlive : i - 3 < enemyAlive,
        })),
    });
    assert.equal(report(3, 0, 0).grade, "S");
    assert.equal(report(2, 1, 0).grade, "A");
    assert.equal(report(1, 2, 0).grade, "B");
    assert.equal(report(1, 2, 1).grade, "C");
    assert.equal(GradeFor(report(2, 1, 0)), "A");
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

test("lineup：合法阵型 → 6 单位，gx/gy 按格映射，世界锚点不变", () => {
    const lineup = [
        { unitId: 1, row: 4, col: 1 },
        { unitId: 2, row: 2, col: 2 },
        { unitId: 3, row: 6, col: 2 },
    ];
    assert.equal(ValidateLineup(lineup), "");
    const plan = BuildPlanFromLineup(lineup, DEFAULT_PARAMS);
    assert.equal(plan.length, 6);
    assert.deepEqual(plan.map((u) => u.source), [8801, 8802, 8803, 8804, 8805, 8806]);
    assert.deepEqual(plan.map((u) => u.camp), [0, 0, 0, 1, 1, 1]);
    // 1 号：col 1 → gx 4，row 4 → gy 13；世界坐标仍是锚点 1200/1800。
    assert.deepEqual(
        [plan[0].gx, plan[0].gy, plan[0].x, plan[0].y],
        [4, 13, 1200, 1800],
    );
    // 敌方固定一列：unit 4 col 6 → gx 19。
    assert.deepEqual(
        [plan[3].gx, plan[3].gy],
        [19, 7],
    );
    assert.equal(SpawnPayload(plan[0]), "8801|0|1|1200|1800|4|13|100");
});

test("lineup：非法阵型返回错误码", () => {
    assert.equal(ValidateLineup([]), "bad_count");
    assert.equal(ValidateLineup([{ unitId: 1, row: 0, col: 0 }]), "bad_count");
    assert.equal(ValidateLineup([
        { unitId: 0, row: 0, col: 0 },
        { unitId: 2, row: 1, col: 1 },
        { unitId: 3, row: 2, col: 2 },
    ]), "bad_unit");
    assert.equal(ValidateLineup([
        { unitId: 1, row: 0, col: 4 },
        { unitId: 2, row: 1, col: 1 },
        { unitId: 3, row: 2, col: 2 },
    ]), "enemy_half");
    assert.equal(ValidateLineup([
        { unitId: 1, row: 0, col: 0 },
        { unitId: 1, row: 1, col: 1 },
        { unitId: 3, row: 2, col: 2 },
    ]), "dup_unit");
    assert.equal(ValidateLineup([
        { unitId: 1, row: 0, col: 0 },
        { unitId: 2, row: 0, col: 0 },
        { unitId: 3, row: 2, col: 2 },
    ]), "dup_cell");
    assert.equal(ValidateLineup([
        { unitId: 1, row: 9, col: 0 },
        { unitId: 2, row: 1, col: 1 },
        { unitId: 3, row: 2, col: 2 },
    ]), "bad_cell");
});

test("lineup：parse/format 往返 + 严格整数/请求 id", () => {
    const text = "2,2,2;1,4,1;3,6,3";
    const parsed = ParseLineup(text);
    assert.ok(parsed);
    assert.equal(ValidateLineup(parsed), "");
    assert.equal(FormatLineup(parsed), "1,4,1;2,2,2;3,6,3");
    assert.equal(ParseLineup("1,2"), undefined);
    assert.equal(ParseLineup("1,-1,0;2,1,1;3,2,2"), undefined);
    assert.equal(ParseIntStrict("42"), 42);
    assert.equal(ParseIntStrict("4x"), -1);
    assert.equal(ParseIntStrict(""), -1);
    assert.equal(ValidateRequestId("req-1_ok.2"), true);
    assert.equal(ValidateRequestId(""), false);
    assert.equal(ValidateRequestId("a b"), false);
    assert.equal(ValidateRequestId("x".repeat(65)), false);
});

test("reward：胜/负/平局固定表", () => {
    const base = { battleId: 1, status: 1, frames: 10, units: 6, alive: 2, camps: [0, 1], sources: [], finalHash: "", ok: true };
    assert.deepEqual(RewardFor({ ...base, winnerCamp: 0 }, DEFAULT_PARAMS), { win: true, gold: 100, exp: 30 });
    assert.deepEqual(RewardFor({ ...base, winnerCamp: 1 }, DEFAULT_PARAMS), { win: false, gold: 30, exp: 10 });
    assert.deepEqual(RewardFor({ ...base, winnerCamp: -1 }, DEFAULT_PARAMS), { win: false, gold: 50, exp: 15 });
});

test("enemy lineup：3 个单位都在敌方半场且格不重复", () => {
    const enemy = BuildEnemyLineup(DEFAULT_PARAMS);
    assert.equal(enemy.length, 3);
    // 敌方 4~6 号不是玩家可选单位，校验必然拒绝（玩家侧只能 1~3）。
    assert.notEqual(ValidateLineup(enemy), "");
    for (const u of enemy) {
        assert.ok(u.col > 3);
        assert.ok(u.unitId >= 4);
    }
});

