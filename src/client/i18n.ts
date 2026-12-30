/**
 * Client-side Chinese / English localization for `dsh-web-startup-auth`.
 *
 * Uses DSH's official `locale` service when available (`ctx.get('locale')`)
 * without making it a hard `inject` dependency, so older runtimes continue
 * to work. When the service is absent, the browser's `navigator.language`
 * picks `zh` or `en`; non-browser environments (unit tests) default to `zh`
 * unless explicitly overridden via `setUiLocale`.
 */

import { useSyncExternalStore } from 'react'
import {
  formatTemplate,
  intlLocaleFor,
  LOCALE_HEADER,
  normalizeLocaleTag,
  type UiLocale,
} from '../i18n.ts'

export type { UiLocale } from '../i18n.ts'

/** Namespace registered with DSH's `dsh-client-locale` service. */
export const CLIENT_LOCALE_NS = 'webStartupAuth'

/** English dictionary — source of truth for the allowed message keys. */
export const EN_MESSAGES = {
  // Section & tabs
  'section.label': 'Remote & Auth',
  'section.title': 'Remote & Auth',
  'section.subtitle': 'Manage administrator account, remote access, sign-in protection, and service status.',
  'tabs.ariaLabel': 'Remote & Auth sections',
  'tabs.account': 'Account & Security',
  'tabs.remote': 'Remote Access',
  'tabs.updates': 'Updates & Service',
  'tabs.logs': 'Logs',
  'tabs.newBadgeAria': 'Update available',
  'tabs.restartDotAria': 'Restart required',
  'about.version': 'dsh-web-startup-auth · v{version}',
  'about.githubAria': 'Open this plugin repository on GitHub',

  // Official Remote connection takeover
  'takeover.title': 'Remote features are managed by "Remote & Auth"',
  'takeover.copy': 'The official "Remote connection" panel is disabled on this instance. Access address, one-time QR/login links, device pairing, and device management are provided by "Remote & Auth" under "Remote & Auth → Remote Access".',
  'takeover.note': 'This entry only shows a notice by default. You can temporarily unlock it to view the official UI; refreshing or leaving Settings restores the takeover.',
  'takeover.unlock': 'Unlock',
  'takeover.hint': 'Applies to this page view only',

  // Account & Security
  'account.needsAdminTitle': 'No administrator account configured',
  'account.needsAdminDesc': 'Complete initial registration before enabling loopback sign-in or puzzle verification.',
  'account.goRegister': 'Set up administrator account',
  'account.groupTitle': 'Account',
  'account.adminFallback': 'Administrator',
  'account.statusLoggedIn': 'Signed in: {username}',
  'account.statusAdmin': 'Administrator account: {username}',
  'account.statusLabel': 'Sign-in status',
  'account.statusLoadFailed': 'Unable to read sign-in status. Reopen this settings page to retry.',
  'account.statusLoading': 'Loading sign-in status…',
  'account.statusAuthedDesc': 'This browser has an authenticated administrator session.',
  'account.statusUnauthedDesc': 'You are not signed in, or your session has expired.',
  'account.statusLoopbackDesc': 'Loopback access skips sign-in. Enable "Require loopback sign-in" below to enforce authentication.',
  'account.logout': 'Sign out',
  'account.logoutConfirmAria': 'Confirm sign out',
  'account.logoutConfirmText': 'Signing out will return you to the sign-in page.',
  'account.logoutConfirmBtn': 'Confirm sign out',
  'account.goLogin': 'Go to sign-in',
  'account.logoutFailed': 'Sign-out failed. Please try again.',

  'username.title': 'Change username',
  'username.desc': 'Update the administrator username. Requires the current password.',
  'username.newLabel': 'New username',
  'username.currentPwdLabel': 'Current password',
  'username.submit': 'Change username',
  'username.ok': 'Username updated',

  'password.title': 'Change password',
  'password.desc': 'Update the administrator password. Requires the current password.',
  'password.currentLabel': 'Current password',
  'password.newLabel': 'New password',
  'password.confirmLabel': 'Confirm new password',
  'password.submit': 'Change password',
  'password.mismatch': 'The two new passwords do not match',
  'password.ok': 'Password updated',

  'common.cancel': 'Cancel',
  'common.retry': 'Retry',
  'common.refresh': 'Refresh',
  'common.close': 'Close',
  'common.updateFailed': 'Update failed. Please try again.',
  'common.needsAdminRedirect': 'No administrator account exists yet. Redirecting to registration…',

  'policy.groupTitle': 'Authentication policy',
  'policy.loopbackTitle': 'Require loopback sign-in',
  'policy.loopbackNeedsAdmin': 'Set up an administrator account to enable this switch. Once enabled, loopback addresses must also sign in.',
  'policy.loopbackLoading': 'Loading sign-in requirement…',
  'policy.loopbackDesc': 'When enabled, local loopback addresses require sign-in. Recommended on shared hosts where other local users should not bypass authentication.',
  'policy.loopbackEnabledRedirect': 'Enabled: loopback addresses now require sign-in. Redirecting to sign-in…',
  'policy.loopbackEnabled': 'Enabled: loopback addresses require sign-in',
  'policy.loopbackDisabled': 'Disabled: loopback access skips sign-in',

  'policy.challengeTitle': 'Login puzzle verification',
  'policy.challengeDesc': 'Added by popular request as a useless anti-bot puzzle — toggle it on for fun XD',
  'policy.challengeNeedsAdmin': 'Set up an administrator account before enabling.',
  'policy.challengeLoading': 'Loading setting…',
  'policy.challengeEnabled': 'Enabled: puzzle verification will appear on sign-in',
  'policy.challengeDisabled': 'Disabled: puzzle verification will not appear on sign-in',

  'policy.sessionTitle': 'Session lifetime',
  'policy.sessionDesc': 'Number of days a sign-in session cookie remains valid. Changes apply to new sessions only.',
  'policy.sessionLoading': 'Loading…',
  'policy.sessionDays': '{days} days',
  'policy.sessionSaved': 'Saved: session lifetime set to {days} days (applies to new sessions)',

  // Remote Access panel
  'remote.loading': 'Loading remote access status…',
  'remote.loadExpired': 'Your session has expired. Please sign in again.',
  'remote.loadTimeout': 'Timed out while loading remote access status. Please retry.',
  'remote.loadFailed': 'Unable to load remote access status. Please retry.',
  'remote.addressTitle': 'Access address',
  'remote.addressPublic': 'Public access address',
  'remote.addressCurrent': 'Current access address',
  'remote.addressUnparsed': 'Unable to parse current access address.',
  'remote.addressUnusable': 'The current address is loopback or wildcard, which another device cannot reach. Open via a LAN IP or pass --public-url at startup.',
  'remote.addressHttpWarn': 'This connection uses plain HTTP. Sign-in credentials travel unencrypted — use only on a trusted LAN or configure HTTPS.',
  'remote.addressCopy': 'Copy address',
  'remote.addressCopied': 'Copied access address.',
  'remote.copyFailed': 'Copy failed. Please select and copy manually.',

  'remote.inviteTitle': 'One-time sign-in',
  'remote.inviteLabel': 'QR code / login link',
  'remote.inviteDesc': 'Scan or open the link on another device to sign in once. Invitations are single-use and valid for 2 minutes by default.',
  'remote.inviteNeedsAdmin': 'Set up an administrator account before generating an invitation.',
  'remote.inviteBadAddress': 'The current access address cannot be used from another device. Fix the address first.',
  'remote.inviteGenerating': 'Generating…',
  'remote.inviteRegenerate': 'Regenerate',
  'remote.inviteGenerate': 'Generate QR code',
  'remote.inviteQrAria': 'One-time sign-in QR code',
  'remote.inviteRemaining': 'Valid for {remaining}, single use only.',
  'remote.inviteCopy': 'Copy login link',
  'remote.inviteCopied': 'Copied one-time login link.',
  'remote.inviteExpired': 'The one-time login link expired. Please generate a new one.',
  'remote.inviteCancelled': 'Cancelled the one-time login link.',
  'remote.inviteCreateFailed': 'Failed to generate login link. Please try again.',
  'remote.inviteCancelFailed': 'Failed to cancel login link. Please try again.',

  'remote.pairingTitle': 'Pairing requests',
  'remote.pairingLabel': 'Pending pairing requests',
  'remote.pairingDesc': 'Click "Request device pairing" on the other device\'s sign-in page, confirm both screens show the same code, then approve. Requests expire after 5 minutes and sign the browser in directly.',
  'remote.pairingNeedsAdmin': 'Set up an administrator account before managing pairing requests.',
  'remote.pairingWarn': 'Approving grants that browser full access to this app, including approving other devices. Verify the code matches the other screen.',
  'remote.pairingEmptyTitle': 'No pending pairing requests',
  'remote.pairingEmptyDesc': 'When another device starts pairing from the sign-in page, its code and source IP will appear here.',
  'remote.pairingWaiting': 'Awaiting approval',
  'remote.pairingMeta': 'Source IP {ip} · ~{remaining} left',
  'remote.pairingUnknownIp': 'Unknown',
  'remote.pairingDeny': 'Deny',
  'remote.pairingApprove': 'Approve',
  'remote.pairingProcessing': 'Processing…',
  'remote.pairingApproved': 'Pairing approved. Waiting for the other browser to sign in.',
  'remote.pairingDenied': 'Pairing request denied.',
  'remote.pairingGone': 'This request has expired or is no longer pending.',
  'remote.pairingDecideFailed': 'Could not confirm the decision. Refresh the list and retry.',
  'remote.pairingLoadTimeout': 'Timed out while loading pairing requests. Please retry.',
  'remote.pairingLoadFailed': 'Unable to load pairing requests. Please retry.',

  'remote.devicesTitle': 'Devices',
  'remote.devicesEmptyTitle': 'No managed devices yet',
  'remote.devicesEmptyDesc': 'Sessions appear here after signing in with an administrator account.',
  'remote.deviceUnknown': 'Unknown device',
  'remote.deviceCurrent': 'Current device',
  'remote.deviceLoopbackTag': 'Loopback bypass',
  'remote.deviceOnline': 'Online',
  'remote.deviceOffline': 'Offline',
  'remote.deviceWhoCurrent': 'This browser',
  'remote.deviceWhoLoopback': 'Local browser',
  'remote.deviceWhoOther': 'Other device',
  'remote.deviceMetaLoopback': '{who} · Recorded {created} · No expiry for loopback bypass',
  'remote.deviceMetaNormal': '{who} · Signed in {created} · Expires {expires}',
  'remote.deviceCancelLogoutAria': 'Cancel signing out {device}',
  'remote.deviceConfirmLogoutAria': 'Confirm signing out {device}',
  'remote.deviceConfirmLogout': 'Confirm',
  'remote.deviceLogoutAria': 'Sign out {device}',
  'remote.deviceLogout': 'Sign out',
  'remote.deviceLogoutOk': 'Signed out {device}.',
  'remote.deviceLogoutFailed': 'Failed to sign out device. Please try again.',
  'remote.adoptedNotice': 'This browser is now tracked in the session ledger. Refresh if online status looks stale.',
  'remote.loopbackHint': 'Devices tagged "Loopback bypass" cannot be signed out here. To require local sign-in, enable "Require loopback sign-in" under Account & Security.',
  'remote.unmanagedHint': 'This browser\'s session is not yet tracked in the ledger. Refresh or sign in again to manage it here.',

  // Plugin Update card
  'update.title': 'Plugin update',
  'update.check': 'Check for updates',
  'update.checking': 'Checking for updates…',
  'update.reading': 'Reading update status…',
  'update.loadFailed': 'Unable to read update status. Click "Check for updates" to retry.',
  'update.loadFailedWithReason': 'Unable to read update status ({reason}). Please try again later.',
  'update.loadFailedRetryReason': 'Unable to read update status ({reason}). Click "Check for updates" to retry.',
  'update.currentStatus': 'Current status',
  'update.upToDate': 'Already on the latest version v{version}',
  'update.available': 'New version v{latest} available (current v{current})',
  'update.applying': 'Updating plugin…',
  'update.restartRequired': 'Installed v{version}. Click "Restart dsh web" to apply.',
  'update.sourceInstall': 'Installed from local source / link. Update manually in your terminal and restart.',
  'update.notInstalled': 'Installed plugin package not detected.',
  'update.managed': 'This plugin is managed by the host and cannot be upgraded here.',
  'update.unsupported': 'This host does not support in-plugin upgrades. Please update manually.',
  'update.busy': 'Host is busy. Please try again later.',
  'update.error': 'Update check failed',
  'update.errorWithMessage': 'Update check failed: {message}',
  'update.upgradeTo': 'Upgrade to v{version}',
  'update.confirmText': 'Proceed with upgrade? Runs pnpm add in the profile directory; restart dsh web afterwards to take effect.',
  'update.confirmBtn': 'Confirm upgrade',
  'update.notesTitle': 'Release notes',
  'update.notesDesc': 'View changelog for v{version}.',
  'update.notesHide': 'Hide release notes',
  'update.notesShow': 'View release notes',
  'update.notesLoading': 'Loading release notes…',
  'update.notesTruncated': 'Release notes were truncated. Open the release page for full details.',
  'update.notesEmpty': 'No release notes text yet. ',
  'update.notesOpenGithub': 'Open GitHub release page',
  'update.httpError': 'HTTP {status}{detail}',
  'update.requestFailed': 'Request failed',
  'update.invalidResponse': 'Invalid response format',
  'update.networkError': 'Network request failed',

  // DSH Host Upgrade card
  'dshUpgrade.title': 'DSH upgrade',
  'dshUpgrade.check': 'Check for updates',
  'dshUpgrade.checking': 'Checking DSH versions…',
  'dshUpgrade.reading': 'Reading DSH upgrade status…',
  'dshUpgrade.loadFailed': 'Unable to read DSH upgrade status. Click "Check for updates" to retry.',
  'dshUpgrade.loadFailedReason': 'Unable to read DSH upgrade status ({reason}). Please try again later.',
  'dshUpgrade.loadFailedRetryReason': 'Unable to read DSH upgrade status ({reason}). Click "Check for updates" to retry.',
  'dshUpgrade.waiting': 'Upgrading DSH and restarting service. Waiting for recovery…',
  'dshUpgrade.timeout': 'Service did not recover within 15 minutes. Check your terminal, logs, or run dsh web status; you can also click "Check for updates".',
  'dshUpgrade.currentSuffix': ' (current v{version})',
  'dshUpgrade.descSupported': '{manager} global install · Upgrading replaces global @deepseek-ai/dsh and restarts automatically.',
  'dshUpgrade.descUnsupported': '{manager} global install; automatic upgrades are unavailable in this environment.',
  'dshUpgrade.descNeedGlobal': 'Requires a global npm/pnpm install of DSH (self-respawn mode) for automatic upgrades.',
  'dshUpgrade.reason.missingAppExit': 'The host does not support exit/restart, so automatic upgrades are unavailable.',
  'dshUpgrade.reason.randomPort': 'Running on a random port (--port 0) or not listening normally; automatic upgrades are disabled.',
  'dshUpgrade.reason.exitMode': 'Running in external-supervisor exit mode (DSH_WEB_RESTART_MODE=exit). Use self-respawn mode or upgrade manually.',
  'dshUpgrade.reason.noInstallAnchor': 'Cannot locate the DSH installation directory. Upgrade manually and restart.',
  'dshUpgrade.reason.unreadableInstall': 'Cannot read DSH installation metadata. Upgrade manually and restart.',
  'dshUpgrade.reason.linkedInstall': 'DSH is linked (npm/pnpm link). Update the linked source directory and restart.',
  'dshUpgrade.reason.unmanagedInstall': 'No global npm/pnpm DSH install detected (e.g. bundled desktop runtime). Upgrade manually.',
  'dshUpgrade.reason.restartInProgress': 'Service is restarting or stopping. Please try again later.',
  'dshUpgrade.reason.pluginUpdateInProgress': 'A plugin update is in progress. Please try again later.',
  'dshUpgrade.reason.pluginManifestUnreadable': 'Cannot read this plugin\'s DSH compatibility range. Upgrade blocked to avoid breaking the plugin; reinstall and retry.',
  'dshUpgrade.reason.noPluginManager': 'Cannot read host registry configuration right now.',
  'dshUpgrade.reason.noRegistry': 'No npm registry is configured.',
  'dshUpgrade.reason.hostVersionUnavailable': 'Cannot determine the running DSH version (needed for health checks). Upgrade manually in your terminal.',
  'dshUpgrade.reason.currentVersionMissing': 'Current version{version} is unavailable in the registry, so automatic rollback cannot be guaranteed. Upgrade blocked.',
  'dshUpgrade.reason.targetVersionMissing': 'Target version{version} is unavailable in the registry. Please try again later.',
  'dshUpgrade.channelOfficial': 'official',
  'dshUpgrade.upToDate': 'Already on the latest available version v{version} ({channel} channel).',
  'dshUpgrade.available': 'New version v{latest} available (current v{current}, {channel} channel).',
  'dshUpgrade.blocked': 'Found v{latest}, but automatic upgrade is blocked: {reason}',
  'dshUpgrade.blockedFallback': 'Pre-flight check failed.',
  'dshUpgrade.unsupportedFallback': 'Automatic upgrade is unavailable in this environment.',
  'dshUpgrade.applying': 'Upgrading DSH and restarting service…',
  'dshUpgrade.error': 'Update check failed.',
  'dshUpgrade.errorWithMessage': 'Update check failed: {message}',
  'dshUpgrade.upgradeTo': 'Upgrade to v{version}',
  'dshUpgrade.confirmDesc': 'This stops the service, installs @deepseek-ai/dsh@{version} globally, and restarts. Connections will drop for several minutes. Storage files are backed up first and restored if rollback is needed to v{current}.',
  'dshUpgrade.confirmBtn': 'Upgrade and restart',
  'dshUpgrade.dismissing': 'Clearing…',
  'dshUpgrade.dismiss': 'Got it',
  'dshUpgrade.dismissBusy': 'Upgrade is still running and cannot be dismissed yet.',
  'dshUpgrade.dismissFailed': 'Failed to clear upgrade record. Please retry.',
  'dshUpgrade.dismissFailedMsg': 'Failed to clear upgrade record: {message}',
  'dshUpgrade.applyFailed': 'Upgrade request failed: {message}',
  'dshUpgrade.result.succeeded': 'Upgraded from v{from} to v{to}',
  'dshUpgrade.result.rolledBack': 'Upgrade to v{to} failed; automatically rolled back to v{from}',
  'dshUpgrade.result.parentTimeoutTitle': 'Upgrade to v{to} did not run (no files changed)',
  'dshUpgrade.result.parentTimeoutDetail': 'Timed out waiting for the current DSH process to exit. Confirm whether the old service is still running.',
  'dshUpgrade.result.workerStartTitle': 'Upgrade to v{to} could not start; current service is unaffected',
  'dshUpgrade.result.workerStartDetail': 'Background upgrade worker failed to start or respond. You can retry later.',
  'dshUpgrade.result.targetNotStoppedTitle': 'Upgrade to v{to} failed; new service did not stop for rollback',
  'dshUpgrade.result.rollbackFailedTitle': 'Upgrade to v{to} failed and rollback could not restore the old version',
  'dshUpgrade.result.rollbackFailedDetail': '{message} Clicking "Got it" only hides this notice; the .storage-backup directory is kept for manual recovery.',
  'dshUpgrade.result.rollbackFailedFallback': 'Run dsh web status in your terminal and inspect the upgrade log.',
  'dshUpgrade.result.unknownTitle': 'Upgrade to v{to} failed (unknown state)',
  'dshUpgrade.result.workerLostTitle': 'Upgrade to v{to} was interrupted (unknown state)',
  'dshUpgrade.result.workerLostDetail': 'Upgrade worker exited early. Check service status and upgrade log in your terminal.',
  'dshUpgrade.result.failedTitle': 'Upgrade to v{to} failed',
  'dshUpgrade.result.failedDetail': 'Check the upgrade log or run dsh web status to confirm service state.',
  'dshUpgrade.applyErr.upgradeInProgress': 'A DSH upgrade is already in progress. Please wait.',
  'dshUpgrade.applyErr.restartInProgress': 'Service is restarting or stopping. Please try again later.',
  'dshUpgrade.applyErr.versionChanged': 'Available version changed. Click "Check for updates" and retry.',
  'dshUpgrade.applyErr.versionNotNewer': 'That version is not newer than the running DSH version.',
  'dshUpgrade.applyErr.invalidVersion': 'Invalid target version format. Check for updates again.',
  'dshUpgrade.applyErr.startFailed': 'Could not start upgrade. Please try again later.',
  'dshUpgrade.applyErr.startFailedMsg': 'Could not start upgrade: {message}',
  'dshUpgrade.applyErr.workerNotReady': 'Background upgrade worker failed to start; current service is unaffected. Retry or check upgrade logs.',
  'dshUpgrade.applyErr.checkFailed': 'Update check failed. Please try again later.',
  'dshUpgrade.applyErr.checkFailedMsg': 'Update check failed: {message}',
  'dshUpgrade.applyErr.rejected': 'Upgrade request was rejected. Please try again later.',
  'dshUpgrade.applyErr.rejectedMsg': 'Upgrade request was rejected: {message}',
  'dshUpgrade.incompat.targetDefault': 'Target version',
  'dshUpgrade.incompat.targetVersion': 'Target version v{version}',
  'dshUpgrade.incompat.head': '{target} is outside the compatibility range of this plugin{current}{range}. ',
  'dshUpgrade.incompat.upgradePlugin': '{head}The latest plugin v{latest} on npm supports it — upgrade the plugin here and restart first, then upgrade DSH.',
  'dshUpgrade.incompat.sourceInstall': '{head}This plugin is installed from local source / link, so in-page plugin upgrades do not apply. Update and rebuild the plugin (or switch to npm) first, or upgrade DSH manually in your terminal.',
  'dshUpgrade.incompat.waitPlugin': '{head}Even the latest plugin{latest} on npm does not support this DSH version yet. Wait for a compatible release or upgrade manually in your terminal.',
  'dshUpgrade.incompat.unknown': '{head}Check whether a newer compatible plugin release is available first; otherwise wait for an update or upgrade manually.',
  'dshUpgrade.nodeWarning': 'Upstream declares Node {range} (current {current}). It is outside that range but not hard-blocked, so you can still upgrade. Note: upgrades reuse the current Node binary; restart this service after switching Node via nvm.',

  // Restart / Stop card
  'restart.title': 'Service control',
  'restart.bannerUpdated': 'Plugin updated. Click "Restart dsh web" to apply the new version.',
  'restart.statusLabel': 'Running status',
  'restart.statusLoadFailed': 'Unable to read service status. Please retry.',
  'restart.statusLoading': 'Loading service status…',
  'restart.modeLabel': 'Run mode',
  'restart.modeSelfRespawn': 'Self-respawn mode: restarts automatically in the background (logs written to web-server.log; manage with dsh web status / stop).',
  'restart.modeExitWithCode': 'Supervised mode: exits with code {code} for an external manager to restart.',
  'restart.modeExit': 'Supervised mode: exits for an external manager to restart.',
  'restart.actionsLabel': 'Service actions',
  'restart.actionsDesc': 'Restart briefly disconnects and reloads automatically; stop requires restarting from your terminal.',
  'restart.restartBtn': 'Restart dsh web',
  'restart.restartConfirmAria': 'Confirm restarting dsh web',
  'restart.restartConfirmDesc': 'Connections will drop briefly during restart and reload automatically once ready.',
  'restart.restartConfirmBtn': 'Confirm restart',
  'restart.stopBtn': 'Stop dsh web',
  'restart.stopConfirmAria': 'Confirm stopping dsh web',
  'restart.stopConfirmDesc': 'Stopping disconnects the web UI. Restart it from your terminal (dsh web) or process manager.',
  'restart.stopConfirmBtn': 'Confirm stop',
  'restart.requesting': 'Sending restart request…',
  'restart.waiting': 'Restarting dsh web, waiting for recovery…',
  'restart.timeout': 'Service did not recover within 45 seconds. Check your terminal or service manager.',
  'restart.stopping': 'Sending stop request…',
  'restart.stopped': 'dsh web has stopped. Restart it from your terminal or service manager when needed.',
  'restart.reason.missingAppExit': 'The host does not support exit/restart.',
  'restart.reason.randomPort': 'Running on a random port (--port 0); in-place restart is unavailable.',
  'restart.reason.invalidExitCode': 'DSH_WEB_RESTART_EXIT_CODE is invalid (must be an integer 0–255).',
  'restart.unsupported': 'Restart is unavailable in this runtime.',
  'restart.stopUnsupportedHost': 'The host does not support stopping the service.',
  'restart.stopUnsupported': 'Stop is unavailable in this runtime.',
  'restart.errAlready': 'Service is already restarting. Please wait.',
  'restart.errAuth': 'Not signed in or session expired. Sign in again and retry.',
  'restart.errOrigin': 'Same-origin check failed. Refresh the page and retry.',
  'restart.errFormat': 'Unsupported request format. Refresh the page and retry.',
  'restart.errSpawn': 'Failed to spawn the new process. Check your terminal or service logs.',
  'restart.errRestartFailed': 'Restart failed. Check your terminal or service logs and retry.',
  'restart.errRestartNetwork': 'Restart request failed. Check your connection or service status.',
  'restart.errStopFailed': 'Stop failed. Check your terminal or service logs and retry.',
  'restart.errStopNetwork': 'Stop request failed. Check your connection or service status.',

  // Event Logs card
  'logs.title': 'Event logs',
  'logs.loading': 'Loading…',
  'logs.reading': 'Loading event logs…',
  'logs.desc': 'Records this plugin\'s auth, policy, service, update, and rotation events (foreground and background). Does not include host or other plugins\' output.',
  'logs.levelAria': 'Log level',
  'logs.sourceAria': 'Log source',
  'logs.rangeAria': 'Time range',
  'logs.start': 'Start',
  'logs.end': 'End',
  'logs.apply': 'Apply',
  'logs.clear': 'Clear',
  'logs.emptyFiltered': 'No logs match the current filters',
  'logs.resetFilters': 'Reset filters',
  'logs.empty': 'No events recorded yet',
  'logs.showingCount': 'Showing {count} entries',
  'logs.limitReached': 'Reached maximum page depth. Narrow the time range or filters.',
  'logs.loadMore': 'Load more',
  'logs.errAuth': 'Session expired. Sign in again and retry.',
  'logs.errFailed': 'Failed to load logs. Please try again later.',
  'logs.level.all': 'All levels',
  'logs.level.info': 'Info',
  'logs.level.warn': 'Warn',
  'logs.level.error': 'Error',
  'logs.source.all': 'All sources',
  'logs.source.auth': 'Auth',
  'logs.source.policy': 'Policy',
  'logs.source.service': 'Service',
  'logs.source.update': 'Update',
  'logs.source.rotation': 'Rotation',
  'logs.range.all': 'All time',
  'logs.range.1h': 'Last 1 hour',
  'logs.range.24h': 'Last 24 hours',
  'logs.range.7d': 'Last 7 days',
  'logs.range.30d': 'Last 30 days',
  'logs.range.custom': 'Custom',
  'logs.meta.username': 'User',
  'logs.meta.oldUsername': 'Old user',
  'logs.meta.newUsername': 'New user',
  'logs.meta.days': 'Days',
  'logs.meta.enabled': 'Status',
  'logs.meta.previousSize': 'Prev size',
  'logs.meta.reason': 'Reason',
  'logs.meta.bindHost': 'Bind',
  'logs.meta.credentials': 'Credentials',
  'logs.meta.fromVersion': 'From',
  'logs.meta.toVersion': 'To',
  'logs.meta.mode': 'Mode',
  'logs.meta.logFile': 'Log',
  'logs.meta.boolTrue': 'Yes',
  'logs.meta.boolFalse': 'No',
  'logs.errInvalidStart': 'Invalid start time format',
  'logs.errInvalidEnd': 'Invalid end time format',
  'logs.errStartAfterEnd': 'Start time cannot be later than end time',
  'logs.retentionHint': '{size} per file, keep {backups} backups',
} as const

