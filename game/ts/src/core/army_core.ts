// P1 world army plan: role-owned sources, march targets, arrival facts.
//
// Route 2 (docs/07): worldsim owns positions and routes, campaign owns the
// role -> source mapping. Every player army is projected into worldsim through
// battle_orch `BattleOrchSpawn` (camp 0); garrisons are camp 1. Pure functions
// only: Node unit tests can run this file directly.
import type { LineupUnit, SpawnUnit } from "./battle_core";

export interface Point {
    x: number;
    y: number;
}

export interface WorldEvent {
    type: string;
    source: number;
    x: number;
    y: number;
    seq: number;
}

/** Player and garrison rosters are both 3 units (P0.5 3v3 convention). */
export const ARMY_UNITS = 3;
/** Sources 8801~8806 stay reserved for the P0.4/P0.5 fixed 6v6 demo. */
export const PLAYER_SOURCE_BASE = 900000;
export const GARRISON_SOURCE_BASE = 800000;
/** Stride leaves room for slot 1..3 without colliding across roles/stages. */
export const SOURCE_STRIDE = 4;
export const WORLD_SIZE = 4000;
/** worldsim `--contact-radius` default used by the P1 stack. */
export const CONTACT_RADIUS = 10;

const PLAYER_FORMATION: number[][] = [
    [8, 12],
    [8, 18],
    [9, 22],
];
const GARRISON_FORMATION: number[][] = [
    [19, 7],
    [19, 13],
    [19, 19],
];

/** P1 stage anchors: keep in sync with deploy/world/p1.initial.json cities. */
const STAGE_ANCHORS: Point[] = [
    { x: 2600, y: 2000 },
    { x: 3100, y: 1200 },
    { x: 3000, y: 3000 },
];

/** Player army home anchor (near the player's starting city). */
export const ARMY_HOME: Point = { x: 2000, y: 2000 };

/** P1 stage anchor (undefined for unknown stages). */
export function StageAnchor(stage: number): Point | undefined {
    if (!isInt(stage) || stage < 1 || stage > STAGE_ANCHORS.length) {
        return undefined;
    }
    return { x: STAGE_ANCHORS[stage - 1].x, y: STAGE_ANCHORS[stage - 1].y };
}

/** Deterministic per-role sources: 900000 + role*4 + slot (slot 1..3). */
export function PlayerArmySources(role: number): number[] {
    if (!isInt(role) || role <= 0) {
        return [];
    }
    const out: number[] = [];
    for (let i = 0; i < ARMY_UNITS; i++) {
        out.push(PLAYER_SOURCE_BASE + role * SOURCE_STRIDE + i + 1);
    }
    return out;
}

/** Deterministic per-stage garrison sources: 800000 + stage*4 + slot. */
export function GarrisonSources(stage: number): number[] {
    if (!isInt(stage) || stage <= 0) {
        return [];
    }
    const out: number[] = [];
    for (let i = 0; i < ARMY_UNITS; i++) {
        out.push(GARRISON_SOURCE_BASE + stage * SOURCE_STRIDE + i + 1);
    }
    return out;
}

/** Player army spawn plan (camp 0); world x/y is the army home anchor. */
export function ArmySpawnPlan(role: number, home: Point): SpawnUnit[] {
    return BuildSpawnPlan(PlayerArmySources(role), 0, 1, home, PLAYER_FORMATION);
}

/** Garrison spawn plan (camp 1); unit ids 4..6 mirror the P0.5 enemy roster. */
export function GarrisonSpawnPlan(stage: number, pos: Point): SpawnUnit[] {
    return BuildSpawnPlan(GarrisonSources(stage), 1, 4, pos, GARRISON_FORMATION);
}

/** March destination validation: integer, inside the 4000x4000 world. */
export function ValidateMarch(to: Point): string {
    if (to === undefined || to === null) {
        return "bad_point";
    }
    if (!isInt(to.x) || !isInt(to.y)) {
        return "bad_point";
    }
    if (to.x < 0 || to.x > WORLD_SIZE || to.y < 0 || to.y > WORLD_SIZE) {
        return "out_of_range";
    }
    return "";
}

/**
 * One worldsim request id per unit. worldsim requires a unique request_id per
 * call (idempotent replay only for the same payload), so the slot is appended.
 */
export function MarchRequestIDs(requestID: string, sources: number[]): string[] {
    const out: string[] = [];
    for (let i = 0; i < sources.length; i++) {
        out.push(requestID + "." + (i + 1));
    }
    return out;
}

/**
 * Keep the 3-unit formation while marching: the k-th unit aims at `to` shifted
 * down by 40 world units, so the army does not collapse onto one point.
 */
export function MarchTargets(to: Point, count: number): Point[] {
    const out: Point[] = [];
    for (let i = 0; i < count; i++) {
        out.push({ x: to.x, y: to.y + i * 40 });
    }
    return out;
}

/** Parse one worldsim `WorldSimEvents` entry; unknown shapes return undefined. */
export function ParseWorldEvent(e: any): WorldEvent | undefined {
    if (e === undefined || e === null || typeof e.type !== "string") {
        return undefined;
    }
    const source = typeof e.source_index === "number" ? e.source_index : 0;
    if (source <= 0) {
        return undefined;
    }
    return {
        type: e.type,
        source: source,
        x: typeof e.x === "number" ? e.x : 0,
        y: typeof e.y === "number" ? e.y : 0,
        seq: typeof e.seq === "number" ? e.seq : 0,
    };
}

