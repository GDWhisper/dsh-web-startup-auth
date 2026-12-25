/**
 * HTTP route handler and query parser for `GET /api/remote/logs`.
 *
 * Mounted outside `/api/auth/*` so it inherits upstream `auth: 'required'` and
 * `web-auth`'s session gate, matching `/api/remote/restart/*` and
 * `/api/plugin-update/*`.
 */
import { DEFAULT_EVENT_LOG_LIMIT, EVENT_LOG_LEVELS, EVENT_LOG_SOURCES, MAX_EVENT_LOG_LIMIT, MAX_EVENT_LOG_OFFSET, } from "./event-log.js";
const VALID_LEVELS = new Set(EVENT_LOG_LEVELS);
const VALID_SOURCES = new Set(EVENT_LOG_SOURCES);
const INTEGER_STRING = /^\d+$/;
const ISO_TIMESTAMP_STRING = /^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/i;
function sendJson(res, status, data, headOnly, extraHeaders) {
    res.writeHead(status, {
        'content-type': 'application/json',
        'cache-control': 'no-store',
        ...extraHeaders,
    });
    if (headOnly) {
        res.end();
        return;
    }
    res.end(JSON.stringify(data));
}
function getSingleParam(params, name) {
    const values = params.getAll(name);
    if (values.length > 1) {
        return { ok: false, error: `duplicate ${name} parameter` };
    }
    return { ok: true, value: values[0] ?? null };
}
function parseListParam(rawValues, validValues, name) {
    if (rawValues.length === 0)
        return { ok: true, value: undefined };
    const items = [];
    for (const raw of rawValues) {
        const trimmed = raw.trim();
        if (trimmed.length === 0)
            continue;
        for (const part of trimmed.split(',')) {
            const normalized = part.trim().toLowerCase();
            if (normalized.length > 0) {
                items.push(normalized);
            }
        }
    }
    if (items.length === 0)
        return { ok: true, value: undefined };
    let hasAll = false;
    const unique = [];
    const seen = new Set();
    for (const item of items) {
        if (item === 'all') {
            hasAll = true;
            continue;
        }
        if (!validValues.has(item)) {
            return { ok: false, error: `invalid ${name}: ${item}` };
        }
        if (!seen.has(item)) {
            seen.add(item);
            unique.push(item);
        }
    }
    if (hasAll)
        return { ok: true, value: undefined };
    return { ok: true, value: unique };
}
function parseTimestampParam(raw, name) {
    if (raw === null)
        return { ok: true, value: undefined };
    const trimmed = raw.trim();
    if (trimmed.length === 0)
        return { ok: true, value: undefined };
    if (INTEGER_STRING.test(trimmed)) {
        const num = Number(trimmed);
        if (!Number.isSafeInteger(num) || num < 0) {
            return { ok: false, error: `invalid ${name} timestamp` };
        }
        return { ok: true, value: num };
    }
    if (!ISO_TIMESTAMP_STRING.test(trimmed)) {
        return { ok: false, error: `invalid ${name} timestamp` };
    }
    const parsed = Date.parse(trimmed);
    if (Number.isNaN(parsed) || parsed < 0) {
        return { ok: false, error: `invalid ${name} timestamp` };
    }
    return { ok: true, value: parsed };
}
function parseBoundedIntParam(raw, name, defaultValue, min, max) {
    if (raw === null)
        return { ok: true, value: defaultValue };
    const trimmed = raw.trim();
    if (trimmed.length === 0)
        return { ok: true, value: defaultValue };
    if (!INTEGER_STRING.test(trimmed)) {
        return { ok: false, error: `invalid ${name}: must be an integer between ${min} and ${max}` };
    }
    const num = Number(trimmed);
    if (!Number.isSafeInteger(num) || num < min || num > max) {
        return { ok: false, error: `invalid ${name}: must be an integer between ${min} and ${max}` };
    }
    return { ok: true, value: num };
}
/** Validate and parse URL query parameters for `GET /api/remote/logs`. */
export function parseEventLogQuery(url) {
    const levels = parseListParam(url.searchParams.getAll('level'), VALID_LEVELS, 'level');
    if (!levels.ok)
        return levels;
    const sources = parseListParam(url.searchParams.getAll('source'), VALID_SOURCES, 'source');
    if (!sources.ok)
        return sources;
    const sinceRaw = getSingleParam(url.searchParams, 'since');
    if (!sinceRaw.ok)
        return sinceRaw;
    const since = parseTimestampParam(sinceRaw.value, 'since');
    if (!since.ok)
        return since;
    const untilRaw = getSingleParam(url.searchParams, 'until');
    if (!untilRaw.ok)
        return untilRaw;
    const until = parseTimestampParam(untilRaw.value, 'until');
    if (!until.ok)
        return until;
    if (since.value !== undefined && until.value !== undefined && since.value > until.value) {
        return { ok: false, error: 'since must be less than or equal to until' };
    }
    const limitRaw = getSingleParam(url.searchParams, 'limit');
    if (!limitRaw.ok)
        return limitRaw;
    const limit = parseBoundedIntParam(limitRaw.value, 'limit', DEFAULT_EVENT_LOG_LIMIT, 1, MAX_EVENT_LOG_LIMIT);
    if (!limit.ok)
        return limit;
    const offsetRaw = getSingleParam(url.searchParams, 'offset');
    if (!offsetRaw.ok)
        return offsetRaw;
    const offset = parseBoundedIntParam(offsetRaw.value, 'offset', 0, 0, MAX_EVENT_LOG_OFFSET);
    if (!offset.ok)
        return offset;
    return {
        ok: true,
        value: {
            ...(levels.value !== undefined ? { levels: levels.value } : {}),
            ...(sources.value !== undefined ? { sources: sources.value } : {}),
            ...(since.value !== undefined ? { sinceMs: since.value } : {}),
            ...(until.value !== undefined ? { untilMs: until.value } : {}),
            limit: limit.value,
            offset: offset.value,
        },
    };
}
/** Build the HTTP handler for `GET`/`HEAD /api/remote/logs`. */
export function createEventLogHandler(deps) {
    return (req, res) => {
        const headOnly = req.method === 'HEAD';
        if (req.method !== 'GET' && !headOnly) {
            sendJson(res, 405, { error: 'method not allowed' }, false, { allow: 'GET, HEAD' });
            return;
        }
        let url;
        try {
            url = new URL(req.url ?? '/', 'http://localhost');
        }
        catch {
            sendJson(res, 400, { error: 'invalid request url' }, headOnly);
            return;
        }
        const parsed = parseEventLogQuery(url);
        if (!parsed.ok) {
            sendJson(res, 400, { error: parsed.error }, headOnly);
            return;
        }
        try {
            const result = deps.readLogs(parsed.value);
            sendJson(res, 200, result, headOnly);
        }
        catch (error) {
            sendJson(res, 500, { error: error instanceof Error ? error.message : String(error) }, headOnly);
        }
    };
}
