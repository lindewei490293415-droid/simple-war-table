// D1 参数外置（docs/09 P22 / #046 / #068）：content/params.json 的纯逻辑校验与默认值。
//
// 零运行时依赖、不 import 其他 core 文件：Node 单测可直接加载，campaign_srv 用
// framework 的 JsonCodec 解码文件后调用 NormalizeParams 校验；web 同源读 /api/params。
// 约束：
//   - 默认值必须与 content/params.json 逐字段一致（params_core.test.mjs 守护）；
//   - 校验严格：缺字段、类型错、越界、未知 key 都返回 errors（热重载/启动时失败即保留旧值）；
//   - 各字段用描述性命名（#068），避免魔法数字散落在 TS/JS。
//   - 只对类型化数组做下标/长度访问；raw JSON（any/any[]）用 arrLen/arrAt 兼容
//     TSLua 的 1 基下标（与 battle_core 的 ParseLineup 同口径）。

export interface PointParams {
    x: number;
    y: number;
}

export interface WorldParams {
    size: number;
    army_home: PointParams;
    contact_radius: number;
    march_formation_spacing: number;
    stage_anchors: PointParams[];
}

export interface RewardEntry {
    gold: number;
    exp: number;
}

export interface RewardParams {
    win: RewardEntry;
    lose: RewardEntry;
    draw: RewardEntry;
}

export interface LineupCellParams {
    unit_id: number;
    row: number;
    col: number;
}

export interface FormationParams {
    id: string;
    lineup: string;
}

export interface BattleParams {
    player_anchors: number[][];
    enemy_anchors: number[][];
    player_formation: number[][];
    garrison_formation: number[][];
    enemy_lineup: LineupCellParams[];
    formations: FormationParams[];
    default_formation: string;
    lineup_initial_placement: LineupCellParams[];
}

export interface LimitParams {
    battle_result_wait_sec: number;
    battle_retry_ms: number;
    battle_deadline_ms: number;
    pending_ttl_ms: number;
    events_poll_ms: number;
    army_poll_ms: number;
    pending_tick_ms: number;
    ws_reconnect_ms: number;
}

export interface GameParams {
    schema_version: number;
    world: WorldParams;
    rewards: RewardParams;
    battle: BattleParams;
    limits: LimitParams;
}

export interface NormalizeResult {
    params: GameParams;
    errors: string[];
}

/** 当前线上默认参数（与 content/params.json 一致）。 */
export const DEFAULT_PARAMS: GameParams = {
    schema_version: 1,
    world: {
        size: 4000,
        army_home: { x: 2000, y: 2000 },
        contact_radius: 100,
        march_formation_spacing: 40,
        stage_anchors: [
            { x: 2600, y: 2000 },
            { x: 3100, y: 1200 },
            { x: 3000, y: 3000 },
        ],
    },
    rewards: {
        win: { gold: 100, exp: 30 },
        lose: { gold: 30, exp: 10 },
        draw: { gold: 50, exp: 15 },
    },
    battle: {
        player_anchors: [[1200, 1800], [1200, 2000], [1300, 2200]],
        enemy_anchors: [[2800, 1800], [2800, 2000], [2700, 2200]],
        player_formation: [[8, 12], [8, 18], [9, 22]],
        garrison_formation: [[19, 7], [19, 13], [19, 19]],
        enemy_lineup: [
            { unit_id: 4, row: 2, col: 6 },
            { unit_id: 5, row: 4, col: 6 },
            { unit_id: 6, row: 6, col: 6 },
        ],
        formations: [
            { id: "defense", lineup: "1,0,2;2,4,2;3,8,2" },
            { id: "balanced", lineup: "1,4,1;2,2,2;3,6,2" },
            { id: "aggressive", lineup: "1,4,3;2,2,3;3,6,3" },
        ],
        default_formation: "defense",
        lineup_initial_placement: [
            { unit_id: 1, row: 4, col: 1 },
            { unit_id: 2, row: 2, col: 2 },
            { unit_id: 3, row: 6, col: 2 },
        ],
    },
    limits: {
        battle_result_wait_sec: 60,
        battle_retry_ms: 4000,
        battle_deadline_ms: 120000,
        pending_ttl_ms: 900000,
        events_poll_ms: 1400,
        army_poll_ms: 5200,
        pending_tick_ms: 1000,
        ws_reconnect_ms: 5000,
    },
};

