/**
 * HTTP routes for the built-in update channel.
 *
 * All three live outside `/api/auth/*` and are registered with `auth: 'required'`
 * AFTER `web-auth` wrapped `webServer.register`, so they are protected by both
 * our session gate and upstream's native-cookie admission. The POST additionally
 * requires `application/json` and a same-origin `Origin` / `Sec-Fetch-Site`
 * before touching the harness plugin manager.
 */
import type { WebRoute } from '@deepseek-ai/dsh-host-webserver';
import { type UpdateService } from './update.ts';
export declare const PLUGIN_UPDATE_CHECK_PATH = "/api/plugin-update/check";
export declare const PLUGIN_UPDATE_NOTES_PATH = "/api/plugin-update/notes";
export declare const PLUGIN_UPDATE_APPLY_PATH = "/api/plugin-update/apply";
export interface PluginUpdateRouteDeps {
    service: UpdateService;
    publicUrl?: string;
    expectedProtocol?: string;
    onEvent?: (event: {
        level: 'info' | 'error';
        event: string;
        message: string;
        meta?: Record<string, string | number | boolean>;
    }) => void;
}
/** Build the three protected update routes, ready for `webServer.register`. */
export declare function createPluginUpdateRoutes(deps: PluginUpdateRouteDeps): WebRoute[];
