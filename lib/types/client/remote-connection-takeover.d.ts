/**
 * Takeover panel for the official “Remote connection” settings section.
 *
 * Replacing the official content slot keeps the official navigation entry
 * visible while this package owns the remote-access flow. The official
 * Device management extension is shadowed in its list slot by
 * `EmptyRemoteConnectionExtension`; this component stays purely presentational.
 */
import type { ReactElement } from 'react';
/**
 * Render the takeover notice in place of the official Remote connection panel.
 * @returns The visible substitution for the official settings content.
 */
export declare function RemoteConnectionTakeover(): ReactElement;
