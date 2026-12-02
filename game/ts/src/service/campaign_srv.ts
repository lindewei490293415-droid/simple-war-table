// campaign_srv: product campaign service (P0.5 lineup + settlement).
//
// P0.4: seed 3+3 world units through battle_orch, start one 6-unit battle, read
// the authoritative battle_reports document.
// P0.5: player submits a 9x9 lineup; the service spawns the formation, waits for
// the report, and settles rewards into campaign_profiles (idempotent by battle).
import { skynet } from "framework/skynet/skynet";
import { Logger } from "framework/core/logger";
import { EnvNumOf, WallMs } from "framework/core/svc_util";
import { LoadDbConfig, MongoConfigured } from "framework/db/db_config";
import { GetWorldDBName } from "framework/db/db_names";
import { NewMongoSession } from "framework/db/db_session";
import type { MongoSession } from "framework/db/db_types";
import { NewJsonCodec } from "framework/storage/json_codec";
import type { JsonCodec } from "framework/storage/json_codec";
import { ReadFileAll } from "framework/storage/file_io";
import { EncodeBase64 } from "framework/db/bson_extjson";
import { Sngo } from "framework/sngo/sngo_client";
import { EnsureEtcdRegistry, ResolveService } from "framework/etcd/registry";
import { CallResolvedAddr, CloseAllCallerPools } from "framework/etcd/entity_caller";
import { RegDebugCmd } from "framework/debug/debug_cmd";
import { ServiceApp } from "service/framework/service_app";
import {
    BuildPlanFromLineup,
    BuildSixV6Plan,
    ParseLineup,
    RewardFor,
    SpawnPayload,
    StartPayload,
    SummarizeReport,
    ValidateLineup,
    ValidateRequestId,
} from "game/core/battle_core";
import type { ReportSummary } from "game/core/battle_core";

const log = Logger("CAMPAIGN");
const COLL_REPORTS = "battle_reports";
const COLL_PROFILES = "campaign_profiles";
/** 6 KB per chunk: base64 line stays ~8 KB, safe for the debug console. */
const REPLAY_CHUNK = 6144;

class CampaignApp extends ServiceApp {
    readonly name = "CAMPAIGN";

    private connID = 0;
    private codec: JsonCodec | undefined;
    private mongo: MongoSession | undefined;
    private worldDB = "";
    private worldID = 2105;
    private replayDir = "/app/simple-server/log/replay";
    /** How long CAMPAIGN_FIGHT blocks for battle_reports (slow battles can exceed 20s). */
    private resultWait = 60;
    private lastBattleID = 0;

    OnInit(): void {
        const db = LoadDbConfig();
        this.worldID = EnvNumOf("campaign_world_id", 2105);
        this.worldDB = GetWorldDBName(db.serverId, db.worldSuffix);
        if (MongoConfigured()) {
            this.connID = Sngo.Connect(db.mongoAddr);
        }
        this.codec = NewJsonCodec();
        if (this.connID > 0 && this.codec !== undefined) {
            this.mongo = NewMongoSession(this.connID, this.codec);
        }
        const dir = skynet.getenv("campaign_replay_dir");
        if (dir !== undefined && dir !== "") {
            this.replayDir = dir;
        }
        this.resultWait = EnvNumOf("campaign_result_wait", 60);
        log.i("init world=" + this.worldID + " db=" + this.worldDB
            + " mongo=" + (this.connID > 0 ? 1 : 0) + " replay=" + this.replayDir
            + " wait=" + this.resultWait + "s");
    }

