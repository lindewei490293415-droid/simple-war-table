// campaign_srv: product campaign service (P0.5 lineup + settlement).
//
// P0.4: seed 3+3 world units through battle_orch, start one 6-unit battle, read
// the authoritative battle_reports document.
// P0.5: player submits a 9x9 lineup; the service spawns the formation, waits for
// the report, and settles rewards into campaign_profiles (idempotent by battle).
import { skynet } from "framework/skynet/skynet";
import { Logger } from "framework/core/logger";
import { EnvNumOf, EnvStrOf, WallMs } from "framework/core/svc_util";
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
import { CallResolvedAddr, CloseAllCallerPools, RegisterGrpcBizMethod } from "framework/etcd/entity_caller";
import { RegDebugCmd } from "framework/debug/debug_cmd";
import { ServiceApp } from "service/framework/service_app";
import {
    AllSourcesArrived,
    ArmySpawnPlan,
    ArrivedList,
    ContainsSource,
    DeployPayload,
    EngageSources,
    GarrisonSpawnPlan,
    GarrisonSources,
    InContact,
    LineupDeploy,
    MarchRequestIDs,
    MarchTargets,
    PlayerArmySources,
    SourceAt,
    SourceCount,
    SourcePayload,
    StageAnchor,
    ValidateMarch,
} from "game/core/army_core";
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
import { DEFAULT_PARAMS, NormalizeParams } from "game/core/params_core";
import type { GameParams } from "game/core/params_core";

const log = Logger("CAMPAIGN");
const COLL_REPORTS = "battle_reports";
const COLL_PROFILES = "campaign_profiles";
/** 6 KB per chunk: base64 line stays ~8 KB, safe for the debug console. */
const REPLAY_CHUNK = 6144;

