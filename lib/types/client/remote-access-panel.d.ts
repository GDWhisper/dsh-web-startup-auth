/**
 * “远程访问” sub-tab: the advertised address, one-time browser-login
 * invitations (QR + copyable link) and the revocable device-session list.
 *
 * The component only reads `window.location` in the browser — the plugin is a
 * client bundle — and never persists invitation material: the token lives in
 * React state for the lifetime of the open settings panel only.
 */
import type { ReactElement } from 'react';
import { type UiLocale } from './i18n.ts';
interface RemoteDevice {
    id: string;
    browser?: string;
    browserVersion?: string;
    platform?: string;
    platformVersion?: string;
    model?: string;
    kind?: 'phone' | 'tablet' | 'desktop' | 'browser';
    deviceId?: string;
    origin?: string;
    current: boolean;
    online: boolean;
    createdAt: number;
    expiresAt: number;
}
interface Props {
    active: boolean;
    /** True while no administrator account exists (the parent knows from status). */
    registrationPending: boolean;
}
/** Device fields used by the row's secondary line. */
export type DeviceMetaInput = Pick<RemoteDevice, 'current' | 'origin' | 'createdAt' | 'expiresAt'>;
/**
 * Secondary line of a device row. A loopback-adopted row's ledger record
 * carries the lifetime of its `dsh_sid` cookie, but that cookie does not bound
 * the implicit loopback trust: when it expires the browser is adopted again on
 * its next handshake while loopback login stays off. Printing that date on a
 * 「本机免登录」 row would therefore claim an expiry that does not exist, and
 * `createdAt` is an adoption timestamp rather than a login.
 */
export declare function deviceMeta(device: DeviceMetaInput, format?: (ms: number) => string, locale?: UiLocale): string;
/**
 * Render the remote-access tab content.
 * @param props - active-tab flag and whether admin registration is still pending.
 * @returns the address card, invitation card and device list.
 */
export declare function RemoteAccessPanel({ active, registrationPending }: Props): ReactElement;
export {};