    OnStart(): void {
        const reg = EnsureEtcdRegistry();
        log.i("etcd registry=" + (reg ? "ok" : "not-ready"));

        RegDebugCmd("CAMPAIGN_6V6", (arg: string): void => {
            skynet.retpack(this.OnSixV6(arg !== undefined ? arg : ""));
        });
        RegDebugCmd("CAMPAIGN_FIGHT", (arg: string): void => {
            skynet.retpack(this.OnFight(arg !== undefined ? arg : ""));
        });
        RegDebugCmd("CAMPAIGN_CLAIM", (arg: string): void => {
            skynet.retpack(this.OnClaim(arg !== undefined ? arg : ""));
        });
        RegDebugCmd("CAMPAIGN_PROFILE", (arg: string): void => {
            skynet.retpack(this.OnProfile(arg !== undefined ? arg : ""));
        });
        RegDebugCmd("CAMPAIGN_RESET", (arg: string): void => {
            skynet.retpack(this.OnResetProfile(arg !== undefined ? arg : ""));
        });
        RegDebugCmd("CAMPAIGN_REPLAY", (arg: string): void => {
            skynet.retpack(this.OnReplay(arg !== undefined ? arg : ""));
        });
        RegDebugCmd("CAMPAIGN_REPORT", (arg: string): void => {
            skynet.retpack(this.OnReport(arg !== undefined ? arg : ""));
        });
        RegDebugCmd("CAMPAIGN_WAIT", (arg: string): void => {
            skynet.retpack(this.OnWait(arg !== undefined ? arg : ""));
        });
        RegDebugCmd("CAMPAIGN_STATUS", (_arg: string): void => {
            skynet.retpack(this.OnStatus());
        });
        log.i("CAMPAIGN_READY");
    }

    override OnShutdown(): void {
        if (this.connID > 0) {
            Sngo.Close(this.connID);
            this.connID = 0;
        }
        CloseAllCallerPools();
        log.i("shutdown");
    }

    /** CAMPAIGN_6V6: spawn the fixed 3+3 roster and start one battle. */
    private OnSixV6(_arg: string): string {
        if (this.mongo === undefined) {
            return "ERR|mongo_unavailable";
        }
        const plan = BuildSixV6Plan();
        for (let i = 0; i < plan.length; i++) {
            const res = this.CallBattleOrch("BattleOrchSpawn", SpawnPayload(plan[i]));
            if (res.indexOf("OK|") !== 0) {
                return "ERR|spawn_" + plan[i].source + ":" + res;
            }
        }
        const started = this.CallBattleOrch("BattleOrchStart", StartPayload(plan));
        if (started.indexOf("OK|") !== 0) {
            return "ERR|start:" + started;
        }
        const parts = started.split("|");
        const bid = parts.length > 1 ? ToInt(parts[1]) : 0;
        if (bid <= 0) {
            return "ERR|bad_battle_id:" + started;
        }
        this.lastBattleID = bid;
        log.i("6v6 started battle=" + bid + " res=" + started + " units=" + plan.length);
        return started + "|units=" + plan.length;
    }

    /**
     * CAMPAIGN_FIGHT <role>|<request_id>|<unit,row,col;...>
     *
     * 布阵 → 播种 6 单位 → 开战 → 等战报 → 返回奖励预览（不落账）。
     * 同一 request_id 重放返回原 battle（不再开新场）。
     */
    private OnFight(arg: string): string {
        const parts = arg.split("|");
        if (parts.length < 3) {
            return "ERR|usage_role|request_id|unit,row,col;...";
        }
        const role = ToInt(parts[0]);
        const requestID = parts[1];
        if (role <= 0) {
            return "ERR|bad_role";
        }
        if (!ValidateRequestId(requestID)) {
            return "ERR|bad_request_id";
        }
        const lineup = ParseLineup(parts[2]);
        if (lineup === undefined) {
            return "ERR|bad_lineup";
        }
        const lineupError = ValidateLineup(lineup);
        if (lineupError !== "") {
            return "ERR|lineup_" + lineupError;
        }
        if (this.mongo === undefined) {
            return "ERR|mongo_unavailable";
        }
        const profile = this.LoadProfile(role);
        const known = profile.requests[requestID];
        if (known !== undefined) {
            const bid = typeof known === "number" ? known : 0;
            const doc = bid > 0 ? this.FindReport(bid) : undefined;
            if (doc !== undefined) {
                return this.FightJson(profile, bid, SummarizeReport(doc), true);
            }
            return "ERR|duplicate_request_pending:" + bid;
        }

        const plan = BuildPlanFromLineup(lineup);
        for (let i = 0; i < plan.length; i++) {
            const res = this.CallBattleOrch("BattleOrchSpawn", SpawnPayload(plan[i]));
            if (res.indexOf("OK|") !== 0) {
                return "ERR|spawn_" + plan[i].source + ":" + res;
            }
        }
        const started = this.CallBattleOrch("BattleOrchStart", StartPayload(plan));
        if (started.indexOf("OK|") !== 0) {
            return "ERR|start:" + started;
        }
        const startedParts = started.split("|");
        const bid = startedParts.length > 1 ? ToInt(startedParts[1]) : 0;
        if (bid <= 0) {
            return "ERR|bad_battle_id:" + started;
        }
        this.lastBattleID = bid;
        profile.requests[requestID] = bid;
        profile.last_battle_id = bid;
        if (!this.SaveProfile(profile)) {
            return "ERR|profile_save_failed";
        }
        log.i("fight started battle=" + bid + " role=" + role + " req=" + requestID
            + " lineup=" + parts[2] + " units=" + plan.length);

        const doc = this.WaitReport(bid, this.resultWait);
        if (doc === undefined) {
            return "ERR|report_timeout:" + bid;
        }
        return this.FightJson(profile, bid, SummarizeReport(doc), false);
    }

