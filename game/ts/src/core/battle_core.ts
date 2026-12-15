// Pure 6v6 campaign plan and battle report summary.
// No skynet/DB imports: Node unit tests can run this file directly.
import type { GameParams } from "./params_core";
export interface SpawnUnit {
    source: number;
    camp: number;
    unitId: number;
    x: number;
    y: number;
    gx: number;
    gy: number;
    hp: number;
}

export interface ReportUnit {
    source_index: number;
    camp: number;
    hp: number;
    max_hp: number;
    alive: boolean;
}

export type BattleGrade = "S" | "A" | "B" | "C";

export interface ReportSummary {
    battleId: number;
    status: number;
    winnerCamp: number;
    frames: number;
    units: number;
    alive: number;
    camps: number[];
    sources: number[];
    finalHash: string;
    ok: boolean;
    /** 与 camps 同序的存活数；用于评级/战报亮点（旧调用方可缺省）。 */
    aliveByCamp?: number[];
    /** 战报评级（S/A/B/C），由 SummarizeReport 计算；旧调用方可缺省。 */
    grade?: BattleGrade;
}

/** Fixed 3+3 roster for P0.4 (sources are above the NPC demo range). */
export function BuildSixV6Plan(): SpawnUnit[] {
    return [
        { source: 8801, camp: 0, unitId: 1, x: 1200, y: 1800, gx: 8, gy: 12, hp: 100 },
        { source: 8802, camp: 0, unitId: 2, x: 1200, y: 2000, gx: 8, gy: 18, hp: 100 },
        { source: 8803, camp: 0, unitId: 3, x: 1300, y: 2200, gx: 9, gy: 22, hp: 100 },
        { source: 8804, camp: 1, unitId: 4, x: 2800, y: 1800, gx: 24, gy: 12, hp: 100 },
        { source: 8805, camp: 1, unitId: 5, x: 2800, y: 2000, gx: 24, gy: 18, hp: 100 },
        { source: 8806, camp: 1, unitId: 6, x: 2700, y: 2200, gx: 23, gy: 22, hp: 100 },
    ];
}

export function SpawnPayload(u: SpawnUnit): string {
    return "" + u.source + "|" + u.camp + "|" + u.unitId + "|" + u.x + "|" + u.y
        + "|" + u.gx + "|" + u.gy + "|" + u.hp;
}

export function StartPayload(units: SpawnUnit[]): string {
    let out = "";
    for (let i = 0; i < units.length; i++) {
        out = i === 0 ? "" + units[i].source : out + "|" + units[i].source;
    }
    return out;
}

// ---------------- P0.5 布阵 / 结算 ----------------

/** 我方 3 个单位；col 0 = 我方后排，col 8 = 敌方后排。 */
export const LINEUP_UNITS = 3;
export const LINEUP_COLS = 9;
export const LINEUP_ROWS = 9;
export const PLAYER_MAX_COL = 3;

export interface LineupUnit {
    unitId: number;
    row: number;
    col: number;
}

export interface BattleReward {
    win: boolean;
    gold: number;
    exp: number;
}

/** 敌方阵型由参数提供（content/params.json 的 battle.enemy_lineup）。 */
export function BuildEnemyLineup(params: GameParams): LineupUnit[] {
    const out: LineupUnit[] = [];
    const src = params.battle.enemy_lineup;
    for (let i = 0; i < src.length; i++) {
        out.push({ unitId: src[i].unit_id, row: src[i].row, col: src[i].col });
    }
    return out;
}

function isInt(v: number): boolean {
    return typeof v === "number" && v === Math.floor(v);
}

/** 阵型校验：空串 = 合法；否则返回错误码（服务端直接回 ERR|lineup_<code>）。 */
export function ValidateLineup(units: LineupUnit[]): string {
    if (units.length !== LINEUP_UNITS) {
        return "bad_count";
    }
    for (let i = 0; i < units.length; i++) {
        const u = units[i];
        if (!isInt(u.unitId) || u.unitId < 1 || u.unitId > LINEUP_UNITS) {
            return "bad_unit";
        }
        if (!isInt(u.row) || !isInt(u.col)
            || u.row < 0 || u.row >= LINEUP_ROWS || u.col < 0 || u.col >= LINEUP_COLS) {
            return "bad_cell";
        }
        if (u.col > PLAYER_MAX_COL) {
            return "enemy_half";
        }
        for (let k = 0; k < i; k++) {
            if (units[k].unitId === u.unitId) {
                return "dup_unit";
            }
            if (units[k].row === u.row && units[k].col === u.col) {
                return "dup_cell";
            }
        }
    }
    return "";
}

