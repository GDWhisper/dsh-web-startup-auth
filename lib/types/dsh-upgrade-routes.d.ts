/**
 * HTTP routes for the DSH host upgrade channel.
 *
 * All four live outside `/api/auth/*` and are registered with `auth: 'required'`
 * after web-auth wrapped `webServer.register`, so every call is protected by
 * both our session gate and upstream's native-cookie admission. POST routes
 * also require application/json and a same-origin Origin / Sec-Fetch-Site.
 */
import type { ServerResponse } from 'node:http';
import type { WebRoute } from '@deepseek-ai/dsh-host-webserver';
import type { DshUpgradeRecord } from './dsh-upgrade-journal.ts';
import type { DshUpgradeService } from './dsh-upgrade.ts';
export declare const DSH_UPGRADE_CHECK_PATH = "/api/dsh-upgrade/check";
export declare const DSH_UPGRADE_STATUS_PATH = "/api/dsh-upgrade/status";
export declare const DSH_UPGRADE_APPLY_PATH = "/api/dsh-upgrade/apply";
export declare const DSH_UPGRADE_ACK_PATH = "/api/dsh-upgrade/ack";
export interface DshUpgradeRouteDeps {
    service: DshUpgradeService;
    publicUrl?: string;
    expectedProtocol?: string;
    /**
     * Called after the HTTP 202 for an accepted upgrade has been written. The
     * node half schedules the server's process exit here so the detached worker
     * can take over once the current process is gone.
     */
    requestExit?: (res: ServerResponse, record: DshUpgradeRecord) => void;
}
/**
 * Run `trigger` after the response has been flushed, or after a fallback
 * delay when the response never reports completion. Timers are unreferenced so
 * they cannot hold the process open.
 */
export declare function scheduleExitAfterResponse(res: ServerResponse, trigger: () => void, delayMs?: number, fallbackMs?: number): void;
/** Build the four protected DSH upgrade routes, ready for `webServer.register`. */
export declare function createDshUpgradeRoutes(deps: DshUpgradeRouteDeps): WebRoute[];
