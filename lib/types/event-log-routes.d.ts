/**
 * HTTP route handler and query parser for `GET /api/remote/logs`.
 *
 * Mounted outside `/api/auth/*` so it inherits upstream `auth: 'required'` and
 * `web-auth`'s session gate, matching `/api/remote/restart/*` and
 * `/api/plugin-update/*`.
 */
import type { IncomingMessage, ServerResponse } from 'node:http';
import { type EventLogQuery, type EventLogQueryResult } from './event-log.ts';
export type ParseEventLogQueryResult = {
    ok: true;
    value: EventLogQuery;
} | {
    ok: false;
    error: string;
};
export interface EventLogHandlerDeps {
    readLogs: (query: EventLogQuery) => EventLogQueryResult;
}
/** Validate and parse URL query parameters for `GET /api/remote/logs`. */
export declare function parseEventLogQuery(url: URL): ParseEventLogQueryResult;
/** Build the HTTP handler for `GET`/`HEAD /api/remote/logs`. */
export declare function createEventLogHandler(deps: EventLogHandlerDeps): (req: IncomingMessage, res: ServerResponse) => void;
