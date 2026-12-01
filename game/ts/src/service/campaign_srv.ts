// campaign_srv - product game service (P0.1 hello).
//
// This is the smallest service that proves the overlay build and runtime module
// resolution: it imports upstream framework modules, starts via ServiceApp, and
// logs a stable marker for the deploy script.
import { skynet } from "framework/skynet/skynet";
import { Logger } from "framework/core/logger";
import { ServiceApp } from "service/framework/service_app";

const log = Logger("CAMPAIGN");

class CampaignApp extends ServiceApp {
    readonly name = "CAMPAIGN";

    OnInit(): void {
        const hello = skynet.getenv("campaign_hello");
        log.i("hello OnInit value=" + (hello !== undefined ? hello : "(unset)"));
    }

    OnStart(): void {
        log.i("hello OnStart");
        log.i("CAMPAIGN_READY");
    }

    override OnShutdown(): void {
        log.i("hello OnShutdown");
    }
}

new CampaignApp().Run();