/** 数字解析：只接受纯十进制数字串（Lua/Node 双环境同语义，拒绝负数/空串）。 */
export function ParseIntStrict(s: string): number {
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

/** 请求 id 只允许安全字符，长度 1~64（Mongo 键 + 日志友好）。 */
export function ValidateRequestId(s: string): boolean {
    if (s.length < 1 || s.length > 64) {
        return false;
    }
    for (let i = 0; i < s.length; i++) {
        const c = s.charCodeAt(i);
        const digit = c >= 48 && c <= 57;
        const upper = c >= 65 && c <= 90;
        const lower = c >= 97 && c <= 122;
        if (!digit && !upper && !lower && c !== 95 && c !== 45 && c !== 46) {
            return false;
        }
    }
    return true;
}

/** 解析 `1,4,1;2,2,2;3,6,2`；格式错返回 undefined。 */
export function ParseLineup(s: string): LineupUnit[] | undefined {
    const parts = s.split(";");
    const out: LineupUnit[] = [];
    for (let i = 0; i < parts.length; i++) {
        const fields = parts[i].split(",");
        if (fields.length !== 3) {
            return undefined;
        }
        const unitId = ParseIntStrict(fields[0]);
        const row = ParseIntStrict(fields[1]);
        const col = ParseIntStrict(fields[2]);
        if (unitId < 0 || row < 0 || col < 0) {
            return undefined;
        }
        out.push({ unitId: unitId, row: row, col: col });
    }
    return out;
}

/** 规范化为按 unitId 升序的文本（幂等键/日志用）。 */
export function FormatLineup(units: LineupUnit[]): string {
    const copy: LineupUnit[] = [];
    for (let i = 0; i < units.length; i++) {
        copy.push({ unitId: units[i].unitId, row: units[i].row, col: units[i].col });
    }
    for (let i = 1; i < copy.length; i++) {
        const v = copy[i];
        let j = i - 1;
        while (j >= 0 && copy[j].unitId > v.unitId) {
            copy[j + 1] = copy[j];
            j--;
        }
        copy[j + 1] = v;
    }
    let out = "";
    for (let i = 0; i < copy.length; i++) {
        out = i === 0
            ? copy[i].unitId + "," + copy[i].row + "," + copy[i].col
            : out + ";" + copy[i].unitId + "," + copy[i].row + "," + copy[i].col;
    }
    return out;
}

/**
 * 9×9 阵型 → 6 单位开战计划。
 * 世界坐标用参数里的锚点（军队位置），阵型只映射到 battle_orch 的 gx/gy。
 */
export function BuildPlanFromLineup(lineup: LineupUnit[], params: GameParams): SpawnUnit[] {
    const out: SpawnUnit[] = [];
    for (let i = 0; i < lineup.length; i++) {
        const u = lineup[i];
        const a = params.battle.player_anchors[u.unitId - 1];
        out.push({
            source: 8800 + u.unitId,
            camp: 0,
            unitId: u.unitId,
            x: a[0],
            y: a[1],
            gx: 1 + u.col * 3,
            gy: 1 + u.row * 3,
            hp: 100,
        });
    }
    const enemy = BuildEnemyLineup(params);
    for (let i = 0; i < enemy.length; i++) {
        const u = enemy[i];
        const a = params.battle.enemy_anchors[u.unitId - 4];
        out.push({
            source: 8800 + u.unitId,
            camp: 1,
            unitId: u.unitId,
            x: a[0],
            y: a[1],
            gx: 1 + u.col * 3,
            gy: 1 + u.row * 3,
            hp: 100,
        });
    }
    for (let i = 1; i < out.length; i++) {
        const v = out[i];
        let j = i - 1;
        while (j >= 0 && out[j].source > v.source) {
            out[j + 1] = out[j];
            j--;
        }
        out[j + 1] = v;
    }
    return out;
}

/** 战报评级（只读 summary；奖励不变，评级先用于结果展示与鼓励文案）。 */
export function GradeFor(report: ReportSummary): BattleGrade {
    const camps: number[] = report.camps !== undefined ? report.camps : [];
    const aliveByCamp: number[] = report.aliveByCamp !== undefined ? report.aliveByCamp : [];
    const ownIdx = camps.indexOf(0);
    const enemyIdx = camps.indexOf(1);
    const own = ownIdx >= 0 && ownIdx < aliveByCamp.length ? aliveByCamp[ownIdx] : 0;
    const enemy = enemyIdx >= 0 && enemyIdx < aliveByCamp.length ? aliveByCamp[enemyIdx] : 0;
    if (report.winnerCamp === 0) {
        if (own >= 3 && enemy === 0) {
            return "S";
        }
        if (own >= 2) {
            return "A";
        }
        return "B";
    }
    if (report.winnerCamp === 1) {
        return "C";
    }
    return "B";
}

/** 结算奖励：由 params.rewards 的 win/lose/draw 表决定（D1 外置）。 */
export function RewardFor(report: ReportSummary, params: GameParams): BattleReward {
    if (report.winnerCamp === 0) {
        return { win: true, gold: params.rewards.win.gold, exp: params.rewards.win.exp };
    }
    if (report.winnerCamp === 1) {
        return { win: false, gold: params.rewards.lose.gold, exp: params.rewards.lose.exp };
    }
    return { win: false, gold: params.rewards.draw.gold, exp: params.rewards.draw.exp };
}

function num(v: any): number {
    return typeof v === "number" ? v : 0;
}

/** Summarize battle_reports; ok=true only for the expected 6-unit / 2-camp roster. */
export function SummarizeReport(doc: any): ReportSummary {
    const units: any[] = doc !== undefined && doc.units !== undefined ? doc.units as any[] : [];
    const camps: number[] = [];
    const sources: number[] = [];
    let alive = 0;
    for (let i = 0; i < units.length; i++) {
        const u = units[i];
        const camp = num(u.camp);
        let seen = false;
        for (let k = 0; k < camps.length; k++) {
            if (camps[k] === camp) {
                seen = true;
            }
        }
        if (!seen) {
            camps.push(camp);
        }
        const source = num(u.source_index);
        if (source > 0) {
            sources.push(source);
        }
        if (u.alive === true) {
            alive++;
        }
    }
    // Deterministic order for assertions/UI.
    for (let i = 1; i < camps.length; i++) {
        const v = camps[i];
        let j = i - 1;
        while (j >= 0 && camps[j] > v) {
            camps[j + 1] = camps[j];
            j--;
        }
        camps[j + 1] = v;
    }
    for (let i = 1; i < sources.length; i++) {
        const v = sources[i];
        let j = i - 1;
        while (j >= 0 && sources[j] > v) {
            sources[j + 1] = sources[j];
            j--;
        }
        sources[j + 1] = v;
    }
    const aliveByCamp: number[] = [];
    for (let i = 0; i < camps.length; i++) {
        let n = 0;
        for (let k = 0; k < units.length; k++) {
            if (num(units[k].camp) === camps[i] && units[k].alive === true) {
                n++;
            }
        }
        aliveByCamp.push(n);
    }
    const summary: ReportSummary = {
        battleId: num(doc !== undefined ? doc.battle_id : 0),
        status: num(doc !== undefined ? doc.status : 0),
        winnerCamp: num(doc !== undefined ? doc.winner_camp : 0),
        frames: num(doc !== undefined ? doc.frames : 0),
        units: units.length,
        alive: alive,
        camps: camps,
        sources: sources,
        finalHash: doc !== undefined && doc.final_hash !== undefined ? "" + doc.final_hash : "",
        ok: units.length === 6 && camps.length === 2 && sources.length === 6,
        aliveByCamp: aliveByCamp,
    };
    summary.grade = GradeFor(summary);
    return summary;
}