    /** CAMPAIGN_CLAIM <role>|<battle_id>: 结算入账（同一 battle 只发一次）。 */
    private OnClaim(arg: string): string {
        const parts = arg.split("|");
        if (parts.length < 2) {
            return "ERR|usage_role|battle_id";
        }
        const role = ToInt(parts[0]);
        const bid = ToInt(parts[1]);
        if (role <= 0 || bid <= 0) {
            return "ERR|bad_args";
        }
        if (this.mongo === undefined) {
            return "ERR|mongo_unavailable";
        }
        const profile = this.LoadProfile(role);
        const key = "" + bid;
        const already = profile.claims[key];
        if (already !== undefined) {
            return EncodeJsonSafe({
                ok: true,
                replayed: true,
                battleId: bid,
                reward: already,
                profile: PublicProfile(profile),
            });
        }
        const doc = this.FindReport(bid);
        if (doc === undefined) {
            return "ERR|report_not_found:" + bid;
        }
        const summary = SummarizeReport(doc);
        const reward = RewardFor(summary);
        profile.gold = NumOf(profile.gold, 0) + reward.gold;
        profile.exp = NumOf(profile.exp, 0) + reward.exp;
        profile.battles = NumOf(profile.battles, 0) + 1;
        profile.wins = NumOf(profile.wins, 0) + (reward.win ? 1 : 0);
        profile.last_battle_id = bid;
        profile.claims[key] = {
            battleId: bid,
            gold: reward.gold,
            exp: reward.exp,
            win: reward.win,
            frames: summary.frames,
            units: summary.units,
        };
        if (!this.SaveProfile(profile)) {
            return "ERR|profile_save_failed";
        }
        log.i("claim battle=" + bid + " role=" + role + " gold=" + reward.gold
            + " exp=" + reward.exp + " win=" + (reward.win ? 1 : 0));
        return EncodeJsonSafe({
            ok: true,
            replayed: false,
            battleId: bid,
            reward: reward,
            profile: PublicProfile(profile),
        });
    }

    /** CAMPAIGN_PROFILE <role>: 当前档案（金币/经验/战绩）。 */
    private OnProfile(arg: string): string {
        const role = ToInt(arg);
        if (role <= 0) {
            return "ERR|bad_role";
        }
        if (this.mongo === undefined) {
            return "ERR|mongo_unavailable";
        }
        return EncodeJsonSafe({
            ok: true,
            profile: PublicProfile(this.LoadProfile(role)),
        });
    }