/** Sources with a `unit_arrived` fact, in event order, de-duplicated. */
export function ArrivedSources(events: any[], sources: number[]): number[] {
    const out: number[] = [];
    for (let i = 0; i < events.length; i++) {
        const ev = ParseWorldEvent(events[i]);
        if (ev === undefined || ev.type !== "unit_arrived") {
            continue;
        }
        if (!contains(sources, ev.source) || contains(out, ev.source)) {
            continue;
        }
        out.push(ev.source);
    }
    return out;
}

/** True when every army source has reported arrival. */
export function AllArrived(events: any[], sources: number[]): boolean {
    return sources.length > 0 && ArrivedSources(events, sources).length === sources.length;
}

/** Euclidean contact test (worldsim compares squared distance). */
export function InContact(pos: Point, target: Point, radius: number): boolean {
    const dx = pos.x - target.x;
    const dy = pos.y - target.y;
    return dx * dx + dy * dy <= radius * radius;
}

/** 6 sources (3 + 3) sorted ascending; battle_orch sorts pairs itself. */
export function EngageSources(role: number, stage: number): number[] {
    const out: number[] = [];
    const player = PlayerArmySources(role);
    const garrison = GarrisonSources(stage);
    for (let i = 0; i < player.length; i++) {
        out.push(player[i]);
    }
    for (let i = 0; i < garrison.length; i++) {
        out.push(garrison[i]);
    }
    for (let i = 1; i < out.length; i++) {
        const v = out[i];
        let j = i - 1;
        while (j >= 0 && out[j] > v) {
            out[j + 1] = out[j];
            j--;
        }
        out[j + 1] = v;
    }
    return out;
}

// Typed array helpers: campaign stores `army.sources` as `any` (Mongo JSON),
// so `any.length` / `any[i]` would compile to plain Lua property access. These
// take a typed `number[]` so tslua emits `#sources` / `sources[i + 1]`.

export function SourceCount(sources: number[]): number {
    return sources.length;
}

export function SourceAt(sources: number[], index: number): number {
    return sources[index];
}

export function ContainsSource(sources: number[], value: number): boolean {
    for (let i = 0; i < sources.length; i++) {
        if (sources[i] === value) {
            return true;
        }
    }
    return false;
}

/** `arrived` is a `{ "<source>": true }` map persisted in the profile. */
export function AllSourcesArrived(sources: number[], arrived: any): boolean {
    if (sources.length === 0) {
        return false;
    }
    for (let i = 0; i < sources.length; i++) {
        if (arrived["" + sources[i]] !== true) {
            return false;
        }
    }
    return true;
}

export function ArrivedList(sources: number[], arrived: any): number[] {
    const out: number[] = [];
    for (let i = 0; i < sources.length; i++) {
        if (arrived["" + sources[i]] === true) {
            out.push(sources[i]);
        }
    }
    return out;
}

/** 阵型部署单元（BattleOrchDeploy 的 gx/gy 来源）。 */
export interface DeployCell {
    source: number;
    gx: number;
    gy: number;
}

/** 9×9 玩家阵型 → 3 个 source 的 gx/gy（与 P0.5 的 1+col*3 / 1+row*3 一致）。 */
export function LineupDeploy(role: number, lineup: LineupUnit[]): DeployCell[] {
    const sources = PlayerArmySources(role);
    const out: DeployCell[] = [];
    if (sources.length === 0) {
        return out;
    }
    for (let i = 0; i < lineup.length; i++) {
        const u = lineup[i];
        out.push({
            source: SourceAt(sources, u.unitId - 1),
            gx: 1 + u.col * 3,
            gy: 1 + u.row * 3,
        });
    }
    return out;
}

/** `source|gx|gy|source|gx|gy...`（BattleOrchDeploy 载荷）。 */
export function DeployPayload(cells: DeployCell[]): string {
    let out = "";
    for (let i = 0; i < cells.length; i++) {
        const part = cells[i].source + "|" + cells[i].gx + "|" + cells[i].gy;
        out = i === 0 ? part : out + "|" + part;
    }
    return out;
}

/** `source|source|...`（BattleOrchStart 载荷）。 */
export function SourcePayload(sources: number[]): string {
    let out = "";
    for (let i = 0; i < sources.length; i++) {
        out = i === 0 ? "" + sources[i] : out + "|" + sources[i];
    }
    return out;
}

function BuildSpawnPlan(
    sources: number[],
    camp: number,
    firstUnitID: number,
    anchor: Point,
    formation: number[][],
): SpawnUnit[] {
    const out: SpawnUnit[] = [];
    for (let i = 0; i < sources.length; i++) {
        out.push({
            source: sources[i],
            camp: camp,
            unitId: firstUnitID + i,
            x: anchor.x,
            y: anchor.y + i * 40,
            gx: formation[i][0],
            gy: formation[i][1],
            hp: 100,
        });
    }
    return out;
}

function contains(list: number[], value: number): boolean {
    for (let i = 0; i < list.length; i++) {
        if (list[i] === value) {
            return true;
        }
    }
    return false;
}

function isInt(v: number): boolean {
    return typeof v === "number" && v === Math.floor(v);
}
