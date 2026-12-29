/**
 * “远程访问” sub-tab: the advertised address, one-time browser-login
 * invitations (QR + copyable link) and the revocable device-session list.
 *
 * The component only reads `window.location` in the browser — the plugin is a
 * client bundle — and never persists invitation material: the token lives in
 * React state for the lifetime of the open settings panel only.
 */
import type { ReactElement } from 'react';
interface Props {
    active: boolean;
    /** True while no administrator account exists (the parent knows from status). */
    registrationPending: boolean;
}
/**
 * Render the remote-access tab content.
 * @param props - active-tab flag and whether admin registration is still pending.
 * @returns the address card, invitation card and device list.
 */
export declare function RemoteAccessPanel({ active, registrationPending }: Props): ReactElement;
export {};
