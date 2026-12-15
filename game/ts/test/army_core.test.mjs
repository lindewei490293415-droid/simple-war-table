import test from "node:test";
import assert from "node:assert/strict";
import {
    AllArrived,
    AllSourcesArrived,
    ArmySpawnPlan,
    ArrivedList,
    ArrivedSources,
    ContainsSource,
    DeployPayload,
    EngageSources,
    GarrisonSpawnPlan,
    GarrisonSources,
    InContact,
    LineupDeploy,
    MarchRequestIDs,
    MarchTargets,
    ParseWorldEvent,
    PlayerArmySources,
    SourceAt,
    SourceCount,
    SourcePayload,
    StageAnchor,
    ValidateMarch,
} from "../src/core/army_core.ts";
import { DEFAULT_PARAMS } from "../src/core/params_core.ts";

test("sources：按 role/stage 确定、3 个、互不重叠且避开 P0 固定段", () => {
    const a = PlayerArmySources(26045);
    const b = PlayerArmySources(26046);
    const g = GarrisonSources(1);
    assert.equal(a.length, 3);
    assert.deepEqual(a, [900000 + 26045 * 4 + 1, 900000 + 26045 * 4 + 2, 900000 + 26045 * 4 + 3]);
    assert.equal(new Set([...a, ...b, ...g]).size, 9);
    for (const s of [...a, ...b, ...g]) {
        assert.ok(s > 8806);
    }
    assert.deepEqual(PlayerArmySources(0), []);
    assert.deepEqual(GarrisonSources(-1), []);
});

test("spawn：玩家 camp 0 / 单位 1~3，守军 camp 1 / 单位 4~6，锚点带队形偏移", () => {
    const army = ArmySpawnPlan(26045, DEFAULT_PARAMS);
    const garrison = GarrisonSpawnPlan(1, { x: 2600, y: 2000 }, DEFAULT_PARAMS);
    assert.equal(army.length, 3);
    assert.deepEqual(army.map((u) => u.camp), [0, 0, 0]);
    assert.deepEqual(army.map((u) => u.unitId), [1, 2, 3]);
    assert.deepEqual(army.map((u) => u.y), [2000, 2040, 2080]);
    assert.deepEqual([army[0].gx, army[0].gy], [8, 12]);
    assert.equal(garrison.length, 3);
    assert.deepEqual(garrison.map((u) => u.camp), [1, 1, 1]);
    assert.deepEqual(garrison.map((u) => u.unitId), [4, 5, 6]);
    assert.deepEqual([garrison[0].gx, garrison[0].gy], [19, 7]);
});

test("stage anchors：1~3 与 P1 世界城市对齐，越界返回 undefined", () => {
    assert.deepEqual(StageAnchor(1, DEFAULT_PARAMS), { x: 2600, y: 2000 });
    assert.deepEqual(StageAnchor(2, DEFAULT_PARAMS), { x: 3100, y: 1200 });
    assert.deepEqual(StageAnchor(3, DEFAULT_PARAMS), { x: 3000, y: 3000 });
    assert.equal(StageAnchor(0, DEFAULT_PARAMS), undefined);
    assert.equal(StageAnchor(4, DEFAULT_PARAMS), undefined);
    assert.deepEqual(DEFAULT_PARAMS.world.army_home, { x: 2000, y: 2000 });
});

test("march：目标必须是世界内整数点", () => {
    assert.equal(ValidateMarch({ x: 0, y: 0 }, DEFAULT_PARAMS), "");
    assert.equal(ValidateMarch({ x: 4000, y: 4000 }, DEFAULT_PARAMS), "");
    assert.equal(ValidateMarch({ x: 4001, y: 10 }, DEFAULT_PARAMS), "out_of_range");
    assert.equal(ValidateMarch({ x: -1, y: 10 }, DEFAULT_PARAMS), "out_of_range");
    assert.equal(ValidateMarch({ x: 10.5, y: 10 }, DEFAULT_PARAMS), "bad_point");
});

test("march：每单位一个 request_id，目标按 40 单位错开", () => {
    const ids = MarchRequestIDs("m-1", [11, 12, 13]);
    assert.deepEqual(ids, ["m-1.1", "m-1.2", "m-1.3"]);
    assert.equal(new Set(ids).size, 3);
    assert.ok(ids[0].length <= 128);
    const targets = MarchTargets({ x: 2500, y: 1800 }, 3, DEFAULT_PARAMS);
    assert.deepEqual(targets.map((p) => p.y), [1800, 1840, 1880]);
    assert.deepEqual(targets.map((p) => p.x), [2500, 2500, 2500]);
});