    /** CAMPAIGN_RESET <role>: 清空一个角色的档案（e2e/幂等验证用）。 */
    private OnResetProfile(arg: string): string {
        const role = ToInt(arg);
        if (role <= 0) {
            return "ERR|bad_role";
        }
        if (this.mongo === undefined) {
            return "ERR|mongo_unavailable";
        }
        const m = this.mongo as MongoSession;
        m.DeleteOne(this.worldDB, COLL_PROFILES, { _id: this.ProfileID(role) }, 3000);
        log.i("profile reset role=" + role);
        return "OK|" + role;
    }

    /**
     * CAMPAIGN_REPLAY <battle_id>|<chunk>: 把 .skrp 以 base64 分块回给 BFF。
     * P0 dev 通道（调试控制台），P1 换成正式 stream API。
     */
    private OnReplay(arg: string): string {
        const parts = arg.split("|");
        const bid = parts.length > 0 ? ToInt(parts[0]) : -1;
        const index = parts.length > 1 ? ToInt(parts[1]) : 0;
        if (bid <= 0 || index < 0) {
            return "ERR|bad_args";
        }
        const data = ReadFileAll(this.replayDir + "/" + bid + ".skrp");
        if (data === "") {
            return "ERR|replay_not_found:" + bid;
        }
        const total = Math.floor((data.length + REPLAY_CHUNK - 1) / REPLAY_CHUNK);
        if (index >= total) {
            return "ERR|bad_chunk:" + index + "/" + total;
        }
        const start = index * REPLAY_CHUNK;
        const end = start + REPLAY_CHUNK < data.length ? start + REPLAY_CHUNK : data.length;
        const chunk = data.substring(start, end);
        return "OK|" + total + "|" + index + "|" + EncodeBase64(chunk);
    }

    /** CAMPAIGN_REPORT [battle_id]: summary of one battle_reports document. */
    private OnReport(arg: string): string {
        const bid = arg !== "" ? ToInt(arg) : this.lastBattleID;
        if (bid <= 0) {
            return "ERR|no_battle";
        }
        const doc = this.FindReport(bid);
        if (doc === undefined) {
            return "ERR|report_not_found:" + bid;
        }
        return EncodeJsonSafe(SummarizeReport(doc));
    }

    /** CAMPAIGN_WAIT <battle_id>|<seconds>: poll until the report lands. */
    private OnWait(arg: string): string {
        const parts = arg.split("|");
        const bid = parts.length > 0 && parts[0] !== "" ? ToInt(parts[0]) : this.lastBattleID;
        const seconds = parts.length > 1 ? ToInt(parts[1]) : 30;
        if (bid <= 0) {
            return "ERR|no_battle";
        }
        const doc = this.WaitReport(bid, Math.max(1, seconds));
        if (doc === undefined) {
            return "ERR|report_timeout:" + bid;
        }
        return EncodeJsonSafe(SummarizeReport(doc));
    }

    private OnStatus(): string {
        const latest = this.FindLatestReport();
        return "last=" + this.lastBattleID
            + " latest=" + (latest !== undefined ? EncodeJsonSafe(SummarizeReport(latest)) : "{}");
    }

    private FightJson(profile: any, bid: number, summary: ReportSummary, replayed: boolean): string {
        const key = "" + bid;
        return EncodeJsonSafe({
            ok: true,
            replayed: replayed,
            battleId: bid,
            report: summary,
            reward: RewardFor(summary),
            claimed: profile.claims[key] !== undefined,
            skrp: bid + ".skrp",
            chunks: this.ReplayChunks(bid),
            profile: PublicProfile(profile),
        });
    }

    private ReplayChunks(bid: number): number {
        const data = ReadFileAll(this.replayDir + "/" + bid + ".skrp");
        if (data === "") {
            return 0;
        }
        return Math.floor((data.length + REPLAY_CHUNK - 1) / REPLAY_CHUNK);
    }

    private WaitReport(bid: number, seconds: number): any {
        const deadline = WallMs() + Math.max(1, seconds) * 1000;
        while (WallMs() < deadline) {
            const doc = this.FindReport(bid);
            if (doc !== undefined) {
                return doc;
            }
            skynet.sleep(50);
        }
        return undefined;
    }

