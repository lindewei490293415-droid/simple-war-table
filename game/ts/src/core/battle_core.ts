// Pure 6v6 campaign plan and battle report summary.
// No skynet/DB imports: Node unit tests can run this file directly.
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
    return {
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
    };
}