// ---------- raw JSON 访问辅助（Node: 0 基 / Lua: 1 基） ----------

function arrLen(arr: any[]): number {
    return arr.length;
}

function arrAt(arr: any[], i: number): any {
    return arr[i];
}

function isObj(v: any): boolean {
    if (v === undefined || v === null) {
        return false;
    }
    // 不要先把 typeof 存到变量：tslua 会生成 __TS__.TypeOf（运行时缺 typeof）；
    // 内联比较会编译成 Lua type(...)。
    if (typeof v === "string" || typeof v === "number" || typeof v === "boolean" || typeof v === "function") {
        return false;
    }
    return true;
}

function isInt(v: any): boolean {
    return typeof v === "number" && v === Math.floor(v) && v > -1000000000 && v < 1000000000;
}

function isArrayLike(v: any): boolean {
    if (!isObj(v)) {
        return false;
    }
    return typeof arrLen(v as any) === "number";
}

function checkKeys(obj: any, allowed: string[], path: string, errors: string[]): void {
    for (const key in obj) {
        let known = false;
        for (let i = 0; i < allowed.length; i++) {
            if (allowed[i] === key) {
                known = true;
            }
        }
        if (!known) {
            errors.push(path + "." + key + ": unknown key");
        }
    }
}

function reqObj(parent: any, key: string, fallback: any, path: string, errors: string[]): any {
    const v = parent[key];
    if (v === undefined) {
        errors.push(path + " is required");
        return fallback;
    }
    if (!isObj(v)) {
        errors.push(path + " must be an object");
        return fallback;
    }
    return v;
}

function reqInt(
    parent: any,
    key: string,
    fallback: number,
    min: number,
    max: number,
    path: string,
    errors: string[],
): number {
    const v = parent[key];
    if (v === undefined) {
        errors.push(path + " is required");
        return fallback;
    }
    if (!isInt(v)) {
        errors.push(path + " must be an integer");
        return fallback;
    }
    if (v < min || v > max) {
        errors.push(path + " must be between " + min + " and " + max);
        return fallback;
    }
    return v;
}

function reqStr(parent: any, key: string, fallback: string, path: string, errors: string[]): string {
    const v = parent[key];
    if (v === undefined) {
        errors.push(path + " is required");
        return fallback;
    }
    if (typeof v !== "string" || v === "") {
        errors.push(path + " must be a non-empty string");
        return fallback;
    }
    return v;
}

function parsePairList(
    v: any,
    fallback: number[][],
    path: string,
    errors: string[],
    min: number,
    max: number,
): number[][] {
    if (!isArrayLike(v)) {
        errors.push(path + " must be an array");
        return clonePairs(fallback);
    }
    const raw = v as any[];
    if (arrLen(raw) !== arrLen(fallback)) {
        errors.push(path + " must have " + arrLen(fallback) + " entries");
        return clonePairs(fallback);
    }
    const out: number[][] = [];
    for (let i = 0; i < arrLen(fallback); i++) {
        const pair = arrAt(raw, i);
        const fb = arrAt(fallback, i) as number[];
        if (!isArrayLike(pair) || arrLen(pair as any) !== 2) {
            errors.push(path + "[" + i + "] must be [x, y]");
            out.push([fb[0], fb[1]]);
            continue;
        }
        const a = arrAt(pair as any, 0);
        const b = arrAt(pair as any, 1);
        if (!isInt(a) || !isInt(b) || a < min || a > max || b < min || b > max) {
            errors.push(path + "[" + i + "] must be two integers in " + min + ".." + max);
            out.push([fb[0], fb[1]]);
            continue;
        }
        out.push([a, b]);
    }
    return out;
}

