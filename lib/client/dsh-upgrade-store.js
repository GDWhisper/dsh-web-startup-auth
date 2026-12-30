/**
 * Browser half of the DSH host upgrade channel (pure TS, no React).
 *
 * Wraps `/api/dsh-upgrade/{check,status,apply,ack}` with a ten-minute check
 * throttle, shared in-flight reads, an apply re-entry guard, and defensive
 * parsing of every response shape so a partially upgraded server cannot make
 * the settings card render an unfounded claim.
 */
import { localeFetchHeaders, t as translate } from "./i18n.js";
export const DSH_UPGRADE_CHECK_PATH = '/api/dsh-upgrade/check';
export const DSH_UPGRADE_STATUS_PATH = '/api/dsh-upgrade/status';
export const DSH_UPGRADE_APPLY_PATH = '/api/dsh-upgrade/apply';
export const DSH_UPGRADE_ACK_PATH = '/api/dsh-upgrade/ack';
const CHECK_TTL_MS = 10 * 60 * 1000;
const CHECK_STATUSES = new Set([
    'unsupported', 'current', 'available', 'blocked', 'applying', 'busy', 'failed',
]);
const REASONS = new Set([
    'missing_app_exit', 'random_port', 'exit_mode',
    'no_install_anchor', 'unreadable_install', 'linked_install', 'unmanaged_install',
    'plugin-incompatible', 'rollback-unavailable', 'target-unavailable',
    'restart_in_progress', 'plugin_update_in_progress', 'plugin-manifest-unreadable',
    'no_plugin_manager', 'no_registry',
    'host-version-unavailable',
]);
const FAILURE_REASONS = new Set([
    'parent-timeout', 'worker-start', 'target-not-stopped', 'rollback-failed', 'worker-error', 'worker-lost',
]);
const PHASES = new Set([
    'prepared', 'backing-up', 'installing', 'verifying', 'restarting', 'rolling-back',
    'succeeded', 'rolled-back', 'failed',
]);
const PLUGIN_FIX_KINDS = new Set(['upgrade-plugin', 'wait-plugin', 'source-install', 'unknown']);
const TERMINAL_PHASES = new Set(['succeeded', 'rolled-back', 'failed']);
export function isDshUpgradeTerminalPhase(phase) {
    return TERMINAL_PHASES.has(phase);
}
function asRecord(value) {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
        ? value
        : {};
}
function asReason(value) {
    return typeof value === 'string' && REASONS.has(value)
        ? value
        : undefined;
}
function asCapability(value) {
    const row = asRecord(value);
    if (typeof row.supported !== 'boolean')
        return undefined;
    const reason = asReason(row.reason);
    return {
        supported: row.supported,
        ...(reason === undefined ? {} : { reason }),
        ...(row.manager === 'npm' || row.manager === 'pnpm' ? { manager: row.manager } : {}),
    };
}
/** Parse one journal record from a JSON answer; undefined when malformed. */
export function sanitizeDshUpgradeRecord(value) {
    const row = asRecord(value);
    if (typeof row.id !== 'string' || row.id === '')
        return undefined;
    if (typeof row.phase !== 'string' || !PHASES.has(row.phase))
        return undefined;
    if (typeof row.from !== 'string' || typeof row.to !== 'string')
        return undefined;
    if (typeof row.startedAt !== 'string' || typeof row.updatedAt !== 'string')
        return undefined;
    return {
        id: row.id,
        phase: row.phase,
        from: row.from,
        to: row.to,
        startedAt: row.startedAt,
        updatedAt: row.updatedAt,
        ...(typeof row.workerPid === 'number' ? { workerPid: row.workerPid } : {}),
        ...(typeof row.message === 'string' ? { message: row.message } : {}),
        ...(typeof row.logFile === 'string' ? { logFile: row.logFile } : {}),
        ...(typeof row.finishedAt === 'string' ? { finishedAt: row.finishedAt } : {}),
        ...(row.notified === true ? { notified: true } : {}),
        ...(typeof row.failure === 'string' && FAILURE_REASONS.has(row.failure)
            ? { failure: row.failure }
            : {}),
        ...(typeof row.storageBackupFiles === 'number' && Number.isInteger(row.storageBackupFiles) && row.storageBackupFiles >= 0
            ? { storageBackupFiles: row.storageBackupFiles }
            : {}),
        ...(row.storageRestored === true ? { storageRestored: true } : {}),
    };
}
/** Parse the check answer; undefined when the minimum contract is missing. */
export function parseDshUpgradeCheckState(value) {
    const row = asRecord(value);
    if (typeof row.status !== 'string' || !CHECK_STATUSES.has(row.status))
        return undefined;
    if (typeof row.current !== 'string')
        return undefined;
    const capability = asCapability(row.capability);
    if (capability === undefined)
        return undefined;
    const upgrade = row.upgrade === undefined ? undefined : sanitizeDshUpgradeRecord(row.upgrade);
    const reason = asReason(row.reason);
    const dshRanges = Array.isArray(row.dshRanges)
        ? row.dshRanges.filter((range) => typeof range === 'string')
        : undefined;
    const registries = Array.isArray(row.registries)
        ? row.registries.filter((registry) => typeof registry === 'string')
        : undefined;
    const pluginFix = typeof row.pluginFix === 'string' && PLUGIN_FIX_KINDS.has(row.pluginFix)
        ? row.pluginFix
        : undefined;
    const latestPluginDshRanges = Array.isArray(row.latestPluginDshRanges)
        ? row.latestPluginDshRanges.filter((range) => typeof range === 'string')
        : undefined;
    return {
        status: row.status,
        current: row.current,
        capability,
        ...(upgrade === undefined ? {} : { upgrade }),
        ...(typeof row.latest === 'string' ? { latest: row.latest } : {}),
        ...(row.channel === 'latest' || row.channel === 'next' ? { channel: row.channel } : {}),
        ...(typeof row.publishedAt === 'string' ? { publishedAt: row.publishedAt } : {}),
        ...(reason === undefined ? {} : { reason }),
        ...(typeof row.message === 'string' ? { message: row.message } : {}),
        ...(dshRanges === undefined ? {} : { dshRanges }),
        ...(typeof row.pluginVersion === 'string' ? { pluginVersion: row.pluginVersion } : {}),
        ...(typeof row.nodeRange === 'string' ? { nodeRange: row.nodeRange } : {}),
        ...(typeof row.nodeVersion === 'string' ? { nodeVersion: row.nodeVersion } : {}),
        ...(row.warning === 'node-incompatible' ? { warning: 'node-incompatible' } : {}),
        ...(registries === undefined ? {} : { registries }),
        ...(pluginFix === undefined ? {} : { pluginFix }),
        ...(typeof row.latestPluginVersion === 'string' ? { latestPluginVersion: row.latestPluginVersion } : {}),
        ...(latestPluginDshRanges === undefined ? {} : { latestPluginDshRanges }),
    };
}
/** Parse the cheap polling answer; undefined when malformed. */
export function parseDshUpgradeStatusState(value) {
    const row = asRecord(value);
    if (typeof row.current !== 'string')
        return undefined;
    if (typeof row.active !== 'boolean')
        return undefined;
    const capability = asCapability(row.capability);
    if (capability === undefined)
        return undefined;
    const upgrade = row.upgrade === undefined ? undefined : sanitizeDshUpgradeRecord(row.upgrade);
    return {
        current: row.current,
        capability,
        active: row.active,
        ...(upgrade === undefined ? {} : { upgrade }),
    };
}
/**
 * User-facing explanation for plugin-incompatible. Only tells the user to
 * upgrade the plugin when the registry pre-flight actually confirmed that
 * npm's offered plugin release supports the target DSH version.
 */
