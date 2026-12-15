import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DEFAULT_PARAMS, NormalizeParams } from "../src/core/params_core.ts";
import { ParseLineup, ValidateLineup, RewardFor, BuildEnemyLineup, BuildPlanFromLineup } from "../src/core/battle_core.ts";

const contentUrl = new URL("../../../content/params.json", import.meta.url);
const contentRaw = JSON.parse(readFileSync(contentUrl, "utf8"));

test("content/params.json：合法且与 DEFAULT_PARAMS 完全一致", () => {
    const res = NormalizeParams(contentRaw);
    assert.deepEqual(res.errors, []);
    assert.deepEqual(res.params, DEFAULT_PARAMS);
    assert.deepEqual(DEFAULT_PARAMS, contentRaw);
});

test("content/params.json：阵型/敌方/初始站位符合战斗核心契约", () => {
    for (const f of contentRaw.battle.formations) {
        const lineup = ParseLineup(f.lineup);
        assert.ok(lineup, `formation ${f.id} parse`);
        assert.equal(ValidateLineup(lineup), "", `formation ${f.id} validate`);
    }
    const enemy = BuildEnemyLineup(DEFAULT_PARAMS);
    assert.equal(enemy.length, 3);
    assert.deepEqual(enemy.map((u) => u.unitId).sort(), [4, 5, 6]);
    const plan = BuildPlanFromLineup(ParseLineup(contentRaw.battle.default_formation === "" ? "" : contentRaw.battle.formations.find((f) => f.id === contentRaw.battle.default_formation).lineup), DEFAULT_PARAMS);
    assert.equal(plan.length, 6);
    assert.deepEqual(plan.map((u) => u.source), [8801, 8802, 8803, 8804, 8805, 8806]);
    assert.equal(new Set(contentRaw.battle.lineup_initial_placement.map((c) => `${c.row},${c.col}`)).size, 3);
});

test("NormalizeParams：自定义值原样生效（奖励/阵型/阈值/时序）", () => {
    const custom = JSON.parse(JSON.stringify(contentRaw));
    custom.world.contact_radius = 150;
    custom.world.march_formation_spacing = 55;
    custom.rewards.win.gold = 137;
    custom.rewards.win.exp = 44;
    custom.rewards.lose.gold = 31;
    custom.rewards.draw.exp = 19;
    custom.battle.formations[0].lineup = "1,2,1;2,4,2;3,6,2";
    custom.battle.default_formation = "balanced";
    custom.battle.enemy_lineup[0].row = 1;
    custom.battle.lineup_initial_placement[0] = { unit_id: 1, row: 3, col: 1 };
    custom.limits.events_poll_ms = 900;
    custom.limits.battle_result_wait_sec = 45;
    const res = NormalizeParams(custom);
    assert.deepEqual(res.errors, []);
    assert.equal(res.params.world.contact_radius, 150);
    assert.equal(res.params.world.march_formation_spacing, 55);
    assert.equal(res.params.rewards.win.gold, 137);
    assert.equal(res.params.rewards.lose.gold, 31);
    assert.equal(res.params.rewards.draw.exp, 19);
    assert.equal(res.params.battle.formations[0].lineup, "1,2,1;2,4,2;3,6,2");
    assert.equal(res.params.battle.default_formation, "balanced");
    assert.equal(res.params.battle.enemy_lineup[0].row, 1);
    assert.equal(res.params.limits.events_poll_ms, 900);
    const base = { battleId: 1, status: 1, frames: 1, units: 6, alive: 2, camps: [0, 1], sources: [], finalHash: "", ok: true };
    assert.deepEqual(RewardFor({ ...base, winnerCamp: 0 }, res.params), { win: true, gold: 137, exp: 44 });
    assert.deepEqual(RewardFor({ ...base, winnerCamp: 1 }, res.params), { win: false, gold: 31, exp: 10 });
    assert.deepEqual(RewardFor({ ...base, winnerCamp: -1 }, res.params), { win: false, gold: 50, exp: 19 });
    assert.notEqual(res.params, DEFAULT_PARAMS);
    assert.notEqual(res.params.world, DEFAULT_PARAMS.world);
});