    private ProfileID(role: number): string {
        return "cp:" + this.worldID + ":" + role;
    }

    private LoadProfile(role: number): any {
        let doc: any = undefined;
        if (this.mongo !== undefined) {
            const m = this.mongo as MongoSession;
            const err = { code: 0 };
            doc = m.FindOne(this.worldDB, COLL_PROFILES, { _id: this.ProfileID(role) }, 3000, err);
            if (err.code === 2) {
                log.e("profile read failed role=" + role);
            }
        }
        if (doc !== undefined) {
            if (doc.requests === undefined) {
                doc.requests = {};
            }
            if (doc.claims === undefined) {
                doc.claims = {};
            }
            return doc;
        }
        return {
            _id: this.ProfileID(role),
            world_id: this.worldID,
            role: role,
            gold: 0,
            exp: 0,
            battles: 0,
            wins: 0,
            last_battle_id: 0,
            requests: {},
            claims: {},
        };
    }

    private SaveProfile(profile: any): boolean {
        if (this.mongo === undefined) {
            return false;
        }
        const m = this.mongo as MongoSession;
        return m.UpdateOne(this.worldDB, COLL_PROFILES, { _id: profile._id }, {
            $set: {
                world_id: this.worldID,
                role: profile.role,
                gold: NumOf(profile.gold, 0),
                exp: NumOf(profile.exp, 0),
                battles: NumOf(profile.battles, 0),
                wins: NumOf(profile.wins, 0),
                last_battle_id: NumOf(profile.last_battle_id, 0),
                requests: profile.requests,
                claims: profile.claims,
                updated_ms: WallMs(),
            },
        }, true, 3000);
    }

    private FindReport(bid: number): any {
        if (this.mongo === undefined) {
            return undefined;
        }
        const m = this.mongo as MongoSession;
        const err = { code: 0 };
        const doc = m.FindOne(this.worldDB, COLL_REPORTS, { battle_id: bid }, 3000, err);
        if (err.code === 2) {
            log.e("report read failed battle=" + bid);
            return undefined;
        }
        return doc;
    }

    private FindLatestReport(): any {
        if (this.mongo === undefined) {
            return undefined;
        }
        const m = this.mongo as MongoSession;
        const err = { code: 0 };
        const list = m.Find(this.worldDB, COLL_REPORTS, { world_id: this.worldID }, 1, 3000, err, { finished_ms: -1 });
        return list.length > 0 ? list[0] : undefined;
    }

    private CallBattleOrch(method: string, payload: string): string {
        const addr = this.ResolveBattleOrch();
        if (addr === "") {
            return "ERR|battle_orch_not_found";
        }
        const r = CallResolvedAddr(addr, method, payload, 3000);
        if (!r.ok) {
            return "ERR|" + method + ":" + r.error;
        }
        return r.data !== undefined ? r.data : "";
    }

    private ResolveBattleOrch(): string {
        for (let i = 0; i < 20; i++) {
            EnsureEtcdRegistry();
            const addr = ResolveService("battle_orch");
            if (addr !== undefined && addr !== "") {
                return addr;
            }
            skynet.sleep(10);
        }
        return "";
    }
}

function PublicProfile(profile: any): any {
    return {
        role: NumOf(profile.role, 0),
        gold: NumOf(profile.gold, 0),
        exp: NumOf(profile.exp, 0),
        battles: NumOf(profile.battles, 0),
        wins: NumOf(profile.wins, 0),
        lastBattleId: NumOf(profile.last_battle_id, 0),
    };
}

function NumOf(v: any, dft: number): number {
    return typeof v === "number" ? v : dft;
}

function ToInt(s: string): number {
    const n = tonumber(s);
    return n !== undefined && n !== null ? Math.floor(n as number) : -1;
}

function EncodeJsonSafe(v: any): string {
    const codec = NewJsonCodec();
    const s = codec.encode(v);
    return s !== undefined ? s : "";
}

new CampaignApp().Run();