export function formatPluginIncompatibleReason(state, locale) {
    const ranges = state?.dshRanges;
    const rangeText = ranges !== undefined && ranges.length > 0
        ? (locale === 'en' ? ` (${ranges.join(' && ')})` : `（${ranges.join(' && ')}）`)
        : '';
    const currentText = state?.pluginVersion !== undefined
        ? (locale === 'en' ? ` (v${state.pluginVersion})` : `（v${state.pluginVersion}）`)
        : '';
    const targetText = state?.latest === undefined
        ? translate('dshUpgrade.incompat.targetDefault', undefined, locale)
        : translate('dshUpgrade.incompat.targetVersion', { version: state.latest }, locale);
    const head = translate('dshUpgrade.incompat.head', { target: targetText, current: currentText, range: rangeText }, locale);
    if (state?.pluginFix === 'upgrade-plugin' && state.latestPluginVersion !== undefined) {
        return translate('dshUpgrade.incompat.upgradePlugin', { head, latest: state.latestPluginVersion }, locale);
    }
    if (state?.pluginFix === 'source-install') {
        return translate('dshUpgrade.incompat.sourceInstall', { head }, locale);
    }
    if (state?.pluginFix === 'wait-plugin') {
        const verText = state.latestPluginVersion !== undefined
            ? (locale === 'en' ? ` (v${state.latestPluginVersion})` : `（v${state.latestPluginVersion}）`)
            : '';
        return translate('dshUpgrade.incompat.waitPlugin', { head, latest: verText }, locale);
    }
    return translate('dshUpgrade.incompat.unknown', { head }, locale);
}
/**
 * Soft advisory for a target whose declared `engines.node` excludes the
 * running Node. Never blocks upgrade; explains official declared range, that
 * npm does not hard-enforce it, and that the worker reuses current Node binary.
 */