test("events：只认 unit_arrived 且属于本方 source，去重", () => {
    const sources = [101, 102, 103];
    const events = [
        { type: "unit_arrived", source_index: 101, x: 1, y: 2, seq: 1 },
        { type: "unit_spawned", source_index: 102, x: 0, y: 0, seq: 2 },
        { type: "unit_arrived", source_index: 102, x: 3, y: 4, seq: 3 },
        { type: "unit_arrived", source_index: 102, x: 3, y: 4, seq: 4 },
        { type: "unit_arrived", source_index: 999, x: 0, y: 0, seq: 5 },
    ];
    assert.deepEqual(ArrivedSources(events, sources), [101, 102]);
    assert.equal(AllArrived(events, sources), false);
    assert.equal(AllArrived(events.concat([
        { type: "unit_arrived", source_index: 103, x: 5, y: 6, seq: 6 },
    ]), sources), true);
    assert.equal(AllArrived([], sources), false);
    assert.equal(AllArrived([{ type: "unit_arrived", source_index: 101 }], []), false);
});

test("events：坏形状返回 undefined，不污染游标", () => {
    assert.equal(ParseWorldEvent(undefined), undefined);
    assert.equal(ParseWorldEvent({ type: "unit_arrived" }), undefined);
    assert.equal(ParseWorldEvent({ source_index: 1 }), undefined);
    const ev = ParseWorldEvent({ type: "unit_arrived", source_index: 7, x: 8, y: 9, seq: 10 });
    assert.deepEqual(ev, { type: "unit_arrived", source: 7, x: 8, y: 9, seq: 10 });
});

test("typed helpers：source 计数/取值/到达 map（Mongo any 数组的安全入口）", () => {
    const sources = [101, 102, 103];
    assert.equal(SourceCount(sources), 3);
    assert.equal(SourceAt(sources, 0), 101);
    assert.equal(SourceAt(sources, 2), 103);
    assert.equal(ContainsSource(sources, 102), true);
    assert.equal(ContainsSource(sources, 999), false);
    assert.equal(AllSourcesArrived(sources, {}), false);
    assert.equal(AllSourcesArrived(sources, { "101": true, "102": true }), false);
    assert.equal(AllSourcesArrived(sources, { "101": true, "102": true, "103": true }), true);
    assert.deepEqual(ArrivedList(sources, { "101": true, "103": true }), [101, 103]);
    assert.deepEqual(ArrivedList(sources, {}), []);
});

test("contact：平方距离 <= 半径平方", () => {
    assert.equal(InContact({ x: 100, y: 100 }, { x: 106, y: 108 }, 10), true);
    assert.equal(InContact({ x: 100, y: 100 }, { x: 108, y: 108 }, 10), false);
});

test("engage：6 个 source 升序，两个阵营各 3 个", () => {
    const sources = EngageSources(26045, 1);
    assert.equal(sources.length, 6);
    for (let i = 1; i < sources.length; i++) {
        assert.ok(sources[i] > sources[i - 1]);
    }
    const army = ArmySpawnPlan(26045, DEFAULT_PARAMS);
    const garrison = GarrisonSpawnPlan(1, { x: 2600, y: 2000 }, DEFAULT_PARAMS);
    const camps = new Set([...army, ...garrison].map((u) => u.camp));
    assert.deepEqual([...camps].sort(), [0, 1]);
    for (const u of army) assert.ok(sources.includes(u.source));
    for (const u of garrison) assert.ok(sources.includes(u.source));
});

test("deploy：9×9 阵型映射到玩家 source 的 gx/gy", () => {
    const lineup = [
        { unitId: 1, row: 4, col: 1 },
        { unitId: 2, row: 2, col: 2 },
        { unitId: 3, row: 6, col: 2 },
    ];
    const cells = LineupDeploy(26045, lineup);
    assert.deepEqual(cells, [
        { source: 1004181, gx: 4, gy: 13 },
        { source: 1004182, gx: 7, gy: 7 },
        { source: 1004183, gx: 7, gy: 19 },
    ]);
    assert.equal(DeployPayload(cells), "1004181|4|13|1004182|7|7|1004183|7|19");
    assert.equal(SourcePayload([11, 12, 13]), "11|12|13");
    assert.equal(SourcePayload(EngageSources(26045, 1)), "800005|800006|800007|1004181|1004182|1004183");
    assert.deepEqual(LineupDeploy(0, lineup), []);
});
