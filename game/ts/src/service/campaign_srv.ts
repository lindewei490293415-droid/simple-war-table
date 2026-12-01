// campaign_srv: product campaign service (P0.4 6v6).
//
// P0.4 scope: seed 3+3 world units through battle_orch, start one N-unit
// battle, then read the authoritative battle_reports document. Reward/chapter
// progression remains P0.5.
import { skynet } from "framework/skynet/skynet";
import { Logger } from "framework/core/logger";
import { EnvNumOf, WallMs } from "framework/core/svc_util";
import { LoadDbConfig, MongoConfigured } from "framework/db/db_config";
import { GetWorldDBName } from "framework/db/db_names";
import { NewMongoSession } from "framework/db/db_session";
import type { MongoSession } from "framework/db/db_types";
import { NewJsonCodec } from "framework/storage/json_codec";
import type { JsonCodec } from "framework/storage/json_codec";
import { Sngo } from "framework/sngo/sngo_client";
import { EnsureEtcdRegistry, ResolveService } from "framework/etcd/registry";
import { CallResolvedAddr, CloseAllCallerPools } from "framework/etcd/entity_caller";
import { RegDebugCmd } from "framework/debug/debug_cmd";
import { ServiceApp } from "service/framework/service_app";
import {
    BuildSixV6Plan,
    SpawnPayload,
    StartPayload,
    SummarizeReport,
} from "game/core/battle_core";

const log = Logger("CAMPAIGN");
const COLL_REPORTS = "battle_reports";

class CampaignApp extends ServiceApp {
    readonly name = "CAMPAIGN";

    private connID = 0;
    private codec: JsonCodec | undefined;
    private mongo: MongoSession | undefined;
    private worldDB = "";
    private worldID = 2105;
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
        log.i("init world=" + this.worldID + " db=" + this.worldDB
            + " mongo=" + (this.connID > 0 ? 1 : 0));
    }

    OnStart(): void {
        const reg = EnsureEtcdRegistry();
        log.i("etcd registry=" + (reg ? "ok" : "not-ready"));

        RegDebugCmd("CAMPAIGN_6V6", (arg: string): void => {
            skynet.retpack(this.OnSixV6(arg !== undefined ? arg : ""));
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
        const deadline = WallMs() + Math.max(1, seconds) * 1000;
        while (WallMs() < deadline) {
            const doc = this.FindReport(bid);
            if (doc !== undefined) {
                return EncodeJsonSafe(SummarizeReport(doc));
            }
            skynet.sleep(50);
        }
        return "ERR|report_timeout:" + bid;
    }

    private OnStatus(): string {
        const latest = this.FindLatestReport();
        return "last=" + this.lastBattleID
            + " latest=" + (latest !== undefined ? EncodeJsonSafe(SummarizeReport(latest)) : "{}");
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
