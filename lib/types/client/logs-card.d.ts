/**
 * Event log viewer card for the settings panel ("日志" sub-tab).
 *
 * Lazily loads `GET /api/remote/logs` the first time the sub-tab becomes
 * active, cancels superseded requests via `AbortController`, and renders every
 * field through React text nodes (never `dangerouslySetInnerHTML`).
 */
import type { ReactElement } from 'react';
export interface LogsCardProps {
    /** Whether the event logs sub-tab is currently visible. */
    active: boolean;
}
export declare function LogsCard({ active }: LogsCardProps): ReactElement;