export function formatNodeWarning(state, locale) {
    return translate('dshUpgrade.nodeWarning', {
        range: state.nodeRange ?? (locale === 'en' ? 'a newer version' : '更高版本'),
        current: state.nodeVersion ?? (locale === 'en' ? 'unknown' : '未知'),
    }, locale);
}
export class DshUpgradeClient {
    fetchImpl;
    now;
    state;
    fetchedAt = 0;
    inflight;
    lastCheckError;
    applying = false;
    generation = 0;
    constructor(options = {}) {
        this.fetchImpl = options.fetchImpl ?? ((input, init) => globalThis.fetch(input, init));
        this.now = options.now ?? Date.now;
    }
    currentState() {
        return this.state;
    }
    lastError() {
        return this.lastCheckError;
    }
    /** Read the check state, throttled to ten minutes unless `force`. */
    async check(force = false) {
        if (this.inflight !== undefined)
            return this.inflight;
        if (!force && this.state !== undefined && this.now() - this.fetchedAt < CHECK_TTL_MS) {
            return this.state;
        }
        this.lastCheckError = undefined;
        const generation = this.generation;
        const read = (async () => {
            try {
                const response = await this.fetchImpl(DSH_UPGRADE_CHECK_PATH, {
                    credentials: 'same-origin',
                    cache: 'no-store',
                    headers: localeFetchHeaders(),
                });
                if (!response.ok) {
                    let detail = '';
                    try {
                        const body = asRecord(await response.json());
                        if (typeof body.error === 'string' && body.error.trim() !== '')
                            detail = `：${body.error.trim()}`;
                    }
                    catch {
                        // Non-JSON error body; keep the status alone.
                    }
                    this.lastCheckError = `HTTP ${String(response.status)}${detail}`;
                    return undefined;
                }
                const state = parseDshUpgradeCheckState(await response.json());
                if (generation !== this.generation)
                    return undefined;
                if (state === undefined) {
                    this.lastCheckError = translate('update.invalidResponse');
                    return undefined;
                }
                this.state = state;
                this.fetchedAt = this.now();
                return state;
            }
            catch (error) {
                this.lastCheckError = error instanceof Error && error.message.trim() !== ''
                    ? error.message.trim()
                    : translate('update.networkError');
                return undefined;
            }
        })();
        this.inflight = read;
        try {
            return await read;
        }
        finally {
            if (this.inflight === read)
                this.inflight = undefined;
        }
    }
    /** Request the host upgrade; only `accepted` starts the worker. */
    async apply(version) {
        if (this.applying)
            return { kind: 'refused', status: 0, error: 'apply_in_progress' };
        this.applying = true;
        this.generation += 1;
        try {
            const response = await this.fetchImpl(DSH_UPGRADE_APPLY_PATH, {
                method: 'POST',
                credentials: 'same-origin',
                cache: 'no-store',
                headers: localeFetchHeaders({ 'content-type': 'application/json' }),
                body: JSON.stringify({ version }),
            });
            if (response.status === 202) {
                this.state = undefined;
                this.fetchedAt = 0;
                return { kind: 'accepted' };
            }
            const body = asRecord(await response.json().catch(() => ({})));
            return {
                kind: 'refused',
                status: response.status,
                ...(typeof body.error === 'string' ? { error: body.error } : {}),
                ...(asReason(body.reason) === undefined ? {} : { reason: asReason(body.reason) }),
                ...(typeof body.message === 'string' ? { message: body.message } : {}),
            };
        }
        catch (error) {
            // The response never arrived; the server may already have exited and the
            // worker may be running, so the card treats this as "possibly accepted".
            return { kind: 'unknown', message: error instanceof Error ? error.message : String(error) };
        }
        finally {
            this.generation += 1;
            this.applying = false;
        }
    }
    /** Clear a terminal outcome banner. */
    async dismiss() {
        try {
            const response = await this.fetchImpl(DSH_UPGRADE_ACK_PATH, {
                method: 'POST',
                credentials: 'same-origin',
                cache: 'no-store',
                headers: localeFetchHeaders({ 'content-type': 'application/json' }),
                body: '{}',
            });
            if (response.ok) {
                this.state = this.state === undefined ? undefined : { ...this.state, upgrade: undefined };
                return { kind: 'cleared' };
            }
            if (response.status === 409)
                return { kind: 'active' };
            const body = asRecord(await response.json().catch(() => ({})));
            return { kind: 'failed', ...(typeof body.message === 'string' ? { message: body.message } : {}) };
        }
        catch (error) {
            return { kind: 'failed', message: error instanceof Error ? error.message : String(error) };
        }
    }
}
