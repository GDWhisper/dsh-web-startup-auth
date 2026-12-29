/**
 * HTTP routes for the DSH host upgrade channel.
 *
 * All four live outside `/api/auth/*` and are registered with `auth: 'required'`
 * after web-auth wrapped `webServer.register`, so every call is protected by
 * both our session gate and upstream's native-cookie admission. POST routes
 * also require application/json and a same-origin Origin / Sec-Fetch-Site.
 */
import { isSameOriginRequest } from "./restart.js";
export const DSH_UPGRADE_CHECK_PATH = '/api/dsh-upgrade/check';
export const DSH_UPGRADE_STATUS_PATH = '/api/dsh-upgrade/status';
export const DSH_UPGRADE_APPLY_PATH = '/api/dsh-upgrade/apply';
export const DSH_UPGRADE_ACK_PATH = '/api/dsh-upgrade/ack';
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
                resolve(typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)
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
/**
 * Run `trigger` after the response has been flushed, or after a fallback
 * delay when the response never reports completion. Timers are unreferenced so
 * they cannot hold the process open.
 */
export function scheduleExitAfterResponse(res, trigger, delayMs = 100, fallbackMs = 1000) {
    let scheduled = false;
    let fired = false;
    const run = () => {
        if (fired)
            return;
        fired = true;
        const timer = setTimeout(() => {
            trigger();
        }, delayMs);
        timer.unref?.();
    };
    const onDone = () => {
        if (scheduled)
            return;
        scheduled = true;
        run();
    };
    if (typeof res.once === 'function') {
        res.once('finish', onDone);
        res.once('close', onDone);
    }
    const fallback = setTimeout(onDone, fallbackMs);
    fallback.unref?.();
}
/** Build the four protected DSH upgrade routes, ready for `webServer.register`. */
export function createDshUpgradeRoutes(deps) {
    const { service, publicUrl, expectedProtocol, requestExit } = deps;
    const guardOrigin = (req, res) => {
        if (!isJsonContentType(req.headers['content-type'])) {
            sendJson(res, 415, { error: 'content-type must be application/json' });
            return false;
        }
        if (!isSameOriginRequest(req, publicUrl, expectedProtocol)) {
            sendJson(res, 403, { error: 'cross-origin request refused' });
            return false;
        }
        return true;
    };
    return [
        {
            kind: 'exact',
            path: DSH_UPGRADE_CHECK_PATH,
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
            path: DSH_UPGRADE_STATUS_PATH,
            auth: 'required',
            handler: async (req, res) => {
                if (req.method !== 'GET' && req.method !== 'HEAD') {
                    sendJson(res, 405, { error: 'method not allowed' });
                    return;
                }
                try {
                    sendJson(res, 200, await service.status());
                }
                catch (error) {
                    sendJson(res, 500, { error: error instanceof Error ? error.message : String(error) });
                }
            },
        },
        {
            kind: 'exact',
            path: DSH_UPGRADE_APPLY_PATH,
            auth: 'required',
            handler: async (req, res) => {
                if (req.method !== 'POST') {
                    sendJson(res, 405, { error: 'method not allowed' });
                    return;
                }
                if (!guardOrigin(req, res))
                    return;
                let body;
                try {
                    body = await readJsonBody(req);
                }
                catch {
                    sendJson(res, 400, { error: 'invalid json body' });
                    return;
                }
                const version = typeof body.version === 'string' ? body.version.trim() : '';
                try {
                    const result = await service.apply(version);
                    if (result.kind === 'accepted') {
                        sendJson(res, 202, {
                            status: 'accepted',
                            upgrade: result.record,
                            current: result.record.from,
                        });
                        requestExit?.(res, result.record);
                        return;
                    }
                    sendJson(res, result.status, {
                        error: result.error,
                        ...(result.reason === undefined ? {} : { reason: result.reason }),
                        ...(result.message === undefined ? {} : { message: result.message }),
                    });
                }
                catch (error) {
                    sendJson(res, 500, { error: error instanceof Error ? error.message : String(error) });
                }
            },
        },
        {
            kind: 'exact',
            path: DSH_UPGRADE_ACK_PATH,
            auth: 'required',
            handler: async (req, res) => {
                if (req.method !== 'POST') {
                    sendJson(res, 405, { error: 'method not allowed' });
                    return;
                }
                if (!guardOrigin(req, res))
                    return;
                try {
                    await readJsonBody(req);
                }
                catch {
                    sendJson(res, 400, { error: 'invalid json body' });
                    return;
                }
                try {
                    const result = service.dismiss();
                    if (result.ok) {
                        sendJson(res, 200, { cleared: true, ...(result.backupRetained === true ? { backupRetained: true } : {}) });
                        return;
                    }
                    if (result.reason === 'active') {
                        sendJson(res, 409, { error: 'upgrade_in_progress' });
                        return;
                    }
                    sendJson(res, 500, { error: 'dismiss_failed', message: result.message ?? 'could not clear the upgrade record' });
                }
                catch (error) {
                    sendJson(res, 500, { error: error instanceof Error ? error.message : String(error) });
                }
            },
        },
    ];
}