function clonePairs(src: number[][]): number[][] {
    const out: number[][] = [];
    for (let i = 0; i < arrLen(src); i++) {
        const p = arrAt(src, i) as number[];
        out.push([p[0], p[1]]);
    }
    return out;
}

function parsePoint(v: any, fallback: PointParams, path: string, errors: string[], size: number): PointParams {
    if (!isObj(v)) {
        errors.push(path + " must be an object");
        return { x: fallback.x, y: fallback.y };
    }
    checkKeys(v, ["x", "y"], path, errors);
    const x = reqInt(v, "x", fallback.x, 0, size, path + ".x", errors);
    const y = reqInt(v, "y", fallback.y, 0, size, path + ".y", errors);
    return { x: x, y: y };
}

function parseStageAnchors(v: any, fallback: PointParams[], size: number, errors: string[]): PointParams[] {
    if (!isArrayLike(v)) {
        errors.push("world.stage_anchors must be an array");
        return clonePoints(fallback);
    }
    const raw = v as any[];
    if (arrLen(raw) < 1 || arrLen(raw) > 32) {
        errors.push("world.stage_anchors must have between 1 and 32 entries");
        return clonePoints(fallback);
    }
    const out: PointParams[] = [];
    for (let i = 0; i < arrLen(raw); i++) {
        const fb = fallback[i < fallback.length ? i : 0];
        out.push(parsePoint(arrAt(raw, i), fb, "world.stage_anchors[" + i + "]", errors, size));
    }
    return out;
}

function clonePoints(src: PointParams[]): PointParams[] {
    const out: PointParams[] = [];
    for (let i = 0; i < arrLen(src); i++) {
        const p = arrAt(src, i) as PointParams;
        out.push({ x: p.x, y: p.y });
    }
    return out;
}

function parseRewardEntry(v: any, fallback: RewardEntry, path: string, errors: string[]): RewardEntry {
    if (!isObj(v)) {
        errors.push(path + " must be an object");
        return { gold: fallback.gold, exp: fallback.exp };
    }
    checkKeys(v, ["gold", "exp"], path, errors);
    return {
        gold: reqInt(v, "gold", fallback.gold, 0, 100000000, path + ".gold", errors),
        exp: reqInt(v, "exp", fallback.exp, 0, 100000000, path + ".exp", errors),
    };
}

function parseDigits(s: string): number {
    if (s === "") {
        return -1;
    }
    let n = 0;
    for (let i = 0; i < s.length; i++) {
        const c = s.charCodeAt(i);
        if (c < 48 || c > 57) {
            return -1;
        }
        n = n * 10 + (c - 48);
    }
    return n;
}

function parseLineupText(text: string): string {
    const parts = text.split(";");
    if (parts.length !== 3) {
        return "must contain 3 units";
    }
    const seenUnits: number[] = [];
    const seenCells: string[] = [];
    for (let i = 0; i < parts.length; i++) {
        const fields = parts[i].split(",");
        if (fields.length !== 3) {
            return "unit " + i + " must be unit,row,col";
        }
        const unitId = parseDigits(fields[0]);
        const row = parseDigits(fields[1]);
        const col = parseDigits(fields[2]);
        if (unitId < 1 || unitId > 3) {
            return "unit_id must be 1..3";
        }
        if (row < 0 || row > 8 || col < 0 || col > 3) {
            return "row/col out of player half";
        }
        for (let k = 0; k < seenUnits.length; k++) {
            if (seenUnits[k] === unitId) {
                return "duplicate unit_id " + unitId;
            }
        }
        const cell = row + "," + col;
        for (let k = 0; k < seenCells.length; k++) {
            if (seenCells[k] === cell) {
                return "duplicate cell " + cell;
            }
        }
        seenUnits.push(unitId);
        seenCells.push(cell);
    }
    return "";
}