test("NormalizeParams：非法输入永不抛异常并返回 errors", () => {
    const cases = [
        ["root undefined", undefined],
        ["root null", null],
        ["root string", "params"],
        ["root number", 42],
        ["root array", []],
    ];
    for (const [name, input] of cases) {
        const res = NormalizeParams(input);
        assert.ok(res.errors.length > 0, `${name} should report errors`);
        assert.deepEqual(res.params, DEFAULT_PARAMS, `${name} keeps defaults`);
    }
});

function mutated(mutator) {
    const raw = JSON.parse(JSON.stringify(contentRaw));
    mutator(raw);
    return raw;
}

test("NormalizeParams：缺字段/未知 key/类型错/越界都能报错", () => {
    const bad = [
        ["missing schema_version", (r) => { delete r.schema_version; }],
        ["schema_version 2", (r) => { r.schema_version = 2; }],
        ["unknown top key", (r) => { r.extra = 1; }],
        ["unknown world key", (r) => { r.world.extra = 1; }],
        ["missing world", (r) => { delete r.world; }],
        ["missing rewards", (r) => { delete r.rewards; }],
        ["missing battle", (r) => { delete r.battle; }],
        ["missing limits", (r) => { delete r.limits; }],
        ["world size negative", (r) => { r.world.size = -1; }],
        ["army_home out of range", (r) => { r.world.army_home.x = 99999; }],
        ["army_home bad type", (r) => { r.world.army_home.y = "2000"; }],
        ["contact radius zero", (r) => { r.world.contact_radius = 0; }],
        ["stage anchors empty", (r) => { r.world.stage_anchors = []; }],
        ["stage anchor out of world", (r) => { r.world.stage_anchors[0].x = 5000; }],
        ["reward negative", (r) => { r.rewards.win.gold = -5; }],
        ["reward string", (r) => { r.rewards.lose.exp = "10"; }],
        ["reward missing field", (r) => { delete r.rewards.draw; }],
        ["formations empty", (r) => { r.battle.formations = []; }],
        ["formation duplicate id", (r) => { r.battle.formations[1].id = "defense"; }],
        ["formation bad lineup", (r) => { r.battle.formations[0].lineup = "1,0;2,1,1;3,2,2"; }],
        ["formation enemy half", (r) => { r.battle.formations[0].lineup = "1,0,5;2,4,2;3,8,2"; }],
        ["formation duplicate unit", (r) => { r.battle.formations[0].lineup = "1,0,2;1,4,2;3,8,2"; }],
        ["default formation unknown", (r) => { r.battle.default_formation = "nope"; }],
        ["enemy lineup duplicate cell", (r) => { r.battle.enemy_lineup[1].row = r.battle.enemy_lineup[0].row; r.battle.enemy_lineup[1].col = r.battle.enemy_lineup[0].col; }],
        ["enemy lineup bad unit", (r) => { r.battle.enemy_lineup[0].unit_id = 1; }],
        ["initial placement duplicate", (r) => { r.battle.lineup_initial_placement[1] = { unit_id: 2, row: 4, col: 1 }; }],
        ["anchors wrong count", (r) => { r.battle.player_anchors.pop(); }],
        ["anchors bad pair", (r) => { r.battle.enemy_anchors[0] = [2800]; }],
        ["anchors out of world", (r) => { r.battle.player_anchors[0][0] = 5000; }],
        ["poll too small", (r) => { r.limits.events_poll_ms = 10; }],
        ["deadline below retry", (r) => { r.limits.battle_deadline_ms = 1000; r.limits.battle_retry_ms = 2000; }],
        ["deadline below wait", (r) => { r.limits.battle_result_wait_sec = 200; }],
    ];
    for (const [name, mutate] of bad) {
        const res = NormalizeParams(mutated(mutate));
        assert.ok(res.errors.length > 0, `${name}: expected errors`);
        assert.equal(res.params.schema_version, 1);
    }
});