export type MessageKey = keyof typeof EN_MESSAGES

/** Chinese dictionary — strictly keyed by {@link MessageKey}. */
export const ZH_MESSAGES: Record<MessageKey, string> = {
  // Section & tabs
  'section.label': '远程&认证',
  'section.title': '远程&认证',
  'section.subtitle': '管理管理员账号、远程访问、登录保护策略与服务运行状态。',
  'tabs.ariaLabel': '远程&认证分区',
  'tabs.account': '账号与安全',
  'tabs.remote': '远程访问',
  'tabs.updates': '更新与服务',
  'tabs.logs': '日志',
  'tabs.newBadgeAria': '有可用更新',
  'tabs.restartDotAria': '需要重启',
  'about.version': 'dsh-web-startup-auth · 版本 v{version}',
  'about.githubAria': '在 GitHub 打开本插件仓库',

  // Official Remote connection takeover
  'takeover.title': '远程功能已被「远程&认证」插件接管',
  'takeover.copy': '官方「远程连接」入口已在此实例停用；访问地址、一次性二维码/登录链接、设备配对与设备管理已由「远程&认证」插件提供，请前往「远程&认证 → 远程访问」使用。',
  'takeover.note': '此入口默认仅保留说明；需要查看官方界面时可临时解锁，刷新页面或重新进入设置后恢复接管。',
  'takeover.unlock': '解锁',
  'takeover.hint': '仅对当前页面生效',

  // Account & Security
  'account.needsAdminTitle': '尚未设置管理员账号',
  'account.needsAdminDesc': '请先完成首次注册，再开启本机登录校验或拼图验证。',
  'account.goRegister': '前往设置管理员账号',
  'account.groupTitle': '账号',
  'account.adminFallback': '管理员',
  'account.statusLoggedIn': '当前登录：{username}',
  'account.statusAdmin': '管理员账号：{username}',
  'account.statusLabel': '登录状态',
  'account.statusLoadFailed': '无法读取登录状态，请重新打开此设置页。',
  'account.statusLoading': '正在读取登录状态…',
  'account.statusAuthedDesc': '当前浏览器已通过管理员会话认证。',
  'account.statusUnauthedDesc': '当前未登录，或登录已失效。',
  'account.statusLoopbackDesc': '本机地址免登录；需要强制登录时，打开下方「本机登录校验」开关。',
  'account.logout': '退出登录',
  'account.logoutConfirmAria': '确认退出登录',
  'account.logoutConfirmText': '退出登录将回到登录页',
  'account.logoutConfirmBtn': '确认退出',
  'account.goLogin': '前往登录',
  'account.logoutFailed': '退出失败，请重试',

  'username.title': '修改用户名',
  'username.desc': '更新管理员登录用户名，需验证当前密码。',
  'username.newLabel': '新用户名',
  'username.currentPwdLabel': '当前密码',
  'username.submit': '修改用户名',
  'username.ok': '用户名已更新',

  'password.title': '修改密码',
  'password.desc': '修改管理员登录密码，需验证当前密码。',
  'password.currentLabel': '当前密码',
  'password.newLabel': '新密码',
  'password.confirmLabel': '确认新密码',
  'password.submit': '修改密码',
  'password.mismatch': '两次输入的新密码不一致',
  'password.ok': '密码已修改',

  'common.cancel': '取消',
  'common.retry': '重试',
  'common.refresh': '刷新',
  'common.close': '关闭',
  'common.updateFailed': '修改失败，请重试',
  'common.needsAdminRedirect': '尚未设置管理员账号，正在前往注册页…',

  'policy.groupTitle': '认证策略',
  'policy.loopbackTitle': '本机登录校验',
  'policy.loopbackNeedsAdmin': '设置管理员账号后可启用此开关：启用后本机地址也要求登录。',
  'policy.loopbackLoading': '正在读取登录要求…',
  'policy.loopbackDesc': '若启用，本机地址将要求登录，建议在多人共享服务器、需禁止同机其他账号免登录时启用。',
  'policy.loopbackEnabledRedirect': '已启用：本机地址将要求登录，正在前往登录页…',
  'policy.loopbackEnabled': '已启用：本机地址将要求登录',
  'policy.loopbackDisabled': '已关闭：本机访问免登录',

  'policy.challengeTitle': '登录拼图验证',
  'policy.challengeDesc': '应网友要求加上了没什么用的防人机验证，有兴趣可以开启试试 XD',
  'policy.challengeNeedsAdmin': '需先设置管理员账号才能开启。',
  'policy.challengeLoading': '正在读取设置…',
  'policy.challengeEnabled': '已开启：登录时出现拼图验证',
  'policy.challengeDisabled': '已关闭：登录不再出现拼图验证',

  'policy.sessionTitle': '会话有效期',
  'policy.sessionDesc': '登录后会话 cookie 的有效天数。调整后对新登录的会话生效，已登录的会话不受影响。',
  'policy.sessionLoading': '正在读取…',
  'policy.sessionDays': '{days} 天',
  'policy.sessionSaved': '已保存：会话有效期 {days} 天（对新登录的会话生效）',

  // Remote Access panel
  'remote.loading': '正在读取远程访问状态…',
  'remote.loadExpired': '登录状态已失效，请重新登录。',
  'remote.loadTimeout': '读取远程访问状态超时，请重试。',
  'remote.loadFailed': '无法读取远程访问状态，请重试。',
  'remote.addressTitle': '访问地址',
  'remote.addressPublic': '对外访问地址',
  'remote.addressCurrent': '当前访问地址',
  'remote.addressUnparsed': '无法解析当前访问地址。',
  'remote.addressUnusable': '当前访问地址是回环或通配地址，另一台设备无法访问。请用局域网 IP 访问，或启动时设置 --public-url。',
  'remote.addressHttpWarn': '当前为 HTTP 明文连接，登录凭据会明文传输；请仅在可信局域网使用，或配置 HTTPS。',
  'remote.addressCopy': '复制地址',
  'remote.addressCopied': '已复制访问地址。',
  'remote.copyFailed': '复制失败，请手动选择并复制。',

  'remote.inviteTitle': '一次性登录',
  'remote.inviteLabel': '二维码 / 登录链接',
  'remote.inviteDesc': '在另一台设备的浏览器中扫码或打开链接即可登录一次；邀请只能使用一次，默认 2 分钟内有效。',
  'remote.inviteNeedsAdmin': '尚未设置管理员账号，无法生成登录邀请。',
  'remote.inviteBadAddress': '当前访问地址无法供另一台设备使用，请先修正访问地址。',
  'remote.inviteGenerating': '生成中…',
  'remote.inviteRegenerate': '重新生成',
  'remote.inviteGenerate': '生成二维码',
  'remote.inviteQrAria': '一次性登录二维码',
  'remote.inviteRemaining': '有效期还剩 {remaining}，只能使用一次。',
  'remote.inviteCopy': '复制登录链接',
  'remote.inviteCopied': '已复制一次性登录链接。',
  'remote.inviteExpired': '一次性登录邀请已过期，请重新生成。',
  'remote.inviteCancelled': '已取消一次性登录邀请。',
  'remote.inviteCreateFailed': '生成登录邀请失败，请重试',
  'remote.inviteCancelFailed': '取消登录邀请失败，请重试',

  'remote.pairingTitle': '配对申请',
  'remote.pairingLabel': '待审批的配对申请',
  'remote.pairingDesc': '在另一台设备的登录页点击「申请设备配对」，核对两端显示相同的配对码后再批准；配对申请 5 分钟内有效，批准后该浏览器会直接登录。',
  'remote.pairingNeedsAdmin': '尚未设置管理员账号，无法处理配对申请。',
  'remote.pairingWarn': '批准后，该浏览器将获得此应用的完整访问权限，也可以批准其他设备。请确认配对码与对方屏幕一致。',
  'remote.pairingEmptyTitle': '当前没有待审批的配对申请',
  'remote.pairingEmptyDesc': '另一台设备在登录页发起配对后，这里会显示配对码与来源 IP。',
  'remote.pairingWaiting': '等待批准',
  'remote.pairingMeta': '来源 IP {ip} · 剩余约 {remaining}',
  'remote.pairingUnknownIp': '未知',
  'remote.pairingDeny': '拒绝',
  'remote.pairingApprove': '批准',
  'remote.pairingProcessing': '处理中…',
  'remote.pairingApproved': '已批准配对申请，正在等待对方浏览器登录。',
  'remote.pairingDenied': '已拒绝配对申请。',
  'remote.pairingGone': '该申请已失效或不在待审批状态。',
  'remote.pairingDecideFailed': '无法确认审批结果，请刷新列表后再试。',
  'remote.pairingLoadTimeout': '读取配对申请超时，请重试。',
  'remote.pairingLoadFailed': '无法读取配对申请，请重试。',

  'remote.devicesTitle': '设备管理',
  'remote.devicesEmptyTitle': '暂无可管理的登录设备',
  'remote.devicesEmptyDesc': '使用管理员账号登录后，会话会出现在这里。',
  'remote.deviceUnknown': '未知设备',
  'remote.deviceCurrent': '当前设备',
  'remote.deviceLoopbackTag': '本机免登录',
  'remote.deviceOnline': '在线',
  'remote.deviceOffline': '离线',
  'remote.deviceWhoCurrent': '当前浏览器',
  'remote.deviceWhoLoopback': '本机浏览器',
  'remote.deviceWhoOther': '其他设备',
  'remote.deviceMetaLoopback': '{who} · 记录于 {created} · 免登录不设到期时间',
  'remote.deviceMetaNormal': '{who} · 最近登录 {created} · 到期 {expires}',
  'remote.deviceCancelLogoutAria': '取消退出 {device}',
  'remote.deviceConfirmLogoutAria': '确认退出 {device}',
  'remote.deviceConfirmLogout': '确认退出',
  'remote.deviceLogoutAria': '退出 {device} 的登录',
  'remote.deviceLogout': '退出登录',
  'remote.deviceLogoutOk': '已退出 {device} 的登录。',
  'remote.deviceLogoutFailed': '退出设备失败，请重试',
  'remote.adoptedNotice': '已将当前浏览器纳入会话管理；如在线状态未更新，请刷新页面。',
  'remote.loopbackHint': '标有「本机免登录」的设备不会在此退出；如需强制本机登录，请到「账号与安全」开启「本机登录校验」。',
  'remote.unmanagedHint': '当前浏览器的会话尚未纳入受管范围；刷新页面或重新登录后可在此管理或退出本设备。',

  // Plugin Update card
  'update.title': '插件升级',
  'update.check': '检查更新',
  'update.checking': '正在检查更新…',
  'update.reading': '正在读取更新状态…',
  'update.loadFailed': '无法读取更新状态，请点击「检查更新」重试。',
  'update.loadFailedWithReason': '无法读取更新状态（{reason}），请稍后重试。',
  'update.loadFailedRetryReason': '无法读取更新状态（{reason}），请点击「检查更新」重试。',
  'update.currentStatus': '当前状态',
  'update.upToDate': '当前已是最新版本 v{version}',
  'update.available': '发现新版本 v{latest}（当前 v{current}）',
  'update.applying': '正在升级插件…',
  'update.restartRequired': '已安装 v{version}，请点击「重启 dsh web」使新版本生效',
  'update.sourceInstall': '当前为本地源码/链接安装，请在终端自行更新并重启',
  'update.notInstalled': '未检测到已安装的插件包',
  'update.managed': '当前插件由宿主托管，无法在此升级',
  'update.unsupported': '当前宿主不支持插件内升级，请手动更新',
  'update.busy': '宿主正忙，请稍后重试',
  'update.error': '更新检查失败',
  'update.errorWithMessage': '更新检查失败：{message}',
  'update.upgradeTo': '升级到 v{version}',
  'update.confirmText': '确认升级？将在 profile 目录执行 pnpm add 更新依赖，完成后需重启 dsh web 生效。',
  'update.confirmBtn': '确认升级',
  'update.notesTitle': '发布说明',
  'update.notesDesc': '查看 v{version} 的变更记录。',
  'update.notesHide': '收起发布说明',
  'update.notesShow': '查看发布说明',
  'update.notesLoading': '正在读取发布说明…',
  'update.notesTruncated': '发布说明已截断，完整内容请打开发布页。',
  'update.notesEmpty': '暂无发布说明正文，',
  'update.notesOpenGithub': '前往 GitHub 发布页',
  'update.httpError': 'HTTP {status}{detail}',
  'update.requestFailed': '请求失败',
  'update.invalidResponse': '响应格式无效',
  'update.networkError': '网络请求失败',

  // DSH Host Upgrade card
  'dshUpgrade.title': 'DSH 升级',
  'dshUpgrade.check': '检查更新',
  'dshUpgrade.checking': '正在检查 DSH 版本…',
  'dshUpgrade.reading': '正在读取 DSH 升级状态…',
  'dshUpgrade.loadFailed': '无法读取 DSH 升级状态，请点击「检查更新」重试。',
  'dshUpgrade.loadFailedReason': '无法读取 DSH 升级状态（{reason}），请稍后重试。',
  'dshUpgrade.loadFailedRetryReason': '无法读取 DSH 升级状态（{reason}），请点击「检查更新」重试。',
  'dshUpgrade.waiting': '正在升级 DSH 并重启服务，等待服务恢复…',
  'dshUpgrade.timeout': '升级后 15 分钟内未检测到服务恢复，请检查运行终端、服务日志或执行 dsh web status；也可点击「检查更新」重试。',
  'dshUpgrade.currentSuffix': '（当前 v{version}）',
  'dshUpgrade.descSupported': '{manager} 全局安装 · 升级会替换全局 @deepseek-ai/dsh 并自动重启。',
  'dshUpgrade.descUnsupported': '{manager} 全局安装；当前环境暂不支持自动升级。',
  'dshUpgrade.descNeedGlobal': '需要由 npm/pnpm 全局安装的 DSH（自重启模式）才能自动升级。',
  'dshUpgrade.reason.missingAppExit': '当前宿主不支持退出重启，无法自动升级。',
  'dshUpgrade.reason.randomPort': '当前使用随机端口（--port 0）或未正常监听，不支持自动升级。',
  'dshUpgrade.reason.exitMode': '当前为退出码托管模式（DSH_WEB_RESTART_MODE=exit），外部管理器可能在安装中途重启服务，无法保证安全；请改用默认自重启模式或在终端手动升级。',
  'dshUpgrade.reason.noInstallAnchor': '无法定位 DSH 的安装位置，无法自动升级，请手动升级后重启。',
  'dshUpgrade.reason.unreadableInstall': '无法读取 DSH 安装信息，无法自动升级，请手动升级后重启。',
  'dshUpgrade.reason.linkedInstall': '当前 DSH 为链接安装（npm/pnpm link），请更新链接的源码目录后重启。',
  'dshUpgrade.reason.unmanagedInstall': '未检测到由 npm/pnpm 全局安装的 DSH（例如桌面版内置运行时），无法自动升级，请手动升级。',
  'dshUpgrade.reason.restartInProgress': '服务正在重启或停止，请稍后再试。',
  'dshUpgrade.reason.pluginUpdateInProgress': '插件更新正在进行，请稍后再试。',
  'dshUpgrade.reason.pluginManifestUnreadable': '无法读取本插件的 DSH 兼容范围，为避免升级后插件失效，已阻止升级；请重新安装本插件后重试。',
  'dshUpgrade.reason.noPluginManager': '无法读取宿主的 registry 配置，暂时无法检查更新。',
  'dshUpgrade.reason.noRegistry': '未配置 npm registry，无法检查更新。',
  'dshUpgrade.reason.hostVersionUnavailable': '无法读取当前 DSH 宿主版本（升级/回滚健康检查需核对版本号），为避免误判已阻止自动升级，请在终端手动升级。',
  'dshUpgrade.reason.currentVersionMissing': '当前版本{version} 不在 registry 的可用版本中，无法保证升级失败时自动回滚，已阻止升级。',
  'dshUpgrade.reason.targetVersionMissing': '目标版本{version} 在 registry 中不可用，请稍后重试。',
  'dshUpgrade.channelOfficial': '官方',
  'dshUpgrade.upToDate': '当前已是最新可用版本 v{version}（{channel} 通道）。',
  'dshUpgrade.available': '发现新版本 v{latest}（当前 v{current}，{channel} 通道）。',
  'dshUpgrade.blocked': '发现 v{latest}，但无法安全升级：{reason}',
  'dshUpgrade.blockedFallback': '预检未通过。',
  'dshUpgrade.unsupportedFallback': '当前环境不支持自动升级。',
  'dshUpgrade.applying': '正在升级 DSH 并重启服务…',
  'dshUpgrade.error': '检查更新失败。',
  'dshUpgrade.errorWithMessage': '检查更新失败：{message}',
  'dshUpgrade.upgradeTo': '升级到 v{version}',
  'dshUpgrade.confirmDesc': '将停止当前服务、全局安装 @deepseek-ai/dsh@{version} 并重启，期间网页连接会中断，可能需要数分钟；升级前会自动备份存储文件（工作区、定时任务等），安装或启动失败会尝试自动回滚到 v{current} 并恢复这些备份。',
  'dshUpgrade.confirmBtn': '确认升级并重启',
  'dshUpgrade.dismissing': '清除中…',
  'dshUpgrade.dismiss': '知道了',
  'dshUpgrade.dismissBusy': '升级仍在进行中，暂时无法清除记录。',
  'dshUpgrade.dismissFailed': '清除记录失败，请重试。',
  'dshUpgrade.dismissFailedMsg': '清除记录失败：{message}',
  'dshUpgrade.applyFailed': '升级请求失败：{message}',
  'dshUpgrade.result.succeeded': '已从 v{from} 升级到 v{to}',
  'dshUpgrade.result.rolledBack': '升级到 v{to} 失败，已自动回滚到 v{from}',
  'dshUpgrade.result.parentTimeoutTitle': '升级到 v{to} 未执行（未修改任何文件）',
  'dshUpgrade.result.parentTimeoutDetail': '等待当前 DSH 进程退出超时；旧进程可能仍在运行，也可能随后停止。请确认当前服务状态。',
  'dshUpgrade.result.workerStartTitle': '升级到 v{to} 未能启动，当前服务未受影响',
  'dshUpgrade.result.workerStartDetail': '后台升级进程未能启动或未响应，可稍后重试。',
  'dshUpgrade.result.targetNotStoppedTitle': '升级到 v{to} 失败，新服务未退出且未能自动回滚',
  'dshUpgrade.result.rollbackFailedTitle': '升级到 v{to} 失败，且未能恢复旧版本',
  'dshUpgrade.result.rollbackFailedDetail': '{message} 点「知道了」仅关闭此提示，存储备份目录（.storage-backup）会保留供人工恢复，完成恢复后请手动删除该备份目录。',
  'dshUpgrade.result.rollbackFailedFallback': '请在终端运行 dsh web status 并查看升级日志。',
  'dshUpgrade.result.unknownTitle': '升级到 v{to} 失败（状态未知）',
  'dshUpgrade.result.workerLostTitle': '升级到 v{to} 中断（状态未知）',
  'dshUpgrade.result.workerLostDetail': '升级 worker 提前退出，请在终端确认服务状态与升级日志。',
  'dshUpgrade.result.failedTitle': '升级到 v{to} 失败',
  'dshUpgrade.result.failedDetail': '请查看升级日志或运行 dsh web status 确认当前服务状态。',
  'dshUpgrade.applyErr.upgradeInProgress': 'DSH 升级已在进行中，请稍候。',
  'dshUpgrade.applyErr.restartInProgress': '服务正在重启或停止，请稍后再试。',
  'dshUpgrade.applyErr.versionChanged': '可用版本已变化，请点击「检查更新」后重试。',
  'dshUpgrade.applyErr.versionNotNewer': '该版本不高于当前运行的 DSH 版本。',
  'dshUpgrade.applyErr.invalidVersion': '目标版本格式无效，请重新检查更新。',
  'dshUpgrade.applyErr.startFailed': '无法启动升级，请稍后重试。',
  'dshUpgrade.applyErr.startFailedMsg': '无法启动升级：{message}',
  'dshUpgrade.applyErr.workerNotReady': '升级后台进程未能启动，当前服务未受影响。请重试或检查升级日志。',
  'dshUpgrade.applyErr.checkFailed': '检查更新失败，请稍后重试。',
  'dshUpgrade.applyErr.checkFailedMsg': '检查更新失败：{message}',
  'dshUpgrade.applyErr.rejected': '升级请求被拒绝，请稍后重试。',
  'dshUpgrade.applyErr.rejectedMsg': '升级请求被拒绝：{message}',
  'dshUpgrade.incompat.targetDefault': '目标版本',
  'dshUpgrade.incompat.targetVersion': '目标版本 v{version}',
  'dshUpgrade.incompat.head': '{target} 超出当前插件{current}的兼容范围{range}。',
  'dshUpgrade.incompat.upgradePlugin': '{head}npm 上最新插件 v{latest} 已支持该版本，请先在本页升级插件并重启，再升级 DSH。',
  'dshUpgrade.incompat.sourceInstall': '{head}本插件为本地源码 / link 安装（非 npm registry 安装），本页插件升级不适用；请先更新插件代码并重新构建重启（或将插件改用 npm 安装新版），再升级 DSH；也可在终端手动升级 DSH。',
  'dshUpgrade.incompat.waitPlugin': '{head}npm 上最新插件{latest}也尚未声明支持该 DSH 版本，升级插件暂时无法解决；请等待插件发布适配版本，或在终端手动升级。',
  'dshUpgrade.incompat.unknown': '{head}请先查看本页插件更新是否有支持该版本的新版插件；若暂无适配版本，需等待插件发布或在终端手动升级。',
  'dshUpgrade.nodeWarning': '官方声明需 Node {range}（当前 {current}），不在声明范围内但官方未强制限制，仍可升级。注意：升级沿用当前 Node 二进制，nvm 切版本须先重启本服务才生效。',

  // Restart / Stop card
  'restart.title': '服务控制',
  'restart.bannerUpdated': '插件已更新，请点击「重启 dsh web」使新版本生效。',
  'restart.statusLabel': '运行状态',
  'restart.statusLoadFailed': '无法读取服务状态，请重试。',
  'restart.statusLoading': '正在读取服务状态…',
  'restart.modeLabel': '运行模式',
  'restart.modeSelfRespawn': '自重启模式：退出后自动在后台重新启动（日志写入 web-server.log，可用 dsh web status / stop 管理）。',
  'restart.modeExitWithCode': '托管模式：以退出码 {code} 退出，等待外部管理器拉起。',
  'restart.modeExit': '托管模式：退出后等待外部管理器拉起。',
  'restart.actionsLabel': '服务操作',
  'restart.actionsDesc': '重启会短暂中断连接并自动刷新；停止后需在终端重新启动。',
  'restart.restartBtn': '重启 dsh web',
  'restart.restartConfirmAria': '确认重启 dsh web',
  'restart.restartConfirmDesc': '重启期间连接会短暂中断，恢复后页面将自动刷新。',
  'restart.restartConfirmBtn': '确认重启',
  'restart.stopBtn': '停止 dsh web',
  'restart.stopConfirmAria': '确认停止 dsh web',
  'restart.stopConfirmDesc': '停止后网页连接会断开，需要回到终端（dsh web）或服务管理器重新启动。',
  'restart.stopConfirmBtn': '确认停止',
  'restart.requesting': '正在发送重启请求…',
  'restart.waiting': '正在重启 dsh web，等待服务恢复…',
  'restart.timeout': '重启后 45 秒内未检测到服务恢复，请检查运行终端或服务管理器。',
  'restart.stopping': '正在发送停止请求…',
  'restart.stopped': 'dsh web 已停止，如需再次使用请从终端或服务管理器重新启动。',
  'restart.reason.missingAppExit': '当前宿主不支持退出重启。',
  'restart.reason.randomPort': '当前使用随机端口（--port 0），不支持原地重启。',
  'restart.reason.invalidExitCode': '环境变量 DSH_WEB_RESTART_EXIT_CODE 无效（需为 0-255 整数）。',
  'restart.unsupported': '当前运行环境不支持重启。',
  'restart.stopUnsupportedHost': '当前宿主不支持停止服务。',
  'restart.stopUnsupported': '当前运行环境不支持停止服务。',
  'restart.errAlready': '服务已在重启中，请稍候。',
  'restart.errAuth': '未登录或登录已失效，请重新登录后再试。',
  'restart.errOrigin': '请求未通过同源校验，请刷新页面后重试。',
  'restart.errFormat': '请求格式不受支持，请刷新页面后重试。',
  'restart.errSpawn': '启动新进程失败，请检查运行终端或服务日志。',
  'restart.errRestartFailed': '重启失败，请检查运行终端或服务日志后重试。',
  'restart.errRestartNetwork': '重启请求失败，请检查网络连接或服务状态后重试。',
  'restart.errStopFailed': '停止失败，请检查运行终端或服务日志后重试。',
  'restart.errStopNetwork': '停止请求失败，请检查网络连接或服务状态后重试。',

  // Event Logs card
  'logs.title': '事件日志',
  'logs.loading': '加载中…',
  'logs.reading': '正在读取事件日志…',
  'logs.desc': '记录本插件的认证、策略、服务、更新与轮转事件（前后台启动均生效），不含宿主或其他插件输出。',
  'logs.levelAria': '日志级别',
  'logs.sourceAria': '日志来源',
  'logs.rangeAria': '时间范围',
  'logs.start': '开始',
  'logs.end': '结束',
  'logs.apply': '应用',
  'logs.clear': '清除',
  'logs.emptyFiltered': '当前筛选条件下无匹配日志',
  'logs.resetFilters': '重置筛选',
  'logs.empty': '暂无事件记录',
  'logs.showingCount': '已显示 {count} 条',
  'logs.limitReached': '已达最大翻页上限，请缩小时间范围或筛选条件',
  'logs.loadMore': '加载更多',
  'logs.errAuth': '登录状态已失效，请重新登录后重试。',
  'logs.errFailed': '读取日志失败，请稍后重试。',
  'logs.level.all': '全部级别',
  'logs.level.info': '信息',
  'logs.level.warn': '警告',
  'logs.level.error': '错误',
  'logs.source.all': '全部来源',
  'logs.source.auth': '认证',
  'logs.source.policy': '策略',
  'logs.source.service': '服务',
  'logs.source.update': '更新',
  'logs.source.rotation': '轮转',
  'logs.range.all': '全部时间',
  'logs.range.1h': '近 1 小时',
  'logs.range.24h': '近 24 小时',
  'logs.range.7d': '近 7 天',
  'logs.range.30d': '近 30 天',
  'logs.range.custom': '自定义',
  'logs.meta.username': '用户',
  'logs.meta.oldUsername': '原用户',
  'logs.meta.newUsername': '新用户',
  'logs.meta.days': '天数',
  'logs.meta.enabled': '状态',
  'logs.meta.previousSize': '原大小',
  'logs.meta.reason': '原因',
  'logs.meta.bindHost': '绑定',
  'logs.meta.credentials': '凭据',
  'logs.meta.fromVersion': '原版本',
  'logs.meta.toVersion': '新版本',
  'logs.meta.mode': '模式',
  'logs.meta.logFile': '日志',
  'logs.meta.boolTrue': '是',
  'logs.meta.boolFalse': '否',
  'logs.errInvalidStart': '开始时间格式无效',
  'logs.errInvalidEnd': '结束时间格式无效',
  'logs.errStartAfterEnd': '开始时间不能晚于结束时间',
  'logs.retentionHint': '单文件 {size}，保留 {backups} 份备份',
}