function isIdString(s: string): boolean {
    if (s.length < 1 || s.length > 32) {
        return false;
    }
    for (let i = 0; i < s.length; i++) {
        const c = s.charCodeAt(i);
        const digit = c >= 48 && c <= 57;
        const upper = c >= 65 && c <= 90;
        const lower = c >= 97 && c <= 122;
        if (!digit && !upper && !lower && c !== 95 && c !== 45) {
            return false;
        }
    }
    return true;
}

function parseFormations(v: any, fallback: FormationParams[], errors: string[]): FormationParams[] {
    if (!isArrayLike(v)) {
        errors.push("battle.formations must be an array");
        return cloneFormations(fallback);
    }
    const raw = v as any[];
    if (arrLen(raw) < 1 || arrLen(raw) > 16) {
        errors.push("battle.formations must have between 1 and 16 entries");
        return cloneFormations(fallback);
    }
    const out: FormationParams[] = [];
    const ids: string[] = [];
    for (let i = 0; i < arrLen(raw); i++) {
        const entry = arrAt(raw, i);
        const path = "battle.formations[" + i + "]";
        if (!isObj(entry)) {
            errors.push(path + " must be an object");
            continue;
        }
        checkKeys(entry, ["id", "lineup"], path, errors);
        const id = reqStr(entry, "id", "formation_" + i, path + ".id", errors);
        const fb = fallback[i < fallback.length ? i : 0];
        const lineup = reqStr(entry, "lineup", fb.lineup, path + ".lineup", errors);
        if (!isIdString(id)) {
            errors.push(path + ".id must match [A-Za-z0-9_-]{1,32}");
        }
        for (let k = 0; k < ids.length; k++) {
            if (ids[k] === id) {
                errors.push(path + ".id duplicate: " + id);
            }
        }
        ids.push(id);
        const lineupErr = parseLineupText(lineup);
        if (lineupErr !== "") {
            errors.push(path + ".lineup: " + lineupErr);
        }
        out.push({ id: id, lineup: lineup });
    }
    if (out.length === 0) {
        return cloneFormations(fallback);
    }
    return out;
}

function cloneFormations(src: FormationParams[]): FormationParams[] {
    const out: FormationParams[] = [];
    for (let i = 0; i < arrLen(src); i++) {
        const f = arrAt(src, i) as FormationParams;
        out.push({ id: f.id, lineup: f.lineup });
    }
    return out;
}

function parseLineupCells(
    v: any,
    fallback: LineupCellParams[],
    path: string,
    errors: string[],
    minUnit: number,
    maxUnit: number,
    minCol: number,
    maxCol: number,
): LineupCellParams[] {
    if (!isArrayLike(v)) {
        errors.push(path + " must be an array");
        return cloneCells(fallback);
    }
    const raw = v as any[];
    if (arrLen(raw) !== 3) {
        errors.push(path + " must have 3 entries");
        return cloneCells(fallback);
    }
    const out: LineupCellParams[] = [];
    const seenUnits: number[] = [];
    const seenCells: string[] = [];
    for (let i = 0; i < 3; i++) {
        const entry = arrAt(raw, i);
        const fb = fallback[i];
        const epath = path + "[" + i + "]";
        if (!isObj(entry)) {
            errors.push(epath + " must be an object");
            out.push({ unit_id: fb.unit_id, row: fb.row, col: fb.col });
            continue;
        }
        checkKeys(entry, ["unit_id", "row", "col"], epath, errors);
        const unitId = reqInt(entry, "unit_id", fb.unit_id, minUnit, maxUnit, epath + ".unit_id", errors);
        const row = reqInt(entry, "row", fb.row, 0, 8, epath + ".row", errors);
        const col = reqInt(entry, "col", fb.col, minCol, maxCol, epath + ".col", errors);
        let dup = false;
        for (let k = 0; k < seenUnits.length; k++) {
            if (seenUnits[k] === unitId) {
                errors.push(epath + ".unit_id duplicate: " + unitId);
                dup = true;
            }
        }
        const cell = row + "," + col;
        for (let k = 0; k < seenCells.length; k++) {
            if (seenCells[k] === cell) {
                errors.push(epath + " duplicate cell: " + cell);
                dup = true;
            }
        }
        if (!dup) {
            seenUnits.push(unitId);
            seenCells.push(cell);
        }
        out.push({ unit_id: unitId, row: row, col: col });
    }
    return out;
}

