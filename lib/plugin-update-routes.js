/**
 * HTTP routes for the built-in update channel.
 *
 * All three live outside `/api/auth/*` and are registered with `auth: 'required'`
 * AFTER `web-auth` wrapped `webServer.register`, so they are protected by both
 * our session gate and upstream's native-cookie admission. The POST additionally
 * requires `application/json` and a same-origin `Origin` / `Sec-Fetch-Site`
 * before touching the harness plugin manager.
 */
import { isSameOriginRequest } from "./restart.js";
import { STABLE_SEMVER, compareVersions } from "./update.js";
export const PLUGIN_UPDATE_CHECK_PATH = '/api/plugin-update/check';
export const PLUGIN_UPDATE_NOTES_PATH = '/api/plugin-update/notes';
export const PLUGIN_UPDATE_APPLY_PATH = '/api/plugin-update/apply';
const MAX_BODY_BYTES = 1024 * 1024;
function sendJson(res, status, data) {
    res.writeHead(status, {
        'content-type': 'application/json',
        'cache-control': 'no-store',
    });
    res.end(JSON.stringify(data));
}
function readJsonBody(req) {
    return new Promise((resolve, reject) => {
        const chunks = [];
        let total = 0;
        req.on('data', (chunk) => {
            total += chunk.length;
            if (total > MAX_BODY_BYTES) {
                reject(new Error('request body too large'));
                req.destroy();
                return;
            }
            chunks.push(chunk);
        });
        req.on('end', () => {
            try {
                const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
                resolve(typeof parsed === 'object' && parsed !== null
                    ? parsed
                    : {});
            }
            catch (error) {
                reject(error);
            }
        });
        req.on('error', reject);
    });
}
function isJsonContentType(header) {
    if (typeof header !== 'string')
        return false;
    const mediaType = header.trim().toLowerCase().split(';', 1)[0]?.trim() ?? '';
    return mediaType === 'application/json';
}
/** Build the three protected update routes, ready for `webServer.register`. */
export function createPluginUpdateRoutes(deps) {
    const { service, publicUrl, expectedProtocol, onEvent } = deps;
    const emitEvent = (event) => {
        try {
            onEvent?.(event);
        }
        catch {
            // Event logging must never break update routes.
        }
    };
    return [
        {
            kind: 'exact',
            path: PLUGIN_UPDATE_CHECK_PATH,
            auth: 'required',
            handler: async (req, res) => {
                if (req.method !== 'GET' && req.method !== 'HEAD') {
                    sendJson(res, 405, { error: 'method not allowed' });
                    return;
                }
                try {
                    sendJson(res, 200, await service.check());
                }
                catch (error) {
                    sendJson(res, 500, { error: error instanceof Error ? error.message : String(error) });
                }
            },
        },
        {
            kind: 'exact',
            path: PLUGIN_UPDATE_NOTES_PATH,
            auth: 'required',
            handler: async (req, res) => {
                if (req.method !== 'GET' && req.method !== 'HEAD') {
                    sendJson(res, 405, { error: 'method not allowed' });
                    return;
                }
                let url;
                try {
                    url = new URL(req.url ?? '/', 'http://localhost');
                }
                catch {
                    sendJson(res, 400, { error: 'invalid request url' });
                    return;
                }
                const version = url.searchParams.get('version') ?? '';
                if (!STABLE_SEMVER.test(version)) {
                    sendJson(res, 400, { error: 'version must be a stable semver (x.y.z)' });
                    return;
                }
                const refresh = url.searchParams.get('refresh') === '1' || url.searchParams.get('refresh') === 'true';
                try {
                    sendJson(res, 200, await service.releaseNotes(version, refresh));
                }
                catch (error) {
                    sendJson(res, 500, { error: error instanceof Error ? error.message : String(error) });
                }
            },
        },
        {
            kind: 'exact',
            path: PLUGIN_UPDATE_APPLY_PATH,
            auth: 'required',
            handler: async (req, res) => {
                if (req.method !== 'POST') {
                    sendJson(res, 405, { error: 'method not allowed' });
                    return;
                }
                if (!isJsonContentType(req.headers['content-type'])) {
                    sendJson(res, 415, { error: 'content-type must be application/json' });
                    return;
                }
                if (!isSameOriginRequest(req, publicUrl, expectedProtocol)) {
                    sendJson(res, 403, { error: 'cross-origin update request refused' });
                    return;
                }
                let body;
                try {
                    body = await readJsonBody(req);
                }
                catch {
                    sendJson(res, 400, { error: 'invalid json body' });
                    return;
                }
                const version = typeof body.version === 'string' ? body.version.trim() : '';
                if (!STABLE_SEMVER.test(version) || compareVersions(version, service.currentVersion) <= 0) {
                    sendJson(res, 400, { error: 'version must be a stable semver newer than the running plugin' });
                    return;
                }
                try {
                    const state = await service.apply(version);
                    if (state.status === 'restart-required') {
                        emitEvent({
                            level: 'info',
                            event: 'update_applied',
                            message: '插件已更新，等待重启生效',
                            meta: {
                                ...(state.current ? { fromVersion: state.current } : {}),
                                ...(state.installed ? { toVersion: state.installed } : {}),
                            },
                        });
                    }
                    else if (state.status === 'failed') {
                        emitEvent({
                            level: 'error',
                            event: 'update_failed',
                            message: '插件更新失败',
                            meta: { reason: state.message ?? 'unknown' },
                        });
                    }
                    if (state.status === 'applying') {
                        sendJson(res, 409, state);
                        return;
                    }
                    if (state.status === 'unsupported') {
                        sendJson(res, 503, state);
                        return;
                    }
                    sendJson(res, 200, state);
                }
                catch (error) {
                    emitEvent({
                        level: 'error',
                        event: 'update_failed',
                        message: '插件更新失败',
                        meta: { reason: error instanceof Error ? error.message : String(error) },
                    });
                    sendJson(res, 500, { error: error instanceof Error ? error.message : String(error) });
                }
            },
        },
    ];
}