interface WorldCallResult {
    transport: boolean;
    data: string | undefined;
    error: string;
}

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
    private worldsimAddr = "";
    private worldsimAuth = "";
    /** P1.5 biz gRPC bearer token (payload-level; empty = fail-closed). */
    private bizToken = "";
    /** D1 content/params.json (hot-reloadable; defaults match content/params.json). */
    private params: GameParams = DEFAULT_PARAMS;
    private paramsFile = "";
    private paramsSource = "default";
    private paramsReloads = 0;
    private paramsLoadedMs = 0;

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
        this.worldsimAddr = EnvStrOf("worldsim_rpc_addr", "");
        const wsToken = EnvStrOf("worldsim_rpc_token", "");
        this.worldsimAuth = wsToken !== "" ? "Bearer " + wsToken : "";
        this.resultWait = DEFAULT_PARAMS.limits.battle_result_wait_sec;
        this.paramsFile = EnvStrOf("campaign_params_file", "");
        if (this.paramsFile !== "") {
            const paramsErr = this.LoadParams();
            if (paramsErr !== "") {
                log.e("params load failed: " + paramsErr + " (using built-in defaults)");
            }
        } else {
            log.i("campaign_params_file empty; using built-in defaults");
        }
        log.i("init world=" + this.worldID + " db=" + this.worldDB
            + " mongo=" + (this.connID > 0 ? 1 : 0) + " replay=" + this.replayDir
            + " wait=" + this.resultWait + "s params=" + this.paramsSource + "/r" + this.paramsReloads
            + " worldsim=" + (this.worldsimAddr !== "" ? this.worldsimAddr : "-"));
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
        RegDebugCmd("ARMY_ENSURE", (arg: string): void => {
            skynet.retpack(this.OnArmyEnsure(arg !== undefined ? arg : ""));
        });
        RegDebugCmd("ARMY_STATE", (arg: string): void => {
            skynet.retpack(this.OnArmyState(arg !== undefined ? arg : ""));
        });
        RegDebugCmd("ARMY_MARCH", (arg: string): void => {
            skynet.retpack(this.OnArmyMarch(arg !== undefined ? arg : ""));
        });
        RegDebugCmd("ARMY_EVENTS", (arg: string): void => {
            skynet.retpack(this.OnArmyEvents(arg !== undefined ? arg : ""));
        });
        RegDebugCmd("ARMY_ENGAGE", (arg: string): void => {
            skynet.retpack(this.OnArmyEngage(arg !== undefined ? arg : ""));
        });
        RegDebugCmd("ARMY_RESET", (arg: string): void => {
            skynet.retpack(this.OnArmyReset(arg !== undefined ? arg : ""));
        });
        RegDebugCmd("GARRISON_ENSURE", (arg: string): void => {
            skynet.retpack(this.OnGarrisonEnsure(arg !== undefined ? arg : ""));
        });
        RegDebugCmd("CAMPAIGN_PARAMS", (_arg: string): void => {
            skynet.retpack(this.OnParams());
        });
        RegDebugCmd("CAMPAIGN_PARAMS_RELOAD", (_arg: string): void => {
            skynet.retpack(this.OnParamsReload());
        });
        this.StartBizGrpc();
        log.i("CAMPAIGN_READY");
    }

    // ---------------- P1.5 formal biz gRPC (docs/08-p15-campaign-api.md) ----------------

    /** Biz method names, fixed order for the Go-side registry JSON. */
    private BizMethodNames(): string[] {
        return [
            "CampaignSixV6", "CampaignFight", "CampaignClaim", "CampaignProfile",
            "CampaignReset", "CampaignReplay", "CampaignReport", "CampaignWait",
            "CampaignStatus", "ArmyEnsure", "ArmyState", "ArmyMarch",
            "ArmyEvents", "ArmyEngage", "ArmyReset", "GarrisonEnsure",
            "CampaignParams", "CampaignParamsReload",
        ];
    }

    /**
     * Start the sngo business gRPC server (same pattern as battle_orch StartGrpc):
     * env grpc_port=0 keeps the console-only mode; env biz_token is the shared
     * secret the BFF must put into every payload (empty = fail-closed).
     */
    private StartBizGrpc(): void {
        const port = EnvNumOf("grpc_port", 0);
        if (port <= 0) {
            log.i("grpc_port=0; biz gRPC disabled (console-only)");
            return;
        }
        this.bizToken = EnvStrOf("biz_token", "");
        const names = this.BizMethodNames();
        const self = tostring(skynet.self());
        let methods = "{";
        for (let i = 0; i < names.length; i++) {
            if (i > 0) {
                methods += ",";
            }
            methods += "\"" + names[i] + "\":" + self;
        }
        methods += "}";
        if (Sngo.GrpcServiceStart(port, skynet.self(), methods) !== 0) {
            log.e("Sngo.GrpcServiceStart failed port=" + port);
            return;
        }
        for (let i = 0; i < names.length; i++) {
            const name = names[i];
            RegisterGrpcBizMethod(name, (payload: string): string => this.OnBizCall(name, payload));
        }
        log.i("biz grpc port=" + port + " methods=" + names.length
            + " auth=" + (this.bizToken !== "" ? "token" : "fail-closed"));
    }

    /** Route a biz method to the same handler the debug console uses. */
    private DispatchBiz(method: string, arg: string): string {
        if (method === "CampaignSixV6") {
            return this.OnSixV6(arg);
        }
        if (method === "CampaignFight") {
            return this.OnFight(arg);
        }
        if (method === "CampaignClaim") {
            return this.OnClaim(arg);
        }
        if (method === "CampaignProfile") {
            return this.OnProfile(arg);
        }
        if (method === "CampaignReset") {
            return this.OnResetProfile(arg);
        }
        if (method === "CampaignReplay") {
            return this.OnReplay(arg);
        }
        if (method === "CampaignReport") {
            return this.OnReport(arg);
        }
        if (method === "CampaignWait") {
            return this.OnWait(arg);
        }
        if (method === "CampaignStatus") {
            return this.OnStatus();
        }
        if (method === "ArmyEnsure") {
            return this.OnArmyEnsure(arg);
        }
        if (method === "ArmyState") {
            return this.OnArmyState(arg);
        }
        if (method === "ArmyMarch") {
            return this.OnArmyMarch(arg);
        }
        if (method === "ArmyEvents") {
            return this.OnArmyEvents(arg);
        }
        if (method === "ArmyEngage") {
            return this.OnArmyEngage(arg);
        }
        if (method === "ArmyReset") {
            return this.OnArmyReset(arg);
        }
        if (method === "GarrisonEnsure") {
            return this.OnGarrisonEnsure(arg);
        }
        if (method === "CampaignParams") {
            return this.OnParams();
        }
        if (method === "CampaignParamsReload") {
            return this.OnParamsReload();
        }
        return "ERR|unknown_method:" + method;
    }

    /** D1 params: current in-memory params + reload metadata. */
    private OnParams(): string {
        return EncodeJsonSafe({
            ok: true,
            source: this.paramsSource,
            file: this.paramsFile,
            reloads: this.paramsReloads,
            loaded_ms: this.paramsLoadedMs,
            params: this.params,
        });
    }

    /** D1 params hot reload: re-read content/params.json without restarting the service. */
    private OnParamsReload(): string {
        const err = this.LoadParams();
        if (err !== "") {
            return "ERR|" + err;
        }
        return this.OnParams();
    }

    /** Reads + validates campaign_params_file; keeps the previous params on any failure. */
    private LoadParams(): string {
        if (this.paramsFile === "") {
            return "params_file_not_configured";
        }
        const text = ReadFileAll(this.paramsFile);
        if (text === "") {
            return "params_file_missing:" + this.paramsFile;
        }
        if (this.codec === undefined) {
            return "params_codec_missing";
        }
        const raw = this.codec.decode(text);
        if (raw === undefined) {
            return "params_bad_json";
        }
        const res = NormalizeParams(raw);
        if (res.errors.length > 0) {
            return "params_invalid:" + res.errors[0];
        }
        this.params = res.params;
        this.paramsSource = "file";
        this.paramsReloads += 1;
        this.paramsLoadedMs = WallMs();
        this.resultWait = this.params.limits.battle_result_wait_sec;
        log.i("params loaded file=" + this.paramsFile + " reloads=" + this.paramsReloads
            + " wait=" + this.resultWait + "s");
        return "";
    }

    /**
     * Biz entry: payload = {"token":"...","arg":"..."}. The sngo bridge forwards
     * only typ/method/payload/trace (no authorization metadata), so the token
     * rides in the payload; unset biz_token rejects everything (fail-closed).
     * Response text is byte-identical to the debug console handlers.
     */
    private OnBizCall(method: string, payload: string): string {
        const body = this.codec !== undefined ? this.codec.decode(payload) : undefined;
        if (body === undefined) {
            return "ERR|biz_bad_payload";
        }
        if (this.bizToken === "") {
            return "ERR|biz_token_not_configured";
        }
        const token = typeof body.token === "string" ? body.token : "";
        if (token !== this.bizToken) {
            return "ERR|bad_token";
        }
        const arg = typeof body.arg === "string" ? body.arg : "";
        return this.DispatchBiz(method, arg);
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

        const plan = BuildPlanFromLineup(lineup, this.params);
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
        const reward = RewardFor(summary, this.params);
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
        this.SettleAfterClaim(profile, bid, summary);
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

    // ---------------- P1.1 world army (route 2) ----------------

    /** ARMY_ENSURE <role>|[stage]: project the player army + stage garrison. */
    private OnArmyEnsure(arg: string): string {
        const parts = arg.split("|");
        const role = parts.length > 0 ? ToInt(parts[0]) : -1;
        const stage = parts.length > 1 && parts[1] !== "" ? ToInt(parts[1]) : 1;
        if (role <= 0) {
            return "ERR|bad_role";
        }
        if (StageAnchor(stage, this.params) === undefined) {
            return "ERR|bad_stage";
        }
        if (this.mongo === undefined) {
            return "ERR|mongo_unavailable";
        }
        const profile = this.LoadProfile(role);
        const armyErr = this.EnsureArmy(profile, role);
        if (armyErr !== "") {
            return armyErr;
        }
        const garrisonErr = this.EnsureGarrison(profile, stage);
        if (garrisonErr !== "") {
            return garrisonErr;
        }
        if (!this.SaveProfile(profile)) {
            return "ERR|profile_save_failed";
        }
        return this.ArmyJson(profile);
    }

    /** ARMY_STATE <role>: current army/garrison document (no side effects). */
    private OnArmyState(arg: string): string {
        const role = ToInt(arg);
        if (role <= 0) {
            return "ERR|bad_role";
        }
        if (this.mongo === undefined) {
            return "ERR|mongo_unavailable";
        }
        return this.ArmyJson(this.LoadProfile(role));
    }

    /** ARMY_MARCH <role>|<request_id>|<x>|<y>: 3x WorldSimMove, idempotent by rid. */
    private OnArmyMarch(arg: string): string {
        const parts = arg.split("|");
        if (parts.length < 4) {
            return "ERR|usage_role|request_id|x|y";
        }
        const role = ToInt(parts[0]);
        const rid = parts[1];
        const x = ToInt(parts[2]);
        const y = ToInt(parts[3]);
        if (role <= 0) {
            return "ERR|bad_role";
        }
        if (!ValidateRequestId(rid)) {
            return "ERR|bad_request_id";
        }
        if (x < 0 || y < 0) {
            return "ERR|bad_point";
        }
        if (this.mongo === undefined) {
            return "ERR|mongo_unavailable";
        }
        if (this.worldsimAddr === "") {
            return "ERR|worldsim_addr_empty";
        }
        const profile = this.LoadProfile(role);
        const army = profile.army;
        if (army === undefined || army === null || SourceCount(army.sources) === 0) {
            return "ERR|army_not_ready";
        }
        const march = army.march !== undefined ? army.march : {};
        if (march.request_id === rid && march.dispatched === true) {
            return this.MarchJson(profile, true, NumOf(march.eta_ms, 0));
        }
        if (army.status === "battle") {
            return "ERR|army_busy";
        }
        if (army.status === "marching" && march.request_id !== rid) {
            return "ERR|army_busy";
        }
        const to = { x: x, y: y };
        const pointErr = ValidateMarch(to, this.params);
        if (pointErr !== "") {
            return "ERR|march_" + pointErr;
        }
        army.march = {
            request_id: rid,
            to_x: x,
            to_y: y,
            started_ms: WallMs(),
            dispatched: false,
            eta_ms: 0,
        };
        army.status = "marching";
        army.arrived = {};
        if (!this.SaveProfile(profile)) {
            return "ERR|profile_save_failed";
        }
        const ids = MarchRequestIDs(rid, army.sources);
        const targets = MarchTargets(to, SourceCount(army.sources), this.params);
        let eta = 0;
        const count = SourceCount(army.sources);
        for (let i = 0; i < count; i++) {
            const res = this.CallWorld("WorldSimMove", EncodeJsonSafe({
                request_id: ids[i],
                source_index: SourceAt(army.sources, i),
                waypoints: [{ x: targets[i].x, y: targets[i].y }],
            }));
            if (!res.transport) {
                return "ERR|move_transport:" + res.error;
            }
            const body = this.Decode(res.data);
            if (body === undefined) {
                return "ERR|move_bad_json";
            }
            if (body.ok !== true) {
                return "ERR|move_" + (body.code !== undefined ? "" + body.code : "unknown");
            }
            const remain = NumOf(body.remain_ms, 0);
            if (remain > eta) {
                eta = remain;
            }
        }
        army.march.dispatched = true;
        army.march.eta_ms = eta;
        if (!this.SaveProfile(profile)) {
            return "ERR|profile_save_failed";
        }
        log.i("army march role=" + role + " req=" + rid + " to=" + x + "," + y + " eta=" + eta);
        return this.MarchJson(profile, false, eta);
    }

    /** ARMY_EVENTS <role>|[since_seq]: pull worldsim facts and update arrival state. */
    private OnArmyEvents(arg: string): string {
        const parts = arg.split("|");
        const role = parts.length > 0 ? ToInt(parts[0]) : -1;
        if (role <= 0) {
            return "ERR|bad_role";
        }
        if (this.mongo === undefined) {
            return "ERR|mongo_unavailable";
        }
        if (this.worldsimAddr === "") {
            return "ERR|worldsim_addr_empty";
        }
        const profile = this.LoadProfile(role);
        const army = profile.army;
        if (army === undefined || army === null || SourceCount(army.sources) === 0) {
            return "ERR|army_not_ready";
        }
        if (army.arrived === undefined) {
            army.arrived = {};
        }
        let since = parts.length > 1 && parts[1] !== "" ? ToInt(parts[1]) : NumOf(army.cursor, 0);
        if (since < 0) {
            since = 0;
        }
        const res = this.CallWorld("WorldSimEvents", EncodeJsonSafe({ since_seq: since, limit: 64 }));
        if (!res.transport) {
            return "ERR|events_transport:" + res.error;
        }
        const body = this.Decode(res.data);
        if (body === undefined) {
            return "ERR|events_bad_json";
        }
        const batch = body.batch;
        if (body.ok !== true || batch === undefined) {
            const code = body.code !== undefined ? "" + body.code : "unknown";
            if (code === "window_overrun" && batch !== undefined) {
                army.cursor = Math.max(0, NumOf(batch.first_seq, 1) - 1);
                army.world_epoch = batch.epoch !== undefined ? "" + batch.epoch : "";
                this.SaveProfile(profile);
                return this.EventsJson(army, [], army.cursor, true);
            }
            return "ERR|events_" + code;
        }
        const epoch = batch.epoch !== undefined ? "" + batch.epoch : "";
        if (army.world_epoch !== "" && army.world_epoch !== epoch) {
            army.cursor = Math.max(0, NumOf(batch.first_seq, 1) - 1);
            army.world_epoch = epoch;
            this.SaveProfile(profile);
            return this.EventsJson(army, [], army.cursor, true);
        }
        const events: any[] = batch.events !== undefined ? batch.events : [];
        const out: any[] = [];
        let last = since;
        let changed = false;
        for (let i = 0; i < events.length; i++) {
            const ev = events[i];
            if (ev === undefined) {
                continue;
            }
            last = NumOf(ev.seq, last);
            const source = NumOf(ev.source_index, 0);
            if (!ContainsSource(army.sources, source)) {
                continue;
            }
            out.push({
                seq: NumOf(ev.seq, 0),
                type: "" + ev.type,
                source_index: source,
                x: NumOf(ev.x, 0),
                y: NumOf(ev.y, 0),
                tick: NumOf(ev.tick, 0),
            });
            if (("" + ev.type) === "unit_arrived") {
                if (army.arrived === undefined) {
                    army.arrived = {};
                }
                army.arrived["" + source] = true;
                changed = true;
            }
        }
        army.cursor = last;
        army.world_epoch = epoch;
        if (army.status === "marching" && AllSourcesArrived(army.sources, army.arrived)) {
            army.status = "idle";
            const march = army.march !== undefined ? army.march : {};
            army.pos = { x: NumOf(march.to_x, 0), y: NumOf(march.to_y, 0) };
            changed = true;
        }
        if (changed || out.length > 0) {
            this.SaveProfile(profile);
        }
        return this.EventsJson(army, out, last, false);
    }

    /**
     * ARMY_ENGAGE <role>|<rid>|<stage>|<lineup>：
     * Deploy 阵型 → BattleOrchStart 6 source → 等战报；同 rid 幂等。
     */
    private OnArmyEngage(arg: string): string {
        const parts = arg.split("|");
        if (parts.length < 4) {
            return "ERR|usage_role|request_id|stage|lineup";
        }
        const role = ToInt(parts[0]);
        const rid = parts[1];
        const stage = ToInt(parts[2]);
        if (role <= 0) {
            return "ERR|bad_role";
        }
        if (!ValidateRequestId(rid)) {
            return "ERR|bad_request_id";
        }
        if (StageAnchor(stage, this.params) === undefined) {
            return "ERR|bad_stage";
        }
        const lineup = ParseLineup(parts[3]);
        if (lineup === undefined) {
            return "ERR|bad_lineup";
        }
        const lineupErr = ValidateLineup(lineup);
        if (lineupErr !== "") {
            return "ERR|lineup_" + lineupErr;
        }
        if (this.mongo === undefined) {
            return "ERR|mongo_unavailable";
        }
        const profile = this.LoadProfile(role);
        // Replay first: a retry of the same rid must return the settled report
        // even though the army is still marked battle until claim.
        const known = profile.requests[rid];
        if (known !== undefined) {
            const bid = typeof known === "number" ? known : 0;
            const doc = bid > 0 ? this.FindReport(bid) : undefined;
            if (doc !== undefined) {
                return this.FightJson(profile, bid, SummarizeReport(doc), true);
            }
            return "ERR|duplicate_request_pending:" + bid;
        }
        const army = profile.army;
        if (army === undefined || army === null || SourceCount(army.sources) === 0) {
            return "ERR|army_not_ready";
        }
        if (army.status === "marching") {
            return "ERR|army_marching";
        }
        if (army.status === "battle") {
            return "ERR|army_busy";
        }
        const garrison = profile.garrisons["" + stage];
        if (garrison === undefined || garrison === null || garrison.sources === undefined) {
            return "ERR|garrison_not_ready";
        }
        if (garrison.defeated === true) {
            return "ERR|garrison_defeated";
        }
        if (NumOf(garrison.battle_id, 0) > 0) {
            return "ERR|garrison_busy";
        }
        if (army.pos === undefined || garrison.pos === undefined
            || !InContact(army.pos, garrison.pos, this.params.world.contact_radius)) {
            return "ERR|not_at_stage";
        }
        const cells = LineupDeploy(role, lineup);
        const garrisonPlan = GarrisonSpawnPlan(stage, garrison.pos, this.params);
        for (let i = 0; i < garrisonPlan.length; i++) {
            cells.push({
                source: garrisonPlan[i].source,
                gx: garrisonPlan[i].gx,
                gy: garrisonPlan[i].gy,
            });
        }
        const deployRes = this.CallBattleOrch("BattleOrchDeploy", DeployPayload(cells));
        if (deployRes.indexOf("OK|") !== 0) {
            return "ERR|deploy:" + deployRes;
        }
        const sources = EngageSources(role, stage);
        const started = this.CallBattleOrch("BattleOrchStart", SourcePayload(sources));
        if (started.indexOf("OK|") !== 0) {
            return "ERR|start:" + started;
        }
        const startedParts = started.split("|");
        const bid = startedParts.length > 1 ? ToInt(startedParts[1]) : 0;
        if (bid <= 0) {
            return "ERR|bad_battle_id:" + started;
        }
        this.lastBattleID = bid;
        profile.requests[rid] = bid;
        profile.last_battle_id = bid;
        army.status = "battle";
        army.battle_id = bid;
        army.march = {};
        garrison.battle_id = bid;
        if (!this.SaveProfile(profile)) {
            return "ERR|profile_save_failed";
        }
        log.i("army engage role=" + role + " battle=" + bid + " stage=" + stage
            + " req=" + rid + " units=" + sources.length);
        const doc = this.WaitReport(bid, this.resultWait);
        if (doc === undefined) {
            return "ERR|report_timeout:" + bid;
        }
        return this.FightJson(profile, bid, SummarizeReport(doc), false);
    }

    /** ARMY_RESET <role>: drop army/garrison bookkeeping (does not despawn units). */
    private OnArmyReset(arg: string): string {
        const role = ToInt(arg);
        if (role <= 0) {
            return "ERR|bad_role";
        }
        if (this.mongo === undefined) {
            return "ERR|mongo_unavailable";
        }
        const profile = this.LoadProfile(role);
        profile.army = {};
        profile.garrisons = {};
        if (!this.SaveProfile(profile)) {
            return "ERR|profile_save_failed";
        }
        log.i("army reset role=" + role);
        return "OK|" + role;
    }

    /** GARRISON_ENSURE <role>|<stage>: project the stage garrison (idempotent). */
    private OnGarrisonEnsure(arg: string): string {
        const parts = arg.split("|");
        const role = parts.length > 0 ? ToInt(parts[0]) : -1;
        const stage = parts.length > 1 ? ToInt(parts[1]) : -1;
        if (role <= 0) {
            return "ERR|bad_role";
        }
        if (StageAnchor(stage, this.params) === undefined) {
            return "ERR|bad_stage";
        }
        if (this.mongo === undefined) {
            return "ERR|mongo_unavailable";
        }
        const profile = this.LoadProfile(role);
        const err = this.EnsureGarrison(profile, stage);
        if (err !== "") {
            return err;
        }
        if (!this.SaveProfile(profile)) {
            return "ERR|profile_save_failed";
        }
        return this.ArmyJson(profile);
    }

    /** claim 成功后回桌：军团回 idle，据点按胜负标记 defeated。 */
    private SettleAfterClaim(profile: any, bid: number, summary: ReportSummary): void {
        const army = profile.army;
        if (army !== undefined && army !== null && NumOf(army.battle_id, 0) === bid) {
            army.status = "idle";
            army.battle_id = 0;
            army.arrived = {};
        }
        const garrisons = profile.garrisons;
        if (garrisons !== undefined && garrisons !== null) {
            for (const key in garrisons) {
                const g = garrisons[key];
                if (g !== undefined && g !== null && NumOf(g.battle_id, 0) === bid) {
                    g.defeated = summary.winnerCamp === 0;
                    g.battle_id = 0;
                }
            }
        }
    }

    private EnsureArmy(profile: any, role: number): string {
        const sources = PlayerArmySources(role);
        if (sources.length === 0) {
            return "ERR|bad_role";
        }
        let army = profile.army;
        if (army === undefined || army === null) {
            army = {};
            profile.army = army;
        }
        // Spawn only on first materialisation: BattleOrchSpawn is keyed by
        // request_id=bos-<world>-<source>, so re-spawning after a march would
        // send home coordinates and trip worldsim request_conflict.
        const home = this.params.world.army_home;
        if (army.sources === undefined || SourceCount(army.sources) === 0) {
            const plan = ArmySpawnPlan(role, this.params);
            for (let i = 0; i < plan.length; i++) {
                const res = this.CallBattleOrch("BattleOrchSpawn", SpawnPayload(plan[i]));
                if (res.indexOf("OK|") !== 0) {
                    return "ERR|spawn_" + plan[i].source + ":" + res;
                }
            }
            profile.army = {
                role: role,
                sources: sources,
                home: { x: home.x, y: home.y },
                pos: { x: home.x, y: home.y },
                status: "idle",
                march: {},
                arrived: {},
                cursor: 0,
                world_epoch: "",
                battle_id: 0,
            };
            return "";
        }
        if (SourceCount(army.sources) !== sources.length) {
            return "ERR|army_sources_mismatch";
        }
        if (army.role === undefined) {
            army.role = role;
        }
        if (army.home === undefined) {
            army.home = { x: home.x, y: home.y };
        }
        if (army.pos === undefined) {
            army.pos = { x: home.x, y: home.y };
        }
        if (army.status === undefined) {
            army.status = "idle";
        }
        if (army.march === undefined) {
            army.march = {};
        }
        if (army.arrived === undefined) {
            army.arrived = {};
        }
        if (army.cursor === undefined) {
            army.cursor = 0;
        }
        if (army.world_epoch === undefined) {
            army.world_epoch = "";
        }
        if (army.battle_id === undefined) {
            army.battle_id = 0;
        }
        return "";
    }

    private EnsureGarrison(profile: any, stage: number): string {
        const key = "" + stage;
        const existing = profile.garrisons[key];
        // Spawn only on first materialisation: the garrison never marches, but a
        // re-project of a moved/defeated-free garrison costs 3 worldsim RPCs on
        // every /api/army poll; after a world reset use GARRISON_ENSURE/ARMY_RESET.
        if (existing !== undefined && existing.sources !== undefined) {
            if (existing.pos === undefined) {
                const anchor = StageAnchor(stage, this.params);
                if (anchor === undefined) {
                    return "ERR|bad_stage";
                }
                existing.pos = { x: anchor.x, y: anchor.y };
            }
            if (existing.defeated === undefined) {
                existing.defeated = false;
            }
            if (existing.battle_id === undefined) {
                existing.battle_id = 0;
            }
            return "";
        }
        const anchor = StageAnchor(stage, this.params);
        if (anchor === undefined) {
            return "ERR|bad_stage";
        }
        const plan = GarrisonSpawnPlan(stage, anchor, this.params);
        for (let i = 0; i < plan.length; i++) {
            const res = this.CallBattleOrch("BattleOrchSpawn", SpawnPayload(plan[i]));
            if (res.indexOf("OK|") !== 0) {
                return "ERR|garrison_spawn_" + plan[i].source + ":" + res;
            }
        }
        profile.garrisons[key] = {
            stage: stage,
            sources: GarrisonSources(stage),
            pos: { x: anchor.x, y: anchor.y },
            defeated: false,
            battle_id: 0,
        };
        return "";
    }

    private ArmyJson(profile: any): string {
        return EncodeJsonSafe({
            ok: true,
            role: NumOf(profile.role, 0),
            army: PublicArmy(profile.army),
            garrisons: profile.garrisons !== undefined ? profile.garrisons : {},
            profile: PublicProfile(profile),
        });
    }

    private MarchJson(profile: any, replayed: boolean, eta: number): string {
        const army = profile.army;
        const march = army.march !== undefined ? army.march : {};
        return EncodeJsonSafe({
            ok: true,
            replayed: replayed,
            request_id: march.request_id !== undefined ? "" + march.request_id : "",
            sources: army.sources !== undefined ? army.sources : [],
            to: { x: NumOf(march.to_x, 0), y: NumOf(march.to_y, 0) },
            eta_ms: eta,
            army: PublicArmy(army),
            profile: PublicProfile(profile),
        });
    }

    private EventsJson(army: any, events: any[], nextSeq: number, rebased: boolean): string {
        return EncodeJsonSafe({
            ok: true,
            rebased: rebased,
            events: events,
            next_seq: nextSeq,
            arrived: ArrivedList(army.sources, army.arrived),
            army: PublicArmy(army),
        });
    }

    private CallWorld(method: string, payload: string): WorldCallResult {
        if (this.worldsimAddr === "") {
            return { transport: false, data: undefined, error: "worldsim_addr_empty" };
        }
        const r = CallResolvedAddr(this.worldsimAddr, method, payload, 3000, this.worldsimAuth);
        if (!r.ok) {
            return { transport: false, data: undefined, error: r.error };
        }
        return { transport: true, data: r.data, error: "" };
    }

    private Decode(s: string | undefined): any {
        if (s === undefined || this.codec === undefined) {
            return undefined;
        }
        return this.codec.decode(s);
    }

    private FightJson(profile: any, bid: number, summary: ReportSummary, replayed: boolean): string {
        const key = "" + bid;
        return EncodeJsonSafe({
            ok: true,
            replayed: replayed,
            battleId: bid,
            report: summary,
            reward: RewardFor(summary, this.params),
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
            if (doc.army === undefined) {
                doc.army = {};
            }
            if (doc.garrisons === undefined) {
                doc.garrisons = {};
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
            army: {},
            garrisons: {},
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
                army: profile.army !== undefined ? profile.army : {},
                garrisons: profile.garrisons !== undefined ? profile.garrisons : {},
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

function PublicArmy(army: any): any {
    if (army === undefined || army === null) {
        return {};
    }
    return {
        role: NumOf(army.role, 0),
        sources: army.sources !== undefined ? army.sources : [],
        home: army.home !== undefined ? army.home : { x: 0, y: 0 },
        pos: army.pos !== undefined ? army.pos : { x: 0, y: 0 },
        status: army.status !== undefined ? "" + army.status : "",
        march: army.march !== undefined ? army.march : {},
        arrived: army.arrived !== undefined ? army.arrived : {},
        cursor: NumOf(army.cursor, 0),
        world_epoch: army.world_epoch !== undefined ? "" + army.world_epoch : "",
        battle_id: NumOf(army.battle_id, 0),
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