function cloneCells(src: LineupCellParams[]): LineupCellParams[] {
    const out: LineupCellParams[] = [];
    for (let i = 0; i < arrLen(src); i++) {
        const c = arrAt(src, i) as LineupCellParams;
        out.push({ unit_id: c.unit_id, row: c.row, col: c.col });
    }
    return out;
}

/**
 * 校验并归一化参数对象（JSON.parse/codec.decode 之后的原始值）。
 * 永远不抛异常：非法输入返回 errors 与尽量保留的默认值；errors 为空时 params 可用。
 */
export function NormalizeParams(raw: any): NormalizeResult {
    const errors: string[] = [];
    if (!isObj(raw)) {
        errors.push("params: root must be an object");
        return { params: DEFAULT_PARAMS, errors: errors };
    }
    checkKeys(raw, ["schema_version", "world", "rewards", "battle", "limits"], "params", errors);
    const sv = raw.schema_version;
    if (sv === undefined) {
        errors.push("schema_version is required");
    } else if (sv !== 1) {
        errors.push("schema_version must be 1");
    }

    // ---- world ----
    const rawWorld = reqObj(raw, "world", DEFAULT_PARAMS.world, "world", errors);
    checkKeys(
        rawWorld,
        ["size", "army_home", "contact_radius", "march_formation_spacing", "stage_anchors"],
        "world",
        errors,
    );
    const size = reqInt(rawWorld, "size", DEFAULT_PARAMS.world.size, 100, 100000, "world.size", errors);
    const rawHome = reqObj(rawWorld, "army_home", DEFAULT_PARAMS.world.army_home, "world.army_home", errors);
    const armyHome = parsePoint(rawHome, DEFAULT_PARAMS.world.army_home, "world.army_home", errors, size);
    const contactRadius = reqInt(
        rawWorld,
        "contact_radius",
        DEFAULT_PARAMS.world.contact_radius,
        1,
        100000,
        "world.contact_radius",
        errors,
    );
    const spacing = reqInt(
        rawWorld,
        "march_formation_spacing",
        DEFAULT_PARAMS.world.march_formation_spacing,
        0,
        10000,
        "world.march_formation_spacing",
        errors,
    );
    if (rawWorld.stage_anchors === undefined) {
        errors.push("world.stage_anchors is required");
    }
    const stageAnchors = parseStageAnchors(
        rawWorld.stage_anchors !== undefined ? rawWorld.stage_anchors : DEFAULT_PARAMS.world.stage_anchors,
        DEFAULT_PARAMS.world.stage_anchors,
        size,
        errors,
    );
    const world: WorldParams = {
        size: size,
        army_home: armyHome,
        contact_radius: contactRadius,
        march_formation_spacing: spacing,
        stage_anchors: stageAnchors,
    };

    // ---- rewards ----
    const rawRewards = reqObj(raw, "rewards", DEFAULT_PARAMS.rewards, "rewards", errors);
    checkKeys(rawRewards, ["win", "lose", "draw"], "rewards", errors);
    const rawWin = reqObj(rawRewards, "win", DEFAULT_PARAMS.rewards.win, "rewards.win", errors);
    const rawLose = reqObj(rawRewards, "lose", DEFAULT_PARAMS.rewards.lose, "rewards.lose", errors);
    const rawDraw = reqObj(rawRewards, "draw", DEFAULT_PARAMS.rewards.draw, "rewards.draw", errors);
    const rewards: RewardParams = {
        win: parseRewardEntry(rawWin, DEFAULT_PARAMS.rewards.win, "rewards.win", errors),
        lose: parseRewardEntry(rawLose, DEFAULT_PARAMS.rewards.lose, "rewards.lose", errors),
        draw: parseRewardEntry(rawDraw, DEFAULT_PARAMS.rewards.draw, "rewards.draw", errors),
    };

    // ---- battle ----
    const rawBattle = reqObj(raw, "battle", DEFAULT_PARAMS.battle, "battle", errors);
    checkKeys(
        rawBattle,
        [
            "player_anchors", "enemy_anchors", "player_formation", "garrison_formation",
            "enemy_lineup", "formations", "default_formation", "lineup_initial_placement",
        ],
        "battle",
        errors,
    );
    if (rawBattle.player_anchors === undefined) {
        errors.push("battle.player_anchors is required");
    }
    const playerAnchors = parsePairList(
        rawBattle.player_anchors !== undefined ? rawBattle.player_anchors : DEFAULT_PARAMS.battle.player_anchors,
        DEFAULT_PARAMS.battle.player_anchors,
        "battle.player_anchors",
        errors,
        0,
        size,
    );
    if (rawBattle.enemy_anchors === undefined) {
        errors.push("battle.enemy_anchors is required");
    }
    const enemyAnchors = parsePairList(
        rawBattle.enemy_anchors !== undefined ? rawBattle.enemy_anchors : DEFAULT_PARAMS.battle.enemy_anchors,
        DEFAULT_PARAMS.battle.enemy_anchors,
        "battle.enemy_anchors",
        errors,
        0,
        size,
    );
    if (rawBattle.player_formation === undefined) {
        errors.push("battle.player_formation is required");
    }
    const playerFormation = parsePairList(
        rawBattle.player_formation !== undefined ? rawBattle.player_formation : DEFAULT_PARAMS.battle.player_formation,
        DEFAULT_PARAMS.battle.player_formation,
        "battle.player_formation",
        errors,
        0,
        1000,
    );
    if (rawBattle.garrison_formation === undefined) {
        errors.push("battle.garrison_formation is required");
    }
    const garrisonFormation = parsePairList(
        rawBattle.garrison_formation !== undefined
            ? rawBattle.garrison_formation
            : DEFAULT_PARAMS.battle.garrison_formation,
        DEFAULT_PARAMS.battle.garrison_formation,
        "battle.garrison_formation",
        errors,
        0,
        1000,
    );
    if (rawBattle.enemy_lineup === undefined) {
        errors.push("battle.enemy_lineup is required");
    }
    const enemyLineup = parseLineupCells(
        rawBattle.enemy_lineup !== undefined ? rawBattle.enemy_lineup : DEFAULT_PARAMS.battle.enemy_lineup,
        DEFAULT_PARAMS.battle.enemy_lineup,
        "battle.enemy_lineup",
        errors,
        4,
        6,
        4,
        8,
    );
    if (rawBattle.formations === undefined) {
        errors.push("battle.formations is required");
    }
    const formations = parseFormations(
        rawBattle.formations !== undefined ? rawBattle.formations : DEFAULT_PARAMS.battle.formations,
        DEFAULT_PARAMS.battle.formations,
        errors,
    );
    const defaultFormation = reqStr(
        rawBattle,
        "default_formation",
        DEFAULT_PARAMS.battle.default_formation,
        "battle.default_formation",
        errors,
    );
    let formationFound = false;
    for (let i = 0; i < formations.length; i++) {
        if (formations[i].id === defaultFormation) {
            formationFound = true;
        }
    }
    if (!formationFound) {
        errors.push("battle.default_formation must match a formation id");
    }
    if (rawBattle.lineup_initial_placement === undefined) {
        errors.push("battle.lineup_initial_placement is required");
    }
    const initialPlacement = parseLineupCells(
        rawBattle.lineup_initial_placement !== undefined
            ? rawBattle.lineup_initial_placement
            : DEFAULT_PARAMS.battle.lineup_initial_placement,
        DEFAULT_PARAMS.battle.lineup_initial_placement,
        "battle.lineup_initial_placement",
        errors,
        1,
        3,
        0,
        3,
    );
    const battle: BattleParams = {
        player_anchors: playerAnchors,
        enemy_anchors: enemyAnchors,
        player_formation: playerFormation,
        garrison_formation: garrisonFormation,
        enemy_lineup: enemyLineup,
        formations: formations,
        default_formation: defaultFormation,
        lineup_initial_placement: initialPlacement,
    };

    // ---- limits ----
    const rawLimits = reqObj(raw, "limits", DEFAULT_PARAMS.limits, "limits", errors);
    checkKeys(
        rawLimits,
        [
            "battle_result_wait_sec", "battle_retry_ms", "battle_deadline_ms", "pending_ttl_ms",
            "events_poll_ms", "army_poll_ms", "pending_tick_ms", "ws_reconnect_ms",
        ],
        "limits",
        errors,
    );
    const limits: LimitParams = {
        battle_result_wait_sec: reqInt(
            rawLimits, "battle_result_wait_sec", DEFAULT_PARAMS.limits.battle_result_wait_sec,
            1, 600, "limits.battle_result_wait_sec", errors,
        ),
        battle_retry_ms: reqInt(
            rawLimits, "battle_retry_ms", DEFAULT_PARAMS.limits.battle_retry_ms,
            100, 60000, "limits.battle_retry_ms", errors,
        ),
        battle_deadline_ms: reqInt(
            rawLimits, "battle_deadline_ms", DEFAULT_PARAMS.limits.battle_deadline_ms,
            1000, 3600000, "limits.battle_deadline_ms", errors,
        ),
        pending_ttl_ms: reqInt(
            rawLimits, "pending_ttl_ms", DEFAULT_PARAMS.limits.pending_ttl_ms,
            1000, 86400000, "limits.pending_ttl_ms", errors,
        ),
        events_poll_ms: reqInt(
            rawLimits, "events_poll_ms", DEFAULT_PARAMS.limits.events_poll_ms,
            100, 60000, "limits.events_poll_ms", errors,
        ),
        army_poll_ms: reqInt(
            rawLimits, "army_poll_ms", DEFAULT_PARAMS.limits.army_poll_ms,
            100, 600000, "limits.army_poll_ms", errors,
        ),
        pending_tick_ms: reqInt(
            rawLimits, "pending_tick_ms", DEFAULT_PARAMS.limits.pending_tick_ms,
            100, 60000, "limits.pending_tick_ms", errors,
        ),
        ws_reconnect_ms: reqInt(
            rawLimits, "ws_reconnect_ms", DEFAULT_PARAMS.limits.ws_reconnect_ms,
            100, 600000, "limits.ws_reconnect_ms", errors,
        ),
    };
    if (limits.battle_deadline_ms < limits.battle_retry_ms) {
        errors.push("limits.battle_deadline_ms must be >= limits.battle_retry_ms");
    }
    if (limits.battle_deadline_ms < limits.battle_result_wait_sec * 1000) {
        errors.push("limits.battle_deadline_ms must cover limits.battle_result_wait_sec");
    }

    const params: GameParams = {
        schema_version: 1,
        world: world,
        rewards: rewards,
        battle: battle,
        limits: limits,
    };
    return { params: params, errors: errors };
}