export const CLIENT_DICTS: Record<UiLocale, Record<MessageKey, string>> = {
  en: EN_MESSAGES,
  zh: ZH_MESSAGES,
}

/** Labels matched when attaching the shield nav icon in the Settings sidebar. */
export const SECTION_LABELS: readonly string[] = [
  ZH_MESSAGES['section.label'],
  EN_MESSAGES['section.label'],
]

let activeLocale: UiLocale = detectInitialLocale()
const listeners = new Set<() => void>()

function detectInitialLocale(): UiLocale {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return 'zh'
  const raw = navigator.language || navigator.languages?.[0]
  return normalizeLocaleTag(raw) ?? 'en'
}

function notifyListeners(): void {
  for (const listener of listeners) listener()
}

/** Read the currently active UI locale. */
export function getUiLocale(): UiLocale {
  return activeLocale
}

/** Update the active UI locale and notify subscribed React views. */
export function setUiLocale(next: UiLocale): void {
  if (activeLocale === next) return
  activeLocale = next
  notifyListeners()
}

/** Subscribe to active locale changes. */
export function subscribeUiLocale(listener: () => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

/** React hook that re-renders whenever the active UI locale changes. */
export function useUiLocale(): UiLocale {
  return useSyncExternalStore(subscribeUiLocale, getUiLocale, getUiLocale)
}

/** Translate a message key for the given (or currently active) locale. */
export function t(
  key: MessageKey,
  params?: Readonly<Record<string, string | number>>,
  locale: UiLocale = activeLocale,
): string {
  const dict = CLIENT_DICTS[locale]
  const template = dict[key] ?? ZH_MESSAGES[key] ?? EN_MESSAGES[key]
  return formatTemplate(template, params)
}

/** React hook returning a translator bound to the live UI locale. */
export function useT(): (key: MessageKey, params?: Readonly<Record<string, string | number>>) => string {
  const locale = useUiLocale()
  return (key, params) => t(key, params, locale)
}

/** Format an epoch-ms timestamp according to the given/active UI locale. */
export function formatDateTime(ms: number, locale: UiLocale = activeLocale): string {
  try {
    return new Intl.DateTimeFormat(intlLocaleFor(locale), {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(ms))
  } catch {
    return new Date(ms).toLocaleString()
  }
}

/** Fetch header carrying the active UI locale so server errors match the UI. */
export function localeFetchHeaders(extra?: Record<string, string>): Record<string, string> {
  return {
    ...(extra ?? {}),
    [LOCALE_HEADER]: activeLocale,
  }
}

interface HostLocaleSnapshotLike {
  readonly active?: string
}

interface HostLocaleServiceLike {
  getLocale?: () => HostLocaleSnapshotLike
  register?: (ns: string, dicts: Record<string, Record<string, string>>) => (() => void) | void
}

interface ClientLocaleContextLike {
  get?: (name: string) => unknown
  on?: (event: string, listener: (snapshot: HostLocaleSnapshotLike) => void) => (() => void) | void
  effect?: (callback: () => (() => void) | void, label?: string) => void
}

/**
 * Bind to DSH's optional `locale` service when available, falling back to
 * `navigator.language` on older runtimes.
 */
export function attachClientLocale(ctx: ClientLocaleContextLike): () => void {
  const disposers: Array<() => void> = []
  const applySnapshot = (snapshot: HostLocaleSnapshotLike | undefined): void => {
    const resolved = normalizeLocaleTag(snapshot?.active)
    setUiLocale(resolved ?? detectInitialLocale())
  }
  const service = ctx.get?.('locale') as HostLocaleServiceLike | undefined
  if (service !== undefined) {
    try {
      const stopReg = service.register?.(CLIENT_LOCALE_NS, {
        en: EN_MESSAGES,
        zh: ZH_MESSAGES,
      })
      if (typeof stopReg === 'function') disposers.push(stopReg)
    } catch {
      // Ignore registration failure on incompatible locale runtimes.
    }
    try {
      applySnapshot(service.getLocale?.())
    } catch {
      setUiLocale(detectInitialLocale())
    }
  } else {
    setUiLocale(detectInitialLocale())
  }
  if (typeof ctx.on === 'function') {
    const stopEvent = ctx.on('locale/change', applySnapshot)
    if (typeof stopEvent === 'function') disposers.push(stopEvent)
  }
  return () => {
    for (const stop of disposers) {
      try { stop() } catch { /* ignore */ }
    }
  }
}
