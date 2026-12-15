import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
    FALLBACK_PARAMS,
    defaultFormationLineup,
    enemyLineup,
    formationList,
    initialPlacement,
} from "../web/params.js";
import { createStageRecorder } from "../web/debug.js";

const contentRaw = JSON.parse(readFileSync(new URL("../content/params.json", import.meta.url), "utf8"));

test("web/params.js：FALLBACK_PARAMS 与 content/params.json 逐字段一致", () => {
    assert.deepEqual(FALLBACK_PARAMS, contentRaw);
});

test("web/params.js：阵型/敌方/初始站位由参数派生", () => {
    const catalog = {
        "wt.table.formation.defense": "守势",
        "wt.table.formation.defenseSub": "稳",
        "wt.table.formation.balanced": "均衡",
        "wt.table.formation.balancedSub": "中",
    };
    const params = {
        battle: {
            formations: [
                { id: "defense", lineup: "1,0,2;2,4,2;3,8,2" },
                { id: "custom", lineup: "1,1,1;2,2,2;3,3,3" },
            ],
            default_formation: "custom",
            enemy_lineup: [{ unit_id: 4, row: 1, col: 5 }, { unit_id: 5, row: 2, col: 6 }],
            lineup_initial_placement: [{ unit_id: 1, row: 3, col: 1 }, { unit_id: 2, row: 2, col: 2 }],
        },
    };
    const t = (key) => catalog[key] ?? key;
    const list = formationList(params, t);
    assert.equal(list.length, 2);
    assert.deepEqual(list[0], { id: "defense", name: "守势", sub: "稳", lineup: "1,0,2;2,4,2;3,8,2" });
    assert.equal(list[1].name, "custom");
    assert.equal(list[1].sub, "");
    assert.equal(defaultFormationLineup(params), "1,1,1;2,2,2;3,3,3");
    assert.deepEqual(enemyLineup(params), [
        { unitId: 4, row: 1, col: 5 },
        { unitId: 5, row: 2, col: 6 },
    ]);
    assert.deepEqual(initialPlacement(params), { 1: { row: 3, col: 1 }, 2: { row: 2, col: 2 } });
    assert.equal(defaultFormationLineup({ battle: { formations: [], default_formation: "x" } }), FALLBACK_PARAMS.battle.formations[0].lineup);
});

test("debug.createStageRecorder：阶段时间戳、等待累计与等待占比", () => {
    let clock = 1000;
    const rec = createStageRecorder({ now: () => clock });
    rec.mark("page_start");
    clock += 100;
    rec.mark("ready");
    clock += 50;
    rec.beginWait("battle");
    rec.mark("engage_ordered");
    clock += 500;
    rec.endWait("battle");
    rec.mark("report");
    clock += 50;
    rec.beginWait("march");
    clock += 200;
    // 进行中的等待也计入 pending
    const mid = rec.snapshot();
    assert.equal(mid.stages["page_start"], 0);
    assert.equal(mid.stages["ready"], 100);
    assert.equal(mid.stages["engage_ordered"], 150);
    assert.equal(mid.stages["report"], 650);
    assert.equal(mid.waits["battleMs"], 500);
    assert.equal(mid.waits["pendingMs"], 200);
    assert.equal(mid.pending.length, 1);
    assert.equal(mid.waitMs, 700);
    assert.equal(mid.elapsedMs, 900);
    assert.equal(mid.actionMs, 200);
    assert.equal(mid.waitRatio, Number((700 / 900).toFixed(3)));
    rec.endWait("march");
    clock += 100;
    rec.beginWait("battle");
    clock += 50;
    rec.endWait("battle");
    const end = rec.snapshot();
    assert.equal(end.waits["battleMs"], 550);
    assert.equal(end.waits["marchMs"], 200);
    assert.equal(end.waits["claimMs"], 0);
    assert.equal(end.elapsedMs, 1050);
    assert.equal(end.waitMs, 750);
    assert.equal(end.actionMs, 300);
    assert.equal(end.sequence.map((e) => e.name).join(","), "page_start,ready,engage_ordered,report");
    // 未开始就结束不产生 NaN/负值
    assert.equal(rec.endWait("claim"), 0);
    assert.equal(rec.endWait("unknown"), 0);
});
