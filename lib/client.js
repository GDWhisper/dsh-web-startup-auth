window.__ModuleLoader__.load({
	id: "dsh-web-startup-auth",
	factory: (require) => {
		var module = { exports: {} };
		var exports = module.exports;
		Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });
		// \0rolldown/runtime.js
		var __create = Object.create;
		var __defProp$1 = Object.defineProperty;
		var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
		var __getOwnPropNames = Object.getOwnPropertyNames;
		var __getProtoOf = Object.getPrototypeOf;
		var __hasOwnProp$1 = Object.prototype.hasOwnProperty;
		var __copyProps = (to, from, except, desc) => {
			if (from && typeof from === "object" || typeof from === "function") {
				for (let key of __getOwnPropNames(from)) if (!__hasOwnProp$1.call(to, key) && key !== except) {
					desc = __getOwnPropDesc(from, key);
					__defProp$1(to, key, {
						get: desc && desc.get && !desc.configurable ? desc.get : () => from[key],
						enumerable: !desc || desc.enumerable
					});
				}
			}
			return to;
		};
		var __toESM = (mod, isNodeMode, target) => (target = mod != null ? __create(__getProtoOf(mod)) : {}, __copyProps(isNodeMode || !mod || !mod.__esModule || !__hasOwnProp$1.call(mod, "default") ? __defProp$1(target, "default", {
			value: mod,
			enumerable: true
		}) : target, mod));
		let react = require("react");
		let react_jsx_runtime = require("react/jsx-runtime");
		react = __toESM(react);
		// src/session-limits.ts
		/**
		* Shared session-lifetime constants for the `dsh_sid` cookie.
		*
		* Dependency-free on purpose: the node half (credential-store / auth) and the
		* browser half (client bundle) both import it, so it must stay free of
		* `node:*` imports for tsdown to inline it into `lib/client.js`.
		*/
		/** Admin-selectable session lifetimes, in days (settings tab "会话有效期"). */
		const SESSION_MAX_AGE_CHOICES = [
			3,
			7,
			14,
			30,
			60,
			90,
			180
		];
		// src/i18n.ts
		/** Request header sent by the browser client to carry the active DSH UI locale. */
		const LOCALE_HEADER = "x-dsh-locale";
		/**
		* Normalize a BCP-47 language tag (or browser locale) to a supported UI locale.
		* Returns `undefined` when the tag is missing or blank.
		*/
		function normalizeLocaleTag(tag) {
			if (typeof tag !== "string") return void 0;
			const normalized = tag.trim().toLowerCase();
			if (normalized === "") return void 0;
			if (normalized === "zh" || normalized.startsWith("zh-") || normalized.startsWith("zh_")) return "zh";
			if (normalized === "en" || normalized.startsWith("en-") || normalized.startsWith("en_")) return "en";
		}
		/**
		* Replace `{name}` placeholders in a localized template string.
		*/
		function formatTemplate(template, params) {
			if (!params) return template;
			return template.replace(/\{([a-zA-Z0-9_]+)\}/g, (match, key) => Object.prototype.hasOwnProperty.call(params, key) ? String(params[key]) : match);
		}
		/**
		* Map a UI locale to an `Intl.DateTimeFormat` locale tag.
		*/
		function intlLocaleFor(locale) {
			return locale === "en" ? "en-US" : "zh-CN";
		}
		// src/client/i18n.ts
		/**
		* Client-side Chinese / English localization for `dsh-web-startup-auth`.
		*
		* Uses DSH's official `locale` service when available (`ctx.get('locale')`)
		* without making it a hard `inject` dependency, so older runtimes continue
		* to work. When the service is absent, the browser's `navigator.language`
		* picks `zh` or `en`; non-browser environments (unit tests) default to `zh`
		* unless explicitly overridden via `setUiLocale`.
		*/
		/** Namespace registered with DSH's `dsh-client-locale` service. */
		const CLIENT_LOCALE_NS = "webStartupAuth";
		/** English dictionary — source of truth for the allowed message keys. */
		const EN_MESSAGES = {
			"section.label": "Remote & Auth",
			"section.title": "Remote & Auth",
			"section.subtitle": "Manage administrator account, remote access, sign-in protection, and service status.",
			"tabs.ariaLabel": "Remote & Auth sections",
			"tabs.account": "Account & Security",
			"tabs.remote": "Remote Access",
			"tabs.updates": "Updates & Service",
			"tabs.logs": "Logs",
			"tabs.newBadgeAria": "Update available",
			"tabs.restartDotAria": "Restart required",
			"about.version": "dsh-web-startup-auth · v{version}",
			"about.githubAria": "Open this plugin repository on GitHub",
			"takeover.title": "Remote features are managed by \"Remote & Auth\"",
			"takeover.copy": "The official \"Remote connection\" panel is disabled on this instance. Access address, one-time QR/login links, device pairing, and device management are provided by \"Remote & Auth\" under \"Remote & Auth → Remote Access\".",
			"takeover.note": "This entry only shows a notice by default. You can temporarily unlock it to view the official UI; refreshing or leaving Settings restores the takeover.",
			"takeover.unlock": "Unlock",
			"takeover.hint": "Applies to this page view only",
			"account.needsAdminTitle": "No administrator account configured",
			"account.needsAdminDesc": "Complete initial registration before enabling loopback sign-in or puzzle verification.",
			"account.goRegister": "Set up administrator account",
			"account.groupTitle": "Account",
			"account.adminFallback": "Administrator",
			"account.statusLoggedIn": "Signed in: {username}",
			"account.statusAdmin": "Administrator account: {username}",
			"account.statusLabel": "Sign-in status",
			"account.statusLoadFailed": "Unable to read sign-in status. Reopen this settings page to retry.",
			"account.statusLoading": "Loading sign-in status…",
			"account.statusAuthedDesc": "This browser has an authenticated administrator session.",
			"account.statusUnauthedDesc": "You are not signed in, or your session has expired.",
			"account.statusLoopbackDesc": "Loopback access skips sign-in. Enable \"Require loopback sign-in\" below to enforce authentication.",
			"account.logout": "Sign out",
			"account.logoutConfirmAria": "Confirm sign out",
			"account.logoutConfirmText": "Signing out will return you to the sign-in page.",
			"account.logoutConfirmBtn": "Confirm sign out",
			"account.goLogin": "Go to sign-in",
			"account.logoutFailed": "Sign-out failed. Please try again.",
			"username.title": "Change username",
			"username.desc": "Update the administrator username. Requires the current password.",
			"username.newLabel": "New username",
			"username.currentPwdLabel": "Current password",
			"username.submit": "Change username",
			"username.ok": "Username updated",
			"password.title": "Change password",
			"password.desc": "Update the administrator password. Requires the current password.",
			"password.currentLabel": "Current password",
			"password.newLabel": "New password",
			"password.confirmLabel": "Confirm new password",
			"password.submit": "Change password",
			"password.mismatch": "The two new passwords do not match",
			"password.ok": "Password updated",
			"common.cancel": "Cancel",
			"common.retry": "Retry",
			"common.refresh": "Refresh",
			"common.close": "Close",
			"common.updateFailed": "Update failed. Please try again.",
			"common.needsAdminRedirect": "No administrator account exists yet. Redirecting to registration…",
			"policy.groupTitle": "Authentication policy",
			"policy.loopbackTitle": "Require loopback sign-in",
			"policy.loopbackNeedsAdmin": "Set up an administrator account to enable this switch. Once enabled, loopback addresses must also sign in.",
			"policy.loopbackLoading": "Loading sign-in requirement…",
			"policy.loopbackDesc": "When enabled, local loopback addresses require sign-in. Recommended on shared hosts where other local users should not bypass authentication.",
			"policy.loopbackEnabledRedirect": "Enabled: loopback addresses now require sign-in. Redirecting to sign-in…",
			"policy.loopbackEnabled": "Enabled: loopback addresses require sign-in",
			"policy.loopbackDisabled": "Disabled: loopback access skips sign-in",
			"policy.challengeTitle": "Login puzzle verification",
			"policy.challengeDesc": "Added by popular request as a useless anti-bot puzzle — toggle it on for fun XD",
			"policy.challengeNeedsAdmin": "Set up an administrator account before enabling.",
			"policy.challengeLoading": "Loading setting…",
			"policy.challengeEnabled": "Enabled: puzzle verification will appear on sign-in",
			"policy.challengeDisabled": "Disabled: puzzle verification will not appear on sign-in",
			"policy.sessionTitle": "Session lifetime",
			"policy.sessionDesc": "Number of days a sign-in session cookie remains valid. Changes apply to new sessions only.",
			"policy.sessionLoading": "Loading…",
			"policy.sessionDays": "{days} days",
			"policy.sessionSaved": "Saved: session lifetime set to {days} days (applies to new sessions)",
			"remote.loading": "Loading remote access status…",
			"remote.loadExpired": "Your session has expired. Please sign in again.",
			"remote.loadTimeout": "Timed out while loading remote access status. Please retry.",
			"remote.loadFailed": "Unable to load remote access status. Please retry.",
			"remote.addressTitle": "Access address",
			"remote.addressPublic": "Public access address",
			"remote.addressCurrent": "Current access address",
			"remote.addressUnparsed": "Unable to parse current access address.",
			"remote.addressUnusable": "The current address is loopback or wildcard, which another device cannot reach. Open via a LAN IP or pass --public-url at startup.",
			"remote.addressHttpWarn": "This connection uses plain HTTP. Sign-in credentials travel unencrypted — use only on a trusted LAN or configure HTTPS.",
			"remote.addressCopy": "Copy address",
			"remote.addressCopied": "Copied access address.",
			"remote.copyFailed": "Copy failed. Please select and copy manually.",
			"remote.inviteTitle": "One-time sign-in",
			"remote.inviteLabel": "QR code / login link",
			"remote.inviteDesc": "Scan or open the link on another device to sign in once. Invitations are single-use and valid for 2 minutes by default.",
			"remote.inviteNeedsAdmin": "Set up an administrator account before generating an invitation.",
			"remote.inviteBadAddress": "The current access address cannot be used from another device. Fix the address first.",
			"remote.inviteGenerating": "Generating…",
			"remote.inviteRegenerate": "Regenerate",
			"remote.inviteGenerate": "Generate QR code",
			"remote.inviteQrAria": "One-time sign-in QR code",
			"remote.inviteRemaining": "Valid for {remaining}, single use only.",
			"remote.inviteCopy": "Copy login link",
			"remote.inviteCopied": "Copied one-time login link.",
			"remote.inviteExpired": "The one-time login link expired. Please generate a new one.",
			"remote.inviteCancelled": "Cancelled the one-time login link.",
			"remote.inviteCreateFailed": "Failed to generate login link. Please try again.",
			"remote.inviteCancelFailed": "Failed to cancel login link. Please try again.",
			"remote.pairingTitle": "Pairing requests",
			"remote.pairingLabel": "Pending pairing requests",
			"remote.pairingDesc": "Click \"Request device pairing\" on the other device's sign-in page, confirm both screens show the same code, then approve. Requests expire after 5 minutes and sign the browser in directly.",
			"remote.pairingNeedsAdmin": "Set up an administrator account before managing pairing requests.",
			"remote.pairingWarn": "Approving grants that browser full access to this app, including approving other devices. Verify the code matches the other screen.",
			"remote.pairingEmptyTitle": "No pending pairing requests",
			"remote.pairingEmptyDesc": "When another device starts pairing from the sign-in page, its code and source IP will appear here.",
			"remote.pairingWaiting": "Awaiting approval",
			"remote.pairingMeta": "Source IP {ip} · ~{remaining} left",
			"remote.pairingUnknownIp": "Unknown",
			"remote.pairingDeny": "Deny",
			"remote.pairingApprove": "Approve",
			"remote.pairingProcessing": "Processing…",
			"remote.pairingApproved": "Pairing approved. Waiting for the other browser to sign in.",
			"remote.pairingDenied": "Pairing request denied.",
			"remote.pairingGone": "This request has expired or is no longer pending.",
			"remote.pairingDecideFailed": "Could not confirm the decision. Refresh the list and retry.",
			"remote.pairingLoadTimeout": "Timed out while loading pairing requests. Please retry.",
			"remote.pairingLoadFailed": "Unable to load pairing requests. Please retry.",
			"remote.devicesTitle": "Devices",
			"remote.devicesEmptyTitle": "No managed devices yet",
			"remote.devicesEmptyDesc": "Sessions appear here after signing in with an administrator account.",
			"remote.deviceUnknown": "Unknown device",
			"remote.deviceCurrent": "Current device",
			"remote.deviceLoopbackTag": "Loopback bypass",
			"remote.deviceOnline": "Online",
			"remote.deviceOffline": "Offline",
			"remote.deviceWhoCurrent": "This browser",
			"remote.deviceWhoLoopback": "Local browser",
			"remote.deviceWhoOther": "Other device",
			"remote.deviceMetaLoopback": "{who} · Recorded {created} · No expiry for loopback bypass",
			"remote.deviceMetaNormal": "{who} · Signed in {created} · Expires {expires}",
			"remote.deviceCancelLogoutAria": "Cancel signing out {device}",
			"remote.deviceConfirmLogoutAria": "Confirm signing out {device}",
			"remote.deviceConfirmLogout": "Confirm",
			"remote.deviceLogoutAria": "Sign out {device}",
			"remote.deviceLogout": "Sign out",
			"remote.deviceLogoutOk": "Signed out {device}.",
			"remote.deviceLogoutFailed": "Failed to sign out device. Please try again.",
			"remote.adoptedNotice": "This browser is now tracked in the session ledger. Refresh if online status looks stale.",
			"remote.loopbackHint": "Devices tagged \"Loopback bypass\" cannot be signed out here. To require local sign-in, enable \"Require loopback sign-in\" under Account & Security.",
			"remote.unmanagedHint": "This browser's session is not yet tracked in the ledger. Refresh or sign in again to manage it here.",
			"update.title": "Plugin update",
			"update.check": "Check for updates",
			"update.checking": "Checking for updates…",
			"update.reading": "Reading update status…",
			"update.loadFailed": "Unable to read update status. Click \"Check for updates\" to retry.",
			"update.loadFailedWithReason": "Unable to read update status ({reason}). Please try again later.",
			"update.loadFailedRetryReason": "Unable to read update status ({reason}). Click \"Check for updates\" to retry.",
			"update.currentStatus": "Current status",
			"update.upToDate": "Already on the latest version v{version}",
			"update.available": "New version v{latest} available (current v{current})",
			"update.applying": "Updating plugin…",
			"update.restartRequired": "Installed v{version}. Click \"Restart dsh web\" to apply.",
			"update.sourceInstall": "Installed from local source / link. Update manually in your terminal and restart.",
			"update.notInstalled": "Installed plugin package not detected.",
			"update.managed": "This plugin is managed by the host and cannot be upgraded here.",
			"update.unsupported": "This host does not support in-plugin upgrades. Please update manually.",
			"update.busy": "Host is busy. Please try again later.",
			"update.error": "Update check failed",
			"update.errorWithMessage": "Update check failed: {message}",
			"update.upgradeTo": "Upgrade to v{version}",
			"update.confirmText": "Proceed with upgrade? Runs pnpm add in the profile directory; restart dsh web afterwards to take effect.",
			"update.confirmBtn": "Confirm upgrade",
			"update.notesTitle": "Release notes",
			"update.notesDesc": "View changelog for v{version}.",
			"update.notesHide": "Hide release notes",
			"update.notesShow": "View release notes",
			"update.notesLoading": "Loading release notes…",
			"update.notesTruncated": "Release notes were truncated. Open the release page for full details.",
			"update.notesEmpty": "No release notes text yet. ",
			"update.notesOpenGithub": "Open GitHub release page",
			"update.httpError": "HTTP {status}{detail}",
			"update.requestFailed": "Request failed",
			"update.invalidResponse": "Invalid response format",
			"update.networkError": "Network request failed",
			"dshUpgrade.title": "DSH upgrade",
			"dshUpgrade.check": "Check for updates",
			"dshUpgrade.checking": "Checking DSH versions…",
			"dshUpgrade.reading": "Reading DSH upgrade status…",
			"dshUpgrade.loadFailed": "Unable to read DSH upgrade status. Click \"Check for updates\" to retry.",
			"dshUpgrade.loadFailedReason": "Unable to read DSH upgrade status ({reason}). Please try again later.",
			"dshUpgrade.loadFailedRetryReason": "Unable to read DSH upgrade status ({reason}). Click \"Check for updates\" to retry.",
			"dshUpgrade.waiting": "Upgrading DSH and restarting service. Waiting for recovery…",
			"dshUpgrade.timeout": "Service did not recover within 15 minutes. Check your terminal, logs, or run dsh web status; you can also click \"Check for updates\".",
			"dshUpgrade.currentSuffix": " (current v{version})",
			"dshUpgrade.descSupported": "{manager} global install · Upgrading replaces global @deepseek-ai/dsh and restarts automatically.",
			"dshUpgrade.descUnsupported": "{manager} global install; automatic upgrades are unavailable in this environment.",
			"dshUpgrade.descNeedGlobal": "Requires a global npm/pnpm install of DSH (self-respawn mode) for automatic upgrades.",
			"dshUpgrade.reason.missingAppExit": "The host does not support exit/restart, so automatic upgrades are unavailable.",
			"dshUpgrade.reason.randomPort": "Running on a random port (--port 0) or not listening normally; automatic upgrades are disabled.",
			"dshUpgrade.reason.exitMode": "Running in external-supervisor exit mode (DSH_WEB_RESTART_MODE=exit). Use self-respawn mode or upgrade manually.",
			"dshUpgrade.reason.noInstallAnchor": "Cannot locate the DSH installation directory. Upgrade manually and restart.",
			"dshUpgrade.reason.unreadableInstall": "Cannot read DSH installation metadata. Upgrade manually and restart.",
			"dshUpgrade.reason.linkedInstall": "DSH is linked (npm/pnpm link). Update the linked source directory and restart.",
			"dshUpgrade.reason.unmanagedInstall": "No global npm/pnpm DSH install detected (e.g. bundled desktop runtime). Upgrade manually.",
			"dshUpgrade.reason.restartInProgress": "Service is restarting or stopping. Please try again later.",
			"dshUpgrade.reason.pluginUpdateInProgress": "A plugin update is in progress. Please try again later.",
			"dshUpgrade.reason.pluginManifestUnreadable": "Cannot read this plugin's DSH compatibility range. Upgrade blocked to avoid breaking the plugin; reinstall and retry.",
			"dshUpgrade.reason.noPluginManager": "Cannot read host registry configuration right now.",
			"dshUpgrade.reason.noRegistry": "No npm registry is configured.",
			"dshUpgrade.reason.hostVersionUnavailable": "Cannot determine the running DSH version (needed for health checks). Upgrade manually in your terminal.",
			"dshUpgrade.reason.currentVersionMissing": "Current version{version} is unavailable in the registry, so automatic rollback cannot be guaranteed. Upgrade blocked.",
			"dshUpgrade.reason.targetVersionMissing": "Target version{version} is unavailable in the registry. Please try again later.",
			"dshUpgrade.channelOfficial": "official",
			"dshUpgrade.upToDate": "Already on the latest available version v{version} ({channel} channel).",
			"dshUpgrade.available": "New version v{latest} available (current v{current}, {channel} channel).",
			"dshUpgrade.blocked": "Found v{latest}, but automatic upgrade is blocked: {reason}",
			"dshUpgrade.blockedFallback": "Pre-flight check failed.",
			"dshUpgrade.unsupportedFallback": "Automatic upgrade is unavailable in this environment.",
			"dshUpgrade.applying": "Upgrading DSH and restarting service…",
			"dshUpgrade.error": "Update check failed.",
			"dshUpgrade.errorWithMessage": "Update check failed: {message}",
			"dshUpgrade.upgradeTo": "Upgrade to v{version}",
			"dshUpgrade.confirmDesc": "This stops the service, installs @deepseek-ai/dsh@{version} globally, and restarts. Connections will drop for several minutes. Storage files are backed up first and restored if rollback is needed to v{current}.",
			"dshUpgrade.confirmBtn": "Upgrade and restart",
			"dshUpgrade.dismissing": "Clearing…",
			"dshUpgrade.dismiss": "Got it",
			"dshUpgrade.dismissBusy": "Upgrade is still running and cannot be dismissed yet.",
			"dshUpgrade.dismissFailed": "Failed to clear upgrade record. Please retry.",
			"dshUpgrade.dismissFailedMsg": "Failed to clear upgrade record: {message}",
			"dshUpgrade.applyFailed": "Upgrade request failed: {message}",
			"dshUpgrade.result.succeeded": "Upgraded from v{from} to v{to}",
			"dshUpgrade.result.rolledBack": "Upgrade to v{to} failed; automatically rolled back to v{from}",
			"dshUpgrade.result.parentTimeoutTitle": "Upgrade to v{to} did not run (no files changed)",
			"dshUpgrade.result.parentTimeoutDetail": "Timed out waiting for the current DSH process to exit. Confirm whether the old service is still running.",
			"dshUpgrade.result.workerStartTitle": "Upgrade to v{to} could not start; current service is unaffected",
			"dshUpgrade.result.workerStartDetail": "Background upgrade worker failed to start or respond. You can retry later.",
			"dshUpgrade.result.targetNotStoppedTitle": "Upgrade to v{to} failed; new service did not stop for rollback",
			"dshUpgrade.result.rollbackFailedTitle": "Upgrade to v{to} failed and rollback could not restore the old version",
			"dshUpgrade.result.rollbackFailedDetail": "{message} Clicking \"Got it\" only hides this notice; the .storage-backup directory is kept for manual recovery.",
			"dshUpgrade.result.rollbackFailedFallback": "Run dsh web status in your terminal and inspect the upgrade log.",
			"dshUpgrade.result.unknownTitle": "Upgrade to v{to} failed (unknown state)",
			"dshUpgrade.result.workerLostTitle": "Upgrade to v{to} was interrupted (unknown state)",
			"dshUpgrade.result.workerLostDetail": "Upgrade worker exited early. Check service status and upgrade log in your terminal.",
			"dshUpgrade.result.failedTitle": "Upgrade to v{to} failed",
			"dshUpgrade.result.failedDetail": "Check the upgrade log or run dsh web status to confirm service state.",
			"dshUpgrade.applyErr.upgradeInProgress": "A DSH upgrade is already in progress. Please wait.",
			"dshUpgrade.applyErr.restartInProgress": "Service is restarting or stopping. Please try again later.",
			"dshUpgrade.applyErr.versionChanged": "Available version changed. Click \"Check for updates\" and retry.",
			"dshUpgrade.applyErr.versionNotNewer": "That version is not newer than the running DSH version.",
			"dshUpgrade.applyErr.invalidVersion": "Invalid target version format. Check for updates again.",
			"dshUpgrade.applyErr.startFailed": "Could not start upgrade. Please try again later.",
			"dshUpgrade.applyErr.startFailedMsg": "Could not start upgrade: {message}",
			"dshUpgrade.applyErr.workerNotReady": "Background upgrade worker failed to start; current service is unaffected. Retry or check upgrade logs.",
			"dshUpgrade.applyErr.checkFailed": "Update check failed. Please try again later.",
			"dshUpgrade.applyErr.checkFailedMsg": "Update check failed: {message}",
			"dshUpgrade.applyErr.rejected": "Upgrade request was rejected. Please try again later.",
			"dshUpgrade.applyErr.rejectedMsg": "Upgrade request was rejected: {message}",
			"dshUpgrade.incompat.targetDefault": "Target version",
			"dshUpgrade.incompat.targetVersion": "Target version v{version}",
			"dshUpgrade.incompat.head": "{target} is outside the compatibility range of this plugin{current}{range}. ",
			"dshUpgrade.incompat.upgradePlugin": "{head}The latest plugin v{latest} on npm supports it — upgrade the plugin here and restart first, then upgrade DSH.",
			"dshUpgrade.incompat.sourceInstall": "{head}This plugin is installed from local source / link, so in-page plugin upgrades do not apply. Update and rebuild the plugin (or switch to npm) first, or upgrade DSH manually in your terminal.",
			"dshUpgrade.incompat.waitPlugin": "{head}Even the latest plugin{latest} on npm does not support this DSH version yet. Wait for a compatible release or upgrade manually in your terminal.",
			"dshUpgrade.incompat.unknown": "{head}Check whether a newer compatible plugin release is available first; otherwise wait for an update or upgrade manually.",
			"dshUpgrade.nodeWarning": "Upstream declares Node {range} (current {current}). It is outside that range but not hard-blocked, so you can still upgrade. Note: upgrades reuse the current Node binary; restart this service after switching Node via nvm.",
			"restart.title": "Service control",
			"restart.bannerUpdated": "Plugin updated. Click \"Restart dsh web\" to apply the new version.",
			"restart.statusLabel": "Running status",
			"restart.statusLoadFailed": "Unable to read service status. Please retry.",
			"restart.statusLoading": "Loading service status…",
			"restart.modeLabel": "Run mode",
			"restart.modeSelfRespawn": "Self-respawn mode: restarts automatically in the background (logs written to web-server.log; manage with dsh web status / stop).",
			"restart.modeExitWithCode": "Supervised mode: exits with code {code} for an external manager to restart.",
			"restart.modeExit": "Supervised mode: exits for an external manager to restart.",
			"restart.actionsLabel": "Service actions",
			"restart.actionsDesc": "Restart briefly disconnects and reloads automatically; stop requires restarting from your terminal.",
			"restart.restartBtn": "Restart dsh web",
			"restart.restartConfirmAria": "Confirm restarting dsh web",
			"restart.restartConfirmDesc": "Connections will drop briefly during restart and reload automatically once ready.",
			"restart.restartConfirmBtn": "Confirm restart",
			"restart.stopBtn": "Stop dsh web",
			"restart.stopConfirmAria": "Confirm stopping dsh web",
			"restart.stopConfirmDesc": "Stopping disconnects the web UI. Restart it from your terminal (dsh web) or process manager.",
			"restart.stopConfirmBtn": "Confirm stop",
			"restart.requesting": "Sending restart request…",
			"restart.waiting": "Restarting dsh web, waiting for recovery…",
			"restart.timeout": "Service did not recover within 45 seconds. Check your terminal or service manager.",
			"restart.stopping": "Sending stop request…",
			"restart.stopped": "dsh web has stopped. Restart it from your terminal or service manager when needed.",
			"restart.reason.missingAppExit": "The host does not support exit/restart.",
			"restart.reason.randomPort": "Running on a random port (--port 0); in-place restart is unavailable.",
			"restart.reason.invalidExitCode": "DSH_WEB_RESTART_EXIT_CODE is invalid (must be an integer 0–255).",
			"restart.unsupported": "Restart is unavailable in this runtime.",
			"restart.stopUnsupportedHost": "The host does not support stopping the service.",
			"restart.stopUnsupported": "Stop is unavailable in this runtime.",
			"restart.errAlready": "Service is already restarting. Please wait.",
			"restart.errAuth": "Not signed in or session expired. Sign in again and retry.",
			"restart.errOrigin": "Same-origin check failed. Refresh the page and retry.",
			"restart.errFormat": "Unsupported request format. Refresh the page and retry.",
			"restart.errSpawn": "Failed to spawn the new process. Check your terminal or service logs.",
			"restart.errRestartFailed": "Restart failed. Check your terminal or service logs and retry.",
			"restart.errRestartNetwork": "Restart request failed. Check your connection or service status.",
			"restart.errStopFailed": "Stop failed. Check your terminal or service logs and retry.",
			"restart.errStopNetwork": "Stop request failed. Check your connection or service status.",
			"logs.title": "Event logs",
			"logs.loading": "Loading…",
			"logs.reading": "Loading event logs…",
			"logs.desc": "Records this plugin's auth, policy, service, update, and rotation events (foreground and background). Does not include host or other plugins' output.",
			"logs.levelAria": "Log level",
			"logs.sourceAria": "Log source",
			"logs.rangeAria": "Time range",
			"logs.start": "Start",
			"logs.end": "End",
			"logs.apply": "Apply",
			"logs.clear": "Clear",
			"logs.emptyFiltered": "No logs match the current filters",
			"logs.resetFilters": "Reset filters",
			"logs.empty": "No events recorded yet",
			"logs.showingCount": "Showing {count} entries",
			"logs.limitReached": "Reached maximum page depth. Narrow the time range or filters.",
			"logs.loadMore": "Load more",
			"logs.errAuth": "Session expired. Sign in again and retry.",
			"logs.errFailed": "Failed to load logs. Please try again later.",
			"logs.level.all": "All levels",
			"logs.level.info": "Info",
			"logs.level.warn": "Warn",
			"logs.level.error": "Error",
			"logs.source.all": "All sources",
			"logs.source.auth": "Auth",
			"logs.source.policy": "Policy",
			"logs.source.service": "Service",
			"logs.source.update": "Update",
			"logs.source.rotation": "Rotation",
			"logs.range.all": "All time",
			"logs.range.1h": "Last 1 hour",
			"logs.range.24h": "Last 24 hours",
			"logs.range.7d": "Last 7 days",
			"logs.range.30d": "Last 30 days",
			"logs.range.custom": "Custom",
			"logs.meta.username": "User",
			"logs.meta.oldUsername": "Old user",
			"logs.meta.newUsername": "New user",
			"logs.meta.days": "Days",
			"logs.meta.enabled": "Status",
			"logs.meta.previousSize": "Prev size",
			"logs.meta.reason": "Reason",
			"logs.meta.bindHost": "Bind",
			"logs.meta.credentials": "Credentials",
			"logs.meta.fromVersion": "From",
			"logs.meta.toVersion": "To",
			"logs.meta.mode": "Mode",
			"logs.meta.logFile": "Log",
			"logs.meta.boolTrue": "Yes",
			"logs.meta.boolFalse": "No",
			"logs.errInvalidStart": "Invalid start time format",
			"logs.errInvalidEnd": "Invalid end time format",
			"logs.errStartAfterEnd": "Start time cannot be later than end time",
			"logs.retentionHint": "{size} per file, keep {backups} backups"
		};
		/** Chinese dictionary — strictly keyed by {@link MessageKey}. */
		const ZH_MESSAGES = {
			"section.label": "远程&认证",
			"section.title": "远程&认证",
			"section.subtitle": "管理管理员账号、远程访问、登录保护策略与服务运行状态。",
			"tabs.ariaLabel": "远程&认证分区",
			"tabs.account": "账号与安全",
			"tabs.remote": "远程访问",
			"tabs.updates": "更新与服务",
			"tabs.logs": "日志",
			"tabs.newBadgeAria": "有可用更新",
			"tabs.restartDotAria": "需要重启",
			"about.version": "dsh-web-startup-auth · 版本 v{version}",
			"about.githubAria": "在 GitHub 打开本插件仓库",
			"takeover.title": "远程功能已被「远程&认证」插件接管",
			"takeover.copy": "官方「远程连接」入口已在此实例停用；访问地址、一次性二维码/登录链接、设备配对与设备管理已由「远程&认证」插件提供，请前往「远程&认证 → 远程访问」使用。",
			"takeover.note": "此入口默认仅保留说明；需要查看官方界面时可临时解锁，刷新页面或重新进入设置后恢复接管。",
			"takeover.unlock": "解锁",
			"takeover.hint": "仅对当前页面生效",
			"account.needsAdminTitle": "尚未设置管理员账号",
			"account.needsAdminDesc": "请先完成首次注册，再开启本机登录校验或拼图验证。",
			"account.goRegister": "前往设置管理员账号",
			"account.groupTitle": "账号",
			"account.adminFallback": "管理员",
			"account.statusLoggedIn": "当前登录：{username}",
			"account.statusAdmin": "管理员账号：{username}",
			"account.statusLabel": "登录状态",
			"account.statusLoadFailed": "无法读取登录状态，请重新打开此设置页。",
			"account.statusLoading": "正在读取登录状态…",
			"account.statusAuthedDesc": "当前浏览器已通过管理员会话认证。",
			"account.statusUnauthedDesc": "当前未登录，或登录已失效。",
			"account.statusLoopbackDesc": "本机地址免登录；需要强制登录时，打开下方「本机登录校验」开关。",
			"account.logout": "退出登录",
			"account.logoutConfirmAria": "确认退出登录",
			"account.logoutConfirmText": "退出登录将回到登录页",
			"account.logoutConfirmBtn": "确认退出",
			"account.goLogin": "前往登录",
			"account.logoutFailed": "退出失败，请重试",
			"username.title": "修改用户名",
			"username.desc": "更新管理员登录用户名，需验证当前密码。",
			"username.newLabel": "新用户名",
			"username.currentPwdLabel": "当前密码",
			"username.submit": "修改用户名",
			"username.ok": "用户名已更新",
			"password.title": "修改密码",
			"password.desc": "修改管理员登录密码，需验证当前密码。",
			"password.currentLabel": "当前密码",
			"password.newLabel": "新密码",
			"password.confirmLabel": "确认新密码",
			"password.submit": "修改密码",
			"password.mismatch": "两次输入的新密码不一致",
			"password.ok": "密码已修改",
			"common.cancel": "取消",
			"common.retry": "重试",
			"common.refresh": "刷新",
			"common.close": "关闭",
			"common.updateFailed": "修改失败，请重试",
			"common.needsAdminRedirect": "尚未设置管理员账号，正在前往注册页…",
			"policy.groupTitle": "认证策略",
			"policy.loopbackTitle": "本机登录校验",
			"policy.loopbackNeedsAdmin": "设置管理员账号后可启用此开关：启用后本机地址也要求登录。",
			"policy.loopbackLoading": "正在读取登录要求…",
			"policy.loopbackDesc": "若启用，本机地址将要求登录，建议在多人共享服务器、需禁止同机其他账号免登录时启用。",
			"policy.loopbackEnabledRedirect": "已启用：本机地址将要求登录，正在前往登录页…",
			"policy.loopbackEnabled": "已启用：本机地址将要求登录",
			"policy.loopbackDisabled": "已关闭：本机访问免登录",
			"policy.challengeTitle": "登录拼图验证",
			"policy.challengeDesc": "应网友要求加上了没什么用的防人机验证，有兴趣可以开启试试 XD",
			"policy.challengeNeedsAdmin": "需先设置管理员账号才能开启。",
			"policy.challengeLoading": "正在读取设置…",
			"policy.challengeEnabled": "已开启：登录时出现拼图验证",
			"policy.challengeDisabled": "已关闭：登录不再出现拼图验证",
			"policy.sessionTitle": "会话有效期",
			"policy.sessionDesc": "登录后会话 cookie 的有效天数。调整后对新登录的会话生效，已登录的会话不受影响。",
			"policy.sessionLoading": "正在读取…",
			"policy.sessionDays": "{days} 天",
			"policy.sessionSaved": "已保存：会话有效期 {days} 天（对新登录的会话生效）",
			"remote.loading": "正在读取远程访问状态…",
			"remote.loadExpired": "登录状态已失效，请重新登录。",
			"remote.loadTimeout": "读取远程访问状态超时，请重试。",
			"remote.loadFailed": "无法读取远程访问状态，请重试。",
			"remote.addressTitle": "访问地址",
			"remote.addressPublic": "对外访问地址",
			"remote.addressCurrent": "当前访问地址",
			"remote.addressUnparsed": "无法解析当前访问地址。",
			"remote.addressUnusable": "当前访问地址是回环或通配地址，另一台设备无法访问。请用局域网 IP 访问，或启动时设置 --public-url。",
			"remote.addressHttpWarn": "当前为 HTTP 明文连接，登录凭据会明文传输；请仅在可信局域网使用，或配置 HTTPS。",
			"remote.addressCopy": "复制地址",
			"remote.addressCopied": "已复制访问地址。",
			"remote.copyFailed": "复制失败，请手动选择并复制。",
			"remote.inviteTitle": "一次性登录",
			"remote.inviteLabel": "二维码 / 登录链接",
			"remote.inviteDesc": "在另一台设备的浏览器中扫码或打开链接即可登录一次；邀请只能使用一次，默认 2 分钟内有效。",
			"remote.inviteNeedsAdmin": "尚未设置管理员账号，无法生成登录邀请。",
			"remote.inviteBadAddress": "当前访问地址无法供另一台设备使用，请先修正访问地址。",
			"remote.inviteGenerating": "生成中…",
			"remote.inviteRegenerate": "重新生成",
			"remote.inviteGenerate": "生成二维码",
			"remote.inviteQrAria": "一次性登录二维码",
			"remote.inviteRemaining": "有效期还剩 {remaining}，只能使用一次。",
			"remote.inviteCopy": "复制登录链接",
			"remote.inviteCopied": "已复制一次性登录链接。",
			"remote.inviteExpired": "一次性登录邀请已过期，请重新生成。",
			"remote.inviteCancelled": "已取消一次性登录邀请。",
			"remote.inviteCreateFailed": "生成登录邀请失败，请重试",
			"remote.inviteCancelFailed": "取消登录邀请失败，请重试",
			"remote.pairingTitle": "配对申请",
			"remote.pairingLabel": "待审批的配对申请",
			"remote.pairingDesc": "在另一台设备的登录页点击「申请设备配对」，核对两端显示相同的配对码后再批准；配对申请 5 分钟内有效，批准后该浏览器会直接登录。",
			"remote.pairingNeedsAdmin": "尚未设置管理员账号，无法处理配对申请。",
			"remote.pairingWarn": "批准后，该浏览器将获得此应用的完整访问权限，也可以批准其他设备。请确认配对码与对方屏幕一致。",
			"remote.pairingEmptyTitle": "当前没有待审批的配对申请",
			"remote.pairingEmptyDesc": "另一台设备在登录页发起配对后，这里会显示配对码与来源 IP。",
			"remote.pairingWaiting": "等待批准",
			"remote.pairingMeta": "来源 IP {ip} · 剩余约 {remaining}",
			"remote.pairingUnknownIp": "未知",
			"remote.pairingDeny": "拒绝",
			"remote.pairingApprove": "批准",
			"remote.pairingProcessing": "处理中…",
			"remote.pairingApproved": "已批准配对申请，正在等待对方浏览器登录。",
			"remote.pairingDenied": "已拒绝配对申请。",
			"remote.pairingGone": "该申请已失效或不在待审批状态。",
			"remote.pairingDecideFailed": "无法确认审批结果，请刷新列表后再试。",
			"remote.pairingLoadTimeout": "读取配对申请超时，请重试。",
			"remote.pairingLoadFailed": "无法读取配对申请，请重试。",
			"remote.devicesTitle": "设备管理",
			"remote.devicesEmptyTitle": "暂无可管理的登录设备",
			"remote.devicesEmptyDesc": "使用管理员账号登录后，会话会出现在这里。",
			"remote.deviceUnknown": "未知设备",
			"remote.deviceCurrent": "当前设备",
			"remote.deviceLoopbackTag": "本机免登录",
			"remote.deviceOnline": "在线",
			"remote.deviceOffline": "离线",
			"remote.deviceWhoCurrent": "当前浏览器",
			"remote.deviceWhoLoopback": "本机浏览器",
			"remote.deviceWhoOther": "其他设备",
			"remote.deviceMetaLoopback": "{who} · 记录于 {created} · 免登录不设到期时间",
			"remote.deviceMetaNormal": "{who} · 最近登录 {created} · 到期 {expires}",
			"remote.deviceCancelLogoutAria": "取消退出 {device}",
			"remote.deviceConfirmLogoutAria": "确认退出 {device}",
			"remote.deviceConfirmLogout": "确认退出",
			"remote.deviceLogoutAria": "退出 {device} 的登录",
			"remote.deviceLogout": "退出登录",
			"remote.deviceLogoutOk": "已退出 {device} 的登录。",
			"remote.deviceLogoutFailed": "退出设备失败，请重试",
			"remote.adoptedNotice": "已将当前浏览器纳入会话管理；如在线状态未更新，请刷新页面。",
			"remote.loopbackHint": "标有「本机免登录」的设备不会在此退出；如需强制本机登录，请到「账号与安全」开启「本机登录校验」。",
			"remote.unmanagedHint": "当前浏览器的会话尚未纳入受管范围；刷新页面或重新登录后可在此管理或退出本设备。",
			"update.title": "插件升级",
			"update.check": "检查更新",
			"update.checking": "正在检查更新…",
			"update.reading": "正在读取更新状态…",
			"update.loadFailed": "无法读取更新状态，请点击「检查更新」重试。",
			"update.loadFailedWithReason": "无法读取更新状态（{reason}），请稍后重试。",
			"update.loadFailedRetryReason": "无法读取更新状态（{reason}），请点击「检查更新」重试。",
			"update.currentStatus": "当前状态",
			"update.upToDate": "当前已是最新版本 v{version}",
			"update.available": "发现新版本 v{latest}（当前 v{current}）",
			"update.applying": "正在升级插件…",
			"update.restartRequired": "已安装 v{version}，请点击「重启 dsh web」使新版本生效",
			"update.sourceInstall": "当前为本地源码/链接安装，请在终端自行更新并重启",
			"update.notInstalled": "未检测到已安装的插件包",
			"update.managed": "当前插件由宿主托管，无法在此升级",
			"update.unsupported": "当前宿主不支持插件内升级，请手动更新",
			"update.busy": "宿主正忙，请稍后重试",
			"update.error": "更新检查失败",
			"update.errorWithMessage": "更新检查失败：{message}",
			"update.upgradeTo": "升级到 v{version}",
			"update.confirmText": "确认升级？将在 profile 目录执行 pnpm add 更新依赖，完成后需重启 dsh web 生效。",
			"update.confirmBtn": "确认升级",
			"update.notesTitle": "发布说明",
			"update.notesDesc": "查看 v{version} 的变更记录。",
			"update.notesHide": "收起发布说明",
			"update.notesShow": "查看发布说明",
			"update.notesLoading": "正在读取发布说明…",
			"update.notesTruncated": "发布说明已截断，完整内容请打开发布页。",
			"update.notesEmpty": "暂无发布说明正文，",
			"update.notesOpenGithub": "前往 GitHub 发布页",
			"update.httpError": "HTTP {status}{detail}",
			"update.requestFailed": "请求失败",
			"update.invalidResponse": "响应格式无效",
			"update.networkError": "网络请求失败",
			"dshUpgrade.title": "DSH 升级",
			"dshUpgrade.check": "检查更新",
			"dshUpgrade.checking": "正在检查 DSH 版本…",
			"dshUpgrade.reading": "正在读取 DSH 升级状态…",
			"dshUpgrade.loadFailed": "无法读取 DSH 升级状态，请点击「检查更新」重试。",
			"dshUpgrade.loadFailedReason": "无法读取 DSH 升级状态（{reason}），请稍后重试。",
			"dshUpgrade.loadFailedRetryReason": "无法读取 DSH 升级状态（{reason}），请点击「检查更新」重试。",
			"dshUpgrade.waiting": "正在升级 DSH 并重启服务，等待服务恢复…",
			"dshUpgrade.timeout": "升级后 15 分钟内未检测到服务恢复，请检查运行终端、服务日志或执行 dsh web status；也可点击「检查更新」重试。",
			"dshUpgrade.currentSuffix": "（当前 v{version}）",
			"dshUpgrade.descSupported": "{manager} 全局安装 · 升级会替换全局 @deepseek-ai/dsh 并自动重启。",
			"dshUpgrade.descUnsupported": "{manager} 全局安装；当前环境暂不支持自动升级。",
			"dshUpgrade.descNeedGlobal": "需要由 npm/pnpm 全局安装的 DSH（自重启模式）才能自动升级。",
			"dshUpgrade.reason.missingAppExit": "当前宿主不支持退出重启，无法自动升级。",
			"dshUpgrade.reason.randomPort": "当前使用随机端口（--port 0）或未正常监听，不支持自动升级。",
			"dshUpgrade.reason.exitMode": "当前为退出码托管模式（DSH_WEB_RESTART_MODE=exit），外部管理器可能在安装中途重启服务，无法保证安全；请改用默认自重启模式或在终端手动升级。",
			"dshUpgrade.reason.noInstallAnchor": "无法定位 DSH 的安装位置，无法自动升级，请手动升级后重启。",
			"dshUpgrade.reason.unreadableInstall": "无法读取 DSH 安装信息，无法自动升级，请手动升级后重启。",
			"dshUpgrade.reason.linkedInstall": "当前 DSH 为链接安装（npm/pnpm link），请更新链接的源码目录后重启。",
			"dshUpgrade.reason.unmanagedInstall": "未检测到由 npm/pnpm 全局安装的 DSH（例如桌面版内置运行时），无法自动升级，请手动升级。",
			"dshUpgrade.reason.restartInProgress": "服务正在重启或停止，请稍后再试。",
			"dshUpgrade.reason.pluginUpdateInProgress": "插件更新正在进行，请稍后再试。",
			"dshUpgrade.reason.pluginManifestUnreadable": "无法读取本插件的 DSH 兼容范围，为避免升级后插件失效，已阻止升级；请重新安装本插件后重试。",
			"dshUpgrade.reason.noPluginManager": "无法读取宿主的 registry 配置，暂时无法检查更新。",
			"dshUpgrade.reason.noRegistry": "未配置 npm registry，无法检查更新。",
			"dshUpgrade.reason.hostVersionUnavailable": "无法读取当前 DSH 宿主版本（升级/回滚健康检查需核对版本号），为避免误判已阻止自动升级，请在终端手动升级。",
			"dshUpgrade.reason.currentVersionMissing": "当前版本{version} 不在 registry 的可用版本中，无法保证升级失败时自动回滚，已阻止升级。",
			"dshUpgrade.reason.targetVersionMissing": "目标版本{version} 在 registry 中不可用，请稍后重试。",
			"dshUpgrade.channelOfficial": "官方",
			"dshUpgrade.upToDate": "当前已是最新可用版本 v{version}（{channel} 通道）。",
			"dshUpgrade.available": "发现新版本 v{latest}（当前 v{current}，{channel} 通道）。",
			"dshUpgrade.blocked": "发现 v{latest}，但无法安全升级：{reason}",
			"dshUpgrade.blockedFallback": "预检未通过。",
			"dshUpgrade.unsupportedFallback": "当前环境不支持自动升级。",
			"dshUpgrade.applying": "正在升级 DSH 并重启服务…",
			"dshUpgrade.error": "检查更新失败。",
			"dshUpgrade.errorWithMessage": "检查更新失败：{message}",
			"dshUpgrade.upgradeTo": "升级到 v{version}",
			"dshUpgrade.confirmDesc": "将停止当前服务、全局安装 @deepseek-ai/dsh@{version} 并重启，期间网页连接会中断，可能需要数分钟；升级前会自动备份存储文件（工作区、定时任务等），安装或启动失败会尝试自动回滚到 v{current} 并恢复这些备份。",
			"dshUpgrade.confirmBtn": "确认升级并重启",
			"dshUpgrade.dismissing": "清除中…",
			"dshUpgrade.dismiss": "知道了",
			"dshUpgrade.dismissBusy": "升级仍在进行中，暂时无法清除记录。",
			"dshUpgrade.dismissFailed": "清除记录失败，请重试。",
			"dshUpgrade.dismissFailedMsg": "清除记录失败：{message}",
			"dshUpgrade.applyFailed": "升级请求失败：{message}",
			"dshUpgrade.result.succeeded": "已从 v{from} 升级到 v{to}",
			"dshUpgrade.result.rolledBack": "升级到 v{to} 失败，已自动回滚到 v{from}",
			"dshUpgrade.result.parentTimeoutTitle": "升级到 v{to} 未执行（未修改任何文件）",
			"dshUpgrade.result.parentTimeoutDetail": "等待当前 DSH 进程退出超时；旧进程可能仍在运行，也可能随后停止。请确认当前服务状态。",
			"dshUpgrade.result.workerStartTitle": "升级到 v{to} 未能启动，当前服务未受影响",
			"dshUpgrade.result.workerStartDetail": "后台升级进程未能启动或未响应，可稍后重试。",
			"dshUpgrade.result.targetNotStoppedTitle": "升级到 v{to} 失败，新服务未退出且未能自动回滚",
			"dshUpgrade.result.rollbackFailedTitle": "升级到 v{to} 失败，且未能恢复旧版本",
			"dshUpgrade.result.rollbackFailedDetail": "{message} 点「知道了」仅关闭此提示，存储备份目录（.storage-backup）会保留供人工恢复，完成恢复后请手动删除该备份目录。",
			"dshUpgrade.result.rollbackFailedFallback": "请在终端运行 dsh web status 并查看升级日志。",
			"dshUpgrade.result.unknownTitle": "升级到 v{to} 失败（状态未知）",
			"dshUpgrade.result.workerLostTitle": "升级到 v{to} 中断（状态未知）",
			"dshUpgrade.result.workerLostDetail": "升级 worker 提前退出，请在终端确认服务状态与升级日志。",
			"dshUpgrade.result.failedTitle": "升级到 v{to} 失败",
			"dshUpgrade.result.failedDetail": "请查看升级日志或运行 dsh web status 确认当前服务状态。",
			"dshUpgrade.applyErr.upgradeInProgress": "DSH 升级已在进行中，请稍候。",
			"dshUpgrade.applyErr.restartInProgress": "服务正在重启或停止，请稍后再试。",
			"dshUpgrade.applyErr.versionChanged": "可用版本已变化，请点击「检查更新」后重试。",
			"dshUpgrade.applyErr.versionNotNewer": "该版本不高于当前运行的 DSH 版本。",
			"dshUpgrade.applyErr.invalidVersion": "目标版本格式无效，请重新检查更新。",
			"dshUpgrade.applyErr.startFailed": "无法启动升级，请稍后重试。",
			"dshUpgrade.applyErr.startFailedMsg": "无法启动升级：{message}",
			"dshUpgrade.applyErr.workerNotReady": "升级后台进程未能启动，当前服务未受影响。请重试或检查升级日志。",
			"dshUpgrade.applyErr.checkFailed": "检查更新失败，请稍后重试。",
			"dshUpgrade.applyErr.checkFailedMsg": "检查更新失败：{message}",
			"dshUpgrade.applyErr.rejected": "升级请求被拒绝，请稍后重试。",
			"dshUpgrade.applyErr.rejectedMsg": "升级请求被拒绝：{message}",
			"dshUpgrade.incompat.targetDefault": "目标版本",
			"dshUpgrade.incompat.targetVersion": "目标版本 v{version}",
			"dshUpgrade.incompat.head": "{target} 超出当前插件{current}的兼容范围{range}。",
			"dshUpgrade.incompat.upgradePlugin": "{head}npm 上最新插件 v{latest} 已支持该版本，请先在本页升级插件并重启，再升级 DSH。",
			"dshUpgrade.incompat.sourceInstall": "{head}本插件为本地源码 / link 安装（非 npm registry 安装），本页插件升级不适用；请先更新插件代码并重新构建重启（或将插件改用 npm 安装新版），再升级 DSH；也可在终端手动升级 DSH。",
			"dshUpgrade.incompat.waitPlugin": "{head}npm 上最新插件{latest}也尚未声明支持该 DSH 版本，升级插件暂时无法解决；请等待插件发布适配版本，或在终端手动升级。",
			"dshUpgrade.incompat.unknown": "{head}请先查看本页插件更新是否有支持该版本的新版插件；若暂无适配版本，需等待插件发布或在终端手动升级。",
			"dshUpgrade.nodeWarning": "官方声明需 Node {range}（当前 {current}），不在声明范围内但官方未强制限制，仍可升级。注意：升级沿用当前 Node 二进制，nvm 切版本须先重启本服务才生效。",
			"restart.title": "服务控制",
			"restart.bannerUpdated": "插件已更新，请点击「重启 dsh web」使新版本生效。",
			"restart.statusLabel": "运行状态",
			"restart.statusLoadFailed": "无法读取服务状态，请重试。",
			"restart.statusLoading": "正在读取服务状态…",
			"restart.modeLabel": "运行模式",
			"restart.modeSelfRespawn": "自重启模式：退出后自动在后台重新启动（日志写入 web-server.log，可用 dsh web status / stop 管理）。",
			"restart.modeExitWithCode": "托管模式：以退出码 {code} 退出，等待外部管理器拉起。",
			"restart.modeExit": "托管模式：退出后等待外部管理器拉起。",
			"restart.actionsLabel": "服务操作",
			"restart.actionsDesc": "重启会短暂中断连接并自动刷新；停止后需在终端重新启动。",
			"restart.restartBtn": "重启 dsh web",
			"restart.restartConfirmAria": "确认重启 dsh web",
			"restart.restartConfirmDesc": "重启期间连接会短暂中断，恢复后页面将自动刷新。",
			"restart.restartConfirmBtn": "确认重启",
			"restart.stopBtn": "停止 dsh web",
			"restart.stopConfirmAria": "确认停止 dsh web",
			"restart.stopConfirmDesc": "停止后网页连接会断开，需要回到终端（dsh web）或服务管理器重新启动。",
			"restart.stopConfirmBtn": "确认停止",
			"restart.requesting": "正在发送重启请求…",
			"restart.waiting": "正在重启 dsh web，等待服务恢复…",
			"restart.timeout": "重启后 45 秒内未检测到服务恢复，请检查运行终端或服务管理器。",
			"restart.stopping": "正在发送停止请求…",
			"restart.stopped": "dsh web 已停止，如需再次使用请从终端或服务管理器重新启动。",
			"restart.reason.missingAppExit": "当前宿主不支持退出重启。",
			"restart.reason.randomPort": "当前使用随机端口（--port 0），不支持原地重启。",
			"restart.reason.invalidExitCode": "环境变量 DSH_WEB_RESTART_EXIT_CODE 无效（需为 0-255 整数）。",
			"restart.unsupported": "当前运行环境不支持重启。",
			"restart.stopUnsupportedHost": "当前宿主不支持停止服务。",
			"restart.stopUnsupported": "当前运行环境不支持停止服务。",
			"restart.errAlready": "服务已在重启中，请稍候。",
			"restart.errAuth": "未登录或登录已失效，请重新登录后再试。",
			"restart.errOrigin": "请求未通过同源校验，请刷新页面后重试。",
			"restart.errFormat": "请求格式不受支持，请刷新页面后重试。",
			"restart.errSpawn": "启动新进程失败，请检查运行终端或服务日志。",
			"restart.errRestartFailed": "重启失败，请检查运行终端或服务日志后重试。",
			"restart.errRestartNetwork": "重启请求失败，请检查网络连接或服务状态后重试。",
			"restart.errStopFailed": "停止失败，请检查运行终端或服务日志后重试。",
			"restart.errStopNetwork": "停止请求失败，请检查网络连接或服务状态后重试。",
			"logs.title": "事件日志",
			"logs.loading": "加载中…",
			"logs.reading": "正在读取事件日志…",
			"logs.desc": "记录本插件的认证、策略、服务、更新与轮转事件（前后台启动均生效），不含宿主或其他插件输出。",
			"logs.levelAria": "日志级别",
			"logs.sourceAria": "日志来源",
			"logs.rangeAria": "时间范围",
			"logs.start": "开始",
			"logs.end": "结束",
			"logs.apply": "应用",
			"logs.clear": "清除",
			"logs.emptyFiltered": "当前筛选条件下无匹配日志",
			"logs.resetFilters": "重置筛选",
			"logs.empty": "暂无事件记录",
			"logs.showingCount": "已显示 {count} 条",
			"logs.limitReached": "已达最大翻页上限，请缩小时间范围或筛选条件",
			"logs.loadMore": "加载更多",
			"logs.errAuth": "登录状态已失效，请重新登录后重试。",
			"logs.errFailed": "读取日志失败，请稍后重试。",
			"logs.level.all": "全部级别",
			"logs.level.info": "信息",
			"logs.level.warn": "警告",
			"logs.level.error": "错误",
			"logs.source.all": "全部来源",
			"logs.source.auth": "认证",
			"logs.source.policy": "策略",
			"logs.source.service": "服务",
			"logs.source.update": "更新",
			"logs.source.rotation": "轮转",
			"logs.range.all": "全部时间",
			"logs.range.1h": "近 1 小时",
			"logs.range.24h": "近 24 小时",
			"logs.range.7d": "近 7 天",
			"logs.range.30d": "近 30 天",
			"logs.range.custom": "自定义",
			"logs.meta.username": "用户",
			"logs.meta.oldUsername": "原用户",
			"logs.meta.newUsername": "新用户",
			"logs.meta.days": "天数",
			"logs.meta.enabled": "状态",
			"logs.meta.previousSize": "原大小",
			"logs.meta.reason": "原因",
			"logs.meta.bindHost": "绑定",
			"logs.meta.credentials": "凭据",
			"logs.meta.fromVersion": "原版本",
			"logs.meta.toVersion": "新版本",
			"logs.meta.mode": "模式",
			"logs.meta.logFile": "日志",
			"logs.meta.boolTrue": "是",
			"logs.meta.boolFalse": "否",
			"logs.errInvalidStart": "开始时间格式无效",
			"logs.errInvalidEnd": "结束时间格式无效",
			"logs.errStartAfterEnd": "开始时间不能晚于结束时间",
			"logs.retentionHint": "单文件 {size}，保留 {backups} 份备份"
		};
		const CLIENT_DICTS = {
			en: EN_MESSAGES,
			zh: ZH_MESSAGES
		};
		/** Labels matched when attaching the shield nav icon in the Settings sidebar. */
		const SECTION_LABELS = [ZH_MESSAGES["section.label"], EN_MESSAGES["section.label"]];
		let activeLocale = detectInitialLocale();
		const listeners = /* @__PURE__ */ new Set();
		function detectInitialLocale() {
			if (typeof window === "undefined" || typeof navigator === "undefined") return "zh";
			return normalizeLocaleTag(navigator.language || navigator.languages?.[0]) ?? "en";
		}
		function notifyListeners() {
			for (const listener of listeners) listener();
		}
		/** Read the currently active UI locale. */
		function getUiLocale() {
			return activeLocale;
		}
		/** Update the active UI locale and notify subscribed React views. */
		function setUiLocale(next) {
			if (activeLocale === next) return;
			activeLocale = next;
			notifyListeners();
		}
		/** Subscribe to active locale changes. */
		function subscribeUiLocale(listener) {
			listeners.add(listener);
			return () => {
				listeners.delete(listener);
			};
		}
		/** React hook that re-renders whenever the active UI locale changes. */
		function useUiLocale() {
			return (0, react.useSyncExternalStore)(subscribeUiLocale, getUiLocale, getUiLocale);
		}
		/** Translate a message key for the given (or currently active) locale. */
		function t(key, params, locale = activeLocale) {
			return formatTemplate(CLIENT_DICTS[locale][key] ?? ZH_MESSAGES[key] ?? EN_MESSAGES[key], params);
		}
		/** React hook returning a translator bound to the live UI locale. */
		function useT() {
			const locale = useUiLocale();
			return (key, params) => t(key, params, locale);
		}
		/** Format an epoch-ms timestamp according to the given/active UI locale. */
		function formatDateTime(ms, locale = activeLocale) {
			try {
				return new Intl.DateTimeFormat(intlLocaleFor(locale), {
					year: "numeric",
					month: "2-digit",
					day: "2-digit",
					hour: "2-digit",
					minute: "2-digit"
				}).format(new Date(ms));
			} catch {
				return new Date(ms).toLocaleString();
			}
		}
		/** Fetch header carrying the active UI locale so server errors match the UI. */
		function localeFetchHeaders(extra) {
			return {
				...extra ?? {},
				[LOCALE_HEADER]: activeLocale
			};
		}
		/**
		* Bind to DSH's optional `locale` service when available, falling back to
		* `navigator.language` on older runtimes.
		*/
		function attachClientLocale(ctx) {
			const disposers = [];
			const applySnapshot = (snapshot) => {
				setUiLocale(normalizeLocaleTag(snapshot?.active) ?? detectInitialLocale());
			};
			const service = ctx.get?.("locale");
			if (service !== void 0) {
				try {
					const stopReg = service.register?.(CLIENT_LOCALE_NS, {
						en: EN_MESSAGES,
						zh: ZH_MESSAGES
					});
					if (typeof stopReg === "function") disposers.push(stopReg);
				} catch {}
				try {
					applySnapshot(service.getLocale?.());
				} catch {
					setUiLocale(detectInitialLocale());
				}
			} else setUiLocale(detectInitialLocale());
			if (typeof ctx.on === "function") {
				const stopEvent = ctx.on("locale/change", applySnapshot);
				if (typeof stopEvent === "function") disposers.push(stopEvent);
			}
			return () => {
				for (const stop of disposers) try {
					stop();
				} catch {}
			};
		}
		// src/client/restart-card.tsx
		/** Initial delay before polling the server after a restart begins. */
		const INITIAL_POLL_DELAY_MS$1 = 1500;
		/** Delay between consecutive recovery poll requests. */
		const POLL_INTERVAL_MS$1 = 1e3;
		/** Per-request timeout for recovery polling. */
		const POLL_REQUEST_TIMEOUT_MS$1 = 2500;
		/** Overall recovery window before giving up and unlocking the UI. */
		const POLL_TIMEOUT_MS$1 = 45e3;
		function unsupportedReasonText(reason, locale) {
			switch (reason) {
				case "missing_app_exit": return t("restart.reason.missingAppExit", void 0, locale);
				case "random_port": return t("restart.reason.randomPort", void 0, locale);
				case "invalid_exit_code": return t("restart.reason.invalidExitCode", void 0, locale);
			}
		}
		function isUnsupportedReason(value) {
			return value === "missing_app_exit" || value === "random_port" || value === "invalid_exit_code";
		}
		function parseRestartStatus(raw) {
			if (typeof raw !== "object" || raw === null) return void 0;
			const data = raw;
			if (typeof data.supported !== "boolean") return void 0;
			if (data.mode !== "self-respawn" && data.mode !== "exit") return void 0;
			if (typeof data.restarting !== "boolean") return void 0;
			if (typeof data.bootId !== "string" || data.bootId.length === 0) return void 0;
			const exitCode = typeof data.exitCode === "number" && Number.isInteger(data.exitCode) ? data.exitCode : void 0;
			const reason = isUnsupportedReason(data.reason) ? data.reason : void 0;
			const stopping = typeof data.stopping === "boolean" ? data.stopping : void 0;
			const canStop = typeof data.canStop === "boolean" ? data.canStop : void 0;
			return {
				supported: data.supported,
				mode: data.mode,
				...exitCode !== void 0 ? { exitCode } : {},
				...reason !== void 0 ? { reason } : {},
				restarting: data.restarting,
				...stopping !== void 0 ? { stopping } : {},
				...canStop !== void 0 ? { canStop } : {},
				bootId: data.bootId
			};
		}
		function isJsonMediaType(contentType) {
			if (contentType === null) return false;
			return (contentType.split(";", 1)[0] ?? "").trim().toLowerCase() === "application/json";
		}
		/**
		* Confirms a 401 response came from `web-auth` itself (JSON `{ error: 'unauthorized' }`)
		* rather than the upstream webserver's plain-text `"unauthorized"` during startup.
		*/
		function isConfirmedWebAuthUnauthorized(status, contentType, body) {
			if (status !== 401 || !isJsonMediaType(contentType)) return false;
			if (typeof body !== "object" || body === null || Array.isArray(body)) return false;
			return body.error === "unauthorized";
		}
		/**
		* Decides whether a 200 status poll during restart recovery should reload the page.
		* Keeps waiting when a transient outage is followed by the same process still
		* reporting `restarting: true`.
		*/
		function shouldReloadAfterPoll(parsed, initialBootId, sawOffline) {
			if (parsed === void 0) return false;
			if (initialBootId === void 0) return sawOffline;
			return parsed.bootId !== initialBootId || sawOffline && !parsed.restarting;
		}
		/** Reads `GET /api/remote/restart/status`; never rejects so callers need no try/catch. */
		async function readRestartStatus() {
			try {
				const res = await fetch("/api/remote/restart/status", {
					credentials: "same-origin",
					cache: "no-store",
					headers: localeFetchHeaders()
				});
				if (!res.ok) return { failed: true };
				const body = parseRestartStatus(await res.json());
				if (body === void 0) return { failed: true };
				return { body };
			} catch {
				return { failed: true };
			}
		}
		function describeUnsupported(reason, locale) {
			if (reason !== void 0) return unsupportedReasonText(reason, locale);
			return t("restart.unsupported", void 0, locale);
		}
		function describeStopUnsupported(reason, locale) {
			if (reason === "missing_app_exit") return t("restart.stopUnsupportedHost", void 0, locale);
			return t("restart.stopUnsupported", void 0, locale);
		}
		function describeMode(status, locale) {
			if (status.mode === "self-respawn") return t("restart.modeSelfRespawn", void 0, locale);
			if (typeof status.exitCode === "number") return t("restart.modeExitWithCode", { code: status.exitCode }, locale);
			return t("restart.modeExit", void 0, locale);
		}
		function readErrorPayload(raw) {
			if (typeof raw !== "object" || raw === null) return {};
			const data = raw;
			return {
				...typeof data.error === "string" ? { error: data.error } : {},
				...isUnsupportedReason(data.reason) ? { reason: data.reason } : {},
				...typeof data.bootId === "string" && data.bootId.length > 0 ? { bootId: data.bootId } : {}
			};
		}
		function StatusIcon({ kind }) {
			if (kind === "success") return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("svg", {
				className: "dsh-wsa-notice-icon",
				width: 14,
				height: 14,
				viewBox: "0 0 16 16",
				fill: "none",
				"aria-hidden": "true",
				children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("circle", {
					cx: "8",
					cy: "8",
					r: "6.2",
					stroke: "currentColor",
					strokeWidth: "1.4"
				}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("path", {
					d: "M5.2 8.1 L7.1 10 L10.9 6.1",
					stroke: "currentColor",
					strokeWidth: "1.5",
					strokeLinecap: "round",
					strokeLinejoin: "round"
				})]
			});
			if (kind === "warning") return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("svg", {
				className: "dsh-wsa-notice-icon",
				width: 14,
				height: 14,
				viewBox: "0 0 16 16",
				fill: "none",
				"aria-hidden": "true",
				children: [
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("path", {
						d: "M8 2.2 L14 13 H2 L8 2.2 Z",
						stroke: "currentColor",
						strokeWidth: "1.35",
						strokeLinejoin: "round"
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("path", {
						d: "M8 6.1 V9.2",
						stroke: "currentColor",
						strokeWidth: "1.5",
						strokeLinecap: "round"
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("circle", {
						cx: "8",
						cy: "11.2",
						r: "0.75",
						fill: "currentColor"
					})
				]
			});
			if (kind === "error") return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("svg", {
				className: "dsh-wsa-notice-icon",
				width: 14,
				height: 14,
				viewBox: "0 0 16 16",
				fill: "none",
				"aria-hidden": "true",
				children: [
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("circle", {
						cx: "8",
						cy: "8",
						r: "6.2",
						stroke: "currentColor",
						strokeWidth: "1.4"
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("path", {
						d: "M8 4.8 V8.7",
						stroke: "currentColor",
						strokeWidth: "1.5",
						strokeLinecap: "round"
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("circle", {
						cx: "8",
						cy: "11.1",
						r: "0.8",
						fill: "currentColor"
					})
				]
			});
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("svg", {
				className: "dsh-wsa-notice-icon",
				width: 14,
				height: 14,
				viewBox: "0 0 16 16",
				fill: "none",
				"aria-hidden": "true",
				children: [
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("circle", {
						cx: "8",
						cy: "8",
						r: "6.2",
						stroke: "currentColor",
						strokeWidth: "1.4"
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("path", {
						d: "M8 7.2 V11.2",
						stroke: "currentColor",
						strokeWidth: "1.5",
						strokeLinecap: "round"
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("circle", {
						cx: "8",
						cy: "4.9",
						r: "0.8",
						fill: "currentColor"
					})
				]
			});
		}
		/**
		* Renders the "服务控制" card with pre-flight status awareness, anchored
		* confirmation popovers for restart and stop, and bounded recovery polling
		* until the server returns after a restart.
		*/
		function RestartCard({ takePrefetch, disabled, onBusyChange, attention = false }) {
			const locale = useUiLocale();
			const t$6 = useT();
			const [prefetch] = (0, react.useState)(takePrefetch);
			const initialBody = prefetch.settled !== void 0 && "body" in prefetch.settled ? prefetch.settled.body : void 0;
			const initialFailed = prefetch.settled !== void 0 && "failed" in prefetch.settled;
			const [status, setStatus] = (0, react.useState)(initialBody);
			const [statusFailed, setStatusFailed] = (0, react.useState)(initialFailed);
			const [statusLoading, setStatusLoading] = (0, react.useState)(prefetch.settled === void 0);
			const [statusNonce, setStatusNonce] = (0, react.useState)(0);
			const [confirmAction, setConfirmAction] = (0, react.useState)(null);
			const [requesting, setRequesting] = (0, react.useState)(false);
			const [polling, setPolling] = (0, react.useState)(false);
			const [stopping, setStopping] = (0, react.useState)(false);
			const [stopped, setStopped] = (0, react.useState)(initialBody?.stopping === true);
			const [notice, setNotice] = (0, react.useState)(void 0);
			const mountedRef = (0, react.useRef)(true);
			const pollingActiveRef = (0, react.useRef)(false);
			const pollTimedOutRef = (0, react.useRef)(false);
			const pollTimerRef = (0, react.useRef)(void 0);
			const reqTimerRef = (0, react.useRef)(void 0);
			const deadlineTimerRef = (0, react.useRef)(void 0);
			const pollAbortRef = (0, react.useRef)(void 0);
			const cleanupPolling = (0, react.useCallback)(() => {
				pollingActiveRef.current = false;
				if (pollTimerRef.current !== void 0) {
					window.clearTimeout(pollTimerRef.current);
					pollTimerRef.current = void 0;
				}
				if (reqTimerRef.current !== void 0) {
					window.clearTimeout(reqTimerRef.current);
					reqTimerRef.current = void 0;
				}
				if (deadlineTimerRef.current !== void 0) {
					window.clearTimeout(deadlineTimerRef.current);
					deadlineTimerRef.current = void 0;
				}
				if (pollAbortRef.current !== void 0) {
					pollAbortRef.current.abort();
					pollAbortRef.current = void 0;
				}
			}, []);
			const enterStopped = (0, react.useCallback)(() => {
				cleanupPolling();
				setConfirmAction(null);
				setRequesting(false);
				setPolling(false);
				setStopping(false);
				setStopped(true);
				setNotice(void 0);
				onBusyChange(true);
			}, [cleanupPolling, onBusyChange]);
			const startPolling = (0, react.useCallback)((initialBootId) => {
				if (pollingActiveRef.current || !mountedRef.current) return;
				pollingActiveRef.current = true;
				pollTimedOutRef.current = false;
				setConfirmAction(null);
				setRequesting(false);
				setStopping(false);
				setPolling(true);
				setNotice(void 0);
				onBusyChange(true);
				const deadline = Date.now() + POLL_TIMEOUT_MS$1;
				let sawOffline = false;
				const failTimeout = () => {
					if (!pollingActiveRef.current || !mountedRef.current) return;
					pollTimedOutRef.current = true;
					cleanupPolling();
					setPolling(false);
					onBusyChange(false);
					setNotice({
						kind: "error",
						text: t("restart.timeout", void 0, getUiLocale())
					});
				};
				const scheduleNext = (delayMs) => {
					if (!pollingActiveRef.current || !mountedRef.current) return;
					const remaining = deadline - Date.now();
					if (remaining <= 0) {
						failTimeout();
						return;
					}
					pollTimerRef.current = window.setTimeout(() => {
						pollTimerRef.current = void 0;
						runPoll();
					}, Math.min(delayMs, remaining));
				};
				const runPoll = async () => {
					if (!pollingActiveRef.current || !mountedRef.current) return;
					if (Date.now() >= deadline) {
						failTimeout();
						return;
					}
					const controller = new AbortController();
					pollAbortRef.current = controller;
					reqTimerRef.current = window.setTimeout(() => {
						controller.abort();
					}, POLL_REQUEST_TIMEOUT_MS$1);
					try {
						const res = await fetch("/api/remote/restart/status", {
							credentials: "same-origin",
							cache: "no-store",
							headers: localeFetchHeaders(),
							signal: controller.signal
						});
						if (!pollingActiveRef.current || !mountedRef.current) return;
						if (res.status === 401) {
							const contentType = res.headers.get("content-type");
							let body;
							if (isJsonMediaType(contentType)) try {
								body = await res.json();
							} catch {
								body = void 0;
							}
							if (!pollingActiveRef.current || !mountedRef.current) return;
							if (isConfirmedWebAuthUnauthorized(res.status, contentType, body)) {
								cleanupPolling();
								window.location.reload();
								return;
							}
							sawOffline = true;
						} else if (res.status === 502 || res.status === 503 || res.status === 504) sawOffline = true;
						else if (res.status === 200) {
							let parsed;
							try {
								parsed = parseRestartStatus(await res.json());
							} catch {
								parsed = void 0;
							}
							if (!pollingActiveRef.current || !mountedRef.current) return;
							if (shouldReloadAfterPoll(parsed, initialBootId, sawOffline)) {
								cleanupPolling();
								window.location.reload();
								return;
							}
						}
					} catch {
						if (!pollingActiveRef.current || !mountedRef.current) return;
						sawOffline = true;
					} finally {
						if (reqTimerRef.current !== void 0) {
							window.clearTimeout(reqTimerRef.current);
							reqTimerRef.current = void 0;
						}
						if (pollAbortRef.current === controller) pollAbortRef.current = void 0;
					}
					if (!pollingActiveRef.current || !mountedRef.current) return;
					scheduleNext(POLL_INTERVAL_MS$1);
				};
				deadlineTimerRef.current = window.setTimeout(failTimeout, POLL_TIMEOUT_MS$1);
				scheduleNext(INITIAL_POLL_DELAY_MS$1);
			}, [cleanupPolling, onBusyChange]);
			(0, react.useEffect)(() => {
				mountedRef.current = true;
				return () => {
					mountedRef.current = false;
					cleanupPolling();
					onBusyChange(false);
				};
			}, [cleanupPolling, onBusyChange]);
			(0, react.useEffect)(() => {
				if (initialBody?.stopping === true) {
					enterStopped();
					return;
				}
				if (initialBody?.restarting === true && !pollTimedOutRef.current) startPolling(initialBody.bootId);
			}, [
				enterStopped,
				initialBody,
				startPolling
			]);
			(0, react.useEffect)(() => {
				if (statusNonce === 0 && prefetch.settled !== void 0) return;
				let cancelled = false;
				setStatusLoading(true);
				(statusNonce === 0 && prefetch.pending !== void 0 ? prefetch.pending : readRestartStatus()).then((result) => {
					if (cancelled || !mountedRef.current) return;
					setStatusLoading(false);
					if ("failed" in result) {
						setStatusFailed(true);
						return;
					}
					setStatus(result.body);
					setStatusFailed(false);
					if (result.body.stopping === true) enterStopped();
					else if (result.body.restarting) startPolling(result.body.bootId);
				});
				return () => {
					cancelled = true;
				};
			}, [
				enterStopped,
				statusNonce,
				prefetch,
				startPolling
			]);
			const retryStatus = (0, react.useCallback)(() => {
				pollTimedOutRef.current = false;
				setNotice(void 0);
				setStatusFailed(false);
				setStatusNonce((value) => value + 1);
			}, []);
			const triggerRestart = (0, react.useCallback)(async () => {
				if (requesting || stopping || stopped || pollingActiveRef.current) return;
				setConfirmAction(null);
				setNotice(void 0);
				setRequesting(true);
				onBusyChange(true);
				try {
					const res = await fetch("/api/remote/restart", {
						method: "POST",
						credentials: "same-origin",
						headers: localeFetchHeaders({ "content-type": "application/json" }),
						body: "{}"
					});
					if (!mountedRef.current) return;
					let payload = {};
					try {
						payload = readErrorPayload(await res.json());
					} catch {
						payload = {};
					}
					if (!mountedRef.current) return;
					if (res.status === 202) {
						startPolling(payload.bootId ?? status?.bootId);
						return;
					}
					if (res.status === 409) {
						if (payload.error === "already_stopping") {
							enterStopped();
							return;
						}
						const bootId = payload.bootId ?? status?.bootId;
						if (bootId !== void 0) {
							startPolling(bootId);
							return;
						}
						setRequesting(false);
						onBusyChange(false);
						setNotice({
							kind: "error",
							text: t("restart.errAlready", void 0, getUiLocale())
						});
						setStatusNonce((value) => value + 1);
						return;
					}
					setRequesting(false);
					onBusyChange(false);
					if (res.status === 401) {
						setNotice({
							kind: "error",
							text: t("restart.errAuth", void 0, getUiLocale())
						});
						return;
					}
					if (res.status === 403) {
						setNotice({
							kind: "error",
							text: t("restart.errOrigin", void 0, getUiLocale())
						});
						return;
					}
					if (res.status === 415) {
						setNotice({
							kind: "error",
							text: t("restart.errFormat", void 0, getUiLocale())
						});
						return;
					}
					if (res.status === 503) {
						setNotice({
							kind: "error",
							text: describeUnsupported(payload.reason, getUiLocale())
						});
						setStatusNonce((value) => value + 1);
						return;
					}
					if (res.status === 500 && payload.error === "restart_spawn_failed") {
						setNotice({
							kind: "error",
							text: t("restart.errSpawn", void 0, getUiLocale())
						});
						return;
					}
					setNotice({
						kind: "error",
						text: t("restart.errRestartFailed", void 0, getUiLocale())
					});
				} catch {
					if (!mountedRef.current) return;
					setRequesting(false);
					onBusyChange(false);
					setNotice({
						kind: "error",
						text: t("restart.errRestartNetwork", void 0, getUiLocale())
					});
				}
			}, [
				enterStopped,
				onBusyChange,
				requesting,
				startPolling,
				status?.bootId,
				stopped,
				stopping
			]);
			const triggerStop = (0, react.useCallback)(async () => {
				if (requesting || stopping || stopped || pollingActiveRef.current) return;
				setConfirmAction(null);
				setNotice(void 0);
				setStopping(true);
				onBusyChange(true);
				try {
					const res = await fetch("/api/remote/stop", {
						method: "POST",
						credentials: "same-origin",
						headers: localeFetchHeaders({ "content-type": "application/json" }),
						body: "{}"
					});
					if (!mountedRef.current) return;
					let payload = {};
					try {
						payload = readErrorPayload(await res.json());
					} catch {
						payload = {};
					}
					if (!mountedRef.current) return;
					if (res.status === 202 || res.status === 409 && payload.error === "already_stopping") {
						enterStopped();
						return;
					}
					if (res.status === 409 && payload.error === "already_restarting") {
						const bootId = payload.bootId ?? status?.bootId;
						if (bootId !== void 0) {
							startPolling(bootId);
							return;
						}
						setStopping(false);
						onBusyChange(false);
						setNotice({
							kind: "error",
							text: t("restart.errAlready", void 0, locale)
						});
						setStatusNonce((value) => value + 1);
						return;
					}
					setStopping(false);
					onBusyChange(false);
					if (res.status === 401) {
						setNotice({
							kind: "error",
							text: t("restart.errAuth", void 0, locale)
						});
						return;
					}
					if (res.status === 403) {
						setNotice({
							kind: "error",
							text: t("restart.errOrigin", void 0, locale)
						});
						return;
					}
					if (res.status === 415) {
						setNotice({
							kind: "error",
							text: t("restart.errFormat", void 0, locale)
						});
						return;
					}
					if (res.status === 503) {
						setNotice({
							kind: "error",
							text: describeStopUnsupported(payload.reason, getUiLocale())
						});
						setStatusNonce((value) => value + 1);
						return;
					}
					setNotice({
						kind: "error",
						text: t("restart.errStopFailed", void 0, getUiLocale())
					});
				} catch {
					if (!mountedRef.current) return;
					setStopping(false);
					onBusyChange(false);
					setNotice({
						kind: "error",
						text: t("restart.errStopNetwork", void 0, getUiLocale())
					});
				}
			}, [
				enterStopped,
				onBusyChange,
				requesting,
				startPolling,
				status?.bootId,
				stopped,
				stopping
			]);
			const locked = disabled || requesting || polling || stopping || stopped;
			const canRestart = status !== void 0 && status.supported && !statusFailed;
			const canStop = status !== void 0 && !statusFailed && (status.canStop ?? status.reason !== "missing_app_exit");
			const restartButtonDisabled = locked || statusLoading || !canRestart;
			const stopButtonDisabled = locked || status === void 0 || statusLoading || statusFailed || !canStop;
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("section", {
				className: "dsh-wsa-group",
				children: [
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
						className: "dsh-wsa-group-head",
						children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)("h2", {
							className: "dsh-wsa-group-title",
							children: t$6("restart.title")
						})
					}),
					attention && /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
						className: "dsh-wsa-notice dsh-wsa-notice--warning",
						role: "status",
						children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)(StatusIcon, { kind: "warning" }), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { children: t$6("restart.bannerUpdated") })]
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
						className: `dsh-wsa-list${attention ? " dsh-wsa-list--attention" : ""}`,
						children: statusFailed ? /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
							className: "dsh-wsa-row",
							children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
								className: "dsh-wsa-row-body",
								children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
									className: "dsh-wsa-row-label",
									children: t$6("restart.statusLabel")
								}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
									className: "dsh-wsa-row-desc",
									children: t$6("restart.statusLoadFailed")
								})]
							}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
								className: "dsh-wsa-row-control",
								children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
									type: "button",
									onClick: retryStatus,
									disabled: locked || statusLoading,
									className: "dsh-wsa-btn dsh-wsa-btn--outline dsh-wsa-btn--sm",
									children: t$6("common.retry")
								})
							})]
						}) : status === void 0 ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
							className: "dsh-wsa-row",
							children: /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
								className: "dsh-wsa-row-body",
								children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
									className: "dsh-wsa-row-label",
									children: t$6("restart.statusLabel")
								}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
									className: "dsh-wsa-row-desc",
									children: t$6("restart.statusLoading")
								})]
							})
						}) : /* @__PURE__ */ (0, react_jsx_runtime.jsxs)(react_jsx_runtime.Fragment, { children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
							className: "dsh-wsa-row",
							children: /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
								className: "dsh-wsa-row-body",
								children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
									className: "dsh-wsa-row-label",
									children: t$6("restart.modeLabel")
								}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
									className: "dsh-wsa-row-desc",
									children: status.supported ? describeMode(status, locale) : describeUnsupported(status.reason, locale)
								})]
							})
						}), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
							className: "dsh-wsa-row",
							children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
								className: "dsh-wsa-row-body",
								children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
									className: "dsh-wsa-row-label",
									children: t$6("restart.actionsLabel")
								}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
									className: "dsh-wsa-row-desc",
									children: t$6("restart.actionsDesc")
								})]
							}), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
								className: "dsh-wsa-row-control dsh-wsa-btn-group",
								children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
									className: "dsh-wsa-popover-anchor",
									children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
										type: "button",
										onClick: () => setConfirmAction("restart"),
										disabled: restartButtonDisabled,
										className: `dsh-wsa-btn dsh-wsa-btn--warn-outline dsh-wsa-btn--sm${attention ? " is-attention" : ""}`,
										children: t$6("restart.restartBtn")
									}), confirmAction === "restart" && !restartButtonDisabled && /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
										role: "alertdialog",
										"aria-label": t$6("restart.restartConfirmAria"),
										className: "dsh-wsa-popover dsh-wsa-popover--right",
										children: [
											/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
												"aria-hidden": "true",
												className: "dsh-wsa-popover-arrow"
											}),
											/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
												className: "dsh-wsa-popover-text",
												children: t$6("restart.restartConfirmDesc")
											}),
											/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
												className: "dsh-wsa-popover-actions",
												children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
													type: "button",
													onClick: () => setConfirmAction(null),
													disabled: locked,
													className: "dsh-wsa-btn dsh-wsa-btn--outline dsh-wsa-btn--sm",
													children: t$6("common.cancel")
												}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
													type: "button",
													onClick: () => void triggerRestart(),
													disabled: locked,
													className: "dsh-wsa-btn dsh-wsa-btn--warn dsh-wsa-btn--sm",
													children: t$6("restart.restartConfirmBtn")
												})]
											})
										]
									})]
								}), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
									className: "dsh-wsa-popover-anchor",
									children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
										type: "button",
										onClick: () => setConfirmAction("stop"),
										disabled: stopButtonDisabled,
										className: "dsh-wsa-btn dsh-wsa-btn--danger-outline dsh-wsa-btn--sm",
										children: t$6("restart.stopBtn")
									}), confirmAction === "stop" && !stopButtonDisabled && /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
										role: "alertdialog",
										"aria-label": t$6("restart.stopConfirmAria"),
										className: "dsh-wsa-popover dsh-wsa-popover--right",
										children: [
											/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
												"aria-hidden": "true",
												className: "dsh-wsa-popover-arrow"
											}),
											/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
												className: "dsh-wsa-popover-text",
												children: t$6("restart.stopConfirmDesc")
											}),
											/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
												className: "dsh-wsa-popover-actions",
												children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
													type: "button",
													onClick: () => setConfirmAction(null),
													disabled: locked,
													className: "dsh-wsa-btn dsh-wsa-btn--outline dsh-wsa-btn--sm",
													children: t$6("common.cancel")
												}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
													type: "button",
													onClick: () => void triggerStop(),
													disabled: locked,
													className: "dsh-wsa-btn dsh-wsa-btn--danger dsh-wsa-btn--sm",
													children: t$6("restart.stopConfirmBtn")
												})]
											})
										]
									})]
								})]
							})]
						})] })
					}),
					(requesting || polling || stopping || stopped) && /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
						className: `dsh-wsa-notice ${stopped ? "dsh-wsa-notice--warning" : "dsh-wsa-notice--info"}`,
						role: "status",
						children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)(StatusIcon, { kind: stopped ? "warning" : "info" }), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { children: stopped ? t("restart.stopped", void 0, locale) : stopping ? t("restart.stopping", void 0, locale) : polling ? t("restart.waiting", void 0, locale) : t("restart.requesting", void 0, locale) })]
					}),
					notice !== void 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
						className: `dsh-wsa-notice ${notice.kind === "ok" ? "dsh-wsa-notice--success" : "dsh-wsa-notice--error"}`,
						role: notice.kind === "ok" ? "status" : "alert",
						children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)(StatusIcon, { kind: notice.kind === "ok" ? "success" : "error" }), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { children: notice.text })]
					})
				]
			});
		}
		// src/client/update-store.ts
		const UPDATE_CHECK_PATH = "/api/plugin-update/check";
		const UPDATE_NOTES_PATH = "/api/plugin-update/notes";
		const UPDATE_APPLY_PATH = "/api/plugin-update/apply";
		const UPDATE_TTL_MS = 6e5;
		const NOTES_TTL_MS = 6e5;
		const NOTES_FAILURE_TTL_MS = 6e4;
		/**
		* Pick one half of bilingual release notes (Chinese first, a line holding
		* only `---`, English second). Anything else is returned whole rather than
		* guessing which part a reader wants.
		*/
		function pickReleaseLanguage(body, language = "zh") {
			const halves = [];
			let current = [];
			for (const line of body.split(/\r?\n/)) {
				if (line.trim() === "---") {
					halves.push(current.join("\n"));
					current = [];
					continue;
				}
				current.push(line);
			}
			halves.push(current.join("\n"));
			if (halves.length !== 2) return body.trim();
			return (language === "zh" ? halves[0] : halves[1]).trim();
		}
		/** Only http(s) links may be rendered from remote release text. */
		function isSafeHttpUrl(raw) {
			try {
				const url = new URL(raw);
				return url.protocol === "https:" || url.protocol === "http:";
			} catch {
				return false;
			}
		}
		function asRecord$2(value) {
			return typeof value === "object" && value !== null ? value : {};
		}
		function sanitizeState(value, fallbackCurrent) {
			const row = asRecord$2(value);
			const status = row.status;
			if (typeof status !== "string" || !(/* @__PURE__ */ new Set([
				"unsupported",
				"not-installed",
				"source-install",
				"managed",
				"current",
				"available",
				"applying",
				"busy",
				"applied",
				"restart-required",
				"failed"
			])).has(status)) return void 0;
			return {
				status,
				current: typeof row.current === "string" ? row.current : fallbackCurrent,
				...typeof row.installed === "string" ? { installed: row.installed } : {},
				...typeof row.latest === "string" ? { latest: row.latest } : {},
				...typeof row.publishedAt === "string" ? { publishedAt: row.publishedAt } : {},
				...typeof row.message === "string" ? { message: row.message } : {}
			};
		}
		function sanitizeNotes(value, version, fallbackUrl) {
			const row = asRecord$2(value);
			return {
				version,
				url: typeof row.url === "string" && isSafeHttpUrl(row.url) ? row.url : fallbackUrl,
				source: row.source === "github" ? "github" : "none",
				...typeof row.body === "string" ? { body: row.body } : {},
				...row.truncated === true ? { truncated: true } : {},
				...typeof row.message === "string" ? { message: row.message } : {}
			};
		}
		function releaseUrl(version) {
			return `https://github.com/GDWhisper/dsh-web-startup-auth/releases/tag/v${version}`;
		}
		var PluginUpdateClient = class {
			fetchImpl;
			now;
			state;
			fetchedAt = 0;
			inflight;
			lastCheckError;
			applying = false;
			generation = 0;
			notes = /* @__PURE__ */ new Map();
			notesInflight = /* @__PURE__ */ new Map();
			constructor(options = {}) {
				this.fetchImpl = options.fetchImpl ?? ((input, init) => globalThis.fetch(input, init));
				this.now = options.now ?? Date.now;
			}
			/** Last known state (for the card's initial render / tests). */
			currentState() {
				return this.state;
			}
			/** Last failure reason from `check()`, cleared on success or next attempt. */
			lastError() {
				return this.lastCheckError;
			}
			/** Read the update state, throttled to ten minutes unless `force`. */
			async check(force = false) {
				if (this.inflight !== void 0) return this.inflight;
				if (!force && this.state !== void 0 && this.now() - this.fetchedAt < UPDATE_TTL_MS) return this.state;
				this.lastCheckError = void 0;
				const generation = this.generation;
				const read = (async () => {
					try {
						const response = await this.fetchImpl(UPDATE_CHECK_PATH, {
							credentials: "same-origin",
							cache: "no-store",
							headers: localeFetchHeaders()
						});
						if (!response.ok) {
							let detail = "";
							if (typeof response.json === "function") try {
								const body = await response.json();
								if (typeof body?.error === "string" && body.error.trim().length > 0) detail = `：${body.error.trim()}`;
							} catch {}
							this.lastCheckError = typeof response.status === "number" ? t("update.httpError", {
								status: response.status,
								detail
							}) : t("update.requestFailed");
							return;
						}
						const state = sanitizeState(await response.json(), this.state?.current ?? "");
						if (generation !== this.generation) return void 0;
						if (state === void 0) {
							this.lastCheckError = t("update.invalidResponse");
							return;
						}
						this.state = state;
						this.fetchedAt = this.now();
						this.lastCheckError = void 0;
						return state;
					} catch (err) {
						this.lastCheckError = err instanceof Error && err.message.trim().length > 0 ? err.message.trim() : t("update.networkError");
						return;
					}
				})();
				this.inflight = read;
				try {
					return await read;
				} finally {
					this.inflight = void 0;
				}
			}
			/**
			* Install one exact stable version. A transport interruption does NOT prove
			* the install did not happen (`pnpm add` may have finished before the answer
			* reached the browser), so it lands on `restart-required` with `installed`
			* dropped rather than restoring `available` and pretending nothing changed.
			*/
			async apply(version) {
				if (this.applying) return void 0;
				this.applying = true;
				this.generation += 1;
				const previous = this.state;
				if (previous !== void 0) this.state = {
					...previous,
					status: "applying"
				};
				try {
					const response = await this.fetchImpl(UPDATE_APPLY_PATH, {
						method: "POST",
						credentials: "same-origin",
						cache: "no-store",
						headers: localeFetchHeaders({ "content-type": "application/json" }),
						body: JSON.stringify({ version })
					});
					const body = asRecord$2(await response.json().catch(() => ({})));
					if (!response.ok) {
						const message = typeof body.error === "string" ? body.error : `update server answered ${String(response.status)}`;
						const status = response.status === 409 ? "applying" : response.status === 503 ? "unsupported" : "failed";
						const rejected = {
							status,
							current: previous?.current ?? "",
							...status === "failed" && previous !== void 0 ? { installed: previous.installed } : {},
							message
						};
						this.state = rejected;
						this.fetchedAt = 0;
						return rejected;
					}
					const state = sanitizeState(body, previous?.current ?? "");
					if (state !== void 0) {
						this.state = state;
						this.fetchedAt = this.now();
						return state;
					}
					throw new Error("update server returned an invalid state");
				} catch (error) {
					const message = error instanceof Error ? error.message : String(error);
					const interrupted = previous !== void 0 ? {
						...previous,
						status: "restart-required",
						installed: void 0,
						message
					} : {
						status: "restart-required",
						current: "",
						message
					};
					this.state = interrupted;
					this.fetchedAt = 0;
					return interrupted;
				} finally {
					this.generation += 1;
					this.applying = false;
				}
			}
			/** Read one version's release notes, cached per version; `force` bypasses both caches. */
			async releaseNotes(version, force = false) {
				if (!force) {
					const cached = this.notes.get(version);
					if (cached !== void 0) {
						const ttl = cached.notes.source === "none" ? NOTES_FAILURE_TTL_MS : NOTES_TTL_MS;
						if (this.now() - cached.at < ttl) return cached.notes;
					}
				}
				const inflight = this.notesInflight.get(version);
				if (inflight !== void 0) return inflight;
				const read = (async () => {
					const page = releaseUrl(version);
					let notes;
					try {
						const response = await this.fetchImpl(`${UPDATE_NOTES_PATH}?version=${encodeURIComponent(version)}${force ? "&refresh=1" : ""}`, {
							credentials: "same-origin",
							cache: "no-store",
							headers: localeFetchHeaders()
						});
						notes = response.ok ? sanitizeNotes(await response.json(), version, page) : {
							version,
							url: page,
							source: "none"
						};
					} catch {
						notes = {
							version,
							url: page,
							source: "none"
						};
					}
					this.notes.set(version, {
						at: this.now(),
						notes
					});
					return notes;
				})();
				this.notesInflight.set(version, read);
				try {
					return await read;
				} finally {
					this.notesInflight.delete(version);
				}
			}
		};
		// src/client/update-card.tsx
		const client$1 = new PluginUpdateClient();
		/** Which version's release notes the card should show, per state. */
		function releaseNoteVersion(update) {
			switch (update.status) {
				case "available":
				case "applying": return update.latest ?? update.installed;
				case "applied":
				case "restart-required": return update.installed ?? update.latest;
				case "current": return update.latest ?? update.current;
				case "failed":
				case "busy": return update.latest;
				default: return;
			}
		}
		/** One inline run: everything the tiny pass understands, else plain text. */
		function inlineNodes(text, keyPrefix) {
			const pattern = /\[([^\]]*)\]\(([^)\s]+)\)|\*\*([^*]+)\*\*|`([^`]+)`/g;
			const nodes = [];
			let last = 0;
			let index = 0;
			let match;
			while ((match = pattern.exec(text)) !== null) {
				if (match.index > last) nodes.push(text.slice(last, match.index));
				const [, linkText, href, strong, code] = match;
				const key = `${keyPrefix}-${String(index)}`;
				if (linkText !== void 0 && href !== void 0) nodes.push(isSafeHttpUrl(href) ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("a", {
					href,
					target: "_blank",
					rel: "noreferrer noopener",
					children: linkText
				}, key) : match[0]);
				else if (strong !== void 0) nodes.push(/* @__PURE__ */ (0, react_jsx_runtime.jsx)("strong", { children: strong }, key));
				else if (code !== void 0) nodes.push(/* @__PURE__ */ (0, react_jsx_runtime.jsx)("code", { children: code }, key));
				last = match.index + match[0].length;
				index += 1;
			}
			if (last < text.length) nodes.push(text.slice(last));
			return nodes;
		}
		/** Heading at h4–h6: a release body must not outrank the page it sits in. */
		function headingNode(hashes, text, key) {
			const level = Math.min(6, Math.max(4, hashes + 2));
			const content = inlineNodes(text, key);
			if (level === 4) return /* @__PURE__ */ (0, react_jsx_runtime.jsx)("h4", {
				style: {
					margin: "10px 0 4px",
					fontSize: 14
				},
				children: content
			}, key);
			if (level === 5) return /* @__PURE__ */ (0, react_jsx_runtime.jsx)("h5", {
				style: {
					margin: "8px 0 4px",
					fontSize: 13
				},
				children: content
			}, key);
			return /* @__PURE__ */ (0, react_jsx_runtime.jsx)("h6", {
				style: {
					margin: "8px 0 4px",
					fontSize: 13
				},
				children: content
			}, key);
		}
		/** The tiny markdown pass: headings, `- ` lists, blank-line paragraphs. */
		function markdownNodes(body) {
			const blocks = [];
			let paragraph = [];
			let list = [];
			let seq = 0;
			const flushParagraph = () => {
				if (paragraph.length === 0) return;
				const key = `p${String(seq++)}`;
				blocks.push(/* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
					style: { margin: "6px 0" },
					children: inlineNodes(paragraph.join(" "), key)
				}, key));
				paragraph = [];
			};
			const flushList = () => {
				if (list.length === 0) return;
				const key = `ul${String(seq++)}`;
				blocks.push(/* @__PURE__ */ (0, react_jsx_runtime.jsx)("ul", {
					style: {
						margin: "6px 0",
						paddingLeft: 20
					},
					children: list.map((item, i) => /* @__PURE__ */ (0, react_jsx_runtime.jsx)("li", {
						style: { margin: "2px 0" },
						children: inlineNodes(item, `${key}-${String(i)}`)
					}, `${key}-${String(i)}`))
				}, key));
				list = [];
			};
			for (const line of body.split(/\r?\n/)) {
				const heading = /^(#{1,6})\s+(.*)$/.exec(line);
				if (heading !== null) {
					flushParagraph();
					flushList();
					blocks.push(headingNode(heading[1].length, heading[2], `h${String(seq++)}`));
					continue;
				}
				const bullet = /^\s*[-*]\s+(.*)$/.exec(line);
				if (bullet !== null) {
					flushParagraph();
					list.push(bullet[1]);
					continue;
				}
				if (line.trim() === "") {
					flushParagraph();
					flushList();
					continue;
				}
				flushList();
				paragraph.push(line.trim());
			}
			flushParagraph();
			flushList();
			return blocks;
		}
		function describeState$1(state, locale) {
			switch (state.status) {
				case "current": return {
					text: t("update.upToDate", { version: state.latest ?? state.current }, locale),
					tone: "success"
				};
				case "available": return {
					text: t("update.available", {
						latest: state.latest ?? "",
						current: state.current
					}, locale),
					tone: "primary"
				};
				case "applying": return {
					text: t("update.applying", void 0, locale),
					tone: "primary"
				};
				case "applied":
				case "restart-required": return {
					text: t("update.restartRequired", { version: state.installed ?? state.latest ?? "" }, locale),
					tone: "success"
				};
				case "source-install": return {
					text: t("update.sourceInstall", void 0, locale),
					tone: "primary"
				};
				case "not-installed": return {
					text: t("update.notInstalled", void 0, locale),
					tone: "primary"
				};
				case "managed": return {
					text: t("update.managed", void 0, locale),
					tone: "primary"
				};
				case "unsupported": return {
					text: t("update.unsupported", void 0, locale),
					tone: "primary"
				};
				case "busy": return {
					text: t("update.busy", void 0, locale),
					tone: "error"
				};
				case "failed": return {
					text: state.message !== void 0 ? t("update.errorWithMessage", { message: state.message }, locale) : t("update.error", void 0, locale),
					tone: "error"
				};
			}
		}
		function UpdateCard({ takePrefetch, disabled, onBusyChange, onRestartAttention, onUpdateAvailable }) {
			const locale = useUiLocale();
			const t$5 = useT();
			const [prefetch] = (0, react.useState)(takePrefetch);
			const [state, setState] = (0, react.useState)(() => {
				const settled = prefetch.settled;
				return settled !== void 0 && "body" in settled && settled.body !== void 0 ? settled.body : void 0;
			});
			const [loadFailed, setLoadFailed] = (0, react.useState)(() => {
				const settled = prefetch.settled;
				return settled !== void 0 && !("body" in settled && settled.body !== void 0);
			});
			const [loadError, setLoadError] = (0, react.useState)(() => {
				const settled = prefetch.settled;
				return settled !== void 0 && !("body" in settled && settled.body !== void 0) ? client$1.lastError() : void 0;
			});
			const [checking, setChecking] = (0, react.useState)(false);
			const [confirmApply, setConfirmApply] = (0, react.useState)(false);
			const [notesOpen, setNotesOpen] = (0, react.useState)(false);
			const [notes, setNotes] = (0, react.useState)(void 0);
			const [notesLoading, setNotesLoading] = (0, react.useState)(false);
			const [notice, setNotice] = (0, react.useState)(void 0);
			(0, react.useEffect)(() => {
				if (prefetch.settled !== void 0) return;
				let cancelled = false;
				if (prefetch.pending !== void 0) prefetch.pending.then((result) => {
					if (cancelled) return;
					if ("body" in result && result.body !== void 0) {
						setState(result.body);
						setLoadFailed(false);
						setLoadError(void 0);
					} else {
						setLoadFailed(true);
						setLoadError(client$1.lastError());
					}
				});
				else client$1.check().then((result) => {
					if (cancelled) return;
					if (result !== void 0) {
						setState(result);
						setLoadFailed(false);
						setLoadError(void 0);
					} else {
						setLoadFailed(true);
						setLoadError(client$1.lastError());
					}
				});
				return () => {
					cancelled = true;
				};
			}, [prefetch.pending, prefetch.settled]);
			(0, react.useEffect)(() => {
				onRestartAttention(state?.status === "applied" || state?.status === "restart-required");
			}, [onRestartAttention, state?.status]);
			(0, react.useEffect)(() => {
				onUpdateAvailable?.(state?.status === "available");
				return () => {
					onUpdateAvailable?.(false);
				};
			}, [onUpdateAvailable, state?.status]);
			const refresh = (0, react.useCallback)(async () => {
				setChecking(true);
				setNotice(void 0);
				setConfirmApply(false);
				try {
					const result = await client$1.check(true);
					if (result !== void 0) {
						setState(result);
						setLoadFailed(false);
						setLoadError(void 0);
					} else if (state === void 0) {
						setLoadFailed(true);
						setLoadError(client$1.lastError());
					} else {
						const reason = client$1.lastError();
						const active = getUiLocale();
						setNotice(reason ? t("update.loadFailedWithReason", { reason }, active) : t("update.loadFailed", void 0, active));
					}
				} finally {
					setChecking(false);
				}
			}, [state]);
			const apply = (0, react.useCallback)(async (version) => {
				setConfirmApply(false);
				setNotice(void 0);
				onBusyChange(true);
				try {
					const result = await client$1.apply(version);
					if (result !== void 0) setState(result);
				} finally {
					onBusyChange(false);
				}
			}, [onBusyChange]);
			const toggleNotes = (0, react.useCallback)(async (version) => {
				if (notesOpen) {
					setNotesOpen(false);
					return;
				}
				setNotesOpen(true);
				if (notes !== void 0 && notes.version === version) return;
				setNotesLoading(true);
				try {
					setNotes(await client$1.releaseNotes(version));
				} finally {
					setNotesLoading(false);
				}
			}, [notes, notesOpen]);
			const locked = disabled || checking || state?.status === "applying";
			const description = state === void 0 ? void 0 : describeState$1(state, locale);
			const upgradeable = state?.status === "available" && typeof state.latest === "string";
			const noteVersion = state === void 0 ? void 0 : releaseNoteVersion(state);
			const toneClass = description === void 0 ? loadFailed ? "dsh-wsa-status-text--error" : "dsh-wsa-status-text--muted" : description.tone === "error" ? "dsh-wsa-status-text--error" : description.tone === "success" ? "dsh-wsa-status-text--success" : "";
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("section", {
				className: "dsh-wsa-group",
				children: [
					/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
						className: "dsh-wsa-group-head",
						children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("h2", {
							className: "dsh-wsa-group-title",
							children: t$5("update.title")
						}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
							type: "button",
							onClick: () => void refresh(),
							disabled: locked,
							className: "dsh-wsa-btn dsh-wsa-btn--outline dsh-wsa-btn--sm",
							children: checking ? t$5("update.checking") : t$5("update.check")
						})]
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
						className: "dsh-wsa-list",
						children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
							className: "dsh-wsa-row-stack",
							children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
								className: "dsh-wsa-row-main",
								children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
									className: "dsh-wsa-row-body",
									children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
										className: "dsh-wsa-row-label",
										children: t$5("update.currentStatus")
									}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
										className: `dsh-wsa-row-desc dsh-wsa-status-text ${checking ? "dsh-wsa-status-text--muted" : toneClass}`,
										children: checking ? t$5("update.checking") : description === void 0 ? loadFailed ? loadError ? t$5("update.loadFailedRetryReason", { reason: loadError }) : t$5("update.loadFailed") : t$5("update.reading") : description.text
									})]
								}), upgradeable && !confirmApply && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
									className: "dsh-wsa-row-control",
									children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
										type: "button",
										onClick: () => setConfirmApply(true),
										disabled: locked,
										className: "dsh-wsa-btn dsh-wsa-btn--primary dsh-wsa-btn--sm",
										children: t$5("update.upgradeTo", { version: state.latest ?? "" })
									})
								})]
							}), upgradeable && confirmApply && /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
								className: "dsh-wsa-confirm-bar",
								children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
									className: "dsh-wsa-confirm-text",
									children: t$5("update.confirmText")
								}), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
									className: "dsh-wsa-btn-group",
									children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
										type: "button",
										onClick: () => setConfirmApply(false),
										className: "dsh-wsa-btn dsh-wsa-btn--outline dsh-wsa-btn--sm",
										children: t$5("common.cancel")
									}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
										type: "button",
										onClick: () => void apply(state.latest),
										disabled: locked,
										className: "dsh-wsa-btn dsh-wsa-btn--danger dsh-wsa-btn--sm",
										children: t$5("update.confirmBtn")
									})]
								})]
							})]
						}), noteVersion !== void 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
							className: "dsh-wsa-row-stack",
							children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
								className: "dsh-wsa-row-main",
								children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
									className: "dsh-wsa-row-body",
									children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
										className: "dsh-wsa-row-label",
										children: t$5("update.notesTitle")
									}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
										className: "dsh-wsa-row-desc",
										children: t$5("update.notesDesc", { version: noteVersion })
									})]
								}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
									className: "dsh-wsa-row-control",
									children: /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("button", {
										type: "button",
										onClick: () => void toggleNotes(noteVersion),
										disabled: checking,
										"aria-expanded": notesOpen,
										className: "dsh-wsa-btn dsh-wsa-btn--subtle dsh-wsa-btn--sm",
										children: [notesOpen ? t$5("update.notesHide") : t$5("update.notesShow"), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("svg", {
											width: 13,
											height: 13,
											viewBox: "0 0 14 14",
											"aria-hidden": "true",
											className: `dsh-wsa-chevron${notesOpen ? " is-open" : ""}`,
											children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)("path", {
												d: "M3 5 L7 9 L11 5",
												fill: "none",
												stroke: "currentColor",
												strokeWidth: 1.8,
												strokeLinecap: "round",
												strokeLinejoin: "round"
											})
										})]
									})
								})]
							}), notesOpen && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
								className: "dsh-wsa-notes-box",
								children: notesLoading ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { children: t$5("update.notesLoading") }) : notes !== void 0 && notes.version === noteVersion && notes.body !== void 0 ? /* @__PURE__ */ (0, react_jsx_runtime.jsxs)(react_jsx_runtime.Fragment, { children: [markdownNodes(pickReleaseLanguage(notes.body, locale)), notes.truncated === true && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
									style: {
										margin: "6px 0 0",
										fontSize: 12
									},
									children: t$5("update.notesTruncated")
								})] }) : /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", { children: [
									t$5("update.notesEmpty"),
									/* @__PURE__ */ (0, react_jsx_runtime.jsx)("a", {
										href: (notes?.url !== void 0 && isSafeHttpUrl(notes.url) ? notes.url : void 0) ?? `https://github.com/GDWhisper/dsh-web-startup-auth/releases/tag/v${noteVersion}`,
										target: "_blank",
										rel: "noreferrer noopener",
										className: "dsh-wsa-link",
										children: t$5("update.notesOpenGithub")
									}),
									locale === "en" ? "." : "。"
								] })
							})]
						})]
					}),
					notice !== void 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
						className: "dsh-wsa-notice dsh-wsa-notice--error",
						role: "alert",
						children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("svg", {
							className: "dsh-wsa-notice-icon",
							width: 14,
							height: 14,
							viewBox: "0 0 16 16",
							fill: "none",
							"aria-hidden": "true",
							children: [
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)("circle", {
									cx: "8",
									cy: "8",
									r: "6.2",
									stroke: "currentColor",
									strokeWidth: "1.4"
								}),
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)("path", {
									d: "M8 4.8 V8.7",
									stroke: "currentColor",
									strokeWidth: "1.5",
									strokeLinecap: "round"
								}),
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)("circle", {
									cx: "8",
									cy: "11.1",
									r: "0.8",
									fill: "currentColor"
								})
							]
						}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { children: notice })]
					})
				]
			});
		}
		/** Prefetch at bundle load, mirroring `startPrefetch` in `src/client/index.tsx`. */
		function startUpdatePrefetch() {
			let inflight = client$1.check().then((body) => body !== void 0 ? { body } : { failed: true }, () => ({ failed: true }));
			let settled;
			inflight.then((value) => {
				settled = value;
			});
			return () => {
				const taken = {
					settled,
					pending: inflight
				};
				settled = void 0;
				inflight = void 0;
				return taken;
			};
		}
		// src/client/dsh-upgrade-store.ts
		const DSH_UPGRADE_CHECK_PATH = "/api/dsh-upgrade/check";
		const DSH_UPGRADE_STATUS_PATH = "/api/dsh-upgrade/status";
		const DSH_UPGRADE_APPLY_PATH = "/api/dsh-upgrade/apply";
		const DSH_UPGRADE_ACK_PATH = "/api/dsh-upgrade/ack";
		const CHECK_TTL_MS = 6e5;
		const CHECK_STATUSES = /* @__PURE__ */ new Set([
			"unsupported",
			"current",
			"available",
			"blocked",
			"applying",
			"busy",
			"failed"
		]);
		const REASONS = /* @__PURE__ */ new Set([
			"missing_app_exit",
			"random_port",
			"exit_mode",
			"no_install_anchor",
			"unreadable_install",
			"linked_install",
			"unmanaged_install",
			"plugin-incompatible",
			"rollback-unavailable",
			"target-unavailable",
			"restart_in_progress",
			"plugin_update_in_progress",
			"plugin-manifest-unreadable",
			"no_plugin_manager",
			"no_registry",
			"host-version-unavailable"
		]);
		const FAILURE_REASONS = /* @__PURE__ */ new Set([
			"parent-timeout",
			"worker-start",
			"target-not-stopped",
			"rollback-failed",
			"worker-error",
			"worker-lost"
		]);
		const PHASES = /* @__PURE__ */ new Set([
			"prepared",
			"backing-up",
			"installing",
			"verifying",
			"restarting",
			"rolling-back",
			"succeeded",
			"rolled-back",
			"failed"
		]);
		const PLUGIN_FIX_KINDS = /* @__PURE__ */ new Set([
			"upgrade-plugin",
			"wait-plugin",
			"source-install",
			"unknown"
		]);
		const TERMINAL_PHASES = /* @__PURE__ */ new Set([
			"succeeded",
			"rolled-back",
			"failed"
		]);
		function isDshUpgradeTerminalPhase(phase) {
			return TERMINAL_PHASES.has(phase);
		}
		function asRecord$1(value) {
			return typeof value === "object" && value !== null && !Array.isArray(value) ? value : {};
		}
		function asReason(value) {
			return typeof value === "string" && REASONS.has(value) ? value : void 0;
		}
		function asCapability(value) {
			const row = asRecord$1(value);
			if (typeof row.supported !== "boolean") return void 0;
			const reason = asReason(row.reason);
			return {
				supported: row.supported,
				...reason === void 0 ? {} : { reason },
				...row.manager === "npm" || row.manager === "pnpm" ? { manager: row.manager } : {}
			};
		}
		/** Parse one journal record from a JSON answer; undefined when malformed. */
		function sanitizeDshUpgradeRecord(value) {
			const row = asRecord$1(value);
			if (typeof row.id !== "string" || row.id === "") return void 0;
			if (typeof row.phase !== "string" || !PHASES.has(row.phase)) return void 0;
			if (typeof row.from !== "string" || typeof row.to !== "string") return void 0;
			if (typeof row.startedAt !== "string" || typeof row.updatedAt !== "string") return void 0;
			return {
				id: row.id,
				phase: row.phase,
				from: row.from,
				to: row.to,
				startedAt: row.startedAt,
				updatedAt: row.updatedAt,
				...typeof row.workerPid === "number" ? { workerPid: row.workerPid } : {},
				...typeof row.message === "string" ? { message: row.message } : {},
				...typeof row.logFile === "string" ? { logFile: row.logFile } : {},
				...typeof row.finishedAt === "string" ? { finishedAt: row.finishedAt } : {},
				...row.notified === true ? { notified: true } : {},
				...typeof row.failure === "string" && FAILURE_REASONS.has(row.failure) ? { failure: row.failure } : {},
				...typeof row.storageBackupFiles === "number" && Number.isInteger(row.storageBackupFiles) && row.storageBackupFiles >= 0 ? { storageBackupFiles: row.storageBackupFiles } : {},
				...row.storageRestored === true ? { storageRestored: true } : {}
			};
		}
		/** Parse the check answer; undefined when the minimum contract is missing. */
		function parseDshUpgradeCheckState(value) {
			const row = asRecord$1(value);
			if (typeof row.status !== "string" || !CHECK_STATUSES.has(row.status)) return void 0;
			if (typeof row.current !== "string") return void 0;
			const capability = asCapability(row.capability);
			if (capability === void 0) return void 0;
			const upgrade = row.upgrade === void 0 ? void 0 : sanitizeDshUpgradeRecord(row.upgrade);
			const reason = asReason(row.reason);
			const dshRanges = Array.isArray(row.dshRanges) ? row.dshRanges.filter((range) => typeof range === "string") : void 0;
			const registries = Array.isArray(row.registries) ? row.registries.filter((registry) => typeof registry === "string") : void 0;
			const pluginFix = typeof row.pluginFix === "string" && PLUGIN_FIX_KINDS.has(row.pluginFix) ? row.pluginFix : void 0;
			const latestPluginDshRanges = Array.isArray(row.latestPluginDshRanges) ? row.latestPluginDshRanges.filter((range) => typeof range === "string") : void 0;
			return {
				status: row.status,
				current: row.current,
				capability,
				...upgrade === void 0 ? {} : { upgrade },
				...typeof row.latest === "string" ? { latest: row.latest } : {},
				...row.channel === "latest" || row.channel === "next" ? { channel: row.channel } : {},
				...typeof row.publishedAt === "string" ? { publishedAt: row.publishedAt } : {},
				...reason === void 0 ? {} : { reason },
				...typeof row.message === "string" ? { message: row.message } : {},
				...dshRanges === void 0 ? {} : { dshRanges },
				...typeof row.pluginVersion === "string" ? { pluginVersion: row.pluginVersion } : {},
				...typeof row.nodeRange === "string" ? { nodeRange: row.nodeRange } : {},
				...typeof row.nodeVersion === "string" ? { nodeVersion: row.nodeVersion } : {},
				...row.warning === "node-incompatible" ? { warning: "node-incompatible" } : {},
				...registries === void 0 ? {} : { registries },
				...pluginFix === void 0 ? {} : { pluginFix },
				...typeof row.latestPluginVersion === "string" ? { latestPluginVersion: row.latestPluginVersion } : {},
				...latestPluginDshRanges === void 0 ? {} : { latestPluginDshRanges }
			};
		}
		/** Parse the cheap polling answer; undefined when malformed. */
		function parseDshUpgradeStatusState(value) {
			const row = asRecord$1(value);
			if (typeof row.current !== "string") return void 0;
			if (typeof row.active !== "boolean") return void 0;
			const capability = asCapability(row.capability);
			if (capability === void 0) return void 0;
			const upgrade = row.upgrade === void 0 ? void 0 : sanitizeDshUpgradeRecord(row.upgrade);
			return {
				current: row.current,
				capability,
				active: row.active,
				...upgrade === void 0 ? {} : { upgrade }
			};
		}
		/**
		* User-facing explanation for plugin-incompatible. Only tells the user to
		* upgrade the plugin when the registry pre-flight actually confirmed that
		* npm's offered plugin release supports the target DSH version.
		*/
		function formatPluginIncompatibleReason(state, locale) {
			const ranges = state?.dshRanges;
			const rangeText = ranges !== void 0 && ranges.length > 0 ? locale === "en" ? ` (${ranges.join(" && ")})` : `（${ranges.join(" && ")}）` : "";
			const currentText = state?.pluginVersion !== void 0 ? locale === "en" ? ` (v${state.pluginVersion})` : `（v${state.pluginVersion}）` : "";
			const head = t("dshUpgrade.incompat.head", {
				target: state?.latest === void 0 ? t("dshUpgrade.incompat.targetDefault", void 0, locale) : t("dshUpgrade.incompat.targetVersion", { version: state.latest }, locale),
				current: currentText,
				range: rangeText
			}, locale);
			if (state?.pluginFix === "upgrade-plugin" && state.latestPluginVersion !== void 0) return t("dshUpgrade.incompat.upgradePlugin", {
				head,
				latest: state.latestPluginVersion
			}, locale);
			if (state?.pluginFix === "source-install") return t("dshUpgrade.incompat.sourceInstall", { head }, locale);
			if (state?.pluginFix === "wait-plugin") return t("dshUpgrade.incompat.waitPlugin", {
				head,
				latest: state.latestPluginVersion !== void 0 ? locale === "en" ? ` (v${state.latestPluginVersion})` : `（v${state.latestPluginVersion}）` : ""
			}, locale);
			return t("dshUpgrade.incompat.unknown", { head }, locale);
		}
		/**
		* Soft advisory for a target whose declared `engines.node` excludes the
		* running Node. Never blocks upgrade; explains official declared range, that
		* npm does not hard-enforce it, and that the worker reuses current Node binary.
		*/
		function formatNodeWarning(state, locale) {
			return t("dshUpgrade.nodeWarning", {
				range: state.nodeRange ?? (locale === "en" ? "a newer version" : "更高版本"),
				current: state.nodeVersion ?? (locale === "en" ? "unknown" : "未知")
			}, locale);
		}
		var DshUpgradeClient = class {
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
				if (this.inflight !== void 0) return this.inflight;
				if (!force && this.state !== void 0 && this.now() - this.fetchedAt < CHECK_TTL_MS) return this.state;
				this.lastCheckError = void 0;
				const generation = this.generation;
				const read = (async () => {
					try {
						const response = await this.fetchImpl(DSH_UPGRADE_CHECK_PATH, {
							credentials: "same-origin",
							cache: "no-store",
							headers: localeFetchHeaders()
						});
						if (!response.ok) {
							let detail = "";
							try {
								const body = asRecord$1(await response.json());
								if (typeof body.error === "string" && body.error.trim() !== "") detail = `：${body.error.trim()}`;
							} catch {}
							this.lastCheckError = `HTTP ${String(response.status)}${detail}`;
							return;
						}
						const state = parseDshUpgradeCheckState(await response.json());
						if (generation !== this.generation) return void 0;
						if (state === void 0) {
							this.lastCheckError = t("update.invalidResponse");
							return;
						}
						this.state = state;
						this.fetchedAt = this.now();
						return state;
					} catch (error) {
						this.lastCheckError = error instanceof Error && error.message.trim() !== "" ? error.message.trim() : t("update.networkError");
						return;
					}
				})();
				this.inflight = read;
				try {
					return await read;
				} finally {
					if (this.inflight === read) this.inflight = void 0;
				}
			}
			/** Request the host upgrade; only `accepted` starts the worker. */
			async apply(version) {
				if (this.applying) return {
					kind: "refused",
					status: 0,
					error: "apply_in_progress"
				};
				this.applying = true;
				this.generation += 1;
				try {
					const response = await this.fetchImpl(DSH_UPGRADE_APPLY_PATH, {
						method: "POST",
						credentials: "same-origin",
						cache: "no-store",
						headers: localeFetchHeaders({ "content-type": "application/json" }),
						body: JSON.stringify({ version })
					});
					if (response.status === 202) {
						this.state = void 0;
						this.fetchedAt = 0;
						return { kind: "accepted" };
					}
					const body = asRecord$1(await response.json().catch(() => ({})));
					return {
						kind: "refused",
						status: response.status,
						...typeof body.error === "string" ? { error: body.error } : {},
						...asReason(body.reason) === void 0 ? {} : { reason: asReason(body.reason) },
						...typeof body.message === "string" ? { message: body.message } : {}
					};
				} catch (error) {
					return {
						kind: "unknown",
						message: error instanceof Error ? error.message : String(error)
					};
				} finally {
					this.generation += 1;
					this.applying = false;
				}
			}
			/** Clear a terminal outcome banner. */
			async dismiss() {
				try {
					const response = await this.fetchImpl(DSH_UPGRADE_ACK_PATH, {
						method: "POST",
						credentials: "same-origin",
						cache: "no-store",
						headers: localeFetchHeaders({ "content-type": "application/json" }),
						body: "{}"
					});
					if (response.ok) {
						this.state = this.state === void 0 ? void 0 : {
							...this.state,
							upgrade: void 0
						};
						return { kind: "cleared" };
					}
					if (response.status === 409) return { kind: "active" };
					const body = asRecord$1(await response.json().catch(() => ({})));
					return {
						kind: "failed",
						...typeof body.message === "string" ? { message: body.message } : {}
					};
				} catch (error) {
					return {
						kind: "failed",
						message: error instanceof Error ? error.message : String(error)
					};
				}
			}
		};
		// src/client/dsh-upgrade-card.tsx
		const client = new DshUpgradeClient();
		/** Initial delay before polling the server after an upgrade starts. */
		const INITIAL_POLL_DELAY_MS = 2e3;
		/** Delay between consecutive recovery poll requests. */
		const POLL_INTERVAL_MS = 1500;
		/** Per-request timeout for recovery polling. */
		const POLL_REQUEST_TIMEOUT_MS = 2500;
		/** Overall recovery window before giving up and unlocking the UI. */
		const POLL_TIMEOUT_MS = 9e5;
		const REASON_KEYS = {
			missing_app_exit: "dshUpgrade.reason.missingAppExit",
			random_port: "dshUpgrade.reason.randomPort",
			exit_mode: "dshUpgrade.reason.exitMode",
			no_install_anchor: "dshUpgrade.reason.noInstallAnchor",
			unreadable_install: "dshUpgrade.reason.unreadableInstall",
			linked_install: "dshUpgrade.reason.linkedInstall",
			unmanaged_install: "dshUpgrade.reason.unmanagedInstall",
			restart_in_progress: "dshUpgrade.reason.restartInProgress",
			plugin_update_in_progress: "dshUpgrade.reason.pluginUpdateInProgress",
			"plugin-manifest-unreadable": "dshUpgrade.reason.pluginManifestUnreadable",
			no_plugin_manager: "dshUpgrade.reason.noPluginManager",
			no_registry: "dshUpgrade.reason.noRegistry",
			"host-version-unavailable": "dshUpgrade.reason.hostVersionUnavailable"
		};
		function reasonText(reason, state, locale) {
			if (reason === void 0) return void 0;
			if (reason === "plugin-incompatible") return formatPluginIncompatibleReason(state, locale);
			if (reason === "rollback-unavailable") return t("dshUpgrade.reason.currentVersionMissing", { version: state?.current === void 0 ? "" : ` v${state.current}` }, locale);
			if (reason === "target-unavailable") return t("dshUpgrade.reason.targetVersionMissing", { version: state?.latest === void 0 ? "" : ` v${state.latest}` }, locale);
			const key = REASON_KEYS[reason];
			return key !== void 0 ? t(key, void 0, locale) : void 0;
		}
		function describeState(state, locale) {
			const channel = state.channel === "next" ? "next" : state.channel === "latest" ? "latest" : t("dshUpgrade.channelOfficial", void 0, locale);
			switch (state.status) {
				case "current": return {
					text: t("dshUpgrade.upToDate", {
						version: state.latest ?? state.current,
						channel
					}, locale),
					tone: "success"
				};
				case "available": return {
					text: t("dshUpgrade.available", {
						latest: state.latest ?? "",
						current: state.current,
						channel
					}, locale),
					tone: "primary"
				};
				case "blocked": return {
					text: t("dshUpgrade.blocked", {
						latest: state.latest ?? "",
						reason: reasonText(state.reason, state, locale) ?? state.message ?? t("dshUpgrade.blockedFallback", void 0, locale)
					}, locale),
					tone: "error"
				};
				case "unsupported": return {
					text: reasonText(state.reason, state, locale) ?? state.message ?? t("dshUpgrade.unsupportedFallback", void 0, locale),
					tone: "primary"
				};
				case "applying": return {
					text: t("dshUpgrade.applying", void 0, locale),
					tone: "primary"
				};
				case "busy": return {
					text: t(state.reason === "plugin_update_in_progress" ? "dshUpgrade.reason.pluginUpdateInProgress" : "dshUpgrade.reason.restartInProgress", void 0, locale),
					tone: "muted"
				};
				case "failed": return {
					text: state.message !== void 0 ? t("dshUpgrade.errorWithMessage", { message: state.message }, locale) : t("dshUpgrade.error", void 0, locale),
					tone: "error"
				};
			}
		}
		function toneClass(tone) {
			return tone === "primary" ? "" : `dsh-wsa-status-text--${tone}`;
		}
		function terminalBanner(record, locale) {
			if (record === void 0 || !isDshUpgradeTerminalPhase(record.phase)) return void 0;
			if (record.phase === "succeeded") return {
				tone: "success",
				title: t("dshUpgrade.result.succeeded", {
					from: record.from,
					to: record.to
				}, locale)
			};
			if (record.phase === "rolled-back") return {
				tone: "warning",
				title: t("dshUpgrade.result.rolledBack", {
					to: record.to,
					from: record.from
				}, locale),
				...record.message === void 0 ? {} : { detail: record.message }
			};
			switch (record.failure) {
				case "parent-timeout": return {
					tone: "error",
					title: t("dshUpgrade.result.parentTimeoutTitle", { to: record.to }, locale),
					detail: t("dshUpgrade.result.parentTimeoutDetail", void 0, locale)
				};
				case "worker-start": return {
					tone: "error",
					title: t("dshUpgrade.result.workerStartTitle", { to: record.to }, locale),
					detail: record.message ?? t("dshUpgrade.result.workerStartDetail", void 0, locale)
				};
				case "target-not-stopped": return {
					tone: "error",
					title: t("dshUpgrade.result.targetNotStoppedTitle", { to: record.to }, locale),
					...record.message === void 0 ? {} : { detail: record.message }
				};
				case "rollback-failed": return {
					tone: "error",
					title: t("dshUpgrade.result.rollbackFailedTitle", { to: record.to }, locale),
					detail: t("dshUpgrade.result.rollbackFailedDetail", { message: record.message ?? t("dshUpgrade.result.rollbackFailedFallback", void 0, locale) }, locale)
				};
				case "worker-error": return {
					tone: "error",
					title: t("dshUpgrade.result.unknownTitle", { to: record.to }, locale),
					...record.message === void 0 ? {} : { detail: record.message }
				};
				case "worker-lost": return {
					tone: "error",
					title: t("dshUpgrade.result.workerLostTitle", { to: record.to }, locale),
					detail: record.message ?? t("dshUpgrade.result.workerLostDetail", void 0, locale)
				};
				default: return {
					tone: "error",
					title: t("dshUpgrade.result.failedTitle", { to: record.to }, locale),
					detail: record.message ?? t("dshUpgrade.result.failedDetail", void 0, locale)
				};
			}
		}
		function refusalText(outcome, state, locale) {
			if (outcome.error === "upgrade_in_progress") return t("dshUpgrade.applyErr.upgradeInProgress", void 0, locale);
			if (outcome.error === "restart_in_progress") return t("dshUpgrade.applyErr.restartInProgress", void 0, locale);
			if (outcome.error === "version_changed") return t("dshUpgrade.applyErr.versionChanged", void 0, locale);
			if (outcome.error === "version_not_newer") return t("dshUpgrade.applyErr.versionNotNewer", void 0, locale);
			if (outcome.error === "invalid_version") return t("dshUpgrade.applyErr.invalidVersion", void 0, locale);
			if (outcome.reason !== void 0) {
				const text = reasonText(outcome.reason, state, locale);
				if (text !== void 0) return text;
			}
			if (outcome.error === "worker_spawn_failed" || outcome.error === "journal_write_failed" || outcome.error === "install_plan_failed") return outcome.message !== void 0 ? t("dshUpgrade.applyErr.startFailedMsg", { message: outcome.message }, locale) : t("dshUpgrade.applyErr.startFailed", void 0, locale);
			if (outcome.error === "worker_not_ready") return t("dshUpgrade.applyErr.workerNotReady", void 0, locale);
			if (outcome.error === "check_failed") return outcome.message !== void 0 ? t("dshUpgrade.applyErr.checkFailedMsg", { message: outcome.message }, locale) : t("dshUpgrade.applyErr.checkFailed", void 0, locale);
			return outcome.message !== void 0 ? t("dshUpgrade.applyErr.rejectedMsg", { message: outcome.message }, locale) : t("dshUpgrade.applyErr.rejected", void 0, locale);
		}
		/**
		* Renders the "DSH 升级" card with pre-flight status awareness, a confirm bar,
		* snapshotted upgrade outcomes, and recovery polling until the worker finishes.
		*/
		function DshUpgradeCard({ takePrefetch, disabled, onBusyChange, onUpdateAvailable }) {
			const locale = useUiLocale();
			const t$4 = useT();
			const [prefetch] = (0, react.useState)(takePrefetch);
			const [state, setState] = (0, react.useState)(() => {
				const settled = prefetch.settled;
				return settled !== void 0 && "body" in settled && settled.body !== void 0 ? settled.body : void 0;
			});
			const [loadFailed, setLoadFailed] = (0, react.useState)(() => {
				const settled = prefetch.settled;
				return settled !== void 0 && !("body" in settled && settled.body !== void 0);
			});
			const [loadError, setLoadError] = (0, react.useState)(() => {
				const settled = prefetch.settled;
				return settled !== void 0 && !("body" in settled && settled.body !== void 0) ? client.lastError() : void 0;
			});
			const [checking, setChecking] = (0, react.useState)(false);
			const [confirmApply, setConfirmApply] = (0, react.useState)(false);
			const [requesting, setRequesting] = (0, react.useState)(false);
			const [polling, setPolling] = (0, react.useState)(false);
			const [pollTimedOut, setPollTimedOut] = (0, react.useState)(false);
			const [dismissing, setDismissing] = (0, react.useState)(false);
			const [notice, setNotice] = (0, react.useState)(void 0);
			const mountedRef = (0, react.useRef)(true);
			const pollingActiveRef = (0, react.useRef)(false);
			const pollTimedOutRef = (0, react.useRef)(false);
			const pollTimerRef = (0, react.useRef)(void 0);
			const reqTimerRef = (0, react.useRef)(void 0);
			const deadlineTimerRef = (0, react.useRef)(void 0);
			const pollAbortRef = (0, react.useRef)(void 0);
			const cleanupPolling = (0, react.useCallback)(() => {
				pollingActiveRef.current = false;
				if (pollTimerRef.current !== void 0) {
					window.clearTimeout(pollTimerRef.current);
					pollTimerRef.current = void 0;
				}
				if (reqTimerRef.current !== void 0) {
					window.clearTimeout(reqTimerRef.current);
					reqTimerRef.current = void 0;
				}
				if (deadlineTimerRef.current !== void 0) {
					window.clearTimeout(deadlineTimerRef.current);
					deadlineTimerRef.current = void 0;
				}
				if (pollAbortRef.current !== void 0) {
					pollAbortRef.current.abort();
					pollAbortRef.current = void 0;
				}
			}, []);
			const startPolling = (0, react.useCallback)(() => {
				if (pollingActiveRef.current || !mountedRef.current) return;
				pollingActiveRef.current = true;
				pollTimedOutRef.current = false;
				setPollTimedOut(false);
				setConfirmApply(false);
				setRequesting(false);
				setPolling(true);
				setNotice(void 0);
				onBusyChange(true);
				const deadline = Date.now() + POLL_TIMEOUT_MS;
				const failTimeout = () => {
					if (!pollingActiveRef.current || !mountedRef.current) return;
					pollTimedOutRef.current = true;
					cleanupPolling();
					setPolling(false);
					setPollTimedOut(true);
					onBusyChange(false);
					setNotice({
						kind: "error",
						text: t("dshUpgrade.timeout", void 0, getUiLocale())
					});
				};
				const scheduleNext = (delayMs) => {
					if (!pollingActiveRef.current || !mountedRef.current) return;
					const remaining = deadline - Date.now();
					if (remaining <= 0) {
						failTimeout();
						return;
					}
					pollTimerRef.current = window.setTimeout(() => {
						pollTimerRef.current = void 0;
						runPoll();
					}, Math.min(delayMs, remaining));
				};
				const runPoll = async () => {
					if (!pollingActiveRef.current || !mountedRef.current) return;
					if (Date.now() >= deadline) {
						failTimeout();
						return;
					}
					const controller = new AbortController();
					pollAbortRef.current = controller;
					reqTimerRef.current = window.setTimeout(() => {
						controller.abort();
					}, POLL_REQUEST_TIMEOUT_MS);
					try {
						const res = await fetch(DSH_UPGRADE_STATUS_PATH, {
							credentials: "same-origin",
							cache: "no-store",
							headers: localeFetchHeaders(),
							signal: controller.signal
						});
						if (!pollingActiveRef.current || !mountedRef.current) return;
						if (res.status === 200) {
							let parsed;
							try {
								parsed = parseDshUpgradeStatusState(await res.json());
							} catch {
								parsed = void 0;
							}
							if (!pollingActiveRef.current || !mountedRef.current) return;
							if (parsed !== void 0 && !parsed.active) {
								cleanupPolling();
								window.location.reload();
								return;
							}
						} else if (res.status === 401) {
							const contentType = res.headers.get("content-type");
							let body;
							try {
								body = await res.json();
							} catch {
								body = void 0;
							}
							if (!pollingActiveRef.current || !mountedRef.current) return;
							if (isConfirmedWebAuthUnauthorized(res.status, contentType, body)) {
								cleanupPolling();
								window.location.reload();
								return;
							}
						}
					} catch {} finally {
						if (reqTimerRef.current !== void 0) {
							window.clearTimeout(reqTimerRef.current);
							reqTimerRef.current = void 0;
						}
						if (pollAbortRef.current === controller) pollAbortRef.current = void 0;
					}
					if (!pollingActiveRef.current || !mountedRef.current) return;
					scheduleNext(POLL_INTERVAL_MS);
				};
				deadlineTimerRef.current = window.setTimeout(failTimeout, POLL_TIMEOUT_MS);
				scheduleNext(INITIAL_POLL_DELAY_MS);
			}, [cleanupPolling, onBusyChange]);
			(0, react.useEffect)(() => {
				mountedRef.current = true;
				return () => {
					mountedRef.current = false;
					cleanupPolling();
					onBusyChange(false);
				};
			}, [cleanupPolling, onBusyChange]);
			(0, react.useEffect)(() => {
				if (prefetch.settled !== void 0) return;
				let cancelled = false;
				if (prefetch.pending !== void 0) prefetch.pending.then((result) => {
					if (cancelled) return;
					if ("body" in result && result.body !== void 0) {
						setState(result.body);
						setLoadFailed(false);
						setLoadError(void 0);
					} else {
						setLoadFailed(true);
						setLoadError(client.lastError());
					}
				});
				else client.check().then((result) => {
					if (cancelled) return;
					if (result !== void 0) {
						setState(result);
						setLoadFailed(false);
						setLoadError(void 0);
					} else {
						setLoadFailed(true);
						setLoadError(client.lastError());
					}
				});
				return () => {
					cancelled = true;
				};
			}, [prefetch.pending, prefetch.settled]);
			(0, react.useEffect)(() => {
				onUpdateAvailable?.(state?.status === "available");
				return () => {
					onUpdateAvailable?.(false);
				};
			}, [onUpdateAvailable, state?.status]);
			(0, react.useEffect)(() => {
				if (state?.status === "applying" && !pollTimedOut) startPolling();
			}, [
				pollTimedOut,
				state?.status,
				startPolling
			]);
			const refresh = (0, react.useCallback)(async () => {
				setChecking(true);
				setNotice(void 0);
				setConfirmApply(false);
				try {
					const result = await client.check(true);
					if (result !== void 0) {
						setState(result);
						setLoadFailed(false);
						setLoadError(void 0);
						setPollTimedOut(false);
					} else if (state === void 0) {
						setLoadFailed(true);
						setLoadError(client.lastError());
					} else {
						const reason = client.lastError();
						const active = getUiLocale();
						setNotice({
							kind: "error",
							text: reason !== void 0 ? t("dshUpgrade.loadFailedReason", { reason }, active) : t("dshUpgrade.loadFailed", void 0, active)
						});
					}
				} finally {
					setChecking(false);
				}
			}, [state]);
			const startUpgrade = (0, react.useCallback)(async (version) => {
				if (requesting || pollingActiveRef.current) return;
				setConfirmApply(false);
				setNotice(void 0);
				setRequesting(true);
				onBusyChange(true);
				try {
					const outcome = await client.apply(version);
					if (!mountedRef.current) return;
					if (outcome.kind === "accepted" || outcome.kind === "unknown") {
						startPolling();
						return;
					}
					setRequesting(false);
					onBusyChange(false);
					setNotice({
						kind: "error",
						text: refusalText(outcome, state, getUiLocale())
					});
					client.check(true).then((next) => {
						if (!mountedRef.current) return;
						if (next !== void 0) {
							setState(next);
							setLoadFailed(false);
							setLoadError(void 0);
						}
					});
				} catch (error) {
					if (!mountedRef.current) return;
					setRequesting(false);
					onBusyChange(false);
					setNotice({
						kind: "error",
						text: t("dshUpgrade.applyFailed", { message: error instanceof Error ? error.message : String(error) }, getUiLocale())
					});
				}
			}, [
				onBusyChange,
				requesting,
				startPolling,
				state
			]);
			const dismissOutcome = (0, react.useCallback)(async () => {
				if (dismissing) return;
				setDismissing(true);
				setNotice(void 0);
				try {
					const result = await client.dismiss();
					if (!mountedRef.current) return;
					if (result.kind === "cleared") {
						setState((previous) => previous === void 0 ? previous : {
							...previous,
							upgrade: void 0
						});
						return;
					}
					if (result.kind === "active") {
						setNotice({
							kind: "warning",
							text: t("dshUpgrade.dismissBusy", void 0, getUiLocale())
						});
						return;
					}
					const active = getUiLocale();
					setNotice({
						kind: "error",
						text: result.message !== void 0 ? t("dshUpgrade.dismissFailedMsg", { message: result.message }, active) : t("dshUpgrade.dismissFailed", void 0, active)
					});
				} finally {
					if (mountedRef.current) setDismissing(false);
				}
			}, [dismissing]);
			const locked = disabled || checking || requesting || polling || dismissing || state?.status === "applying" && !pollTimedOut;
			const description = state === void 0 ? void 0 : describeState(state, locale);
			const upgradeable = state?.status === "available" && typeof state.latest === "string";
			const nodeWarning = upgradeable && state?.warning === "node-incompatible" ? formatNodeWarning(state, locale) : void 0;
			const banner = terminalBanner(state?.upgrade, locale);
			const currentLabel = state !== void 0 && state.current !== "" ? t$4("dshUpgrade.currentSuffix", { version: state.current }) : "";
			const managerHint = state?.capability.manager !== void 0 ? state.capability.supported ? t$4("dshUpgrade.descSupported", { manager: state.capability.manager }) : t$4("dshUpgrade.descUnsupported", { manager: state.capability.manager }) : t$4("dshUpgrade.descNeedGlobal");
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("section", {
				className: "dsh-wsa-group",
				children: [
					/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
						className: "dsh-wsa-group-head",
						children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("h2", {
							className: "dsh-wsa-group-title",
							children: t$4("dshUpgrade.title")
						}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
							type: "button",
							onClick: () => void refresh(),
							disabled: locked,
							className: "dsh-wsa-btn dsh-wsa-btn--outline dsh-wsa-btn--sm",
							children: checking ? t$4("dshUpgrade.checking") : t$4("dshUpgrade.check")
						})]
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
						className: "dsh-wsa-list",
						children: /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
							className: "dsh-wsa-row-stack",
							children: [
								/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
									className: "dsh-wsa-row-main",
									children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
										className: "dsh-wsa-row-body",
										children: [
											/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
												className: "dsh-wsa-row-label",
												children: ["DeepSeek Harness", currentLabel]
											}),
											/* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
												className: `dsh-wsa-row-desc dsh-wsa-status-text ${checking ? "dsh-wsa-status-text--muted" : description === void 0 ? loadFailed ? "dsh-wsa-status-text--error" : "dsh-wsa-status-text--muted" : toneClass(description.tone)}`,
												children: checking ? t$4("dshUpgrade.checking") : description === void 0 ? loadFailed ? loadError !== void 0 ? t$4("dshUpgrade.loadFailedRetryReason", { reason: loadError }) : t$4("dshUpgrade.loadFailed") : t$4("dshUpgrade.reading") : description.text
											}),
											/* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
												className: "dsh-wsa-row-hint",
												children: managerHint
											})
										]
									}), upgradeable && !confirmApply && !polling && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
										className: "dsh-wsa-row-control",
										children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
											type: "button",
											onClick: () => {
												setNotice(void 0);
												setConfirmApply(true);
											},
											disabled: locked,
											className: "dsh-wsa-btn dsh-wsa-btn--primary dsh-wsa-btn--sm",
											children: t$4("dshUpgrade.upgradeTo", { version: state.latest ?? "" })
										})
									})]
								}),
								nodeWarning !== void 0 && !polling && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
									className: "dsh-wsa-notice dsh-wsa-notice--warning",
									role: "status",
									children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { children: nodeWarning })
								}),
								upgradeable && confirmApply && /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
									className: "dsh-wsa-confirm-bar",
									children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
										className: "dsh-wsa-confirm-text",
										children: t$4("dshUpgrade.confirmDesc", {
											version: state.latest ?? "",
											current: state.current
										})
									}), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
										className: "dsh-wsa-btn-group",
										children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
											type: "button",
											onClick: () => setConfirmApply(false),
											className: "dsh-wsa-btn dsh-wsa-btn--outline dsh-wsa-btn--sm",
											children: t$4("common.cancel")
										}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
											type: "button",
											onClick: () => void startUpgrade(state.latest),
											disabled: locked,
											className: "dsh-wsa-btn dsh-wsa-btn--danger dsh-wsa-btn--sm",
											children: t$4("dshUpgrade.confirmBtn")
										})]
									})]
								}),
								polling && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
									className: "dsh-wsa-notice dsh-wsa-notice--info",
									role: "status",
									children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { children: t$4("dshUpgrade.waiting") })
								}),
								banner !== void 0 && !polling && /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
									className: `dsh-wsa-notice dsh-wsa-notice--${banner.tone}`,
									role: banner.tone === "success" ? "status" : "alert",
									children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
										style: {
											display: "flex",
											flexDirection: "column",
											gap: 2,
											minWidth: 0,
											flex: 1
										},
										children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
											className: "dsh-wsa-notice-title",
											children: banner.title
										}), banner.detail !== void 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
											className: "dsh-wsa-row-hint",
											children: banner.detail
										})]
									}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
										type: "button",
										onClick: () => void dismissOutcome(),
										disabled: disabled || dismissing,
										className: "dsh-wsa-btn dsh-wsa-btn--outline dsh-wsa-btn--sm",
										style: { flexShrink: 0 },
										children: dismissing ? t$4("dshUpgrade.dismissing") : t$4("dshUpgrade.dismiss")
									})]
								})
							]
						})
					}),
					notice !== void 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
						className: `dsh-wsa-notice dsh-wsa-notice--${notice.kind}`,
						role: notice.kind === "info" ? "status" : "alert",
						children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { children: notice.text })
					})
				]
			});
		}
		/** Prefetch at bundle load, mirroring `startUpdatePrefetch` in `update-card.tsx`. */
		function startDshUpgradePrefetch() {
			let inflight = client.check().then((body) => body !== void 0 ? { body } : { failed: true }, () => ({ failed: true }));
			let settled;
			inflight.then((value) => {
				settled = value;
			});
			return () => {
				const taken = {
					settled,
					pending: inflight
				};
				settled = void 0;
				inflight = void 0;
				return taken;
			};
		}
		// src/client/logs-store.ts
		/**
		* Browser half of the plugin event log viewer (pure TS, no React).
		*
		* Wraps the protected `GET /api/remote/logs` endpoint and provides pure
		* formatting / filter helpers so every decision is directly unit-testable.
		*/
		const EVENT_LOG_API_PATH = "/api/remote/logs";
		const LEVEL_LABELS = {
			info: "信息",
			warn: "警告",
			error: "错误"
		};
		function getLevelLabel(level, locale) {
			return t(`logs.level.${level}`, void 0, locale);
		}
		const SOURCE_LABELS = {
			auth: "认证",
			policy: "策略",
			service: "服务",
			update: "更新",
			rotation: "轮转"
		};
		function getSourceLabel(source, locale) {
			return t(`logs.source.${source}`, void 0, locale);
		}
		LEVEL_LABELS.info, LEVEL_LABELS.warn, LEVEL_LABELS.error;
		function getLevelOptions(locale) {
			return [
				{
					value: "all",
					label: t("logs.level.all", void 0, locale)
				},
				{
					value: "info",
					label: getLevelLabel("info", locale)
				},
				{
					value: "warn",
					label: getLevelLabel("warn", locale)
				},
				{
					value: "error",
					label: getLevelLabel("error", locale)
				}
			];
		}
		SOURCE_LABELS.auth, SOURCE_LABELS.policy, SOURCE_LABELS.service, SOURCE_LABELS.update, SOURCE_LABELS.rotation;
		function getSourceOptions(locale) {
			return [
				{
					value: "all",
					label: t("logs.source.all", void 0, locale)
				},
				{
					value: "auth",
					label: getSourceLabel("auth", locale)
				},
				{
					value: "policy",
					label: getSourceLabel("policy", locale)
				},
				{
					value: "service",
					label: getSourceLabel("service", locale)
				},
				{
					value: "update",
					label: getSourceLabel("update", locale)
				},
				{
					value: "rotation",
					label: getSourceLabel("rotation", locale)
				}
			];
		}
		function getTimeRangeOptions(locale) {
			return [
				{
					value: "all",
					label: t("logs.range.all", void 0, locale)
				},
				{
					value: "1h",
					label: t("logs.range.1h", void 0, locale)
				},
				{
					value: "24h",
					label: t("logs.range.24h", void 0, locale)
				},
				{
					value: "7d",
					label: t("logs.range.7d", void 0, locale)
				},
				{
					value: "30d",
					label: t("logs.range.30d", void 0, locale)
				},
				{
					value: "custom",
					label: t("logs.range.custom", void 0, locale)
				}
			];
		}
		const PRESET_DURATION_MS = {
			"1h": 36e5,
			"24h": 864e5,
			"7d": 6048e5,
			"30d": 2592e6
		};
		const META_KEY_LABELS = {
			ip: "IP",
			username: "用户",
			oldUsername: "原用户",
			newUsername: "新用户",
			days: "天数",
			enabled: "状态",
			previousSize: "原大小",
			reason: "原因",
			bindHost: "绑定",
			tls: "TLS",
			credentials: "凭据",
			fromVersion: "原版本",
			toVersion: "新版本",
			mode: "模式",
			logFile: "日志"
		};
		const META_LABEL_MESSAGE_KEYS = {
			username: "logs.meta.username",
			oldUsername: "logs.meta.oldUsername",
			newUsername: "logs.meta.newUsername",
			days: "logs.meta.days",
			enabled: "logs.meta.enabled",
			previousSize: "logs.meta.previousSize",
			reason: "logs.meta.reason",
			bindHost: "logs.meta.bindHost",
			credentials: "logs.meta.credentials",
			fromVersion: "logs.meta.fromVersion",
			toVersion: "logs.meta.toVersion",
			mode: "logs.meta.mode",
			logFile: "logs.meta.logFile"
		};
		/**
		* Build a deterministic deduplication signature for a log entry.
		* Sorts `meta` keys so entries with the same metadata in different insertion
		* order collapse together while same-millisecond entries with different
		* metadata stay distinct.
		*/
		function getEventLogEntrySignature(entry) {
			let canonicalMeta = "";
			if (entry.meta !== void 0 && typeof entry.meta === "object") {
				const pairs = Object.keys(entry.meta).sort().map((key) => [key, entry.meta[key]]);
				canonicalMeta = JSON.stringify(pairs);
			}
			return `${entry.ts}|${entry.level}|${entry.source}|${entry.event}|${entry.message}|${canonicalMeta}`;
		}
		const VALID_LEVELS = /* @__PURE__ */ new Set([
			"info",
			"warn",
			"error"
		]);
		const VALID_SOURCES = /* @__PURE__ */ new Set([
			"auth",
			"policy",
			"service",
			"update",
			"rotation"
		]);
		function pad2(value) {
			return String(value).padStart(2, "0");
		}
		function formatDecimal(value, fractionDigits) {
			return value.toFixed(fractionDigits).replace(/\.?0+$/, "");
		}
		function formatSizeBytes(bytes) {
			if (!Number.isFinite(bytes) || bytes < 0) return String(bytes);
			if (bytes < 1024) return `${Math.round(bytes)} bytes`;
			if (bytes < 1048576) return `${formatDecimal(bytes / 1024, 1)} KB`;
			return `${formatDecimal(bytes / 1048576, 2)} MB`;
		}
		function formatRetentionSize(bytes) {
			if (bytes >= 1048576) return `${formatDecimal(bytes / 1048576, 1)} MiB`;
			if (bytes >= 1024) return `${formatDecimal(bytes / 1024, 1)} KiB`;
			return `${Math.round(bytes)} B`;
		}
		function parseLocalDateTime(raw) {
			const trimmed = raw.trim();
			if (trimmed.length === 0) return void 0;
			const parsed = new Date(trimmed).getTime();
			return Number.isNaN(parsed) ? NaN : parsed;
		}
		/**
		* Resolve a preset or `datetime-local` custom pair into epoch milliseconds.
		* `datetime-local` strings have no timezone suffix and are parsed as local time.
		*/
		function resolveTimeRange(preset, customSince, customUntil, nowMs = Date.now(), locale) {
			if (preset === "all") return { ok: true };
			if (preset !== "custom") return {
				ok: true,
				sinceMs: nowMs - PRESET_DURATION_MS[preset]
			};
			const sinceMs = parseLocalDateTime(customSince);
			if (sinceMs !== void 0 && Number.isNaN(sinceMs)) return {
				ok: false,
				error: t("logs.errInvalidStart", void 0, locale)
			};
			const untilMs = parseLocalDateTime(customUntil);
			if (untilMs !== void 0 && Number.isNaN(untilMs)) return {
				ok: false,
				error: t("logs.errInvalidEnd", void 0, locale)
			};
			if (sinceMs !== void 0 && untilMs !== void 0 && sinceMs > untilMs) return {
				ok: false,
				error: t("logs.errStartAfterEnd", void 0, locale)
			};
			return {
				ok: true,
				...sinceMs !== void 0 ? { sinceMs } : {},
				...untilMs !== void 0 ? { untilMs } : {}
			};
		}
		function serializeFilterList(value, allowed) {
			if (value === void 0) return void 0;
			if (Array.isArray(value)) {
				const kept = value.filter((item) => allowed.has(item));
				return kept.length > 0 ? kept.join(",") : void 0;
			}
			if (value === "all" || !allowed.has(value)) return void 0;
			return value;
		}
		/** Build the `/api/remote/logs` request URL, omitting `all` and empty parameters. */
		function buildLogsQueryUrl(filter = {}) {
			const params = new URLSearchParams();
			const level = serializeFilterList(filter.level, VALID_LEVELS);
			if (level !== void 0) params.set("level", level);
			const source = serializeFilterList(filter.source, VALID_SOURCES);
			if (source !== void 0) params.set("source", source);
			if (typeof filter.since === "number" && Number.isFinite(filter.since)) params.set("since", String(filter.since));
			else if (typeof filter.since === "string" && filter.since.trim().length > 0) params.set("since", filter.since.trim());
			if (typeof filter.until === "number" && Number.isFinite(filter.until)) params.set("until", String(filter.until));
			else if (typeof filter.until === "string" && filter.until.trim().length > 0) params.set("until", filter.until.trim());
			if (typeof filter.limit === "number" && Number.isFinite(filter.limit) && filter.limit > 0) params.set("limit", String(Math.floor(filter.limit)));
			if (typeof filter.offset === "number" && Number.isFinite(filter.offset) && filter.offset >= 0) params.set("offset", String(Math.floor(filter.offset)));
			const query = params.toString();
			return query.length > 0 ? `${EVENT_LOG_API_PATH}?${query}` : EVENT_LOG_API_PATH;
		}
		/** Format an ISO timestamp in local time as `MM-DD HH:mm:ss`; invalid strings pass through. */
		function formatLogTime(isoTs) {
			const date = new Date(isoTs);
			if (Number.isNaN(date.getTime())) return isoTs;
			return `${pad2(date.getMonth() + 1)}-${pad2(date.getDate())} ${pad2(date.getHours())}:${pad2(date.getMinutes())}:${pad2(date.getSeconds())}`;
		}
		/** Map structured event metadata into compact localized chip descriptors. */
		function formatMetaEntries(meta, locale) {
			if (meta === void 0 || typeof meta !== "object") return [];
			const result = [];
			for (const [key, raw] of Object.entries(meta)) {
				if (raw === void 0 || raw === null) continue;
				const labelKey = Object.prototype.hasOwnProperty.call(META_LABEL_MESSAGE_KEYS, key) ? META_LABEL_MESSAGE_KEYS[key] : void 0;
				const fallbackLabel = Object.prototype.hasOwnProperty.call(META_KEY_LABELS, key) ? META_KEY_LABELS[key] : key;
				const label = labelKey !== void 0 ? t(labelKey, void 0, locale) : fallbackLabel ?? key;
				let value;
				if (typeof raw === "boolean") value = t(raw ? "logs.meta.boolTrue" : "logs.meta.boolFalse", void 0, locale);
				else if (key === "previousSize" && typeof raw === "number") value = formatSizeBytes(raw);
				else value = String(raw);
				result.push({
					key,
					label,
					value
				});
			}
			return result;
		}
		/** Build a short retention summary such as `单文件 2 MiB，保留 2 份备份`. */
		function formatRetentionHint(retention, locale) {
			if (retention === void 0) return "";
			if (!Number.isFinite(retention.maxFileBytes) || retention.maxFileBytes <= 0) return "";
			if (!Number.isFinite(retention.maxBackups) || retention.maxBackups < 0) return "";
			return t("logs.retentionHint", {
				size: formatRetentionSize(retention.maxFileBytes),
				backups: Math.floor(retention.maxBackups)
			}, locale);
		}
		var LogsRequestError = class extends Error {
			status;
			constructor(message, status) {
				super(message);
				this.name = "LogsRequestError";
				this.status = status;
			}
		};
		function asRecord(value) {
			return typeof value === "object" && value !== null && !Array.isArray(value) ? value : void 0;
		}
		function sanitizeMeta(value) {
			const row = asRecord(value);
			if (row === void 0) return void 0;
			const out = {};
			let count = 0;
			for (const [key, raw] of Object.entries(row)) if (typeof raw === "string" || typeof raw === "number" || typeof raw === "boolean") {
				out[key] = raw;
				count += 1;
			}
			return count > 0 ? out : void 0;
		}
		function sanitizeEntry(value) {
			const row = asRecord(value);
			if (row === void 0) return void 0;
			if (typeof row.ts !== "string" || typeof row.event !== "string" || typeof row.message !== "string") return;
			if (typeof row.level !== "string" || !VALID_LEVELS.has(row.level)) return void 0;
			if (typeof row.source !== "string" || !VALID_SOURCES.has(row.source)) return void 0;
			const meta = sanitizeMeta(row.meta);
			return {
				ts: row.ts,
				level: row.level,
				source: row.source,
				event: row.event,
				message: row.message,
				...meta !== void 0 ? { meta } : {}
			};
		}
		function sanitizeQueryResult(value) {
			const row = asRecord(value);
			if (row === void 0 || !Array.isArray(row.items)) return void 0;
			const items = [];
			for (const rawItem of row.items) {
				const entry = sanitizeEntry(rawItem);
				if (entry !== void 0) items.push(entry);
			}
			const retentionRow = asRecord(row.retention);
			const retention = {
				maxFileBytes: typeof retentionRow?.maxFileBytes === "number" ? retentionRow.maxFileBytes : 0,
				maxBackups: typeof retentionRow?.maxBackups === "number" ? retentionRow.maxBackups : 0
			};
			return {
				items,
				hasMore: row.hasMore === true,
				filePath: typeof row.filePath === "string" ? row.filePath : "",
				retention
			};
		}
		var LogsClient = class {
			fetchImpl;
			constructor(options = {}) {
				this.fetchImpl = options.fetchImpl ?? ((input, init) => globalThis.fetch(input, init));
			}
			/** Fetch one page of structured plugin event logs. */
			async fetchLogs(filter = {}, signal) {
				const url = buildLogsQueryUrl(filter);
				const response = await this.fetchImpl(url, {
					credentials: "same-origin",
					cache: "no-store",
					headers: localeFetchHeaders(),
					...signal !== void 0 ? { signal } : {}
				});
				if (!response.ok) {
					let detail = "";
					if (typeof response.json === "function") try {
						const body = await response.json();
						if (typeof body?.error === "string" && body.error.trim().length > 0) detail = body.error.trim();
					} catch {}
					throw new LogsRequestError(detail.length > 0 ? detail : typeof response.status === "number" ? `HTTP ${response.status}` : t("update.requestFailed"), typeof response.status === "number" ? response.status : void 0);
				}
				let payload;
				try {
					payload = await response.json();
				} catch {
					throw new LogsRequestError(t("update.invalidResponse"), typeof response.status === "number" ? response.status : void 0);
				}
				const parsed = sanitizeQueryResult(payload);
				if (parsed === void 0) throw new LogsRequestError(t("update.invalidResponse"), typeof response.status === "number" ? response.status : void 0);
				return parsed;
			}
		};
		// src/client/logs-card.tsx
		const logsClient = new LogsClient();
		function isAbortError(error) {
			return error instanceof Error && error.name === "AbortError";
		}
		function entryKey(entry, index) {
			return `${entry.ts}|${entry.source}|${entry.event}|${String(index)}`;
		}
		function formatErrorMessage(error, locale) {
			if (error instanceof LogsRequestError) {
				if (error.status === 401) return t("logs.errAuth", void 0, locale);
				return error.message;
			}
			if (error instanceof Error && error.message.trim().length > 0) return error.message.trim();
			return t("logs.errFailed", void 0, locale);
		}
		function appendUniqueEntries(current, incoming) {
			if (current.length === 0) return incoming;
			const seen = new Set(current.map((e) => getEventLogEntrySignature(e)));
			const next = current.slice();
			for (const item of incoming) {
				const sig = getEventLogEntrySignature(item);
				if (!seen.has(sig)) {
					seen.add(sig);
					next.push(item);
				}
			}
			return next;
		}
		function LogsCard({ active }) {
			const locale = useUiLocale();
			const t = useT();
			const [level, setLevel] = (0, react.useState)("all");
			const [source, setSource] = (0, react.useState)("all");
			const [timeRange, setTimeRange] = (0, react.useState)("all");
			const [customSince, setCustomSince] = (0, react.useState)("");
			const [customUntil, setCustomUntil] = (0, react.useState)("");
			const [appliedCustom, setAppliedCustom] = (0, react.useState)({
				since: "",
				until: ""
			});
			const [entries, setEntries] = (0, react.useState)([]);
			const [hasMore, setHasMore] = (0, react.useState)(false);
			const [offset, setOffset] = (0, react.useState)(0);
			const [retention, setRetention] = (0, react.useState)(void 0);
			const [loading, setLoading] = (0, react.useState)(false);
			const [loadingMore, setLoadingMore] = (0, react.useState)(false);
			const [error, setError] = (0, react.useState)(void 0);
			const [rangeError, setRangeError] = (0, react.useState)(void 0);
			const [hasFetched, setHasFetched] = (0, react.useState)(false);
			const hasLoadedRef = (0, react.useRef)(false);
			const abortRef = (0, react.useRef)(null);
			const activeQueryWindowRef = (0, react.useRef)(void 0);
			const activeParamsRef = (0, react.useRef)({
				level: "all",
				source: "all",
				timeRange: "all",
				customSince: "",
				customUntil: ""
			});
			const cancelInFlight = (0, react.useCallback)(() => {
				if (abortRef.current !== null) {
					abortRef.current.abort();
					abortRef.current = null;
				}
			}, []);
			const fetchPage = (0, react.useCallback)(async (params) => {
				let sinceMs;
				let untilMs;
				if (params.append && activeQueryWindowRef.current !== void 0) {
					sinceMs = activeQueryWindowRef.current.sinceMs;
					untilMs = activeQueryWindowRef.current.untilMs;
				} else {
					const resolved = resolveTimeRange(params.timeRange, params.customSince, params.customUntil, Date.now(), getUiLocale());
					if (!resolved.ok) {
						cancelInFlight();
						setLoading(false);
						setLoadingMore(false);
						setRangeError(resolved.error);
						return;
					}
					sinceMs = resolved.sinceMs;
					untilMs = resolved.untilMs;
					activeQueryWindowRef.current = {
						...sinceMs !== void 0 ? { sinceMs } : {},
						...untilMs !== void 0 ? { untilMs } : {}
					};
					activeParamsRef.current = {
						level: params.level,
						source: params.source,
						timeRange: params.timeRange,
						customSince: params.customSince,
						customUntil: params.customUntil
					};
				}
				setRangeError(void 0);
				cancelInFlight();
				const controller = new AbortController();
				abortRef.current = controller;
				if (params.append) {
					setLoading(false);
					setLoadingMore(true);
				} else {
					setLoadingMore(false);
					setLoading(true);
				}
				setError(void 0);
				try {
					const result = await logsClient.fetchLogs({
						level: params.level,
						source: params.source,
						since: sinceMs,
						until: untilMs,
						limit: 100,
						offset: params.offset
					}, controller.signal);
					if (abortRef.current !== controller) return;
					setEntries((prev) => params.append ? appendUniqueEntries(prev, result.items) : result.items);
					setOffset(params.offset + result.items.length);
					setHasMore(result.hasMore);
					setRetention(result.retention);
					setHasFetched(true);
				} catch (err) {
					if (isAbortError(err) || abortRef.current !== controller) return;
					setError(formatErrorMessage(err, getUiLocale()));
					setHasFetched(true);
				} finally {
					if (abortRef.current === controller) {
						abortRef.current = null;
						setLoading(false);
						setLoadingMore(false);
					}
				}
			}, [cancelInFlight]);
			(0, react.useEffect)(() => {
				if (!active || hasLoadedRef.current) return;
				hasLoadedRef.current = true;
				fetchPage({
					level,
					source,
					timeRange,
					customSince: appliedCustom.since,
					customUntil: appliedCustom.until,
					offset: 0,
					append: false
				});
			}, [
				active,
				appliedCustom.since,
				appliedCustom.until,
				fetchPage,
				level,
				source,
				timeRange
			]);
			(0, react.useEffect)(() => () => {
				cancelInFlight();
			}, [cancelInFlight]);
			const handleRefresh = () => {
				const current = activeParamsRef.current;
				fetchPage({
					level: current.level,
					source: current.source,
					timeRange: current.timeRange,
					customSince: current.customSince,
					customUntil: current.customUntil,
					offset: 0,
					append: false
				});
			};
			const handleLevelChange = (next) => {
				setLevel(next);
				const current = activeParamsRef.current;
				fetchPage({
					level: next,
					source: current.source,
					timeRange: current.timeRange,
					customSince: current.customSince,
					customUntil: current.customUntil,
					offset: 0,
					append: false
				});
			};
			const handleSourceChange = (next) => {
				setSource(next);
				const current = activeParamsRef.current;
				fetchPage({
					level: current.level,
					source: next,
					timeRange: current.timeRange,
					customSince: current.customSince,
					customUntil: current.customUntil,
					offset: 0,
					append: false
				});
			};
			const handleTimeRangeChange = (next) => {
				setTimeRange(next);
				setRangeError(void 0);
				if (next === "custom") return;
				setAppliedCustom({
					since: "",
					until: ""
				});
				fetchPage({
					level,
					source,
					timeRange: next,
					customSince: "",
					customUntil: "",
					offset: 0,
					append: false
				});
			};
			const handleApplyCustomRange = () => {
				const resolved = resolveTimeRange("custom", customSince, customUntil, Date.now(), locale);
				if (!resolved.ok) {
					cancelInFlight();
					setLoading(false);
					setLoadingMore(false);
					setRangeError(resolved.error);
					return;
				}
				setRangeError(void 0);
				const nextCustom = {
					since: customSince,
					until: customUntil
				};
				setAppliedCustom(nextCustom);
				fetchPage({
					level,
					source,
					timeRange: "custom",
					customSince: nextCustom.since,
					customUntil: nextCustom.until,
					offset: 0,
					append: false
				});
			};
			const handleClearCustomRange = () => {
				setCustomSince("");
				setCustomUntil("");
				setAppliedCustom({
					since: "",
					until: ""
				});
				setRangeError(void 0);
				fetchPage({
					level,
					source,
					timeRange: "custom",
					customSince: "",
					customUntil: "",
					offset: 0,
					append: false
				});
			};
			const handleResetFilters = () => {
				setLevel("all");
				setSource("all");
				setTimeRange("all");
				setCustomSince("");
				setCustomUntil("");
				setAppliedCustom({
					since: "",
					until: ""
				});
				setRangeError(void 0);
				fetchPage({
					level: "all",
					source: "all",
					timeRange: "all",
					customSince: "",
					customUntil: "",
					offset: 0,
					append: false
				});
			};
			const handleLoadMore = () => {
				if (loading || loadingMore || !hasMore || offset >= 5e3) return;
				const current = activeParamsRef.current;
				fetchPage({
					level: current.level,
					source: current.source,
					timeRange: current.timeRange,
					customSince: current.customSince,
					customUntil: current.customUntil,
					offset,
					append: true
				});
			};
			const hasActiveFilter = level !== "all" || source !== "all" || timeRange !== "all" && timeRange !== "custom" || timeRange === "custom" && (appliedCustom.since.trim().length > 0 || appliedCustom.until.trim().length > 0);
			const retentionHint = formatRetentionHint(retention, locale);
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("section", {
				className: "dsh-wsa-group",
				children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
					className: "dsh-wsa-logs-head",
					children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
						className: "dsh-wsa-group-title",
						children: t("logs.title")
					}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
						type: "button",
						onClick: handleRefresh,
						disabled: loading || loadingMore,
						className: "dsh-wsa-btn dsh-wsa-btn--outline dsh-wsa-btn--sm",
						children: loading ? t("logs.loading") : t("common.refresh")
					})]
				}), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
					className: "dsh-wsa-list",
					children: [
						/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
							className: "dsh-wsa-logs-intro",
							children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
								className: "dsh-wsa-row-desc",
								children: t("logs.desc")
							}), retentionHint.length > 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
								className: "dsh-wsa-logs-retention",
								children: retentionHint
							})]
						}),
						/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
							className: "dsh-wsa-logs-filters",
							children: [
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)("select", {
									"aria-label": t("logs.levelAria"),
									value: level,
									onChange: (event) => handleLevelChange(event.target.value),
									className: "dsh-wsa-select dsh-wsa-logs-select",
									children: getLevelOptions(locale).map((option) => /* @__PURE__ */ (0, react_jsx_runtime.jsx)("option", {
										value: option.value,
										children: option.label
									}, option.value))
								}),
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)("select", {
									"aria-label": t("logs.sourceAria"),
									value: source,
									onChange: (event) => handleSourceChange(event.target.value),
									className: "dsh-wsa-select dsh-wsa-logs-select",
									children: getSourceOptions(locale).map((option) => /* @__PURE__ */ (0, react_jsx_runtime.jsx)("option", {
										value: option.value,
										children: option.label
									}, option.value))
								}),
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)("select", {
									"aria-label": t("logs.rangeAria"),
									value: timeRange,
									onChange: (event) => handleTimeRangeChange(event.target.value),
									className: "dsh-wsa-select dsh-wsa-logs-select",
									children: getTimeRangeOptions(locale).map((option) => /* @__PURE__ */ (0, react_jsx_runtime.jsx)("option", {
										value: option.value,
										children: option.label
									}, option.value))
								})
							]
						}),
						timeRange === "custom" && /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
							className: "dsh-wsa-logs-custom-range",
							children: [
								/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("label", {
									className: "dsh-wsa-logs-range-field",
									children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { children: t("logs.start") }), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("input", {
										type: "datetime-local",
										step: 1,
										value: customSince,
										onChange: (event) => setCustomSince(event.target.value),
										className: "dsh-wsa-input dsh-wsa-logs-date-input"
									})]
								}),
								/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("label", {
									className: "dsh-wsa-logs-range-field",
									children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { children: t("logs.end") }), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("input", {
										type: "datetime-local",
										step: 1,
										value: customUntil,
										onChange: (event) => setCustomUntil(event.target.value),
										className: "dsh-wsa-input dsh-wsa-logs-date-input"
									})]
								}),
								/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
									className: "dsh-wsa-logs-range-actions",
									children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
										type: "button",
										onClick: handleApplyCustomRange,
										disabled: loading || loadingMore,
										className: "dsh-wsa-btn dsh-wsa-btn--outline dsh-wsa-btn--sm",
										children: t("logs.apply")
									}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
										type: "button",
										onClick: handleClearCustomRange,
										disabled: loading || loadingMore,
										className: "dsh-wsa-btn dsh-wsa-btn--subtle dsh-wsa-btn--sm",
										children: t("logs.clear")
									})]
								})
							]
						}),
						rangeError !== void 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
							className: "dsh-wsa-notice dsh-wsa-notice--error",
							role: "alert",
							children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { children: rangeError })
						}),
						error !== void 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
							className: "dsh-wsa-notice dsh-wsa-notice--error",
							role: "alert",
							children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { children: error }), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
								type: "button",
								onClick: handleRefresh,
								disabled: loading || loadingMore,
								className: "dsh-wsa-btn dsh-wsa-btn--outline dsh-wsa-btn--sm dsh-wsa-logs-retry",
								children: t("common.retry")
							})]
						}),
						/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
							className: "dsh-wsa-logs-list",
							children: loading && !hasFetched ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
								className: "dsh-wsa-logs-empty",
								children: t("logs.reading")
							}) : entries.length === 0 ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
								className: "dsh-wsa-logs-empty",
								children: hasActiveFilter ? /* @__PURE__ */ (0, react_jsx_runtime.jsxs)(react_jsx_runtime.Fragment, { children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { children: t("logs.emptyFiltered") }), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
									type: "button",
									onClick: handleResetFilters,
									className: "dsh-wsa-btn dsh-wsa-btn--outline dsh-wsa-btn--sm",
									children: t("logs.resetFilters")
								})] }) : /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { children: t("logs.empty") })
							}) : entries.map((entry, index) => {
								const metaItems = formatMetaEntries(entry.meta, locale);
								return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("article", {
									className: "dsh-wsa-logs-item",
									"data-level": entry.level,
									children: [
										/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
											className: "dsh-wsa-logs-item-head",
											children: [
												/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
													className: `dsh-wsa-logs-badge dsh-wsa-logs-badge--${entry.level}`,
													children: getLevelLabel(entry.level, locale)
												}),
												/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
													className: "dsh-wsa-logs-source",
													children: getSourceLabel(entry.source, locale)
												}),
												/* @__PURE__ */ (0, react_jsx_runtime.jsx)("time", {
													className: "dsh-wsa-logs-time",
													dateTime: entry.ts,
													title: entry.ts,
													children: formatLogTime(entry.ts)
												})
											]
										}),
										/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
											className: "dsh-wsa-logs-message",
											children: entry.message
										}),
										metaItems.length > 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
											className: "dsh-wsa-logs-meta",
											children: metaItems.map((item) => /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", {
												className: "dsh-wsa-logs-chip",
												children: [
													item.label,
													": ",
													item.value
												]
											}, item.key))
										})
									]
								}, entryKey(entry, index));
							})
						}),
						/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
							className: "dsh-wsa-logs-footer",
							children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
								className: "dsh-wsa-logs-count",
								children: t("logs.showingCount", { count: entries.length })
							}), hasMore && (offset >= 5e3 ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
								className: "dsh-wsa-logs-count",
								children: t("logs.limitReached")
							}) : /* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
								type: "button",
								onClick: handleLoadMore,
								disabled: loading || loadingMore,
								className: "dsh-wsa-btn dsh-wsa-btn--outline dsh-wsa-btn--sm",
								children: loadingMore ? t("logs.loading") : t("logs.loadMore")
							}))]
						})
					]
				})]
			});
		}
		// node_modules/qrcode.react/lib/esm/index.js
		var __defProp = Object.defineProperty;
		var __getOwnPropSymbols = Object.getOwnPropertySymbols;
		var __hasOwnProp = Object.prototype.hasOwnProperty;
		var __propIsEnum = Object.prototype.propertyIsEnumerable;
		var __defNormalProp = (obj, key, value) => key in obj ? __defProp(obj, key, {
			enumerable: true,
			configurable: true,
			writable: true,
			value
		}) : obj[key] = value;
		var __spreadValues = (a, b) => {
			for (var prop in b || (b = {})) if (__hasOwnProp.call(b, prop)) __defNormalProp(a, prop, b[prop]);
			if (__getOwnPropSymbols) {
				for (var prop of __getOwnPropSymbols(b)) if (__propIsEnum.call(b, prop)) __defNormalProp(a, prop, b[prop]);
			}
			return a;
		};
		var __objRest = (source, exclude) => {
			var target = {};
			for (var prop in source) if (__hasOwnProp.call(source, prop) && exclude.indexOf(prop) < 0) target[prop] = source[prop];
			if (source != null && __getOwnPropSymbols) {
				for (var prop of __getOwnPropSymbols(source)) if (exclude.indexOf(prop) < 0 && __propIsEnum.call(source, prop)) target[prop] = source[prop];
			}
			return target;
		};
		/**
		* @license QR Code generator library (TypeScript)
		* Copyright (c) Project Nayuki.
		* SPDX-License-Identifier: MIT
		*/
		var qrcodegen;
		((qrcodegen2) => {
			const _QrCode = class _QrCode {
				constructor(version, errorCorrectionLevel, dataCodewords, msk) {
					this.version = version;
					this.errorCorrectionLevel = errorCorrectionLevel;
					this.modules = [];
					this.isFunction = [];
					if (version < _QrCode.MIN_VERSION || version > _QrCode.MAX_VERSION) throw new RangeError("Version value out of range");
					if (msk < -1 || msk > 7) throw new RangeError("Mask value out of range");
					this.size = version * 4 + 17;
					let row = [];
					for (let i = 0; i < this.size; i++) row.push(false);
					for (let i = 0; i < this.size; i++) {
						this.modules.push(row.slice());
						this.isFunction.push(row.slice());
					}
					this.drawFunctionPatterns();
					const allCodewords = this.addEccAndInterleave(dataCodewords);
					this.drawCodewords(allCodewords);
					if (msk == -1) {
						let minPenalty = 1e9;
						for (let i = 0; i < 8; i++) {
							this.applyMask(i);
							this.drawFormatBits(i);
							const penalty = this.getPenaltyScore();
							if (penalty < minPenalty) {
								msk = i;
								minPenalty = penalty;
							}
							this.applyMask(i);
						}
					}
					assert(0 <= msk && msk <= 7);
					this.mask = msk;
					this.applyMask(msk);
					this.drawFormatBits(msk);
					this.isFunction = [];
				}
				static encodeText(text, ecl) {
					const segs = qrcodegen2.QrSegment.makeSegments(text);
					return _QrCode.encodeSegments(segs, ecl);
				}
				static encodeBinary(data, ecl) {
					const seg = qrcodegen2.QrSegment.makeBytes(data);
					return _QrCode.encodeSegments([seg], ecl);
				}
				static encodeSegments(segs, ecl, minVersion = 1, maxVersion = 40, mask = -1, boostEcl = true) {
					if (!(_QrCode.MIN_VERSION <= minVersion && minVersion <= maxVersion && maxVersion <= _QrCode.MAX_VERSION) || mask < -1 || mask > 7) throw new RangeError("Invalid value");
					let version;
					let dataUsedBits;
					for (version = minVersion;; version++) {
						const dataCapacityBits2 = _QrCode.getNumDataCodewords(version, ecl) * 8;
						const usedBits = QrSegment.getTotalBits(segs, version);
						if (usedBits <= dataCapacityBits2) {
							dataUsedBits = usedBits;
							break;
						}
						if (version >= maxVersion) throw new RangeError("Data too long");
					}
					for (const newEcl of [
						_QrCode.Ecc.MEDIUM,
						_QrCode.Ecc.QUARTILE,
						_QrCode.Ecc.HIGH
					]) if (boostEcl && dataUsedBits <= _QrCode.getNumDataCodewords(version, newEcl) * 8) ecl = newEcl;
					let bb = [];
					for (const seg of segs) {
						appendBits(seg.mode.modeBits, 4, bb);
						appendBits(seg.numChars, seg.mode.numCharCountBits(version), bb);
						for (const b of seg.getData()) bb.push(b);
					}
					assert(bb.length == dataUsedBits);
					const dataCapacityBits = _QrCode.getNumDataCodewords(version, ecl) * 8;
					assert(bb.length <= dataCapacityBits);
					appendBits(0, Math.min(4, dataCapacityBits - bb.length), bb);
					appendBits(0, (8 - bb.length % 8) % 8, bb);
					assert(bb.length % 8 == 0);
					for (let padByte = 236; bb.length < dataCapacityBits; padByte ^= 253) appendBits(padByte, 8, bb);
					let dataCodewords = [];
					while (dataCodewords.length * 8 < bb.length) dataCodewords.push(0);
					bb.forEach((b, i) => dataCodewords[i >>> 3] |= b << 7 - (i & 7));
					return new _QrCode(version, ecl, dataCodewords, mask);
				}
				getModule(x, y) {
					return 0 <= x && x < this.size && 0 <= y && y < this.size && this.modules[y][x];
				}
				getModules() {
					return this.modules;
				}
				drawFunctionPatterns() {
					for (let i = 0; i < this.size; i++) {
						this.setFunctionModule(6, i, i % 2 == 0);
						this.setFunctionModule(i, 6, i % 2 == 0);
					}
					this.drawFinderPattern(3, 3);
					this.drawFinderPattern(this.size - 4, 3);
					this.drawFinderPattern(3, this.size - 4);
					const alignPatPos = this.getAlignmentPatternPositions();
					const numAlign = alignPatPos.length;
					for (let i = 0; i < numAlign; i++) for (let j = 0; j < numAlign; j++) if (!(i == 0 && j == 0 || i == 0 && j == numAlign - 1 || i == numAlign - 1 && j == 0)) this.drawAlignmentPattern(alignPatPos[i], alignPatPos[j]);
					this.drawFormatBits(0);
					this.drawVersion();
				}
				drawFormatBits(mask) {
					const data = this.errorCorrectionLevel.formatBits << 3 | mask;
					let rem = data;
					for (let i = 0; i < 10; i++) rem = rem << 1 ^ (rem >>> 9) * 1335;
					const bits = (data << 10 | rem) ^ 21522;
					assert(bits >>> 15 == 0);
					for (let i = 0; i <= 5; i++) this.setFunctionModule(8, i, getBit(bits, i));
					this.setFunctionModule(8, 7, getBit(bits, 6));
					this.setFunctionModule(8, 8, getBit(bits, 7));
					this.setFunctionModule(7, 8, getBit(bits, 8));
					for (let i = 9; i < 15; i++) this.setFunctionModule(14 - i, 8, getBit(bits, i));
					for (let i = 0; i < 8; i++) this.setFunctionModule(this.size - 1 - i, 8, getBit(bits, i));
					for (let i = 8; i < 15; i++) this.setFunctionModule(8, this.size - 15 + i, getBit(bits, i));
					this.setFunctionModule(8, this.size - 8, true);
				}
				drawVersion() {
					if (this.version < 7) return;
					let rem = this.version;
					for (let i = 0; i < 12; i++) rem = rem << 1 ^ (rem >>> 11) * 7973;
					const bits = this.version << 12 | rem;
					assert(bits >>> 18 == 0);
					for (let i = 0; i < 18; i++) {
						const color = getBit(bits, i);
						const a = this.size - 11 + i % 3;
						const b = Math.floor(i / 3);
						this.setFunctionModule(a, b, color);
						this.setFunctionModule(b, a, color);
					}
				}
				drawFinderPattern(x, y) {
					for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) {
						const dist = Math.max(Math.abs(dx), Math.abs(dy));
						const xx = x + dx;
						const yy = y + dy;
						if (0 <= xx && xx < this.size && 0 <= yy && yy < this.size) this.setFunctionModule(xx, yy, dist != 2 && dist != 4);
					}
				}
				drawAlignmentPattern(x, y) {
					for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) this.setFunctionModule(x + dx, y + dy, Math.max(Math.abs(dx), Math.abs(dy)) != 1);
				}
				setFunctionModule(x, y, isDark) {
					this.modules[y][x] = isDark;
					this.isFunction[y][x] = true;
				}
				addEccAndInterleave(data) {
					const ver = this.version;
					const ecl = this.errorCorrectionLevel;
					if (data.length != _QrCode.getNumDataCodewords(ver, ecl)) throw new RangeError("Invalid argument");
					const numBlocks = _QrCode.NUM_ERROR_CORRECTION_BLOCKS[ecl.ordinal][ver];
					const blockEccLen = _QrCode.ECC_CODEWORDS_PER_BLOCK[ecl.ordinal][ver];
					const rawCodewords = Math.floor(_QrCode.getNumRawDataModules(ver) / 8);
					const numShortBlocks = numBlocks - rawCodewords % numBlocks;
					const shortBlockLen = Math.floor(rawCodewords / numBlocks);
					let blocks = [];
					const rsDiv = _QrCode.reedSolomonComputeDivisor(blockEccLen);
					for (let i = 0, k = 0; i < numBlocks; i++) {
						let dat = data.slice(k, k + shortBlockLen - blockEccLen + (i < numShortBlocks ? 0 : 1));
						k += dat.length;
						const ecc = _QrCode.reedSolomonComputeRemainder(dat, rsDiv);
						if (i < numShortBlocks) dat.push(0);
						blocks.push(dat.concat(ecc));
					}
					let result = [];
					for (let i = 0; i < blocks[0].length; i++) blocks.forEach((block, j) => {
						if (i != shortBlockLen - blockEccLen || j >= numShortBlocks) result.push(block[i]);
					});
					assert(result.length == rawCodewords);
					return result;
				}
				drawCodewords(data) {
					if (data.length != Math.floor(_QrCode.getNumRawDataModules(this.version) / 8)) throw new RangeError("Invalid argument");
					let i = 0;
					for (let right = this.size - 1; right >= 1; right -= 2) {
						if (right == 6) right = 5;
						for (let vert = 0; vert < this.size; vert++) for (let j = 0; j < 2; j++) {
							const x = right - j;
							const y = (right + 1 & 2) == 0 ? this.size - 1 - vert : vert;
							if (!this.isFunction[y][x] && i < data.length * 8) {
								this.modules[y][x] = getBit(data[i >>> 3], 7 - (i & 7));
								i++;
							}
						}
					}
					assert(i == data.length * 8);
				}
				applyMask(mask) {
					if (mask < 0 || mask > 7) throw new RangeError("Mask value out of range");
					for (let y = 0; y < this.size; y++) for (let x = 0; x < this.size; x++) {
						let invert;
						switch (mask) {
							case 0:
								invert = (x + y) % 2 == 0;
								break;
							case 1:
								invert = y % 2 == 0;
								break;
							case 2:
								invert = x % 3 == 0;
								break;
							case 3:
								invert = (x + y) % 3 == 0;
								break;
							case 4:
								invert = (Math.floor(x / 3) + Math.floor(y / 2)) % 2 == 0;
								break;
							case 5:
								invert = x * y % 2 + x * y % 3 == 0;
								break;
							case 6:
								invert = (x * y % 2 + x * y % 3) % 2 == 0;
								break;
							case 7:
								invert = ((x + y) % 2 + x * y % 3) % 2 == 0;
								break;
							default: throw new Error("Unreachable");
						}
						if (!this.isFunction[y][x] && invert) this.modules[y][x] = !this.modules[y][x];
					}
				}
				getPenaltyScore() {
					let result = 0;
					for (let y = 0; y < this.size; y++) {
						let runColor = false;
						let runX = 0;
						let runHistory = [
							0,
							0,
							0,
							0,
							0,
							0,
							0
						];
						for (let x = 0; x < this.size; x++) if (this.modules[y][x] == runColor) {
							runX++;
							if (runX == 5) result += _QrCode.PENALTY_N1;
							else if (runX > 5) result++;
						} else {
							this.finderPenaltyAddHistory(runX, runHistory);
							if (!runColor) result += this.finderPenaltyCountPatterns(runHistory) * _QrCode.PENALTY_N3;
							runColor = this.modules[y][x];
							runX = 1;
						}
						result += this.finderPenaltyTerminateAndCount(runColor, runX, runHistory) * _QrCode.PENALTY_N3;
					}
					for (let x = 0; x < this.size; x++) {
						let runColor = false;
						let runY = 0;
						let runHistory = [
							0,
							0,
							0,
							0,
							0,
							0,
							0
						];
						for (let y = 0; y < this.size; y++) if (this.modules[y][x] == runColor) {
							runY++;
							if (runY == 5) result += _QrCode.PENALTY_N1;
							else if (runY > 5) result++;
						} else {
							this.finderPenaltyAddHistory(runY, runHistory);
							if (!runColor) result += this.finderPenaltyCountPatterns(runHistory) * _QrCode.PENALTY_N3;
							runColor = this.modules[y][x];
							runY = 1;
						}
						result += this.finderPenaltyTerminateAndCount(runColor, runY, runHistory) * _QrCode.PENALTY_N3;
					}
					for (let y = 0; y < this.size - 1; y++) for (let x = 0; x < this.size - 1; x++) {
						const color = this.modules[y][x];
						if (color == this.modules[y][x + 1] && color == this.modules[y + 1][x] && color == this.modules[y + 1][x + 1]) result += _QrCode.PENALTY_N2;
					}
					let dark = 0;
					for (const row of this.modules) dark = row.reduce((sum, color) => sum + (color ? 1 : 0), dark);
					const total = this.size * this.size;
					const k = Math.ceil(Math.abs(dark * 20 - total * 10) / total) - 1;
					assert(0 <= k && k <= 9);
					result += k * _QrCode.PENALTY_N4;
					assert(0 <= result && result <= 2568888);
					return result;
				}
				getAlignmentPatternPositions() {
					if (this.version == 1) return [];
					else {
						const numAlign = Math.floor(this.version / 7) + 2;
						const step = this.version == 32 ? 26 : Math.ceil((this.version * 4 + 4) / (numAlign * 2 - 2)) * 2;
						let result = [6];
						for (let pos = this.size - 7; result.length < numAlign; pos -= step) result.splice(1, 0, pos);
						return result;
					}
				}
				static getNumRawDataModules(ver) {
					if (ver < _QrCode.MIN_VERSION || ver > _QrCode.MAX_VERSION) throw new RangeError("Version number out of range");
					let result = (16 * ver + 128) * ver + 64;
					if (ver >= 2) {
						const numAlign = Math.floor(ver / 7) + 2;
						result -= (25 * numAlign - 10) * numAlign - 55;
						if (ver >= 7) result -= 36;
					}
					assert(208 <= result && result <= 29648);
					return result;
				}
				static getNumDataCodewords(ver, ecl) {
					return Math.floor(_QrCode.getNumRawDataModules(ver) / 8) - _QrCode.ECC_CODEWORDS_PER_BLOCK[ecl.ordinal][ver] * _QrCode.NUM_ERROR_CORRECTION_BLOCKS[ecl.ordinal][ver];
				}
				static reedSolomonComputeDivisor(degree) {
					if (degree < 1 || degree > 255) throw new RangeError("Degree out of range");
					let result = [];
					for (let i = 0; i < degree - 1; i++) result.push(0);
					result.push(1);
					let root = 1;
					for (let i = 0; i < degree; i++) {
						for (let j = 0; j < result.length; j++) {
							result[j] = _QrCode.reedSolomonMultiply(result[j], root);
							if (j + 1 < result.length) result[j] ^= result[j + 1];
						}
						root = _QrCode.reedSolomonMultiply(root, 2);
					}
					return result;
				}
				static reedSolomonComputeRemainder(data, divisor) {
					let result = divisor.map((_) => 0);
					for (const b of data) {
						const factor = b ^ result.shift();
						result.push(0);
						divisor.forEach((coef, i) => result[i] ^= _QrCode.reedSolomonMultiply(coef, factor));
					}
					return result;
				}
				static reedSolomonMultiply(x, y) {
					if (x >>> 8 != 0 || y >>> 8 != 0) throw new RangeError("Byte out of range");
					let z = 0;
					for (let i = 7; i >= 0; i--) {
						z = z << 1 ^ (z >>> 7) * 285;
						z ^= (y >>> i & 1) * x;
					}
					assert(z >>> 8 == 0);
					return z;
				}
				finderPenaltyCountPatterns(runHistory) {
					const n = runHistory[1];
					assert(n <= this.size * 3);
					const core = n > 0 && runHistory[2] == n && runHistory[3] == n * 3 && runHistory[4] == n && runHistory[5] == n;
					return (core && runHistory[0] >= n * 4 && runHistory[6] >= n ? 1 : 0) + (core && runHistory[6] >= n * 4 && runHistory[0] >= n ? 1 : 0);
				}
				finderPenaltyTerminateAndCount(currentRunColor, currentRunLength, runHistory) {
					if (currentRunColor) {
						this.finderPenaltyAddHistory(currentRunLength, runHistory);
						currentRunLength = 0;
					}
					currentRunLength += this.size;
					this.finderPenaltyAddHistory(currentRunLength, runHistory);
					return this.finderPenaltyCountPatterns(runHistory);
				}
				finderPenaltyAddHistory(currentRunLength, runHistory) {
					if (runHistory[0] == 0) currentRunLength += this.size;
					runHistory.pop();
					runHistory.unshift(currentRunLength);
				}
			};
			_QrCode.MIN_VERSION = 1;
			_QrCode.MAX_VERSION = 40;
			_QrCode.PENALTY_N1 = 3;
			_QrCode.PENALTY_N2 = 3;
			_QrCode.PENALTY_N3 = 40;
			_QrCode.PENALTY_N4 = 10;
			_QrCode.ECC_CODEWORDS_PER_BLOCK = [
				[
					-1,
					7,
					10,
					15,
					20,
					26,
					18,
					20,
					24,
					30,
					18,
					20,
					24,
					26,
					30,
					22,
					24,
					28,
					30,
					28,
					28,
					28,
					28,
					30,
					30,
					26,
					28,
					30,
					30,
					30,
					30,
					30,
					30,
					30,
					30,
					30,
					30,
					30,
					30,
					30,
					30
				],
				[
					-1,
					10,
					16,
					26,
					18,
					24,
					16,
					18,
					22,
					22,
					26,
					30,
					22,
					22,
					24,
					24,
					28,
					28,
					26,
					26,
					26,
					26,
					28,
					28,
					28,
					28,
					28,
					28,
					28,
					28,
					28,
					28,
					28,
					28,
					28,
					28,
					28,
					28,
					28,
					28,
					28
				],
				[
					-1,
					13,
					22,
					18,
					26,
					18,
					24,
					18,
					22,
					20,
					24,
					28,
					26,
					24,
					20,
					30,
					24,
					28,
					28,
					26,
					30,
					28,
					30,
					30,
					30,
					30,
					28,
					30,
					30,
					30,
					30,
					30,
					30,
					30,
					30,
					30,
					30,
					30,
					30,
					30,
					30
				],
				[
					-1,
					17,
					28,
					22,
					16,
					22,
					28,
					26,
					26,
					24,
					28,
					24,
					28,
					22,
					24,
					24,
					30,
					28,
					28,
					26,
					28,
					30,
					24,
					30,
					30,
					30,
					30,
					30,
					30,
					30,
					30,
					30,
					30,
					30,
					30,
					30,
					30,
					30,
					30,
					30,
					30
				]
			];
			_QrCode.NUM_ERROR_CORRECTION_BLOCKS = [
				[
					-1,
					1,
					1,
					1,
					1,
					1,
					2,
					2,
					2,
					2,
					4,
					4,
					4,
					4,
					4,
					6,
					6,
					6,
					6,
					7,
					8,
					8,
					9,
					9,
					10,
					12,
					12,
					12,
					13,
					14,
					15,
					16,
					17,
					18,
					19,
					19,
					20,
					21,
					22,
					24,
					25
				],
				[
					-1,
					1,
					1,
					1,
					2,
					2,
					4,
					4,
					4,
					5,
					5,
					5,
					8,
					9,
					9,
					10,
					10,
					11,
					13,
					14,
					16,
					17,
					17,
					18,
					20,
					21,
					23,
					25,
					26,
					28,
					29,
					31,
					33,
					35,
					37,
					38,
					40,
					43,
					45,
					47,
					49
				],
				[
					-1,
					1,
					1,
					2,
					2,
					4,
					4,
					6,
					6,
					8,
					8,
					8,
					10,
					12,
					16,
					12,
					17,
					16,
					18,
					21,
					20,
					23,
					23,
					25,
					27,
					29,
					34,
					34,
					35,
					38,
					40,
					43,
					45,
					48,
					51,
					53,
					56,
					59,
					62,
					65,
					68
				],
				[
					-1,
					1,
					1,
					2,
					4,
					4,
					4,
					5,
					6,
					8,
					8,
					11,
					11,
					16,
					16,
					18,
					16,
					19,
					21,
					25,
					25,
					25,
					34,
					30,
					32,
					35,
					37,
					40,
					42,
					45,
					48,
					51,
					54,
					57,
					60,
					63,
					66,
					70,
					74,
					77,
					81
				]
			];
			qrcodegen2.QrCode = _QrCode;
			function appendBits(val, len, bb) {
				if (len < 0 || len > 31 || val >>> len != 0) throw new RangeError("Value out of range");
				for (let i = len - 1; i >= 0; i--) bb.push(val >>> i & 1);
			}
			function getBit(x, i) {
				return (x >>> i & 1) != 0;
			}
			function assert(cond) {
				if (!cond) throw new Error("Assertion error");
			}
			const _QrSegment = class _QrSegment {
				constructor(mode, numChars, bitData) {
					this.mode = mode;
					this.numChars = numChars;
					this.bitData = bitData;
					if (numChars < 0) throw new RangeError("Invalid argument");
					this.bitData = bitData.slice();
				}
				static makeBytes(data) {
					let bb = [];
					for (const b of data) appendBits(b, 8, bb);
					return new _QrSegment(_QrSegment.Mode.BYTE, data.length, bb);
				}
				static makeNumeric(digits) {
					if (!_QrSegment.isNumeric(digits)) throw new RangeError("String contains non-numeric characters");
					let bb = [];
					for (let i = 0; i < digits.length;) {
						const n = Math.min(digits.length - i, 3);
						appendBits(parseInt(digits.substring(i, i + n), 10), n * 3 + 1, bb);
						i += n;
					}
					return new _QrSegment(_QrSegment.Mode.NUMERIC, digits.length, bb);
				}
				static makeAlphanumeric(text) {
					if (!_QrSegment.isAlphanumeric(text)) throw new RangeError("String contains unencodable characters in alphanumeric mode");
					let bb = [];
					let i = 0;
					for (; i + 2 <= text.length; i += 2) {
						let temp = _QrSegment.ALPHANUMERIC_CHARSET.indexOf(text.charAt(i)) * 45;
						temp += _QrSegment.ALPHANUMERIC_CHARSET.indexOf(text.charAt(i + 1));
						appendBits(temp, 11, bb);
					}
					if (i < text.length) appendBits(_QrSegment.ALPHANUMERIC_CHARSET.indexOf(text.charAt(i)), 6, bb);
					return new _QrSegment(_QrSegment.Mode.ALPHANUMERIC, text.length, bb);
				}
				static makeSegments(text) {
					if (text == "") return [];
					else if (_QrSegment.isNumeric(text)) return [_QrSegment.makeNumeric(text)];
					else if (_QrSegment.isAlphanumeric(text)) return [_QrSegment.makeAlphanumeric(text)];
					else return [_QrSegment.makeBytes(_QrSegment.toUtf8ByteArray(text))];
				}
				static makeEci(assignVal) {
					let bb = [];
					if (assignVal < 0) throw new RangeError("ECI assignment value out of range");
					else if (assignVal < 128) appendBits(assignVal, 8, bb);
					else if (assignVal < 16384) {
						appendBits(2, 2, bb);
						appendBits(assignVal, 14, bb);
					} else if (assignVal < 1e6) {
						appendBits(6, 3, bb);
						appendBits(assignVal, 21, bb);
					} else throw new RangeError("ECI assignment value out of range");
					return new _QrSegment(_QrSegment.Mode.ECI, 0, bb);
				}
				static isNumeric(text) {
					return _QrSegment.NUMERIC_REGEX.test(text);
				}
				static isAlphanumeric(text) {
					return _QrSegment.ALPHANUMERIC_REGEX.test(text);
				}
				getData() {
					return this.bitData.slice();
				}
				static getTotalBits(segs, version) {
					let result = 0;
					for (const seg of segs) {
						const ccbits = seg.mode.numCharCountBits(version);
						if (seg.numChars >= 1 << ccbits) return 1e400;
						result += 4 + ccbits + seg.bitData.length;
					}
					return result;
				}
				static toUtf8ByteArray(str) {
					str = encodeURI(str);
					let result = [];
					for (let i = 0; i < str.length; i++) if (str.charAt(i) != "%") result.push(str.charCodeAt(i));
					else {
						result.push(parseInt(str.substring(i + 1, i + 3), 16));
						i += 2;
					}
					return result;
				}
			};
			_QrSegment.NUMERIC_REGEX = /^[0-9]*$/;
			_QrSegment.ALPHANUMERIC_REGEX = /^[A-Z0-9 $%*+.\/:-]*$/;
			_QrSegment.ALPHANUMERIC_CHARSET = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ $%*+-./:";
			let QrSegment = _QrSegment;
			qrcodegen2.QrSegment = _QrSegment;
		})(qrcodegen || (qrcodegen = {}));
		((qrcodegen2) => {
			((QrCode2) => {
				const _Ecc = class _Ecc {
					constructor(ordinal, formatBits) {
						this.ordinal = ordinal;
						this.formatBits = formatBits;
					}
				};
				_Ecc.LOW = new _Ecc(0, 1);
				_Ecc.MEDIUM = new _Ecc(1, 0);
				_Ecc.QUARTILE = new _Ecc(2, 3);
				_Ecc.HIGH = new _Ecc(3, 2);
				QrCode2.Ecc = _Ecc;
			})(qrcodegen2.QrCode || (qrcodegen2.QrCode = {}));
		})(qrcodegen || (qrcodegen = {}));
		((qrcodegen2) => {
			((QrSegment2) => {
				const _Mode = class _Mode {
					constructor(modeBits, numBitsCharCount) {
						this.modeBits = modeBits;
						this.numBitsCharCount = numBitsCharCount;
					}
					numCharCountBits(ver) {
						return this.numBitsCharCount[Math.floor((ver + 7) / 17)];
					}
				};
				_Mode.NUMERIC = new _Mode(1, [
					10,
					12,
					14
				]);
				_Mode.ALPHANUMERIC = new _Mode(2, [
					9,
					11,
					13
				]);
				_Mode.BYTE = new _Mode(4, [
					8,
					16,
					16
				]);
				_Mode.KANJI = new _Mode(8, [
					8,
					10,
					12
				]);
				_Mode.ECI = new _Mode(7, [
					0,
					0,
					0
				]);
				QrSegment2.Mode = _Mode;
			})(qrcodegen2.QrSegment || (qrcodegen2.QrSegment = {}));
		})(qrcodegen || (qrcodegen = {}));
		var qrcodegen_default = qrcodegen;
		/**
		* @license qrcode.react
		* Copyright (c) Paul O'Shannessy
		* SPDX-License-Identifier: ISC
		*/
		var ERROR_LEVEL_MAP = {
			L: qrcodegen_default.QrCode.Ecc.LOW,
			M: qrcodegen_default.QrCode.Ecc.MEDIUM,
			Q: qrcodegen_default.QrCode.Ecc.QUARTILE,
			H: qrcodegen_default.QrCode.Ecc.HIGH
		};
		var DEFAULT_SIZE = 128;
		var DEFAULT_LEVEL = "L";
		var DEFAULT_BGCOLOR = "#FFFFFF";
		var DEFAULT_FGCOLOR = "#000000";
		var DEFAULT_INCLUDEMARGIN = false;
		var DEFAULT_MINVERSION = 1;
		var SPEC_MARGIN_SIZE = 4;
		var DEFAULT_MARGIN_SIZE = 0;
		var DEFAULT_IMG_SCALE = .1;
		function generatePath(modules, margin = 0) {
			const ops = [];
			modules.forEach(function(row, y) {
				let start = null;
				row.forEach(function(cell, x) {
					if (!cell && start !== null) {
						ops.push(`M${start + margin} ${y + margin}h${x - start}v1H${start + margin}z`);
						start = null;
						return;
					}
					if (x === row.length - 1) {
						if (!cell) return;
						if (start === null) ops.push(`M${x + margin},${y + margin} h1v1H${x + margin}z`);
						else ops.push(`M${start + margin},${y + margin} h${x + 1 - start}v1H${start + margin}z`);
						return;
					}
					if (cell && start === null) start = x;
				});
			});
			return ops.join("");
		}
		function excavateModules(modules, excavation) {
			return modules.slice().map((row, y) => {
				if (y < excavation.y || y >= excavation.y + excavation.h) return row;
				return row.map((cell, x) => {
					if (x < excavation.x || x >= excavation.x + excavation.w) return cell;
					return false;
				});
			});
		}
		function getImageSettings(cells, size, margin, imageSettings) {
			if (imageSettings == null) return null;
			const numCells = cells.length + margin * 2;
			const defaultSize = Math.floor(size * DEFAULT_IMG_SCALE);
			const scale = numCells / size;
			const w = (imageSettings.width || defaultSize) * scale;
			const h = (imageSettings.height || defaultSize) * scale;
			const x = imageSettings.x == null ? cells.length / 2 - w / 2 : imageSettings.x * scale;
			const y = imageSettings.y == null ? cells.length / 2 - h / 2 : imageSettings.y * scale;
			const opacity = imageSettings.opacity == null ? 1 : imageSettings.opacity;
			let excavation = null;
			if (imageSettings.excavate) {
				let floorX = Math.floor(x);
				let floorY = Math.floor(y);
				excavation = {
					x: floorX,
					y: floorY,
					w: Math.ceil(w + x - floorX),
					h: Math.ceil(h + y - floorY)
				};
			}
			const crossOrigin = imageSettings.crossOrigin;
			return {
				x,
				y,
				h,
				w,
				excavation,
				opacity,
				crossOrigin
			};
		}
		function getMarginSize(includeMargin, marginSize) {
			if (marginSize != null) return Math.max(Math.floor(marginSize), 0);
			return includeMargin ? SPEC_MARGIN_SIZE : DEFAULT_MARGIN_SIZE;
		}
		function useQRCode({ value, level, minVersion, includeMargin, marginSize, imageSettings, size, boostLevel }) {
			let qrcode = react.default.useMemo(() => {
				const segments = (Array.isArray(value) ? value : [value]).reduce((accum, v) => {
					accum.push(...qrcodegen_default.QrSegment.makeSegments(v));
					return accum;
				}, []);
				return qrcodegen_default.QrCode.encodeSegments(segments, ERROR_LEVEL_MAP[level], minVersion, void 0, void 0, boostLevel);
			}, [
				value,
				level,
				minVersion,
				boostLevel
			]);
			const { cells, margin, numCells, calculatedImageSettings } = react.default.useMemo(() => {
				let cells2 = qrcode.getModules();
				const margin2 = getMarginSize(includeMargin, marginSize);
				return {
					cells: cells2,
					margin: margin2,
					numCells: cells2.length + margin2 * 2,
					calculatedImageSettings: getImageSettings(cells2, size, margin2, imageSettings)
				};
			}, [
				qrcode,
				size,
				imageSettings,
				includeMargin,
				marginSize
			]);
			return {
				qrcode,
				margin,
				cells,
				numCells,
				calculatedImageSettings
			};
		}
		var SUPPORTS_PATH2D = function() {
			try {
				new Path2D().addPath(new Path2D());
			} catch (e) {
				return false;
			}
			return true;
		}();
		var QRCodeCanvas = react.default.forwardRef(function QRCodeCanvas2(props, forwardedRef) {
			const _a = props, { value, size = DEFAULT_SIZE, level = DEFAULT_LEVEL, bgColor = DEFAULT_BGCOLOR, fgColor = DEFAULT_FGCOLOR, includeMargin = DEFAULT_INCLUDEMARGIN, minVersion = DEFAULT_MINVERSION, boostLevel, marginSize, imageSettings } = _a;
			const _b = __objRest(_a, [
				"value",
				"size",
				"level",
				"bgColor",
				"fgColor",
				"includeMargin",
				"minVersion",
				"boostLevel",
				"marginSize",
				"imageSettings"
			]), { style } = _b, otherProps = __objRest(_b, ["style"]);
			const imgSrc = imageSettings == null ? void 0 : imageSettings.src;
			const _canvas = react.default.useRef(null);
			const _image = react.default.useRef(null);
			const setCanvasRef = react.default.useCallback((node) => {
				_canvas.current = node;
				if (typeof forwardedRef === "function") forwardedRef(node);
				else if (forwardedRef) forwardedRef.current = node;
			}, [forwardedRef]);
			const [isImgLoaded, setIsImageLoaded] = react.default.useState(false);
			const { margin, cells, numCells, calculatedImageSettings } = useQRCode({
				value,
				level,
				minVersion,
				boostLevel,
				includeMargin,
				marginSize,
				imageSettings,
				size
			});
			react.default.useEffect(() => {
				if (_canvas.current != null) {
					const canvas = _canvas.current;
					const ctx = canvas.getContext("2d");
					if (!ctx) return;
					let cellsToDraw = cells;
					const image = _image.current;
					const haveImageToRender = calculatedImageSettings != null && image !== null && image.complete && image.naturalHeight !== 0 && image.naturalWidth !== 0;
					if (haveImageToRender) {
						if (calculatedImageSettings.excavation != null) cellsToDraw = excavateModules(cells, calculatedImageSettings.excavation);
					}
					const pixelRatio = window.devicePixelRatio || 1;
					canvas.height = canvas.width = size * pixelRatio;
					const scale = size / numCells * pixelRatio;
					ctx.scale(scale, scale);
					ctx.fillStyle = bgColor;
					ctx.fillRect(0, 0, numCells, numCells);
					ctx.fillStyle = fgColor;
					if (SUPPORTS_PATH2D) ctx.fill(new Path2D(generatePath(cellsToDraw, margin)));
					else cells.forEach(function(row, rdx) {
						row.forEach(function(cell, cdx) {
							if (cell) ctx.fillRect(cdx + margin, rdx + margin, 1, 1);
						});
					});
					if (calculatedImageSettings) ctx.globalAlpha = calculatedImageSettings.opacity;
					if (haveImageToRender) ctx.drawImage(image, calculatedImageSettings.x + margin, calculatedImageSettings.y + margin, calculatedImageSettings.w, calculatedImageSettings.h);
				}
			});
			react.default.useEffect(() => {
				setIsImageLoaded(false);
			}, [imgSrc]);
			const canvasStyle = __spreadValues({
				height: size,
				width: size
			}, style);
			let img = null;
			if (imgSrc != null) img = /* @__PURE__ */ react.default.createElement("img", {
				src: imgSrc,
				key: imgSrc,
				style: { display: "none" },
				onLoad: () => {
					setIsImageLoaded(true);
				},
				ref: _image,
				crossOrigin: calculatedImageSettings == null ? void 0 : calculatedImageSettings.crossOrigin
			});
			return /* @__PURE__ */ react.default.createElement(react.default.Fragment, null, /* @__PURE__ */ react.default.createElement("canvas", __spreadValues({
				style: canvasStyle,
				height: size,
				width: size,
				ref: setCanvasRef,
				role: "img"
			}, otherProps)), img);
		});
		QRCodeCanvas.displayName = "QRCodeCanvas";
		var QRCodeSVG = react.default.forwardRef(function QRCodeSVG2(props, forwardedRef) {
			const _a = props, { value, size = DEFAULT_SIZE, level = DEFAULT_LEVEL, bgColor = DEFAULT_BGCOLOR, fgColor = DEFAULT_FGCOLOR, includeMargin = DEFAULT_INCLUDEMARGIN, minVersion = DEFAULT_MINVERSION, boostLevel, title, marginSize, imageSettings } = _a, otherProps = __objRest(_a, [
				"value",
				"size",
				"level",
				"bgColor",
				"fgColor",
				"includeMargin",
				"minVersion",
				"boostLevel",
				"title",
				"marginSize",
				"imageSettings"
			]);
			const { margin, cells, numCells, calculatedImageSettings } = useQRCode({
				value,
				level,
				minVersion,
				boostLevel,
				includeMargin,
				marginSize,
				imageSettings,
				size
			});
			let cellsToDraw = cells;
			let image = null;
			if (imageSettings != null && calculatedImageSettings != null) {
				if (calculatedImageSettings.excavation != null) cellsToDraw = excavateModules(cells, calculatedImageSettings.excavation);
				image = /* @__PURE__ */ react.default.createElement("image", {
					href: imageSettings.src,
					height: calculatedImageSettings.h,
					width: calculatedImageSettings.w,
					x: calculatedImageSettings.x + margin,
					y: calculatedImageSettings.y + margin,
					preserveAspectRatio: "none",
					opacity: calculatedImageSettings.opacity,
					crossOrigin: calculatedImageSettings.crossOrigin
				});
			}
			const fgPath = generatePath(cellsToDraw, margin);
			return /* @__PURE__ */ react.default.createElement("svg", __spreadValues({
				height: size,
				width: size,
				viewBox: `0 0 ${numCells} ${numCells}`,
				ref: forwardedRef,
				role: "img"
			}, otherProps), !!title && /* @__PURE__ */ react.default.createElement("title", null, title), /* @__PURE__ */ react.default.createElement("path", {
				fill: bgColor,
				d: `M0,0 h${numCells}v${numCells}H0z`,
				shapeRendering: "crispEdges"
			}), /* @__PURE__ */ react.default.createElement("path", {
				fill: fgColor,
				d: fgPath,
				shapeRendering: "crispEdges"
			}), image);
		});
		QRCodeSVG.displayName = "QRCodeSVG";
		// src/client/remote-access-panel.tsx
		const ACCESS_POLL_MS = 5e3;
		const PAIRING_POLL_MS = 2e3;
		const REQUEST_TIMEOUT_MS = 15e3;
		const NOTICE_MS = 6e3;
		function formatRemaining(ms) {
			const total = Math.max(0, Math.ceil(ms / 1e3));
			const minutes = Math.floor(total / 60);
			const seconds = total % 60;
			return `${minutes}:${String(seconds).padStart(2, "0")}`;
		}
		function shortVer(version) {
			if (version === void 0 || version === "") return void 0;
			const parts = version.split(".");
			if (parts.length <= 2) return version;
			return parts[1] === "0" ? parts[0] : `${parts[0]}.${parts[1]}`;
		}
		function deviceLabel(device, locale) {
			const browserVer = shortVer(device.browserVersion);
			const browser = device.browser !== void 0 && device.browser !== "" ? browserVer !== void 0 ? `${device.browser} ${browserVer}` : device.browser : "";
			const platformVer = shortVer(device.platformVersion);
			const platform = device.platform !== void 0 && device.platform !== "" ? platformVer !== void 0 ? `${device.platform} ${platformVer}` : device.platform : "";
			const model = device.model ?? "";
			if (model !== "" && browser !== "") return `${model} · ${browser}`;
			if (model !== "" && platform !== "") return `${model} · ${platform}`;
			if (browser !== "" && platform !== "") return `${browser} · ${platform}`;
			if (browser !== "") return browser;
			if (platform !== "") return platform;
			if (model !== "") return model;
			return t("remote.deviceUnknown", void 0, locale);
		}
		/**
		* Secondary line of a device row. A loopback-adopted row's ledger record
		* carries the lifetime of its `dsh_sid` cookie, but that cookie does not bound
		* the implicit loopback trust: when it expires the browser is adopted again on
		* its next handshake while loopback login stays off. Printing that date on a
		* 「本机免登录」 row would therefore claim an expiry that does not exist, and
		* `createdAt` is an adoption timestamp rather than a login.
		*/
		function deviceMeta(device, format = formatDateTime, locale) {
			const who = device.current ? t("remote.deviceWhoCurrent", void 0, locale) : device.origin === "loopback" ? t("remote.deviceWhoLoopback", void 0, locale) : t("remote.deviceWhoOther", void 0, locale);
			if (device.origin === "loopback") return t("remote.deviceMetaLoopback", {
				who,
				created: format(device.createdAt)
			}, locale);
			return t("remote.deviceMetaNormal", {
				who,
				created: format(device.createdAt),
				expires: format(device.expiresAt)
			}, locale);
		}
		/** Display a pairing code in two groups, matching the login page. */
		function formatPairingCode(code) {
			return code.length === 8 ? `${code.slice(0, 4)} ${code.slice(4)}` : code;
		}
		/** Keep only well-formed pairing rows from a server answer. */
		function pairingRequestsOf(raw) {
			if (!Array.isArray(raw)) return [];
			const rows = [];
			for (const entry of raw) {
				if (typeof entry !== "object" || entry === null) continue;
				const value = entry;
				if (typeof value.id !== "string" || typeof value.code !== "string" || typeof value.expiresInMs !== "number") continue;
				rows.push({
					id: value.id,
					code: value.code,
					sourceIp: typeof value.sourceIp === "string" ? value.sourceIp : null,
					expiresInMs: Math.max(0, value.expiresInMs)
				});
			}
			return rows;
		}
		/** Normalize an absolute HTTP(S) root to a trailing-slash URL. */
		function normalizeBase(raw) {
			try {
				const url = new URL(raw);
				if (url.protocol !== "http:" && url.protocol !== "https:") return void 0;
				url.search = "";
				url.hash = "";
				if (!url.pathname.endsWith("/")) url.pathname += "/";
				return url;
			} catch {
				return;
			}
		}
		function baseFromLocation() {
			if (typeof window === "undefined") return void 0;
			return normalizeBase(`${window.location.origin}/`);
		}
		/** Whether a hostname cannot be reached by another device. */
		function isUnusableHost(hostname) {
			let host = hostname.toLowerCase();
			if (host.endsWith(".")) host = host.slice(0, -1);
			if (host.startsWith("[") && host.endsWith("]")) host = host.slice(1, -1);
			if (host === "localhost" || host.endsWith(".localhost") || host === "0.0.0.0" || host.startsWith("127.")) return true;
			if (host === "::" || host === "::1" || /^0+(?::0+){7}$/.test(host)) return true;
			if (host.startsWith("::ffff:")) {
				const tail = host.slice(7);
				if (tail.startsWith("127.")) return true;
				const groups = tail.split(":");
				if (groups.length === 2 && /^7f[0-9a-f]{2}$/.test(groups[0] ?? "") && /^[0-9a-f]{1,4}$/.test(groups[1] ?? "")) return true;
			}
			return false;
		}
		async function copyText(text) {
			try {
				if (typeof navigator !== "undefined" && navigator.clipboard !== void 0) {
					await navigator.clipboard.writeText(text);
					return true;
				}
			} catch {}
			const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
			let area;
			try {
				area = document.createElement("textarea");
				area.value = text;
				area.setAttribute("readonly", "");
				area.style.position = "fixed";
				area.style.opacity = "0";
				document.body.appendChild(area);
				area.select();
				return typeof document.execCommand === "function" && document.execCommand("copy");
			} catch {
				return false;
			} finally {
				area?.remove();
				previousFocus?.focus?.();
			}
		}
		function Notice({ notice }) {
			if (notice === void 0) return null;
			const className = notice.kind === "success" ? "dsh-wsa-notice dsh-wsa-notice--success" : notice.kind === "error" ? "dsh-wsa-notice dsh-wsa-notice--error" : "dsh-wsa-notice dsh-wsa-notice--info";
			return /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
				className,
				role: notice.kind === "error" ? "alert" : "status",
				children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { children: notice.text })
			});
		}
		/**
		* Render the remote-access tab content.
		* @param props - active-tab flag and whether admin registration is still pending.
		* @returns the address card, invitation card and device list.
		*/
		function RemoteAccessPanel({ active, registrationPending }) {
			const locale = useUiLocale();
			const t$3 = useT();
			const [data, setData] = (0, react.useState)(void 0);
			const [adopted, setAdopted] = (0, react.useState)(false);
			const [loadError, setLoadError] = (0, react.useState)(void 0);
			const [reloadToken, setReloadToken] = (0, react.useState)(0);
			const [invite, setInvite] = (0, react.useState)(void 0);
			const [now, setNow] = (0, react.useState)(() => Date.now());
			const [notice, setNotice] = (0, react.useState)(void 0);
			const [pairing, setPairing] = (0, react.useState)(void 0);
			const [pairingError, setPairingError] = (0, react.useState)(void 0);
			const [pairingReload, setPairingReload] = (0, react.useState)(0);
			const [pairingBusy, setPairingBusy] = (0, react.useState)(void 0);
			const [confirmingDevice, setConfirmingDevice] = (0, react.useState)(void 0);
			const [busy, setBusy] = (0, react.useState)(null);
			const noticeTimer = (0, react.useRef)(void 0);
			const showNotice = (0, react.useCallback)((next) => {
				if (noticeTimer.current !== void 0) {
					window.clearTimeout(noticeTimer.current);
					noticeTimer.current = void 0;
				}
				setNotice(next);
				if (next !== void 0) noticeTimer.current = window.setTimeout(() => {
					noticeTimer.current = void 0;
					setNotice(void 0);
				}, NOTICE_MS);
			}, []);
			(0, react.useEffect)(() => {
				return () => {
					if (noticeTimer.current !== void 0) window.clearTimeout(noticeTimer.current);
				};
			}, []);
			(0, react.useEffect)(() => {
				if (!active) return;
				let cancelled = false;
				let inFlight = false;
				let current;
				const load = async () => {
					if (inFlight) return;
					inFlight = true;
					const controller = new AbortController();
					current = controller;
					const timeout = window.setTimeout(() => {
						controller.abort();
					}, REQUEST_TIMEOUT_MS);
					try {
						const res = await fetch("/api/remote/access", {
							cache: "no-store",
							headers: localeFetchHeaders(),
							signal: controller.signal
						});
						if (res.status === 401) {
							if (!cancelled) setLoadError(t("remote.loadExpired", void 0, locale));
							return;
						}
						if (!res.ok) throw new Error(`HTTP ${res.status}`);
						const next = await res.json();
						if (cancelled) return;
						setData(next);
						setAdopted(next.adopted === true);
						setLoadError(void 0);
					} catch (error) {
						if (cancelled) return;
						if (error instanceof DOMException && error.name === "AbortError") {
							setLoadError(t("remote.loadTimeout", void 0, locale));
							return;
						}
						setLoadError(t("remote.loadFailed", void 0, locale));
					} finally {
						window.clearTimeout(timeout);
						if (current === controller) current = void 0;
						inFlight = false;
					}
				};
				load();
				const timer = window.setInterval(() => {
					load();
				}, ACCESS_POLL_MS);
				return () => {
					cancelled = true;
					current?.abort();
					window.clearInterval(timer);
				};
			}, [
				active,
				reloadToken,
				locale
			]);
			(0, react.useEffect)(() => {
				if (!active) return;
				setNow(Date.now());
				const interval = window.setInterval(() => setNow(Date.now()), 500);
				return () => {
					window.clearInterval(interval);
				};
			}, [active]);
			(0, react.useEffect)(() => {
				if (invite === void 0) return;
				const timeout = window.setTimeout(() => {
					setInvite((current) => current === invite ? void 0 : current);
					showNotice({
						area: "invite",
						kind: "info",
						text: t("remote.inviteExpired", void 0, locale)
					});
				}, Math.max(0, invite.expiresAt - Date.now()));
				return () => {
					window.clearTimeout(timeout);
				};
			}, [
				invite,
				showNotice,
				locale
			]);
			(0, react.useEffect)(() => {
				if (!active) return;
				let cancelled = false;
				let inFlight = false;
				let current;
				let timer;
				const schedule = (delay) => {
					if (cancelled) return;
					if (timer !== void 0) window.clearTimeout(timer);
					timer = window.setTimeout(() => {
						load();
					}, Math.max(1e3, delay));
				};
				async function load() {
					if (inFlight || cancelled) return;
					inFlight = true;
					const controller = new AbortController();
					current = controller;
					const timeout = window.setTimeout(() => {
						controller.abort();
					}, REQUEST_TIMEOUT_MS);
					try {
						const res = await fetch("/api/remote/pairing", {
							cache: "no-store",
							headers: localeFetchHeaders(),
							signal: controller.signal
						});
						if (cancelled) return;
						if (res.status === 401) {
							setPairing(void 0);
							setPairingError(t("remote.loadExpired", void 0, locale));
							schedule(PAIRING_POLL_MS);
							return;
						}
						if (!res.ok) throw new Error(`HTTP ${res.status}`);
						const body = await res.json();
						if (cancelled) return;
						setPairing({
							requests: pairingRequestsOf(body.requests),
							fetchedAt: Date.now()
						});
						setPairingError(void 0);
						schedule(typeof body.pollIntervalMs === "number" && Number.isFinite(body.pollIntervalMs) && body.pollIntervalMs >= 1e3 ? body.pollIntervalMs : PAIRING_POLL_MS);
					} catch (error) {
						if (cancelled) return;
						setPairing(void 0);
						if (error instanceof DOMException && error.name === "AbortError") setPairingError(t("remote.pairingLoadTimeout", void 0, locale));
						else setPairingError(t("remote.pairingLoadFailed", void 0, locale));
						schedule(PAIRING_POLL_MS);
					} finally {
						window.clearTimeout(timeout);
						if (current === controller) current = void 0;
						inFlight = false;
					}
				}
				load();
				return () => {
					cancelled = true;
					current?.abort();
					if (timer !== void 0) window.clearTimeout(timer);
				};
			}, [
				active,
				pairingReload,
				locale
			]);
			const base = normalizeBase(data?.publicUrl ?? "") ?? baseFromLocation();
			const usableBase = base !== void 0 && !isUnusableHost(base.hostname);
			const baseWarning = base === void 0 ? t$3("remote.addressUnparsed") : !usableBase ? t$3("remote.addressUnusable") : void 0;
			const httpWarning = base?.protocol === "http:";
			const reload = (0, react.useCallback)(() => {
				setLoadError(void 0);
				setReloadToken((value) => value + 1);
			}, []);
			const reloadPairing = (0, react.useCallback)(() => {
				setPairingError(void 0);
				setPairingReload((value) => value + 1);
			}, []);
			const pairingRemainingMs = (request) => {
				if (pairing === void 0) return 0;
				return Math.max(0, request.expiresInMs - (now - pairing.fetchedAt));
			};
			const decidePairing = (0, react.useCallback)(async (request, decision) => {
				if (pairingBusy !== void 0 || busy !== null) return;
				setPairingBusy(request.id);
				showNotice(void 0);
				const controller = new AbortController();
				const timeout = window.setTimeout(() => {
					controller.abort();
				}, REQUEST_TIMEOUT_MS);
				try {
					const res = await fetch("/api/remote/pairing/decide", {
						method: "POST",
						headers: localeFetchHeaders({ "content-type": "application/json" }),
						body: JSON.stringify({
							id: request.id,
							decision
						}),
						signal: controller.signal
					});
					const body = await res.json().catch(() => ({}));
					if (!res.ok || typeof body.result !== "string") {
						showNotice({
							area: "pairing",
							kind: "error",
							text: typeof body.error === "string" ? body.error : t("remote.pairingDecideFailed", void 0, locale)
						});
						setPairingReload((value) => value + 1);
						return;
					}
					setPairing((current) => current === void 0 ? current : {
						...current,
						requests: current.requests.filter((row) => row.id !== request.id)
					});
					if (body.result === "approved" || body.result === "denied") showNotice({
						area: "pairing",
						kind: body.result === "approved" ? "success" : "info",
						text: t(body.result === "approved" ? "remote.pairingApproved" : "remote.pairingDenied", void 0, locale)
					});
					else showNotice({
						area: "pairing",
						kind: "info",
						text: t("remote.pairingGone", void 0, locale)
					});
					setPairingReload((value) => value + 1);
				} catch {
					showNotice({
						area: "pairing",
						kind: "error",
						text: t("remote.pairingDecideFailed", void 0, locale)
					});
					setPairingReload((value) => value + 1);
				} finally {
					window.clearTimeout(timeout);
					setPairingBusy(void 0);
				}
			}, [
				busy,
				pairingBusy,
				showNotice,
				locale
			]);
			const generateInvite = (0, react.useCallback)(async () => {
				if (busy !== null || !usableBase || base === void 0 || registrationPending) return;
				setBusy("invite");
				showNotice(void 0);
				try {
					const res = await fetch("/api/remote/invite", {
						method: "POST",
						headers: localeFetchHeaders({ "content-type": "application/json" }),
						body: "{}"
					});
					const body = await res.json().catch(() => ({}));
					if (!res.ok || typeof body.token !== "string" || body.token === "" || typeof body.ttlMs !== "number" || !Number.isFinite(body.ttlMs) || body.ttlMs <= 0) {
						showNotice({
							area: "invite",
							kind: "error",
							text: typeof body.error === "string" ? body.error : t("remote.inviteCreateFailed", void 0, locale)
						});
						return;
					}
					const url = new URL("login", base).href + "#invite=" + body.token;
					setInvite({
						url,
						expiresAt: Date.now() + body.ttlMs
					});
					setNow(Date.now());
					setConfirmingDevice(void 0);
				} catch {
					showNotice({
						area: "invite",
						kind: "error",
						text: t("remote.inviteCreateFailed", void 0, locale)
					});
				} finally {
					setBusy(null);
				}
			}, [
				busy,
				usableBase,
				base,
				registrationPending,
				showNotice,
				locale
			]);
			const cancelInvite = (0, react.useCallback)(async () => {
				if (busy !== null) return;
				setBusy("cancel");
				try {
					if (!(await fetch("/api/remote/invite/cancel", {
						method: "POST",
						headers: localeFetchHeaders({ "content-type": "application/json" }),
						body: "{}"
					})).ok) {
						showNotice({
							area: "invite",
							kind: "error",
							text: t("remote.inviteCancelFailed", void 0, locale)
						});
						return;
					}
					setInvite(void 0);
					showNotice({
						area: "invite",
						kind: "info",
						text: t("remote.inviteCancelled", void 0, locale)
					});
				} catch {
					showNotice({
						area: "invite",
						kind: "error",
						text: t("remote.inviteCancelFailed", void 0, locale)
					});
				} finally {
					setBusy(null);
				}
			}, [
				busy,
				showNotice,
				locale
			]);
			const copy = (0, react.useCallback)(async (area, text, success) => {
				const copied = await copyText(text);
				showNotice({
					area,
					kind: copied ? "success" : "error",
					text: copied ? success : t("remote.copyFailed", void 0, locale)
				});
			}, [showNotice, locale]);
			const revokeDevice = (0, react.useCallback)(async (device) => {
				if (busy !== null) return;
				setBusy("revoke");
				setConfirmingDevice(void 0);
				try {
					const res = await fetch("/api/remote/devices/revoke", {
						method: "POST",
						headers: localeFetchHeaders({ "content-type": "application/json" }),
						body: JSON.stringify({ id: device.id })
					});
					const body = await res.json().catch(() => ({}));
					if (!res.ok) {
						showNotice({
							area: "devices",
							kind: "error",
							text: typeof body.error === "string" ? body.error : t("remote.deviceLogoutFailed", void 0, locale)
						});
						return;
					}
					showNotice({
						area: "devices",
						kind: "success",
						text: t("remote.deviceLogoutOk", { device: deviceLabel(device, locale) }, locale)
					});
					reload();
				} catch {
					showNotice({
						area: "devices",
						kind: "error",
						text: t("remote.deviceLogoutFailed", void 0, locale)
					});
				} finally {
					setBusy(null);
				}
			}, [
				busy,
				reload,
				showNotice,
				locale
			]);
			const loading = data === void 0 && loadError === void 0;
			const remainingMs = invite === void 0 ? 0 : invite.expiresAt - now;
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
				className: "dsh-wsa-access",
				children: [
					loadError !== void 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
						className: "dsh-wsa-notice dsh-wsa-notice--error",
						role: "alert",
						children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { children: loadError }), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
							type: "button",
							className: "dsh-wsa-btn dsh-wsa-btn--outline dsh-wsa-btn--sm",
							onClick: reload,
							children: t$3("common.retry")
						})]
					}),
					loading && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
						className: "dsh-wsa-list",
						children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
							className: "dsh-wsa-row",
							children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
								className: "dsh-wsa-row-body",
								children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
									className: "dsh-wsa-row-label",
									children: t$3("remote.loading")
								})
							})
						})
					}),
					data !== void 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsxs)(react_jsx_runtime.Fragment, { children: [
						/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("section", {
							className: "dsh-wsa-group",
							children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
								className: "dsh-wsa-group-head",
								children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("h2", {
									className: "dsh-wsa-group-title",
									children: t$3("remote.addressTitle")
								}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
									type: "button",
									className: "dsh-wsa-btn dsh-wsa-btn--subtle dsh-wsa-btn--sm",
									onClick: reload,
									children: t$3("common.refresh")
								})]
							}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
								className: "dsh-wsa-list",
								children: /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
									className: "dsh-wsa-row-stack",
									children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
										className: "dsh-wsa-row-main",
										children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
											className: "dsh-wsa-row-body",
											children: [
												/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
													className: "dsh-wsa-row-label",
													children: data.publicUrl !== void 0 ? t$3("remote.addressPublic") : t$3("remote.addressCurrent")
												}),
												/* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
													className: "dsh-wsa-row-desc",
													children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)("code", {
														className: "dsh-wsa-code",
														children: base?.href ?? t$3("remote.addressUnparsed")
													})
												}),
												baseWarning !== void 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
													className: "dsh-wsa-access-warning",
													children: baseWarning
												}),
												httpWarning && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
													className: "dsh-wsa-access-warning",
													children: t$3("remote.addressHttpWarn")
												})
											]
										}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
											className: "dsh-wsa-row-control",
											children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
												type: "button",
												className: "dsh-wsa-btn dsh-wsa-btn--outline dsh-wsa-btn--sm",
												disabled: base === void 0,
												onClick: () => {
													if (base !== void 0) copy("address", base.href, t$3("remote.addressCopied"));
												},
												children: t$3("remote.addressCopy")
											})
										})]
									}), notice?.area === "address" && /* @__PURE__ */ (0, react_jsx_runtime.jsx)(Notice, { notice })]
								})
							})]
						}),
						/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("section", {
							className: "dsh-wsa-group",
							children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("h2", {
								className: "dsh-wsa-group-title",
								children: t$3("remote.inviteTitle")
							}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
								className: "dsh-wsa-list",
								children: /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
									className: "dsh-wsa-row-stack",
									children: [
										/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
											className: "dsh-wsa-row-main",
											children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
												className: "dsh-wsa-row-body",
												children: [
													/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
														className: "dsh-wsa-row-label",
														children: t$3("remote.inviteLabel")
													}),
													/* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
														className: "dsh-wsa-row-desc",
														children: t$3("remote.inviteDesc")
													}),
													registrationPending && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
														className: "dsh-wsa-row-hint",
														children: t$3("remote.inviteNeedsAdmin")
													}),
													!usableBase && !registrationPending && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
														className: "dsh-wsa-row-hint",
														children: t$3("remote.inviteBadAddress")
													})
												]
											}), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
												className: "dsh-wsa-row-control",
												children: [invite !== void 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
													type: "button",
													className: "dsh-wsa-btn dsh-wsa-btn--subtle dsh-wsa-btn--sm",
													disabled: busy !== null,
													onClick: () => {
														cancelInvite();
													},
													children: t$3("common.cancel")
												}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
													type: "button",
													className: "dsh-wsa-btn dsh-wsa-btn--primary dsh-wsa-btn--sm",
													disabled: busy !== null || !usableBase || registrationPending,
													onClick: () => {
														generateInvite();
													},
													children: busy === "invite" ? t$3("remote.inviteGenerating") : invite !== void 0 ? t$3("remote.inviteRegenerate") : t$3("remote.inviteGenerate")
												})]
											})]
										}),
										invite !== void 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
											className: "dsh-wsa-invite",
											children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
												className: "dsh-wsa-invite-qr",
												role: "img",
												"aria-label": t$3("remote.inviteQrAria"),
												children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)(QRCodeSVG, {
													value: invite.url,
													size: 196,
													marginSize: 3,
													level: "M",
													bgColor: "#ffffff",
													fgColor: "#111111",
													"aria-hidden": "true"
												})
											}), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
												className: "dsh-wsa-invite-body",
												children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
													className: "dsh-wsa-invite-countdown",
													children: (() => {
														const [before = "", after = ""] = t("remote.inviteRemaining", { remaining: "\0" }, locale).split("\0");
														return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)(react_jsx_runtime.Fragment, { children: [
															before,
															/* @__PURE__ */ (0, react_jsx_runtime.jsx)("strong", { children: formatRemaining(remainingMs) }),
															after
														] });
													})()
												}), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
													className: "dsh-wsa-invite-linkrow",
													children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("code", {
														className: "dsh-wsa-invite-link",
														children: invite.url
													}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
														type: "button",
														className: "dsh-wsa-btn dsh-wsa-btn--outline dsh-wsa-btn--sm",
														onClick: () => {
															copy("invite", invite.url, t$3("remote.inviteCopied"));
														},
														children: t$3("remote.inviteCopy")
													})]
												})]
											})]
										}),
										notice?.area === "invite" && /* @__PURE__ */ (0, react_jsx_runtime.jsx)(Notice, { notice })
									]
								})
							})]
						}),
						/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("section", {
							className: "dsh-wsa-group",
							children: [
								/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
									className: "dsh-wsa-group-head",
									children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("h2", {
										className: "dsh-wsa-group-title",
										children: t$3("remote.pairingTitle")
									}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
										type: "button",
										className: "dsh-wsa-btn dsh-wsa-btn--subtle dsh-wsa-btn--sm",
										onClick: reloadPairing,
										children: t$3("common.refresh")
									})]
								}),
								notice?.area === "pairing" && /* @__PURE__ */ (0, react_jsx_runtime.jsx)(Notice, { notice }),
								/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
									className: "dsh-wsa-list",
									children: [
										/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
											className: "dsh-wsa-row-stack",
											children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
												className: "dsh-wsa-row-main",
												children: /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
													className: "dsh-wsa-row-body",
													children: [
														/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
															className: "dsh-wsa-row-label",
															children: t$3("remote.pairingLabel")
														}),
														/* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
															className: "dsh-wsa-row-desc",
															children: t$3("remote.pairingDesc")
														}),
														registrationPending && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
															className: "dsh-wsa-row-hint",
															children: t$3("remote.pairingNeedsAdmin")
														}),
														pairingError !== void 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
															className: "dsh-wsa-notice dsh-wsa-notice--error",
															role: "alert",
															children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { children: pairingError }), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
																type: "button",
																className: "dsh-wsa-btn dsh-wsa-btn--outline dsh-wsa-btn--sm",
																onClick: reloadPairing,
																children: t$3("common.retry")
															})]
														}),
														pairing !== void 0 && pairing.requests.length > 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
															className: "dsh-wsa-access-warning",
															children: t$3("remote.pairingWarn")
														})
													]
												})
											})
										}),
										pairing !== void 0 && pairing.requests.length === 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
											className: "dsh-wsa-row",
											children: /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
												className: "dsh-wsa-row-body",
												children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
													className: "dsh-wsa-row-label",
													children: t$3("remote.pairingEmptyTitle")
												}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
													className: "dsh-wsa-row-desc",
													children: t$3("remote.pairingEmptyDesc")
												})]
											})
										}),
										pairing !== void 0 && pairing.requests.map((request) => /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
											className: "dsh-wsa-row",
											children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
												className: "dsh-wsa-row-body",
												children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
													className: "dsh-wsa-device-title",
													children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("code", {
														className: "dsh-wsa-pairing-code",
														children: formatPairingCode(request.code)
													}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
														className: "dsh-wsa-tag dsh-wsa-tag--current",
														children: t$3("remote.pairingWaiting")
													})]
												}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
													className: "dsh-wsa-row-desc",
													children: t$3("remote.pairingMeta", {
														ip: request.sourceIp ?? t$3("remote.pairingUnknownIp"),
														remaining: formatRemaining(pairingRemainingMs(request))
													})
												})]
											}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
												className: "dsh-wsa-row-control",
												children: /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", {
													className: "dsh-wsa-btn-group",
													children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
														type: "button",
														className: "dsh-wsa-btn dsh-wsa-btn--outline dsh-wsa-btn--sm",
														disabled: pairingBusy !== void 0 || busy !== null,
														onClick: () => {
															decidePairing(request, "deny");
														},
														children: t$3("remote.pairingDeny")
													}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
														type: "button",
														className: "dsh-wsa-btn dsh-wsa-btn--primary dsh-wsa-btn--sm",
														disabled: pairingBusy !== void 0 || busy !== null,
														onClick: () => {
															decidePairing(request, "allow");
														},
														children: pairingBusy === request.id ? t$3("remote.pairingProcessing") : t$3("remote.pairingApprove")
													})]
												})
											})]
										}, request.id))
									]
								})
							]
						}),
						/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("section", {
							className: "dsh-wsa-group",
							children: [
								/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
									className: "dsh-wsa-group-head",
									children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("h2", {
										className: "dsh-wsa-group-title",
										children: t$3("remote.devicesTitle")
									}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
										type: "button",
										className: "dsh-wsa-btn dsh-wsa-btn--subtle dsh-wsa-btn--sm",
										onClick: reload,
										children: t$3("common.refresh")
									})]
								}),
								notice?.area === "devices" && /* @__PURE__ */ (0, react_jsx_runtime.jsx)(Notice, { notice }),
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
									className: "dsh-wsa-list",
									children: data.devices.length === 0 ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
										className: "dsh-wsa-row",
										children: /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
											className: "dsh-wsa-row-body",
											children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
												className: "dsh-wsa-row-label",
												children: t$3("remote.devicesEmptyTitle")
											}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
												className: "dsh-wsa-row-desc",
												children: t$3("remote.devicesEmptyDesc")
											})]
										})
									}) : data.devices.map((device) => {
										const loopback = device.origin === "loopback";
										const label = deviceLabel(device, locale);
										return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
											className: "dsh-wsa-row",
											children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
												className: "dsh-wsa-row-body",
												children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
													className: "dsh-wsa-device-title",
													children: [
														/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
															className: "dsh-wsa-row-label",
															children: label
														}),
														device.current && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
															className: "dsh-wsa-tag dsh-wsa-tag--current",
															children: t$3("remote.deviceCurrent")
														}),
														loopback && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
															className: "dsh-wsa-tag dsh-wsa-tag--loopback",
															children: t$3("remote.deviceLoopbackTag")
														}),
														/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
															className: `dsh-wsa-tag ${device.online ? "dsh-wsa-tag--online" : "dsh-wsa-tag--offline"}`,
															children: device.online ? t$3("remote.deviceOnline") : t$3("remote.deviceOffline")
														})
													]
												}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
													className: "dsh-wsa-row-desc",
													children: deviceMeta(device, (ms) => formatDateTime(ms, locale), locale)
												})]
											}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
												className: "dsh-wsa-row-control",
												children: !device.current && !loopback && (confirmingDevice === device.id ? /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", {
													className: "dsh-wsa-btn-group",
													children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
														type: "button",
														className: "dsh-wsa-btn dsh-wsa-btn--outline dsh-wsa-btn--sm",
														"aria-label": t$3("remote.deviceCancelLogoutAria", { device: label }),
														onClick: () => setConfirmingDevice(void 0),
														children: t$3("common.cancel")
													}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
														type: "button",
														className: "dsh-wsa-btn dsh-wsa-btn--danger dsh-wsa-btn--sm",
														"aria-label": t$3("remote.deviceConfirmLogoutAria", { device: label }),
														disabled: busy !== null,
														onClick: () => {
															revokeDevice(device);
														},
														children: t$3("remote.deviceConfirmLogout")
													})]
												}) : /* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
													type: "button",
													className: "dsh-wsa-btn dsh-wsa-btn--danger-outline dsh-wsa-btn--sm",
													"aria-label": t$3("remote.deviceLogoutAria", { device: label }),
													disabled: busy !== null,
													onClick: () => setConfirmingDevice(device.id),
													children: t$3("remote.deviceLogout")
												}))
											})]
										}, device.id);
									})
								}),
								adopted && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
									className: "dsh-wsa-row-hint",
									children: t$3("remote.adoptedNotice")
								}),
								data.devices.some((device) => device.origin === "loopback") && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
									className: "dsh-wsa-row-hint",
									children: t$3("remote.loopbackHint")
								}),
								!data.currentManaged && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
									className: "dsh-wsa-row-hint",
									children: t$3("remote.unmanagedHint")
								})
							]
						})
					] })
				]
			});
		}
		// src/client/remote-connection-takeover.tsx
		/**
		* Takeover panel for the official “Remote connection” settings section.
		*
		* Replacing the official content slot keeps the official navigation entry
		* visible while this package owns the remote-access flow. The official
		* Device management extension is shadowed in its list slot by
		* `EmptyRemoteConnectionExtension`; this component stays purely presentational.
		* Its unlock button temporarily exposes the official panel for the current
		* page view; re-locking is handled by the slot registrar when the section
		* unmounts.
		*/
		/**
		* Pure presentational view for the takeover notice (hook-free for direct tests).
		*/
		function RemoteConnectionTakeoverView({ onUnlock, locale } = {}) {
			const t$2 = (key) => t(key, void 0, locale);
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("section", {
				className: "dsh-wsa-rc-takeover",
				"aria-labelledby": "dsh-wsa-rc-takeover-title",
				children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
					className: "dsh-wsa-rc-takeover-icon",
					"aria-hidden": "true",
					children: /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("svg", {
						width: "20",
						height: "20",
						viewBox: "0 0 24 24",
						fill: "none",
						children: [
							/* @__PURE__ */ (0, react_jsx_runtime.jsx)("rect", {
								x: "5",
								y: "10",
								width: "14",
								height: "10",
								rx: "2.5",
								stroke: "currentColor",
								strokeWidth: "1.5"
							}),
							/* @__PURE__ */ (0, react_jsx_runtime.jsx)("path", {
								d: "M8.5 10V7.5a3.5 3.5 0 0 1 7 0V10",
								stroke: "currentColor",
								strokeWidth: "1.5"
							}),
							/* @__PURE__ */ (0, react_jsx_runtime.jsx)("circle", {
								cx: "12",
								cy: "15",
								r: "1.2",
								fill: "currentColor"
							})
						]
					})
				}), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
					className: "dsh-wsa-rc-takeover-body",
					children: [
						/* @__PURE__ */ (0, react_jsx_runtime.jsx)("h2", {
							id: "dsh-wsa-rc-takeover-title",
							className: "dsh-wsa-rc-takeover-title",
							children: t$2("takeover.title")
						}),
						/* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
							className: "dsh-wsa-rc-takeover-copy",
							children: t$2("takeover.copy")
						}),
						/* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
							className: "dsh-wsa-rc-takeover-note",
							children: t$2("takeover.note")
						}),
						/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
							className: "dsh-wsa-rc-takeover-actions",
							children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
								type: "button",
								className: "dsh-wsa-btn dsh-wsa-btn--sm dsh-wsa-btn--warn-outline",
								onClick: () => onUnlock?.(),
								disabled: onUnlock === void 0,
								children: t$2("takeover.unlock")
							}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
								className: "dsh-wsa-rc-takeover-hint",
								children: t$2("takeover.hint")
							})]
						})
					]
				})]
			});
		}
		/**
		* Render the takeover notice in place of the official Remote connection panel.
		* @param props - invoked when the owner chooses the temporary unlock action.
		* @returns The visible substitution for the official settings content.
		*/
		function RemoteConnectionTakeover({ onUnlock } = {}) {
			const locale = useUiLocale();
			return /* @__PURE__ */ (0, react_jsx_runtime.jsx)(RemoteConnectionTakeoverView, {
				onUnlock,
				locale
			});
		}
		/**
		* Invisible extension that stays mounted while the official Remote connection
		* section is visible, including after unlocking. Leaving the section (switching
		* settings tabs or closing settings) runs the effect cleanup, which re-arms the
		* takeover for the next visit.
		* @param props - re-arm callback supplied by the slot registration.
		* @returns nothing; this entry only observes the section lifecycle.
		*/
		function TakeoverSectionSentinel({ onLeave } = {}) {
			(0, react.useEffect)(() => () => {
				onLeave?.();
			}, [onLeave]);
			return null;
		}
		// src/client/remote-connection-slot.ts
		/**
		* Structural client-slot registration for taking over the official Remote
		* connection settings panel.
		*
		* DSH 0.3.0+ ships `settings.remoteConnection.content` as a single-root slot
		* owned by `@deepseek-ai/dsh-client-remote-connection`. Its default panel is
		* registered at priority 0; a lower priority replaces it while the shell keeps
		* the official navigation entry. The slot declaration lives in another
		* plugin's client bundle, so this package does not depend on its types: the
		* registrar is read structurally and `slots.inject` waits for the declaration
		* at runtime. On DSH versions without this slot the callback never runs.
		*
		* The official device-management card is a list entry with id `devices` in
		* the sibling `settings.remoteConnection.extensions` slot. A list slot lets
		* an entry shadow another entry of the same id at a lower priority, so a
		* null component at priority -1 hides only that official card and leaves
		* third-party extensions in the same slot visible.
		*
		* Unlocking is temporary and local to the current page view: the content
		* entry and the devices shadow are disposed so the official panel and device
		* card render, while an invisible sentinel stays in the extensions list. When
		* that section unmounts (leaving or closing settings), the sentinel re-arms
		* the takeover, so the next visit shows the notice again. A page reload resets
		* the in-memory state and also restores the takeover.
		*/
		/** Slot key of the official Remote connection panel content. */
		const REMOTE_CONNECTION_CONTENT_SLOT = "settings.remoteConnection.content";
		/** Slot key of the options appended after the official Remote connection panel. */
		const REMOTE_CONNECTION_EXTENSIONS_SLOT = "settings.remoteConnection.extensions";
		/** The official Device management extension entry's id. */
		const REMOTE_CONNECTION_DEVICE_EXTENSION_ID = "devices";
		/** Hidden lifecycle entry that re-arms the takeover after leaving the section. */
		const REMOTE_CONNECTION_SENTINEL_ID = "dsh-web-startup-auth.takeover-sentinel";
		/** Rendered after the official and third-party extensions. */
		const REMOTE_CONNECTION_SENTINEL_ORDER = 1e3;
		/** Component that shadows the official Device management extension. */
		function EmptyRemoteConnectionExtension() {
			return null;
		}
		/** Read a registration disposer without assuming the registrar's return value. */
		function toDisposer(value) {
			return typeof value === "function" ? value : void 0;
		}
		/**
		* Replace the official Remote connection panel with our takeover view, shadow
		* the official Device management extension and keep a hidden lifecycle
		* sentinel for temporary unlock. Registrations wait for their slot declarations
		* and are re-armed when the official settings section mounts again.
		* @param slots - Client `slots` service.
		* @param component - React component rendered in place of the official panel.
		* @param onError - Called when a registration is refused (for example, a
		* priority conflict); the remaining registration still proceeds.
		*/
		function registerRemoteConnectionTakeover(slots, component, onError) {
			let locked = true;
			const content = {
				declared: false,
				dispose: void 0
			};
			const devices = {
				declared: false,
				dispose: void 0
			};
			const sentinel = {
				declared: false,
				dispose: void 0
			};
			const clear = (slot, state) => {
				const dispose = state.dispose;
				state.dispose = void 0;
				if (dispose === void 0) return;
				try {
					dispose();
				} catch (error) {
					onError?.(slot, error);
				}
			};
			const add = (slot, state, spec, entry) => {
				if (state.dispose !== void 0 || !state.declared) return;
				try {
					state.dispose = toDisposer(slots.register(spec, entry));
				} catch (error) {
					state.dispose = void 0;
					onError?.(slot, error);
				}
			};
			const ensureContent = () => {
				if (!locked) return;
				add(REMOTE_CONNECTION_CONTENT_SLOT, content, {
					name: REMOTE_CONNECTION_CONTENT_SLOT,
					priority: -1,
					inject: () => ({ onUnlock: unlock })
				}, component);
			};
			const ensureDevices = () => {
				if (!locked) return;
				add(REMOTE_CONNECTION_EXTENSIONS_SLOT, devices, {
					name: REMOTE_CONNECTION_EXTENSIONS_SLOT,
					id: REMOTE_CONNECTION_DEVICE_EXTENSION_ID,
					priority: -1
				}, EmptyRemoteConnectionExtension);
			};
			const ensureSentinel = () => {
				add(REMOTE_CONNECTION_EXTENSIONS_SLOT, sentinel, {
					name: REMOTE_CONNECTION_EXTENSIONS_SLOT,
					id: REMOTE_CONNECTION_SENTINEL_ID,
					order: REMOTE_CONNECTION_SENTINEL_ORDER,
					inject: () => ({ onLeave: lock })
				}, TakeoverSectionSentinel);
			};
			/** Temporarily expose the official panel and its device-management card. */
			const unlock = () => {
				if (!locked) return;
				if (!sentinel.declared || sentinel.dispose === void 0) {
					onError?.(REMOTE_CONNECTION_EXTENSIONS_SLOT, /* @__PURE__ */ new Error("unlock requires the mounted takeover sentinel"));
					return;
				}
				locked = false;
				clear(REMOTE_CONNECTION_CONTENT_SLOT, content);
				clear(REMOTE_CONNECTION_EXTENSIONS_SLOT, devices);
			};
			/** Re-arm the takeover after the official settings section unmounts. */
			const lock = () => {
				if (locked) return;
				locked = true;
				ensureContent();
				ensureDevices();
			};
			const watch = (name, lifecycle) => {
				try {
					slots.inject(name, () => {
						try {
							return lifecycle();
						} catch (error) {
							onError?.(name, error);
							return;
						}
					});
				} catch (error) {
					onError?.(name, error);
				}
			};
			watch(REMOTE_CONNECTION_CONTENT_SLOT, () => {
				content.declared = true;
				ensureContent();
				return () => {
					content.declared = false;
					clear(REMOTE_CONNECTION_CONTENT_SLOT, content);
				};
			});
			watch(REMOTE_CONNECTION_EXTENSIONS_SLOT, () => {
				devices.declared = true;
				sentinel.declared = true;
				ensureDevices();
				ensureSentinel();
				return () => {
					devices.declared = false;
					sentinel.declared = false;
					clear(REMOTE_CONNECTION_EXTENSIONS_SLOT, devices);
					clear(REMOTE_CONNECTION_EXTENSIONS_SLOT, sentinel);
				};
			});
		}
		// src/client/index.tsx
		/**
		* Service required before the section can be registered. The settings
		* section ledger is contributed by the settings shell (`settings.section`
		* slot declaration); the bundle-load order is not a timing guarantee, so the
		* registration waits on the `slots` service instead.
		*
		* Note (0.1.2): the rc.8-0.1.1 `connection.isLoopback` override (both the
		* node-half tapIndex hook and this plugin's defensive re-apply) is GONE.
		* Upstream's real cookie authentication lets a remote browser into the UI,
		* but ui-settings still builds its settings mirror from
		* `connection.isLoopback` (`location.hostname`), so LAN browsers get a
		* `memory` mirror whose Models section reports "settings are unavailable in
		* this browser". The tapIndex hook sets `window.__DSH_TRANSPORT__` with
		* `ownsHost: true` instead — that makes connection report loopback without
		* rewriting the cordis service. No mirror guard is needed here.
		*/
		const inject = ["slots"];
		/** Stable registration id inside the settings section list. */
		const SECTION_ID = "auth";
		/** Marks a nav row whose glyph was already swapped, so neither React nor the observer loops. */
		const GLYPH_ATTR = "data-dsh-auth-nav-icon";
		/** Shield + check glyph, drawn in the shell's idiom: 16px grid, currentColor, no fill. */
		const SHIELD_GLYPH_MARKUP = "<svg viewBox=\"0 0 16 16\" fill=\"none\" xmlns=\"http://www.w3.org/2000/svg\"><path d=\"M8 1.4 L13.6 3.35 V7.9 C13.6 11.1 11.3 13.45 8 14.6 C4.7 13.45 2.4 11.1 2.4 7.9 V3.35 Z\" stroke=\"currentColor\" stroke-width=\"1.3\" stroke-linejoin=\"round\" /><path d=\"M5.3 7.9 L7.3 9.9 L10.8 6.2\" stroke=\"currentColor\" stroke-width=\"1.6\" stroke-linecap=\"round\" stroke-linejoin=\"round\" /></svg>";
		/** How long a status/action message stays visible. */
		const MESSAGE_MS = 5e3;
		/** Reads `/api/auth/status`; never rejects, so callers need no try/catch. */
		async function readStatus() {
			try {
				const res = await fetch("/api/auth/status", { headers: localeFetchHeaders() });
				if (!res.ok) return { failed: true };
				return { body: await res.json() };
			} catch {
				return { failed: true };
			}
		}
		/** Reads the loopback-login policy; `undefined` means "could not read". */
		async function readPolicy() {
			try {
				const res = await fetch("/api/auth/policy", { headers: localeFetchHeaders() });
				if (!res.ok) return void 0;
				const data = await res.json();
				return typeof data.requireLoopbackLogin === "boolean" ? data.requireLoopbackLogin : void 0;
			} catch {
				return;
			}
		}
		/** Reads the configured session lifetime; `undefined` means "could not read". */
		async function readSessionMaxAge() {
			try {
				const res = await fetch("/api/auth/session-max-age", { headers: localeFetchHeaders() });
				if (!res.ok) return void 0;
				const data = await res.json();
				return typeof data.days === "number" ? data.days : void 0;
			} catch {
				return;
			}
		}
		/** Reads the slider-puzzle switch; `undefined` means "could not read". */
		async function readSlideVerification() {
			try {
				const res = await fetch("/api/auth/challenge-policy", { headers: localeFetchHeaders() });
				if (!res.ok) return void 0;
				const data = await res.json();
				return typeof data.slideVerification === "boolean" ? data.slideVerification : void 0;
			} catch {
				return;
			}
		}
		/**
		* Reads the running plugin's version and repository link; `undefined` means
		* "could not read". The node half answers from its own `package.json`, so the
		* card cannot claim a version this server is not running.
		*/
		async function readAbout() {
			try {
				const res = await fetch("/api/auth/about", { headers: localeFetchHeaders() });
				if (!res.ok) return void 0;
				const data = await res.json();
				return {
					...typeof data.version === "string" ? { version: data.version } : {},
					...typeof data.repository === "string" ? { repository: data.repository } : {}
				};
			} catch {
				return;
			}
		}
		/**
		* Starts a read now — while this bundle initializes — and returns a taker that
		* hands the result out once.
		*
		* Why not at mount: a request born when the tab mounts lands in the middle of
		* the SPA's startup burst, so it queues behind everything else sharing the six
		* same-origin connections. Browser-measured 2026-09-16: the requests
		* themselves are ~5 ms (queue 1 ms + TTFB 2 ms) and the slowest startup call
		* was 74 ms on a clean instance, yet a live instance can hold such a latecomer
		* up for ten-odd seconds. That wait showed up as placeholders at best, and as
		* a *wrong* answer at worst — the policy switch rendered as OFF (its `useState`
		* default) while the backend said ON, for as long as the read was queued.
		*/
		function startPrefetch(read) {
			let inflight = read();
			let settled;
			inflight.then((value) => {
				settled = value;
			});
			return () => {
				const taken = {
					settled,
					pending: inflight
				};
				settled = void 0;
				inflight = void 0;
				return taken;
			};
		}
		const takeStatusPrefetch = startPrefetch(readStatus);
		const takePolicyPrefetch = startPrefetch(readPolicy);
		const takeSessionMaxAgePrefetch = startPrefetch(readSessionMaxAge);
		const takeSlideVerificationPrefetch = startPrefetch(readSlideVerification);
		const takeAboutPrefetch = startPrefetch(readAbout);
		const takeRestartStatusPrefetch = startPrefetch(readRestartStatus);
		const takeUpdatePrefetch = startUpdatePrefetch();
		const takeDshUpgradePrefetch = startDshUpgradePrefetch();
		/**
		* The account state behind the tab.
		*
		* `registered` carries its own meaning beyond the username: a loopback caller
		* is implicitly trusted before any admin exists, so `/api/auth/status` reports
		* `authenticated: true` with no username. Only `registered === false` tells the
		* tab that creating the first admin is still on the table — that state has no
		* username *and* no remote account yet, and it is exactly the case where the
		* sign-out / change-password forms are meaningless but registration is not.
		*/
		function useAccountStatus() {
			const [prefetch] = (0, react.useState)(takeStatusPrefetch);
			const initialBody = prefetch.settled !== void 0 && "body" in prefetch.settled ? prefetch.settled.body : void 0;
			const [username, setUsername] = (0, react.useState)(initialBody?.username);
			const [registered, setRegistered] = (0, react.useState)(initialBody?.registered);
			const [session, setSession] = (0, react.useState)(initialBody?.session);
			const [trusted, setTrusted] = (0, react.useState)(initialBody?.trusted);
			const [failed, setFailed] = (0, react.useState)(prefetch.settled !== void 0 && "failed" in prefetch.settled);
			const [nonce, setNonce] = (0, react.useState)(0);
			(0, react.useEffect)(() => {
				if (nonce === 0 && prefetch.settled !== void 0) return;
				let cancelled = false;
				(nonce === 0 && prefetch.pending !== void 0 ? prefetch.pending : readStatus()).then((result) => {
					if (cancelled) return;
					if ("failed" in result) {
						setFailed(true);
						return;
					}
					setUsername(typeof result.body.username === "string" ? result.body.username : void 0);
					if (typeof result.body.registered === "boolean") setRegistered(result.body.registered);
					if (typeof result.body.session === "boolean") setSession(result.body.session);
					if (typeof result.body.trusted === "boolean") setTrusted(result.body.trusted);
					setFailed(false);
				});
				return () => {
					cancelled = true;
				};
			}, [nonce, prefetch]);
			return {
				username,
				registered,
				session,
				trusted,
				failed,
				refresh: (0, react.useCallback)(() => setNonce((value) => value + 1), []),
				setUsername
			};
		}
		/**
		* Tracks the "本机登录校验" switch shown in the tab. This maps 1:1 to the
		* backend flag `requireLoopbackLogin` (no inversion): ON = the loopback
		* address is also required to present a session. OUT OF THE BOX it is OFF
		* (loopback trusted = 本机免登录); it only flips ON on an explicit admin
		* action (e.g. a shared multi-user server).
		*
		* `undefined` means the flag has not been read: the switch then renders as
		* unknown instead of as OFF. Rendering the `useState` default as OFF while the
		* backend answers ON is the bug this guards against (browser-verified
		* 2026-09-16: the switch showed OFF for 117 ms on a warm tab, and for as long
		* as the read stayed queued on a busy one).
		*/
		function useLoopbackLoginCheck() {
			const [prefetch] = (0, react.useState)(takePolicyPrefetch);
			const [loopbackLoginCheck, setLoopbackLoginCheck] = (0, react.useState)(prefetch.settled);
			(0, react.useEffect)(() => {
				if (prefetch.settled !== void 0) return;
				let cancelled = false;
				(prefetch.pending ?? readPolicy()).then((value) => {
					if (!cancelled && value !== void 0) setLoopbackLoginCheck(value);
				});
				return () => {
					cancelled = true;
				};
			}, [prefetch]);
			return [loopbackLoginCheck, setLoopbackLoginCheck];
		}
		/**
		* Tracks the "会话有效期" selection shown in the tab. Maps to the persisted
		* `sessionMaxAgeDays` (see session-limits.ts for the selectable choices);
		* OUT OF THE BOX it is the 14-day default. Changing it only affects freshly
		* issued sessions — existing cookies keep the expiry baked in at sign time.
		*
		* `undefined` means the value has not been read: the field says so rather than
		* showing a default the backend may not hold.
		*/
		function useSessionMaxAge() {
			const [prefetch] = (0, react.useState)(takeSessionMaxAgePrefetch);
			const [days, setDays] = (0, react.useState)(prefetch.settled);
			(0, react.useEffect)(() => {
				if (prefetch.settled !== void 0) return;
				let cancelled = false;
				(prefetch.pending ?? readSessionMaxAge()).then((value) => {
					if (!cancelled && value !== void 0) setDays(value);
				});
				return () => {
					cancelled = true;
				};
			}, [prefetch]);
			return [days, setDays];
		}
		/**
		* Tracks the "拼图验证" switch shown in the tab. Maps 1:1 to the backend flag
		* `slideVerification` (no inversion): ON = the login endpoint also demands a
		* solved slider puzzle. OUT OF THE BOX it is OFF.
		*
		* `undefined` means the flag has not been read: the switch then renders as
		* unknown (disabled, semi-transparent) rather than as OFF, for the same reason
		* as the loopback switch above — a backend that says ON must never be
		* displayed as OFF.
		*/
		function useSlideVerification() {
			const [prefetch] = (0, react.useState)(takeSlideVerificationPrefetch);
			const [enabled, setEnabled] = (0, react.useState)(prefetch.settled);
			(0, react.useEffect)(() => {
				if (prefetch.settled !== void 0) return;
				let cancelled = false;
				(prefetch.pending ?? readSlideVerification()).then((value) => {
					if (!cancelled && value !== void 0) setEnabled(value);
				});
				return () => {
					cancelled = true;
				};
			}, [prefetch]);
			return [enabled, setEnabled];
		}
		/**
		* Tracks the running plugin's version and repository for the about card.
		*
		* Unlike the settings reads above this is static package metadata, not a state
		* verdict, so there is no "unknown" rendering to get wrong: `undefined` means
		* the read has not answered (or failed) and the card renders nothing at all.
		* It still rides the prefetch pattern — a request born while the bundle
		* initializes queues behind the SPA's startup burst like the others.
		*/
		function useAbout() {
			const [prefetch] = (0, react.useState)(takeAboutPrefetch);
			const [about, setAbout] = (0, react.useState)(prefetch.settled);
			(0, react.useEffect)(() => {
				if (prefetch.settled !== void 0) return;
				let cancelled = false;
				(prefetch.pending ?? readAbout()).then((value) => {
					if (!cancelled && value !== void 0) setAbout(value);
				});
				return () => {
					cancelled = true;
				};
			}, [prefetch]);
			return about;
		}
		/**
		* Replace the settings nav's default gear for our row with the shield glyph.
		* Identity comes from the label text because the row button carries no id
		* attribute (React's `key` never reaches the DOM). Geometry and class are
		* copied off the gear so the shell's `.navIcon { flex: none }` sizing and the
		* currentColor nav tint keep working.
		*/
		function swapNavGlyph() {
			if (document.querySelector(`[${GLYPH_ATTR}]`)) return;
			for (const label of document.querySelectorAll("nav button span")) {
				const text = label.textContent?.trim();
				if (text === void 0 || !SECTION_LABELS.includes(text)) continue;
				const button = label.closest("button");
				const gear = button?.querySelector("svg");
				if (!button || !gear || button.hasAttribute(GLYPH_ATTR)) continue;
				button.setAttribute(GLYPH_ATTR, "1");
				const holder = document.createElement("template");
				holder.innerHTML = SHIELD_GLYPH_MARKUP;
				const glyph = holder.content.firstElementChild;
				if (glyph === null) return;
				for (const attr of [
					"width",
					"height",
					"class"
				]) {
					const value = gear.getAttribute(attr);
					if (value !== null) glyph.setAttribute(attr, value);
				}
				glyph.setAttribute("aria-hidden", "true");
				gear.replaceWith(glyph);
				return;
			}
		}
		/**
		* The settings shell chooses nav glyphs from a hardcoded if-chain over the
		* section id (`ui-settings-general`'s `navIcon`), and the `settings.section`
		* slot spec carries only `{ id, order, label }` — a registrant cannot ship an
		* icon, so "远程&认证" lands on the fallback gear. Swapping it in the DOM is the
		* only plugin-side route: the panel unmounts on close, so an observer keeps
		* re-applying on every mount, and a row that stops matching simply keeps the
		* gear (cosmetic failure only, never a broken panel).
		*/
		function installAuthNavIcon() {
			if (typeof document === "undefined") return;
			let queued = false;
			const schedule = () => {
				if (queued) return;
				queued = true;
				requestAnimationFrame(() => {
					queued = false;
					swapNavGlyph();
				});
			};
			new MutationObserver(schedule).observe(document.body, {
				childList: true,
				subtree: true
			});
			schedule();
		}
		/** Style element id for the injected settings stylesheet. */
		const SETTINGS_STYLE_ID = "dsh-wsa-settings-styles";
		/**
		* Scoped stylesheet for the "远程&认证" settings section (Plan C: segmented tabs).
		* Uses only real host design tokens (`--dsw-alias-*`, `--dsw-specific-*`) with
		* `color-mix()` and `body[data-ds-dark-theme]` derivations so light and dark
		* modes stay cohesive without extra build steps.
		*/
		const SETTINGS_STYLES_CSS = `
.dsh-wsa-wrap {
  display: flex;
  flex-direction: column;
  gap: 18px;
  max-width: 580px;
  width: 100%;
  min-height: 100%;
  box-sizing: border-box;
  color: var(--dsw-alias-label-primary, #1f2329);
}

.dsh-wsa-header {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.dsh-wsa-title {
  margin: 0;
  font-size: 19px;
  font-weight: 600;
  letter-spacing: -0.015em;
  line-height: 1.3;
  color: var(--dsw-alias-label-primary, #1f2329);
}

.dsh-wsa-subtitle {
  margin: 0;
  font-size: 13px;
  line-height: 1.5;
  color: var(--dsw-alias-label-tertiary, #646a73);
}

.dsh-wsa-tabs {
  display: inline-flex;
  align-items: center;
  align-self: flex-start;
  gap: 3px;
  padding: 3px;
  border-radius: 9px;
  background: var(--dsw-alias-bg-layer-2, #f2f3f5);
  border: 1px solid var(--dsw-alias-border-l3, #e5e6eb);
  max-width: 100%;
  box-sizing: border-box;
}

body[data-ds-dark-theme] .dsh-wsa-tabs {
  background: color-mix(in srgb, var(--dsw-alias-bg-layer-2, #25272c) 90%, #000 10%);
}

.dsh-wsa-tab {
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  padding: 6px 14px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--dsw-alias-label-secondary, #4e5969);
  font-size: 13px;
  font-weight: 500;
  font-family: inherit;
  line-height: 1.25;
  cursor: pointer;
  white-space: nowrap;
  transition: background-color 150ms ease, color 150ms ease, box-shadow 150ms ease;
}

.dsh-wsa-tab + .dsh-wsa-tab::before {
  content: "";
  position: absolute;
  left: -2px;
  top: 22%;
  bottom: 22%;
  width: 1px;
  border-radius: 1px;
  background: color-mix(in srgb, var(--dsw-alias-label-primary, #1f2329) 18%, transparent);
  pointer-events: none;
  transition: opacity 150ms ease;
}

body[data-ds-dark-theme] .dsh-wsa-tab + .dsh-wsa-tab::before {
  background: color-mix(in srgb, var(--dsw-alias-label-primary, #ffffff) 22%, transparent);
}

.dsh-wsa-tab[aria-selected="true"]::before,
.dsh-wsa-tab[aria-selected="true"] + .dsh-wsa-tab::before,
.dsh-wsa-tab:hover::before,
.dsh-wsa-tab:hover + .dsh-wsa-tab::before {
  opacity: 0;
}

.dsh-wsa-tab:hover:not([aria-selected="true"]) {
  color: var(--dsw-alias-label-primary, #1f2329);
  background: color-mix(in srgb, var(--dsw-alias-bg-layer-1, #ffffff) 48%, transparent);
}

body[data-ds-dark-theme] .dsh-wsa-tab:hover:not([aria-selected="true"]) {
  background: color-mix(in srgb, var(--dsw-alias-label-primary, #ffffff) 8%, transparent);
}

.dsh-wsa-tab[aria-selected="true"] {
  background: var(--dsw-alias-bg-layer-1, #ffffff);
  color: var(--dsw-alias-label-primary, #1f2329);
  font-weight: 600;
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.08), inset 0 0 0 1px color-mix(in srgb, var(--dsw-alias-label-primary, #1f2329) 10%, transparent);
}

body[data-ds-dark-theme] .dsh-wsa-tab[aria-selected="true"] {
  box-shadow: 0 1px 3px rgba(0, 0, 0, 0.36), inset 0 0 0 1px color-mix(in srgb, var(--dsw-alias-label-primary, #ffffff) 14%, transparent);
}

.dsh-wsa-tab:focus-visible {
  outline: 2px solid var(--dsw-alias-button-info-fill, #4d6bfe);
  outline-offset: 1px;
}

.dsh-wsa-tab-new {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 1.5px 5.5px;
  border-radius: 999px;
  background: var(--dsw-alias-button-info-fill, #4d6bfe);
  color: #ffffff;
  font-size: 9.5px;
  font-weight: 700;
  letter-spacing: 0.04em;
  line-height: 1.2;
}

.dsh-wsa-tab-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--dsw-alias-state-warn-primary, #d48806);
  flex-shrink: 0;
  box-shadow: 0 0 0 2px color-mix(in srgb, var(--dsw-alias-state-warn-primary, #d48806) 22%, transparent);
}

.dsh-wsa-panel {
  display: flex;
  flex-direction: column;
  gap: 20px;
}

.dsh-wsa-panel[hidden] {
  display: none;
}

.dsh-wsa-group {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.dsh-wsa-group-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  min-height: 26px;
  padding: 0 2px;
}

.dsh-wsa-group-title {
  margin: 0;
  font-size: 12.5px;
  font-weight: 600;
  letter-spacing: 0.01em;
  color: var(--dsw-alias-label-secondary, #4e5969);
}

.dsh-wsa-list {
  display: flex;
  flex-direction: column;
  border-radius: 10px;
  background: var(--dsw-alias-bg-layer-1, #ffffff);
  border: 1px solid var(--dsw-alias-border-l3, #e5e6eb);
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.03);
}

.dsh-wsa-list--attention {
  border-color: color-mix(in srgb, var(--dsw-alias-state-warn-primary, #d48806) 52%, var(--dsw-alias-border-l3, #e5e6eb));
}

.dsh-wsa-row,
.dsh-wsa-row-stack {
  padding: 14px 16px;
  box-sizing: border-box;
}

.dsh-wsa-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
}

.dsh-wsa-row-stack {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.dsh-wsa-row-main {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
}

.dsh-wsa-list > .dsh-wsa-row + .dsh-wsa-row,
.dsh-wsa-list > .dsh-wsa-row + .dsh-wsa-row-stack,
.dsh-wsa-list > .dsh-wsa-row-stack + .dsh-wsa-row,
.dsh-wsa-list > .dsh-wsa-row-stack + .dsh-wsa-row-stack {
  border-top: 1px solid var(--dsw-alias-border-l3, #e5e6eb);
}

.dsh-wsa-row-body {
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-width: 0;
  flex: 1;
}

.dsh-wsa-row-label {
  font-size: 14px;
  font-weight: 500;
  line-height: 1.4;
  color: var(--dsw-alias-label-primary, #1f2329);
}

.dsh-wsa-row-desc {
  margin: 0;
  font-size: 12.5px;
  line-height: 1.5;
  color: var(--dsw-alias-label-tertiary, #646a73);
}

.dsh-wsa-row-hint {
  margin: 2px 0 0;
  font-size: 12px;
  line-height: 1.45;
  color: var(--dsw-alias-label-tertiary, #646a73);
}

.dsh-wsa-row-control {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
}

.dsh-wsa-btn-group {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.dsh-wsa-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  height: 30px;
  padding: 0 12px;
  border-radius: 7px;
  border: 1px solid transparent;
  font-size: 13px;
  font-weight: 500;
  font-family: inherit;
  line-height: 1;
  cursor: pointer;
  white-space: nowrap;
  transition: background-color 150ms ease, border-color 150ms ease, color 150ms ease, opacity 150ms ease, transform 80ms ease;
}

.dsh-wsa-btn--sm {
  height: 28px;
  padding: 0 11px;
  font-size: 12.5px;
}

.dsh-wsa-btn:disabled {
  opacity: 0.5;
  cursor: default;
}

.dsh-wsa-btn:active:not(:disabled) {
  transform: translateY(0.5px);
}

.dsh-wsa-btn:focus-visible {
  outline: 2px solid var(--dsw-alias-button-info-fill, #4d6bfe);
  outline-offset: 2px;
}

.dsh-wsa-btn--primary {
  background: var(--dsw-alias-button-info-fill, #4d6bfe);
  color: #ffffff;
}

.dsh-wsa-btn--primary:hover:not(:disabled) {
  background: color-mix(in srgb, var(--dsw-alias-button-info-fill, #4d6bfe) 88%, #000000);
}

body[data-ds-dark-theme] .dsh-wsa-btn--primary:hover:not(:disabled) {
  background: color-mix(in srgb, var(--dsw-alias-button-info-fill, #4d6bfe) 88%, #ffffff);
}

.dsh-wsa-btn--outline {
  background: transparent;
  border-color: var(--dsw-alias-border-l2, #d0d3d6);
  color: var(--dsw-alias-label-primary, #1f2329);
}

.dsh-wsa-btn--outline:hover:not(:disabled) {
  background: var(--dsw-alias-bg-layer-2, #f2f3f5);
  border-color: color-mix(in srgb, var(--dsw-alias-border-l2, #d0d3d6) 72%, var(--dsw-alias-label-primary, #1f2329));
}

.dsh-wsa-btn--subtle {
  background: transparent;
  color: var(--dsw-alias-label-secondary, #4e5969);
  padding: 0 8px;
}

.dsh-wsa-btn--subtle:hover:not(:disabled) {
  background: var(--dsw-alias-bg-layer-2, #f2f3f5);
  color: var(--dsw-alias-label-primary, #1f2329);
}

.dsh-wsa-btn--warn-outline {
  background: transparent;
  border-color: color-mix(in srgb, var(--dsw-alias-state-warn-primary, #d48806) 55%, var(--dsw-alias-border-l2, #d0d3d6));
  color: var(--dsw-alias-state-warn-primary, #d48806);
}

.dsh-wsa-btn--warn-outline:hover:not(:disabled) {
  background: color-mix(in srgb, var(--dsw-alias-state-warn-primary, #d48806) 10%, transparent);
  border-color: var(--dsw-alias-state-warn-primary, #d48806);
}

.dsh-wsa-btn--warn-outline.is-attention {
  background: color-mix(in srgb, var(--dsw-alias-state-warn-primary, #d48806) 12%, transparent);
  border-color: var(--dsw-alias-state-warn-primary, #d48806);
  box-shadow: 0 0 0 2px color-mix(in srgb, var(--dsw-alias-state-warn-primary, #d48806) 18%, transparent);
}

.dsh-wsa-btn--warn {
  background: var(--dsw-alias-state-warn-primary, #d48806);
  color: #ffffff;
}

.dsh-wsa-btn--warn:hover:not(:disabled) {
  background: color-mix(in srgb, var(--dsw-alias-state-warn-primary, #d48806) 86%, #000000);
}

.dsh-wsa-btn--danger-outline {
  background: transparent;
  border-color: color-mix(in srgb, var(--dsw-alias-state-error-primary, #d4380d) 55%, var(--dsw-alias-border-l2, #d0d3d6));
  color: var(--dsw-alias-state-error-primary, #d4380d);
}

.dsh-wsa-btn--danger-outline:hover:not(:disabled) {
  background: color-mix(in srgb, var(--dsw-alias-state-error-primary, #d4380d) 10%, transparent);
  border-color: var(--dsw-alias-state-error-primary, #d4380d);
}

.dsh-wsa-btn--danger {
  background: var(--dsw-alias-state-error-primary, #d4380d);
  color: #ffffff;
}

.dsh-wsa-btn--danger:hover:not(:disabled) {
  background: color-mix(in srgb, var(--dsw-alias-state-error-primary, #d4380d) 86%, #000000);
}

.dsh-wsa-link {
  color: var(--dsw-alias-link, #4d6bfe);
  text-decoration: none;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 12.5px;
  transition: opacity 150ms ease;
}

.dsh-wsa-link:hover {
  text-decoration: underline;
  opacity: 0.9;
}

.dsh-wsa-link:focus-visible {
  outline: 2px solid var(--dsw-alias-button-info-fill, #4d6bfe);
  outline-offset: 2px;
  border-radius: 3px;
}

.dsh-wsa-chevron {
  color: currentColor;
  transition: transform 180ms ease;
  transform-origin: center;
  flex-shrink: 0;
}

.dsh-wsa-chevron.is-open {
  transform: rotate(180deg);
}

.dsh-wsa-switch {
  position: relative;
  display: inline-flex;
  width: 36px;
  height: 20px;
  border-radius: 999px;
  background: var(--dsw-alias-bg-overlay, #c4c7cc);
  cursor: pointer;
  flex-shrink: 0;
  transition: background-color 180ms ease, opacity 150ms ease;
}

.dsh-wsa-switch.is-on {
  background: var(--dsw-alias-button-info-fill, #4d6bfe);
}

.dsh-wsa-switch.is-disabled {
  opacity: 0.5;
  cursor: default;
}

.dsh-wsa-switch-input {
  position: absolute;
  inset: 0;
  margin: 0;
  width: 100%;
  height: 100%;
  opacity: 0;
  cursor: inherit;
}

.dsh-wsa-switch-thumb {
  position: absolute;
  top: 2px;
  left: 2px;
  width: 16px;
  height: 16px;
  border-radius: 50%;
  background: #ffffff;
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.22);
  transition: transform 180ms cubic-bezier(0.22, 1, 0.36, 1);
  pointer-events: none;
}

.dsh-wsa-switch.is-on .dsh-wsa-switch-thumb {
  transform: translateX(16px);
}

.dsh-wsa-switch:has(.dsh-wsa-switch-input:focus-visible) {
  outline: 2px solid var(--dsw-alias-button-info-fill, #4d6bfe);
  outline-offset: 2px;
}

.dsh-wsa-inline-form {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 12px 14px;
  border-radius: 8px;
  background: var(--dsw-alias-bg-layer-2, #f7f8fa);
  border: 1px solid var(--dsw-alias-border-l3, #e5e6eb);
  animation: dsh-wsa-fade-slide 160ms ease;
}

@keyframes dsh-wsa-fade-slide {
  from {
    opacity: 0;
    transform: translateY(-3px);
  }
  to {
    opacity: 1;
    transform: translateY(0);
  }
}

.dsh-wsa-field {
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-size: 12.5px;
  font-weight: 500;
  color: var(--dsw-alias-label-secondary, #4e5969);
}

.dsh-wsa-input,
.dsh-wsa-select {
  box-sizing: border-box;
  height: 34px;
  padding: 0 10px;
  border: 1px solid var(--dsw-alias-border-l2, #d0d3d6);
  border-radius: 7px;
  font-size: 13px;
  font-family: inherit;
  background: var(--dsw-specific-input-major, #ffffff);
  color: var(--dsw-alias-label-primary, #1f2329);
  transition: border-color 150ms ease, box-shadow 150ms ease;
}

.dsh-wsa-input {
  width: 100%;
}

.dsh-wsa-input:hover:not(:disabled),
.dsh-wsa-select:hover:not(:disabled) {
  border-color: color-mix(in srgb, var(--dsw-alias-border-l2, #d0d3d6) 65%, var(--dsw-alias-label-primary, #1f2329));
}

.dsh-wsa-input:focus-visible,
.dsh-wsa-select:focus-visible {
  outline: none;
  border-color: var(--dsw-alias-button-info-fill, #4d6bfe);
  box-shadow: 0 0 0 2px color-mix(in srgb, var(--dsw-alias-button-info-fill, #4d6bfe) 20%, transparent);
}

.dsh-wsa-select-wrap {
  position: relative;
  display: inline-flex;
  align-items: center;
}

.dsh-wsa-select {
  width: auto;
  height: 30px;
  appearance: none;
  -webkit-appearance: none;
  padding: 0 28px 0 10px;
  cursor: pointer;
  font-variant-numeric: tabular-nums;
}

.dsh-wsa-select:disabled {
  opacity: 0.5;
  cursor: default;
}

.dsh-wsa-row-stack--disclosure {
  padding: 0;
  gap: 0;
}

.dsh-wsa-list button.dsh-wsa-disclosure-row {
  appearance: none;
  -webkit-appearance: none;
  box-sizing: border-box;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  width: 100%;
  margin: 0;
  padding: 14px 16px;
  border: 0;
  box-shadow: none;
  background: transparent;
  background-color: transparent;
  color: inherit;
  font-family: inherit;
  text-align: left;
  cursor: pointer;
  transition: opacity 150ms ease;
}

.dsh-wsa-list button.dsh-wsa-disclosure-row .dsh-wsa-row-body {
  align-items: flex-start;
  text-align: left;
}

.dsh-wsa-row-stack--disclosure:last-child > button.dsh-wsa-disclosure-row:last-child {
  border-radius: 0 0 9px 9px;
}

.dsh-wsa-list button.dsh-wsa-disclosure-row:hover:not(:disabled),
.dsh-wsa-list button.dsh-wsa-disclosure-row:active:not(:disabled) {
  background: transparent;
  background-color: transparent;
}

.dsh-wsa-list button.dsh-wsa-disclosure-row:focus-visible {
  outline: 2px solid var(--dsw-alias-button-info-fill, #4d6bfe);
  outline-offset: -2px;
}

.dsh-wsa-list button.dsh-wsa-disclosure-row:disabled {
  opacity: 0.55;
  cursor: default;
}

.dsh-wsa-disclosure-chevron {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  color: var(--dsw-alias-label-tertiary, #646a73);
  transition: color 150ms ease;
}

.dsh-wsa-list button.dsh-wsa-disclosure-row:hover:not(:disabled) .dsh-wsa-disclosure-chevron,
.dsh-wsa-list button.dsh-wsa-disclosure-row[aria-expanded="true"] .dsh-wsa-disclosure-chevron {
  color: var(--dsw-alias-label-primary, #1f2329);
}

.dsh-wsa-row-stack--disclosure > .dsh-wsa-inline-form,
.dsh-wsa-row-stack--disclosure > .dsh-wsa-notice {
  margin: 0 16px 14px;
}

.dsh-wsa-select-chevron {
  position: absolute;
  right: 8px;
  display: inline-flex;
  pointer-events: none;
  color: var(--dsw-alias-label-secondary, #4e5969);
}

.dsh-wsa-form-actions {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
  margin-top: 2px;
}

.dsh-wsa-notice {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 9px 12px;
  border-radius: 8px;
  font-size: 12.5px;
  line-height: 1.45;
  border: 1px solid var(--dsw-alias-border-l3, #e5e6eb);
  background: var(--dsw-alias-bg-layer-2, #f7f8fa);
  color: var(--dsw-alias-label-primary, #1f2329);
}

.dsh-wsa-notice-icon {
  flex-shrink: 0;
  margin-top: 2px;
}

.dsh-wsa-notice--success {
  color: var(--dsw-alias-state-success-primary, #237804);
  background: color-mix(in srgb, var(--dsw-alias-state-success-primary, #237804) 8%, var(--dsw-alias-bg-layer-1, #ffffff));
  border-color: color-mix(in srgb, var(--dsw-alias-state-success-primary, #237804) 26%, transparent);
}

.dsh-wsa-notice--error {
  color: var(--dsw-alias-state-error-primary, #d4380d);
  background: color-mix(in srgb, var(--dsw-alias-state-error-primary, #d4380d) 8%, var(--dsw-alias-bg-layer-1, #ffffff));
  border-color: color-mix(in srgb, var(--dsw-alias-state-error-primary, #d4380d) 26%, transparent);
}

.dsh-wsa-notice--warning {
  color: var(--dsw-alias-state-warn-primary, #d48806);
  background: color-mix(in srgb, var(--dsw-alias-state-warn-primary, #d48806) 10%, var(--dsw-alias-bg-layer-1, #ffffff));
  border-color: color-mix(in srgb, var(--dsw-alias-state-warn-primary, #d48806) 30%, transparent);
}

.dsh-wsa-notice--info {
  color: var(--dsw-alias-link, #4d6bfe);
  background: color-mix(in srgb, var(--dsw-alias-button-info-fill, #4d6bfe) 8%, var(--dsw-alias-bg-layer-1, #ffffff));
  border-color: color-mix(in srgb, var(--dsw-alias-button-info-fill, #4d6bfe) 24%, transparent);
}

.dsh-wsa-notice--callout {
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 12px 14px;
}

.dsh-wsa-notice-title {
  font-size: 13.5px;
  font-weight: 600;
  color: var(--dsw-alias-label-primary, #1f2329);
}

.dsh-wsa-popover-anchor {
  position: relative;
  display: inline-flex;
}

.dsh-wsa-popover {
  position: absolute;
  top: calc(100% + 10px);
  left: 0;
  z-index: 20;
  min-width: 248px;
  max-width: min(300px, calc(100vw - 48px));
  padding: 12px 14px;
  background: var(--dsw-alias-bg-layer-2, #ffffff);
  border: 1px solid var(--dsw-alias-border-l2, #d0d3d6);
  border-radius: 9px;
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.14);
}

body[data-ds-dark-theme] .dsh-wsa-popover {
  box-shadow: 0 8px 28px rgba(0, 0, 0, 0.48);
}

.dsh-wsa-popover--right {
  left: auto;
  right: 0;
}

.dsh-wsa-popover-arrow {
  position: absolute;
  top: -6px;
  left: 24px;
  width: 10px;
  height: 10px;
  background: var(--dsw-alias-bg-layer-2, #ffffff);
  border-left: 1px solid var(--dsw-alias-border-l2, #d0d3d6);
  border-top: 1px solid var(--dsw-alias-border-l2, #d0d3d6);
  transform: rotate(45deg);
}

.dsh-wsa-popover--right .dsh-wsa-popover-arrow {
  left: auto;
  right: 24px;
}

.dsh-wsa-popover-text {
  font-size: 12.5px;
  line-height: 1.5;
  color: var(--dsw-alias-label-primary, #1f2329);
  margin-bottom: 10px;
}

.dsh-wsa-popover-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}

.dsh-wsa-status-text--success {
  color: var(--dsw-alias-state-success-primary, #237804);
}

.dsh-wsa-status-text--error {
  color: var(--dsw-alias-state-error-primary, #d4380d);
}

.dsh-wsa-status-text--muted {
  color: var(--dsw-alias-label-tertiary, #646a73);
}

.dsh-wsa-confirm-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 10px;
  padding: 10px 12px;
  border-radius: 8px;
  background: color-mix(in srgb, var(--dsw-alias-state-warn-primary, #d48806) 8%, var(--dsw-alias-bg-layer-2, #f7f8fa));
  border: 1px solid color-mix(in srgb, var(--dsw-alias-state-warn-primary, #d48806) 28%, transparent);
}

.dsh-wsa-confirm-text {
  font-size: 12.5px;
  line-height: 1.45;
  color: var(--dsw-alias-label-primary, #1f2329);
  flex: 1 1 220px;
}

.dsh-wsa-notes-box {
  padding: 10px 12px;
  border-radius: 8px;
  background: var(--dsw-alias-bg-layer-2, #f7f8fa);
  border: 1px solid var(--dsw-alias-border-l3, #e5e6eb);
  font-size: 12.5px;
  line-height: 1.6;
  color: var(--dsw-alias-label-primary, #1f2329);
  max-height: 280px;
  overflow-y: auto;
}

.dsh-wsa-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
  margin-top: auto;
  padding-top: 14px;
  border-top: 1px solid var(--dsw-alias-border-l3, #e5e6eb);
  font-size: 12.5px;
  color: var(--dsw-alias-label-tertiary, #646a73);
}

.dsh-wsa-footer-meta {
  font-variant-numeric: tabular-nums;
}

.dsh-wsa-logs-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  min-height: 26px;
  padding: 0 2px;
}

.dsh-wsa-logs-intro {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 10px 16px;
  border-bottom: 1px solid var(--dsw-alias-border-l3, #e5e6eb);
}

.dsh-wsa-logs-retention {
  font-size: 11.5px;
  line-height: 1.4;
  color: var(--dsw-alias-label-tertiary, #646a73);
  font-variant-numeric: tabular-nums;
}

.dsh-wsa-logs-filters {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 8px;
  padding: 8px 16px;
  border-bottom: 1px solid var(--dsw-alias-border-l3, #e5e6eb);
  background: var(--dsw-alias-bg-layer-2, #f7f8fa);
}

body[data-ds-dark-theme] .dsh-wsa-logs-filters,
body[data-ds-dark-theme] .dsh-wsa-logs-custom-range,
body[data-ds-dark-theme] .dsh-wsa-logs-footer {
  background: color-mix(in srgb, var(--dsw-alias-bg-layer-2, #25272c) 82%, transparent);
}

.dsh-wsa-logs-select {
  width: 100%;
  min-width: 0;
  appearance: auto;
  -webkit-appearance: auto;
  padding: 0 8px;
  font-size: 12.5px;
}

.dsh-wsa-logs-custom-range {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-end;
  gap: 8px 10px;
  padding: 8px 16px;
  border-bottom: 1px solid var(--dsw-alias-border-l3, #e5e6eb);
  background: var(--dsw-alias-bg-layer-2, #f7f8fa);
}

.dsh-wsa-logs-range-field {
  display: flex;
  flex-direction: column;
  gap: 4px;
  flex: 1 1 168px;
  min-width: 0;
  font-size: 11.5px;
  font-weight: 500;
  color: var(--dsw-alias-label-secondary, #4e5969);
}

.dsh-wsa-logs-date-input {
  height: 30px;
  padding: 0 8px;
  font-size: 12.5px;
  font-variant-numeric: tabular-nums;
}

body[data-ds-dark-theme] .dsh-wsa-logs-select,
body[data-ds-dark-theme] .dsh-wsa-logs-date-input {
  color-scheme: dark;
}

.dsh-wsa-logs-range-actions {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
}

.dsh-wsa-logs-filters ~ .dsh-wsa-notice {
  margin: 10px 16px 0;
  align-items: center;
}

.dsh-wsa-logs-retry {
  margin-left: auto;
  flex-shrink: 0;
}

.dsh-wsa-logs-list {
  display: flex;
  flex-direction: column;
  max-height: clamp(180px, calc(100vh - 500px), 320px);
  overflow-y: auto;
}

.dsh-wsa-logs-custom-range ~ .dsh-wsa-logs-list {
  max-height: clamp(140px, calc(100vh - 570px), 250px);
}

.dsh-wsa-logs-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 10px;
  padding: 28px 16px;
  text-align: center;
  font-size: 12.5px;
  line-height: 1.5;
  color: var(--dsw-alias-label-tertiary, #646a73);
}

.dsh-wsa-logs-item {
  display: flex;
  flex-direction: column;
  gap: 5px;
  padding: 8px 16px 8px 14px;
  border-left: 2px solid transparent;
  transition: background-color 120ms ease;
}

.dsh-wsa-logs-item + .dsh-wsa-logs-item {
  border-top: 1px solid var(--dsw-alias-border-l3, #e5e6eb);
}

.dsh-wsa-logs-item:hover {
  background: color-mix(in srgb, var(--dsw-alias-bg-layer-2, #f7f8fa) 62%, transparent);
}

body[data-ds-dark-theme] .dsh-wsa-logs-item:hover {
  background: color-mix(in srgb, var(--dsw-alias-label-primary, #ffffff) 4%, transparent);
}

.dsh-wsa-logs-item[data-level="warn"] {
  border-left-color: color-mix(in srgb, var(--dsw-alias-state-warn-primary, #d48806) 72%, transparent);
}

.dsh-wsa-logs-item[data-level="error"] {
  border-left-color: color-mix(in srgb, var(--dsw-alias-state-error-primary, #d4380d) 78%, transparent);
}

.dsh-wsa-logs-item-head {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  font-size: 12px;
}

.dsh-wsa-logs-badge {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 1px 6px;
  border-radius: 4px;
  border: 1px solid transparent;
  font-size: 11px;
  font-weight: 600;
  line-height: 1.35;
  letter-spacing: 0.01em;
  flex-shrink: 0;
}

.dsh-wsa-logs-badge--info {
  color: var(--dsw-alias-button-info-fill, #4d6bfe);
  background: color-mix(in srgb, var(--dsw-alias-button-info-fill, #4d6bfe) 11%, transparent);
  border-color: color-mix(in srgb, var(--dsw-alias-button-info-fill, #4d6bfe) 24%, transparent);
}

.dsh-wsa-logs-badge--warn {
  color: var(--dsw-alias-state-warn-primary, #d48806);
  background: color-mix(in srgb, var(--dsw-alias-state-warn-primary, #d48806) 13%, transparent);
  border-color: color-mix(in srgb, var(--dsw-alias-state-warn-primary, #d48806) 28%, transparent);
}

.dsh-wsa-logs-badge--error {
  color: var(--dsw-alias-state-error-primary, #d4380d);
  background: color-mix(in srgb, var(--dsw-alias-state-error-primary, #d4380d) 12%, transparent);
  border-color: color-mix(in srgb, var(--dsw-alias-state-error-primary, #d4380d) 28%, transparent);
}

body[data-ds-dark-theme] .dsh-wsa-logs-badge--info {
  color: color-mix(in srgb, var(--dsw-alias-button-info-fill, #4d6bfe) 78%, #ffffff);
  background: color-mix(in srgb, var(--dsw-alias-button-info-fill, #4d6bfe) 18%, transparent);
}

body[data-ds-dark-theme] .dsh-wsa-logs-badge--warn {
  color: color-mix(in srgb, var(--dsw-alias-state-warn-primary, #d48806) 80%, #ffffff);
  background: color-mix(in srgb, var(--dsw-alias-state-warn-primary, #d48806) 18%, transparent);
}

body[data-ds-dark-theme] .dsh-wsa-logs-badge--error {
  color: color-mix(in srgb, var(--dsw-alias-state-error-primary, #d4380d) 80%, #ffffff);
  background: color-mix(in srgb, var(--dsw-alias-state-error-primary, #d4380d) 18%, transparent);
}

.dsh-wsa-logs-source {
  font-size: 11.5px;
  font-weight: 500;
  color: var(--dsw-alias-label-secondary, #4e5969);
  flex-shrink: 0;
}

.dsh-wsa-logs-time {
  margin-left: auto;
  font-size: 11.5px;
  color: var(--dsw-alias-label-tertiary, #646a73);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  flex-shrink: 0;
}

.dsh-wsa-logs-message {
  font-size: 12.5px;
  line-height: 1.5;
  color: var(--dsw-alias-label-primary, #1f2329);
  overflow-wrap: anywhere;
  word-break: break-word;
}

.dsh-wsa-logs-meta {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 6px;
  margin-top: 1px;
}

.dsh-wsa-logs-chip {
  display: inline-flex;
  align-items: center;
  padding: 1px 6px;
  border-radius: 4px;
  border: 1px solid var(--dsw-alias-border-l3, #e5e6eb);
  background: var(--dsw-alias-bg-layer-2, #f2f3f5);
  color: var(--dsw-alias-label-secondary, #4e5969);
  font-size: 11px;
  line-height: 1.4;
  max-width: 100%;
  overflow-wrap: anywhere;
  font-variant-numeric: tabular-nums;
}

body[data-ds-dark-theme] .dsh-wsa-logs-chip {
  background: color-mix(in srgb, var(--dsw-alias-bg-layer-2, #25272c) 88%, transparent);
}

.dsh-wsa-logs-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 8px 16px;
  border-top: 1px solid var(--dsw-alias-border-l3, #e5e6eb);
  background: var(--dsw-alias-bg-layer-2, #f7f8fa);
  border-radius: 0 0 9px 9px;
}

.dsh-wsa-logs-count {
  font-size: 12px;
  color: var(--dsw-alias-label-tertiary, #646a73);
  font-variant-numeric: tabular-nums;
}

@media (max-width: 520px) {
  .dsh-wsa-row,
  .dsh-wsa-row-main {
    flex-direction: column;
    align-items: flex-start;
    gap: 10px;
  }

  .dsh-wsa-row-control {
    align-self: flex-start;
  }

  .dsh-wsa-logs-filters {
    grid-template-columns: 1fr;
  }

  .dsh-wsa-logs-range-field {
    flex: 1 1 100%;
  }

  .dsh-wsa-logs-range-actions {
    width: 100%;
    justify-content: flex-end;
  }

  .dsh-wsa-logs-list {
    max-height: 280px;
  }

  .dsh-wsa-popover--right {
    left: 0;
    right: auto;
    min-width: min(248px, calc(100vw - 48px));
  }

  .dsh-wsa-popover--right .dsh-wsa-popover-arrow {
    left: 24px;
    right: auto;
  }

  .dsh-wsa-btn-group > :last-child .dsh-wsa-popover--right {
    left: auto;
    right: 0;
  }

  .dsh-wsa-btn-group > :last-child .dsh-wsa-popover--right .dsh-wsa-popover-arrow {
    left: auto;
    right: 24px;
  }
}

/* 官方“远程连接”设置页由本插件接管：默认显示接管说明，可临时解锁查看官方界面。 */
.dsh-wsa-rc-takeover {
  display: flex;
  align-items: flex-start;
  gap: 14px;
  box-sizing: border-box;
  width: 100%;
  max-width: 580px;
  min-height: 240px;
  padding: 30px 26px;
  border: 1px solid var(--dsw-alias-border-l3, #e5e6eb);
  border-radius: 12px;
  background:
    repeating-linear-gradient(
      -45deg,
      color-mix(in srgb, var(--dsw-alias-border-l3, #e5e6eb) 45%, transparent) 0 1px,
      transparent 1px 12px
    ),
    var(--dsw-alias-bg-layer-1, #ffffff);
  color: var(--dsw-alias-label-primary, #1f2329);
}

.dsh-wsa-rc-takeover-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: none;
  width: 36px;
  height: 36px;
  border-radius: 10px;
  background: color-mix(in srgb, var(--dsw-alias-state-warn-primary, #d48806) 14%, transparent);
  color: var(--dsw-alias-state-warn-primary, #d48806);
}

.dsh-wsa-rc-takeover-body {
  min-width: 0;
}

.dsh-wsa-rc-takeover-title {
  margin: 0;
  font-size: 16px;
  line-height: 24px;
  font-weight: 500;
  color: var(--dsw-alias-label-primary, #1f2329);
}

.dsh-wsa-rc-takeover-copy {
  margin: 8px 0 0;
  font-size: 13px;
  line-height: 1.6;
  color: var(--dsw-alias-label-secondary, #4e5969);
}

.dsh-wsa-rc-takeover-note {
  margin: 14px 0 0;
  font-size: 12px;
  line-height: 1.5;
  color: var(--dsw-alias-label-tertiary, #646a73);
}

.dsh-wsa-rc-takeover-actions {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
  margin-top: 14px;
}

.dsh-wsa-rc-takeover-hint {
  font-size: 12px;
  line-height: 1.5;
  color: var(--dsw-alias-label-tertiary, #646a73);
}

.dsh-wsa-access {
  display: flex;
  flex-direction: column;
  gap: 20px;
  min-width: 0;
}

.dsh-wsa-code {
  display: inline-block;
  max-width: 100%;
  padding: 2px 6px;
  border-radius: 5px;
  background: var(--dsw-alias-bg-layer-2, #f2f3f5);
  border: 1px solid var(--dsw-alias-border-l3, #e5e6eb);
  color: var(--dsw-alias-label-primary, #1f2329);
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 12px;
  line-height: 1.55;
  overflow-wrap: anywhere;
}

.dsh-wsa-pairing-code {
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 16px;
  font-weight: 600;
  letter-spacing: 2px;
  color: var(--dsw-alias-label-primary, #1f2329);
  user-select: all;
}

.dsh-wsa-access-warning {
  margin: 4px 0 0;
  font-size: 12px;
  line-height: 1.5;
  color: var(--dsw-alias-state-warn-primary, #d48806);
}

.dsh-wsa-invite {
  display: flex;
  align-items: flex-start;
  gap: 16px;
  min-width: 0;
}

/* The QR must stay dark-on-light in both themes so phone cameras can read it. */
.dsh-wsa-invite-qr {
  display: flex;
  align-items: center;
  justify-content: center;
  flex: none;
  width: 214px;
  height: 214px;
  box-sizing: border-box;
  padding: 8px;
  border: 1px solid var(--dsw-alias-border-l3, #e5e6eb);
  border-radius: 10px;
  background: #ffffff;
}

.dsh-wsa-invite-body {
  display: flex;
  flex: 1 1 0;
  flex-direction: column;
  gap: 8px;
  min-width: 0;
}

.dsh-wsa-invite-countdown {
  margin: 0;
  font-size: 12.5px;
  line-height: 1.5;
  color: var(--dsw-alias-label-secondary, #4e5969);
}

.dsh-wsa-invite-countdown strong {
  color: var(--dsw-alias-label-primary, #1f2329);
  font-variant-numeric: tabular-nums;
}

.dsh-wsa-invite-linkrow {
  display: flex;
  align-items: flex-start;
  flex-wrap: wrap;
  gap: 8px;
  min-width: 0;
}

.dsh-wsa-invite-link {
  flex: 1 1 160px;
  min-width: 0;
  max-height: 72px;
  overflow: auto;
  padding: 6px 8px;
  border: 1px solid var(--dsw-alias-border-l3, #e5e6eb);
  border-radius: 6px;
  background: var(--dsw-alias-bg-layer-2, #f2f3f5);
  color: var(--dsw-alias-label-secondary, #4e5969);
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 11.5px;
  line-height: 1.45;
  word-break: break-all;
}

.dsh-wsa-device-title {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
  min-width: 0;
}

.dsh-wsa-tag {
  display: inline-flex;
  align-items: center;
  height: 20px;
  padding: 0 6px;
  border-radius: 5px;
  font-size: 11px;
  font-weight: 500;
  line-height: 1;
  white-space: nowrap;
}

.dsh-wsa-tag--current {
  color: color-mix(in srgb, var(--dsw-alias-state-business-primary, #1d39c4) 68%, var(--dsw-alias-label-primary, #1f2329));
  background: color-mix(in srgb, var(--dsw-alias-state-business-tertiary, #e8eefc) 76%, transparent);
}

.dsh-wsa-tag--online {
  color: color-mix(in srgb, var(--dsw-alias-state-success-primary, #237804) 68%, var(--dsw-alias-label-primary, #1f2329));
  background: color-mix(in srgb, var(--dsw-alias-state-success-tertiary, #e8f7e8) 76%, transparent);
}

.dsh-wsa-tag--offline {
  color: var(--dsw-alias-label-tertiary, #646a73);
  background: var(--dsw-alias-bg-layer-2, #f2f3f5);
}

.dsh-wsa-tag--loopback {
  color: var(--dsw-alias-label-secondary, #4e5969);
  background: color-mix(in srgb, var(--dsw-alias-label-secondary, #4e5969) 10%, transparent);
}

@media (max-width: 520px) {
  .dsh-wsa-invite {
    flex-direction: column;
  }

  .dsh-wsa-invite-qr {
    align-self: center;
  }
}

`;
		/** Idempotently injects or updates the scoped settings stylesheet in `document.head`. */
		function ensureSettingsStyles() {
			if (typeof document === "undefined") return;
			let style = document.getElementById(SETTINGS_STYLE_ID);
			if (!style) {
				style = document.createElement("style");
				style.id = SETTINGS_STYLE_ID;
				document.head.appendChild(style);
			}
			if (style.textContent !== SETTINGS_STYLES_CSS) style.textContent = SETTINGS_STYLES_CSS;
		}
		/** Small inline semantic icon for notices. */
		function NoticeIcon({ kind }) {
			if (kind === "ok") return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("svg", {
				className: "dsh-wsa-notice-icon",
				width: 14,
				height: 14,
				viewBox: "0 0 16 16",
				fill: "none",
				"aria-hidden": "true",
				children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("circle", {
					cx: "8",
					cy: "8",
					r: "6.2",
					stroke: "currentColor",
					strokeWidth: "1.4"
				}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("path", {
					d: "M5.2 8.1 L7.1 10 L10.9 6.1",
					stroke: "currentColor",
					strokeWidth: "1.5",
					strokeLinecap: "round",
					strokeLinejoin: "round"
				})]
			});
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("svg", {
				className: "dsh-wsa-notice-icon",
				width: 14,
				height: 14,
				viewBox: "0 0 16 16",
				fill: "none",
				"aria-hidden": "true",
				children: [
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("circle", {
						cx: "8",
						cy: "8",
						r: "6.2",
						stroke: "currentColor",
						strokeWidth: "1.4"
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("path", {
						d: "M8 4.8 V8.7",
						stroke: "currentColor",
						strokeWidth: "1.5",
						strokeLinecap: "round"
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("circle", {
						cx: "8",
						cy: "11.1",
						r: "0.8",
						fill: "currentColor"
					})
				]
			});
		}
		/** Accordion chevron drawn as a symmetric SVG so it rotates about its true visual center. */
		function Chevron({ up }) {
			return /* @__PURE__ */ (0, react_jsx_runtime.jsx)("svg", {
				width: 13,
				height: 13,
				viewBox: "0 0 14 14",
				"aria-hidden": "true",
				className: `dsh-wsa-chevron${up ? " is-open" : ""}`,
				children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)("path", {
					d: "M3 5 L7 9 L11 5",
					fill: "none",
					stroke: "currentColor",
					strokeWidth: 1.8,
					strokeLinecap: "round",
					strokeLinejoin: "round"
				})
			});
		}
		const TAB_ORDER = [
			"account",
			"access",
			"system",
			"logs"
		];
		/**
		* GitHub mark for the about card's repository row.
		*
		* A mark plus the word "GitHub" identifies the destination without printing the
		* address: the URL is long, wraps badly in the 580px panel, and reads as noise
		* next to a version number. `currentColor` keeps it on the theme's link color;
		* `aria-hidden` leaves the link's own label to describe the target.
		*/
		function GitHubMark() {
			return /* @__PURE__ */ (0, react_jsx_runtime.jsx)("svg", {
				width: 14,
				height: 14,
				viewBox: "0 0 24 24",
				"aria-hidden": "true",
				focusable: "false",
				style: { flexShrink: 0 },
				children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)("path", {
					fill: "currentColor",
					d: "M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12"
				})
			});
		}
		/**
		* The settings tab content. Sign-out navigates back to the login page;
		* change-username / change-password post to the auth endpoints and show the
		* outcome inline.
		*/
		function AuthSection(props) {
			const locale = useUiLocale();
			const t$1 = useT();
			const { username, registered, session, trusted, failed, refresh, setUsername } = useAccountStatus();
			/** True only when no admin exists yet (`registered` is undefined while loading). */
			const needsRegistration = registered === false;
			/**
			* True only when this browser holds a session cookie. A default loopback
			* deployment is implicitly trusted, so `registered` (and therefore the rest
			* of this tab) is reachable without one: such a caller is authorized but
			* never signed in, and there is nothing for "退出登录" to revoke.
			*/
			const signedIn = session === true;
			/**
			* The card has no answer to stand on: either the first read has not
			* returned, or the last read failed — a failed read carries no verdict
			* either, and the fields still hold whatever the previous read said, which
			* is not the current state. Reading this as "signed out" is what made a
			* freshly logged-in browser claim "当前未登录，或登录已失效" and offer a
			* pointless "前往登录" button, and it stuck there for as long as the status
			* request went unanswered (browser-verified 2026-09-16: the wrong copy
			* showed ~25 ms on a warm tab, and indefinitely while the request was
			* blocked).
			*/
			const statusUnknown = failed || session === void 0 || trusted === void 0;
			/**
			* Signed out *and* out of luck, as a *read answer* reports it: no session,
			* and this origin is not trusted either (loopback login check on, or a
			* remote caller). Everything else in the SPA is 401-ing in this state, so
			* the card points at the login page rather than claiming the address is
			* exempt.
			*/
			const signedOut = !statusUnknown && !signedIn && trusted !== true;
			const [loopbackLoginCheck, setLoopbackLoginCheck] = useLoopbackLoginCheck();
			const [sessionMaxAgeDays, setSessionMaxAgeDays] = useSessionMaxAge();
			const [slideVerification, setSlideVerification] = useSlideVerification();
			const about = useAbout();
			const [newUsername, setNewUsername] = (0, react.useState)("");
			const [usernamePassword, setUsernamePassword] = (0, react.useState)("");
			const [oldPassword, setOldPassword] = (0, react.useState)("");
			const [newPassword, setNewPassword] = (0, react.useState)("");
			const [confirm, setConfirm] = (0, react.useState)("");
			const [authBusy, setAuthBusy] = (0, react.useState)(false);
			const [restartBusy, setRestartBusy] = (0, react.useState)(false);
			const [updateBusy, setUpdateBusy] = (0, react.useState)(false);
			const [dshUpgradeBusy, setDshUpgradeBusy] = (0, react.useState)(false);
			const [restartAttention, setRestartAttention] = (0, react.useState)(false);
			const [hasUpdate, setHasUpdate] = (0, react.useState)(false);
			const [hasDshUpdate, setHasDshUpdate] = (0, react.useState)(false);
			const [activeTab, setActiveTab] = (0, react.useState)("account");
			const accountTabRef = (0, react.useRef)(null);
			const accessTabRef = (0, react.useRef)(null);
			const systemTabRef = (0, react.useRef)(null);
			const logsTabRef = (0, react.useRef)(null);
			const flashTimerRef = (0, react.useRef)(void 0);
			const busy = authBusy || restartBusy || updateBusy || dshUpgradeBusy;
			const [notice, setNotice] = (0, react.useState)(void 0);
			const [confirmingSignOut, setConfirmingSignOut] = (0, react.useState)(false);
			/** Which edit form (if any) is expanded; both start collapsed. */
			const [expanded, setExpanded] = (0, react.useState)(null);
			(0, react.useEffect)(() => {
				ensureSettingsStyles();
			}, []);
			(0, react.useEffect)(() => {
				return () => {
					if (flashTimerRef.current !== void 0) {
						window.clearTimeout(flashTimerRef.current);
						flashTimerRef.current = void 0;
					}
				};
			}, []);
			const flash = (0, react.useCallback)((nextNotice) => {
				if (flashTimerRef.current !== void 0) {
					window.clearTimeout(flashTimerRef.current);
					flashTimerRef.current = void 0;
				}
				setNotice(nextNotice);
				if (nextNotice !== void 0) flashTimerRef.current = window.setTimeout(() => {
					flashTimerRef.current = void 0;
					setNotice(void 0);
				}, MESSAGE_MS);
			}, []);
			const handleTabKeyDown = (0, react.useCallback)((event) => {
				const currentIndex = TAB_ORDER.indexOf(activeTab);
				let nextIndex = -1;
				if (event.key === "ArrowRight") nextIndex = (currentIndex + 1) % TAB_ORDER.length;
				else if (event.key === "ArrowLeft") nextIndex = (currentIndex - 1 + TAB_ORDER.length) % TAB_ORDER.length;
				else if (event.key === "Home") nextIndex = 0;
				else if (event.key === "End") nextIndex = TAB_ORDER.length - 1;
				else return;
				event.preventDefault();
				const next = TAB_ORDER[nextIndex];
				setActiveTab(next);
				if (next === "account") accountTabRef.current?.focus();
				else if (next === "access") accessTabRef.current?.focus();
				else if (next === "system") systemTabRef.current?.focus();
				else logsTabRef.current?.focus();
			}, [activeTab]);
			const signOut = (0, react.useCallback)(async () => {
				setAuthBusy(true);
				try {
					if (!(await fetch("/api/auth/logout", {
						method: "POST",
						headers: localeFetchHeaders()
					})).ok) throw new Error("logout failed");
					window.location.href = "/login";
				} catch {
					setAuthBusy(false);
					setConfirmingSignOut(false);
					flash({
						kind: "error",
						text: t("account.logoutFailed", void 0, locale),
						owner: "account"
					});
				}
			}, [flash, locale]);
			const changePassword = (0, react.useCallback)(async () => {
				if (newPassword !== confirm) {
					flash({
						kind: "error",
						text: t("password.mismatch", void 0, locale),
						owner: "password"
					});
					return;
				}
				setAuthBusy(true);
				try {
					const res = await fetch("/api/auth/change-password", {
						method: "POST",
						headers: localeFetchHeaders({ "content-type": "application/json" }),
						body: JSON.stringify({
							oldPassword,
							newPassword
						})
					});
					const data = await res.json();
					if (res.ok) {
						setOldPassword("");
						setNewPassword("");
						setConfirm("");
						flash({
							kind: "ok",
							text: t("password.ok", void 0, locale),
							owner: "password"
						});
					} else flash({
						kind: "error",
						text: data.error ?? t("common.updateFailed", void 0, locale),
						owner: "password"
					});
				} catch {
					flash({
						kind: "error",
						text: t("common.updateFailed", void 0, locale),
						owner: "password"
					});
				} finally {
					setAuthBusy(false);
				}
			}, [
				oldPassword,
				newPassword,
				confirm,
				flash,
				locale
			]);
			const toggleLoopbackLoginCheck = (0, react.useCallback)(async (next) => {
				if (registered === false) {
					flash({
						kind: "error",
						text: t("common.needsAdminRedirect", void 0, locale),
						owner: "policy"
					});
					window.setTimeout(() => {
						window.location.href = "/login";
					}, 1200);
					return;
				}
				setAuthBusy(true);
				try {
					const res = await fetch("/api/auth/policy", {
						method: "POST",
						headers: localeFetchHeaders({ "content-type": "application/json" }),
						body: JSON.stringify({ requireLoopbackLogin: next })
					});
					const data = await res.json();
					if (res.ok) {
						setLoopbackLoginCheck(data.requireLoopbackLogin === true);
						if (next && !signedIn) {
							flash({
								kind: "ok",
								text: t("policy.loopbackEnabledRedirect", void 0, locale),
								owner: "policy"
							});
							window.setTimeout(() => {
								window.location.href = "/login";
							}, 1200);
							return;
						}
						refresh();
						flash({
							kind: "ok",
							text: t(next ? "policy.loopbackEnabled" : "policy.loopbackDisabled", void 0, locale),
							owner: "policy"
						});
					} else flash({
						kind: "error",
						text: data.error ?? t("common.updateFailed", void 0, locale),
						owner: "policy"
					});
				} catch {
					flash({
						kind: "error",
						text: t("common.updateFailed", void 0, locale),
						owner: "policy"
					});
				} finally {
					setAuthBusy(false);
				}
			}, [
				flash,
				refresh,
				registered,
				signedIn,
				setLoopbackLoginCheck,
				locale
			]);
			/**
			* Flips the slider-puzzle switch. Unlike the loopback switch this can never
			* lock anyone out — the puzzle is solvable — so there is no navigation side
			* effect; the only failure mode is "no admin account yet", which the backend
			* refuses (the flag lives in the credential file, whose existence is what
			* marks the administrator as registered).
			*/
			const toggleSlideVerification = (0, react.useCallback)(async (next) => {
				if (registered === false) {
					flash({
						kind: "error",
						text: t("common.needsAdminRedirect", void 0, locale),
						owner: "challenge"
					});
					window.setTimeout(() => {
						window.location.href = "/login";
					}, 1200);
					return;
				}
				setAuthBusy(true);
				try {
					const res = await fetch("/api/auth/challenge-policy", {
						method: "POST",
						headers: localeFetchHeaders({ "content-type": "application/json" }),
						body: JSON.stringify({ slideVerification: next })
					});
					const data = await res.json();
					if (res.ok) {
						setSlideVerification(data.slideVerification === true);
						flash({
							kind: "ok",
							text: t(next ? "policy.challengeEnabled" : "policy.challengeDisabled", void 0, locale),
							owner: "challenge"
						});
					} else flash({
						kind: "error",
						text: data.error ?? t("common.updateFailed", void 0, locale),
						owner: "challenge"
					});
				} catch {
					flash({
						kind: "error",
						text: t("common.updateFailed", void 0, locale),
						owner: "challenge"
					});
				} finally {
					setAuthBusy(false);
				}
			}, [
				flash,
				registered,
				setSlideVerification,
				locale
			]);
			/** Persists the selected session lifetime immediately on change (mirrors
			* the policy toggle: load via hook, save on interaction, flash the outcome). */
			const saveSessionMaxAge = (0, react.useCallback)(async (next) => {
				setAuthBusy(true);
				try {
					const res = await fetch("/api/auth/session-max-age", {
						method: "POST",
						headers: localeFetchHeaders({ "content-type": "application/json" }),
						body: JSON.stringify({ days: next })
					});
					const data = await res.json();
					if (res.ok) {
						if (typeof data.days === "number") setSessionMaxAgeDays(data.days);
						flash({
							kind: "ok",
							text: t("policy.sessionSaved", { days: next }, locale),
							owner: "sessionMaxAge"
						});
					} else flash({
						kind: "error",
						text: data.error ?? t("common.updateFailed", void 0, locale),
						owner: "sessionMaxAge"
					});
				} catch {
					flash({
						kind: "error",
						text: t("common.updateFailed", void 0, locale),
						owner: "sessionMaxAge"
					});
				} finally {
					setAuthBusy(false);
				}
			}, [
				flash,
				setSessionMaxAgeDays,
				locale
			]);
			const changeUsername = (0, react.useCallback)(async () => {
				setAuthBusy(true);
				try {
					const res = await fetch("/api/auth/change-username", {
						method: "POST",
						headers: localeFetchHeaders({ "content-type": "application/json" }),
						body: JSON.stringify({
							newUsername,
							currentPassword: usernamePassword
						})
					});
					const data = await res.json();
					if (res.ok) {
						setNewUsername("");
						setUsernamePassword("");
						if (typeof data.username === "string") setUsername(data.username);
						flash({
							kind: "ok",
							text: t("username.ok", void 0, locale),
							owner: "username"
						});
					} else flash({
						kind: "error",
						text: data.error ?? t("common.updateFailed", void 0, locale),
						owner: "username"
					});
				} catch {
					flash({
						kind: "error",
						text: t("common.updateFailed", void 0, locale),
						owner: "username"
					});
				} finally {
					setAuthBusy(false);
				}
			}, [
				newUsername,
				usernamePassword,
				flash,
				setUsername,
				locale
			]);
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
				className: "dsh-wsa-wrap",
				children: [
					/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("header", {
						className: "dsh-wsa-header",
						children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("h1", {
							className: "dsh-wsa-title",
							children: t$1("section.title")
						}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
							className: "dsh-wsa-subtitle",
							children: t$1("section.subtitle")
						})]
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
						className: "dsh-wsa-tabs",
						role: "tablist",
						"aria-label": t$1("tabs.ariaLabel"),
						onKeyDown: handleTabKeyDown,
						children: [
							/* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
								ref: accountTabRef,
								id: "dsh-wsa-tab-account",
								type: "button",
								role: "tab",
								"aria-selected": activeTab === "account",
								"aria-controls": "dsh-wsa-panel-account",
								tabIndex: activeTab === "account" ? 0 : -1,
								className: "dsh-wsa-tab",
								onClick: () => setActiveTab("account"),
								children: t$1("tabs.account")
							}),
							/* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
								ref: accessTabRef,
								id: "dsh-wsa-tab-access",
								type: "button",
								role: "tab",
								"aria-selected": activeTab === "access",
								"aria-controls": "dsh-wsa-panel-access",
								tabIndex: activeTab === "access" ? 0 : -1,
								className: "dsh-wsa-tab",
								onClick: () => setActiveTab("access"),
								children: t$1("tabs.remote")
							}),
							/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("button", {
								ref: systemTabRef,
								id: "dsh-wsa-tab-system",
								type: "button",
								role: "tab",
								"aria-selected": activeTab === "system",
								"aria-controls": "dsh-wsa-panel-system",
								tabIndex: activeTab === "system" ? 0 : -1,
								className: "dsh-wsa-tab",
								onClick: () => setActiveTab("system"),
								children: [
									/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { children: t$1("tabs.updates") }),
									(hasUpdate || hasDshUpdate) && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
										className: "dsh-wsa-tab-new",
										"aria-label": t$1("tabs.newBadgeAria"),
										children: "NEW"
									}),
									restartAttention && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
										className: "dsh-wsa-tab-dot",
										"aria-label": t$1("tabs.restartDotAria"),
										title: t$1("tabs.restartDotAria")
									})
								]
							}),
							/* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
								ref: logsTabRef,
								id: "dsh-wsa-tab-logs",
								type: "button",
								role: "tab",
								"aria-selected": activeTab === "logs",
								"aria-controls": "dsh-wsa-panel-logs",
								tabIndex: activeTab === "logs" ? 0 : -1,
								className: "dsh-wsa-tab",
								onClick: () => setActiveTab("logs"),
								children: t$1("tabs.logs")
							})
						]
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
						id: "dsh-wsa-panel-account",
						role: "tabpanel",
						"aria-labelledby": "dsh-wsa-tab-account",
						hidden: activeTab !== "account",
						className: "dsh-wsa-panel",
						children: [
							needsRegistration && /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
								className: "dsh-wsa-notice dsh-wsa-notice--error dsh-wsa-notice--callout",
								role: "alert",
								children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
									style: {
										display: "flex",
										alignItems: "flex-start",
										gap: 8,
										minWidth: 0
									},
									children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)(NoticeIcon, { kind: "error" }), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
										style: {
											display: "flex",
											flexDirection: "column",
											gap: 2
										},
										children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
											className: "dsh-wsa-notice-title",
											children: t$1("account.needsAdminTitle")
										}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { children: t$1("account.needsAdminDesc") })]
									})]
								}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
									type: "button",
									onClick: () => {
										window.location.href = "/login";
									},
									className: "dsh-wsa-btn dsh-wsa-btn--primary dsh-wsa-btn--sm",
									children: t$1("account.goRegister")
								})]
							}),
							!needsRegistration && /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("section", {
								className: "dsh-wsa-group",
								children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("h2", {
									className: "dsh-wsa-group-title",
									children: t$1("account.groupTitle")
								}), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
									className: "dsh-wsa-list",
									children: [
										/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
											className: "dsh-wsa-row-stack",
											children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
												className: "dsh-wsa-row-main",
												children: [
													/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
														className: "dsh-wsa-row-body",
														children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
															className: "dsh-wsa-row-label",
															children: !statusUnknown ? signedIn ? t$1("account.statusLoggedIn", { username: username ?? t$1("account.adminFallback") }) : t$1("account.statusAdmin", { username: username ?? t$1("account.adminFallback") }) : t$1("account.statusLabel")
														}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
															className: "dsh-wsa-row-desc",
															children: failed ? t$1("account.statusLoadFailed") : statusUnknown ? t$1("account.statusLoading") : signedIn ? t$1("account.statusAuthedDesc") : signedOut ? t$1("account.statusUnauthedDesc") : t$1("account.statusLoopbackDesc")
														})]
													}),
													!statusUnknown && signedIn && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
														className: "dsh-wsa-row-control",
														children: /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
															className: "dsh-wsa-popover-anchor",
															children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
																type: "button",
																onClick: () => setConfirmingSignOut(true),
																disabled: busy,
																className: "dsh-wsa-btn dsh-wsa-btn--danger-outline dsh-wsa-btn--sm",
																children: t$1("account.logout")
															}), confirmingSignOut && /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
																role: "alertdialog",
																"aria-label": t$1("account.logoutConfirmAria"),
																className: "dsh-wsa-popover dsh-wsa-popover--right",
																children: [
																	/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
																		"aria-hidden": "true",
																		className: "dsh-wsa-popover-arrow"
																	}),
																	/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
																		className: "dsh-wsa-popover-text",
																		children: t$1("account.logoutConfirmText")
																	}),
																	/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
																		className: "dsh-wsa-popover-actions",
																		children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
																			type: "button",
																			onClick: () => setConfirmingSignOut(false),
																			disabled: busy,
																			className: "dsh-wsa-btn dsh-wsa-btn--outline dsh-wsa-btn--sm",
																			children: t$1("common.cancel")
																		}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
																			type: "button",
																			onClick: () => void signOut(),
																			disabled: busy,
																			className: "dsh-wsa-btn dsh-wsa-btn--danger dsh-wsa-btn--sm",
																			children: t$1("account.logoutConfirmBtn")
																		})]
																	})
																]
															})]
														})
													}),
													!statusUnknown && signedOut && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
														className: "dsh-wsa-row-control",
														children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
															type: "button",
															onClick: () => {
																window.location.href = "/login";
															},
															className: "dsh-wsa-btn dsh-wsa-btn--primary dsh-wsa-btn--sm",
															children: t$1("account.goLogin")
														})
													})
												]
											}), notice?.owner === "account" && /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
												className: `dsh-wsa-notice ${notice.kind === "ok" ? "dsh-wsa-notice--success" : "dsh-wsa-notice--error"}`,
												role: notice.kind === "ok" ? "status" : "alert",
												children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)(NoticeIcon, { kind: notice.kind }), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { children: notice.text })]
											})]
										}),
										/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
											className: "dsh-wsa-row-stack dsh-wsa-row-stack--disclosure",
											children: [
												/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("button", {
													type: "button",
													onClick: () => setExpanded(expanded === "username" ? null : "username"),
													disabled: busy,
													"aria-expanded": expanded === "username",
													className: "dsh-wsa-disclosure-row",
													style: {
														display: "flex",
														alignItems: "center",
														justifyContent: "space-between",
														width: "100%",
														margin: 0,
														padding: "14px 16px",
														border: 0,
														boxShadow: "none",
														background: "transparent",
														textAlign: "left",
														appearance: "none"
													},
													children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", {
														className: "dsh-wsa-row-body",
														style: {
															flex: 1,
															minWidth: 0,
															alignItems: "flex-start",
															textAlign: "left"
														},
														children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
															className: "dsh-wsa-row-label",
															children: t$1("username.title")
														}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
															className: "dsh-wsa-row-desc",
															children: t$1("username.desc")
														})]
													}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
														className: "dsh-wsa-disclosure-chevron",
														"aria-hidden": "true",
														style: {
															marginLeft: "auto",
															flexShrink: 0
														},
														children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)(Chevron, { up: expanded === "username" })
													})]
												}),
												expanded === "username" && /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("form", {
													className: "dsh-wsa-inline-form",
													onSubmit: (event) => {
														event.preventDefault();
														changeUsername();
													},
													children: [
														/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("label", {
															className: "dsh-wsa-field",
															children: [t$1("username.newLabel"), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("input", {
																type: "text",
																value: newUsername,
																onChange: (event) => setNewUsername(event.target.value),
																autoComplete: "username",
																className: "dsh-wsa-input"
															})]
														}),
														/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("label", {
															className: "dsh-wsa-field",
															children: [t$1("username.currentPwdLabel"), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("input", {
																type: "password",
																value: usernamePassword,
																onChange: (event) => setUsernamePassword(event.target.value),
																autoComplete: "current-password",
																className: "dsh-wsa-input"
															})]
														}),
														/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
															className: "dsh-wsa-form-actions",
															children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
																type: "submit",
																disabled: busy,
																className: "dsh-wsa-btn dsh-wsa-btn--primary dsh-wsa-btn--sm",
																children: t$1("username.submit")
															})
														})
													]
												}),
												notice?.owner === "username" && /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
													className: `dsh-wsa-notice ${notice.kind === "ok" ? "dsh-wsa-notice--success" : "dsh-wsa-notice--error"}`,
													role: notice.kind === "ok" ? "status" : "alert",
													children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)(NoticeIcon, { kind: notice.kind }), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { children: notice.text })]
												})
											]
										}),
										/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
											className: "dsh-wsa-row-stack dsh-wsa-row-stack--disclosure",
											children: [
												/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("button", {
													type: "button",
													onClick: () => setExpanded(expanded === "password" ? null : "password"),
													disabled: busy,
													"aria-expanded": expanded === "password",
													className: "dsh-wsa-disclosure-row",
													style: {
														display: "flex",
														alignItems: "center",
														justifyContent: "space-between",
														width: "100%",
														margin: 0,
														padding: "14px 16px",
														border: 0,
														boxShadow: "none",
														background: "transparent",
														textAlign: "left",
														appearance: "none"
													},
													children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", {
														className: "dsh-wsa-row-body",
														style: {
															flex: 1,
															minWidth: 0,
															alignItems: "flex-start",
															textAlign: "left"
														},
														children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
															className: "dsh-wsa-row-label",
															children: t$1("password.title")
														}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
															className: "dsh-wsa-row-desc",
															children: t$1("password.desc")
														})]
													}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
														className: "dsh-wsa-disclosure-chevron",
														"aria-hidden": "true",
														style: {
															marginLeft: "auto",
															flexShrink: 0
														},
														children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)(Chevron, { up: expanded === "password" })
													})]
												}),
												expanded === "password" && /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("form", {
													className: "dsh-wsa-inline-form",
													onSubmit: (event) => {
														event.preventDefault();
														changePassword();
													},
													children: [
														/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("label", {
															className: "dsh-wsa-field",
															children: [t$1("password.currentLabel"), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("input", {
																type: "password",
																value: oldPassword,
																onChange: (event) => setOldPassword(event.target.value),
																autoComplete: "current-password",
																className: "dsh-wsa-input"
															})]
														}),
														/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("label", {
															className: "dsh-wsa-field",
															children: [t$1("password.newLabel"), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("input", {
																type: "password",
																value: newPassword,
																onChange: (event) => setNewPassword(event.target.value),
																autoComplete: "new-password",
																className: "dsh-wsa-input"
															})]
														}),
														/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("label", {
															className: "dsh-wsa-field",
															children: [t$1("password.confirmLabel"), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("input", {
																type: "password",
																value: confirm,
																onChange: (event) => setConfirm(event.target.value),
																autoComplete: "new-password",
																className: "dsh-wsa-input"
															})]
														}),
														/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
															className: "dsh-wsa-form-actions",
															children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
																type: "submit",
																disabled: busy,
																className: "dsh-wsa-btn dsh-wsa-btn--primary dsh-wsa-btn--sm",
																children: t$1("password.submit")
															})
														})
													]
												}),
												notice?.owner === "password" && /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
													className: `dsh-wsa-notice ${notice.kind === "ok" ? "dsh-wsa-notice--success" : "dsh-wsa-notice--error"}`,
													role: notice.kind === "ok" ? "status" : "alert",
													children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)(NoticeIcon, { kind: notice.kind }), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { children: notice.text })]
												})
											]
										})
									]
								})]
							}),
							/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("section", {
								className: "dsh-wsa-group",
								children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("h2", {
									className: "dsh-wsa-group-title",
									children: t$1("policy.groupTitle")
								}), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
									className: "dsh-wsa-list",
									children: [
										/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
											className: "dsh-wsa-row-stack",
											children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
												className: "dsh-wsa-row-main",
												children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
													className: "dsh-wsa-row-body",
													children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
														className: "dsh-wsa-row-label",
														children: t$1("policy.loopbackTitle")
													}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
														className: "dsh-wsa-row-desc",
														children: needsRegistration ? t$1("policy.loopbackNeedsAdmin") : loopbackLoginCheck === void 0 ? t$1("policy.loopbackLoading") : t$1("policy.loopbackDesc")
													})]
												}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
													className: "dsh-wsa-row-control",
													children: /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("label", {
														className: `dsh-wsa-switch${loopbackLoginCheck === true ? " is-on" : ""}${busy || loopbackLoginCheck === void 0 ? " is-disabled" : ""}`,
														"aria-label": t$1("policy.loopbackTitle"),
														children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("input", {
															type: "checkbox",
															checked: loopbackLoginCheck === true,
															disabled: busy || loopbackLoginCheck === void 0,
															onChange: (event) => void toggleLoopbackLoginCheck(event.target.checked),
															className: "dsh-wsa-switch-input"
														}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
															className: "dsh-wsa-switch-thumb",
															"aria-hidden": "true"
														})]
													})
												})]
											}), notice?.owner === "policy" && /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
												className: `dsh-wsa-notice ${notice.kind === "ok" ? "dsh-wsa-notice--success" : "dsh-wsa-notice--error"}`,
												role: notice.kind === "ok" ? "status" : "alert",
												children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)(NoticeIcon, { kind: notice.kind }), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { children: notice.text })]
											})]
										}),
										/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
											className: "dsh-wsa-row-stack",
											children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
												className: "dsh-wsa-row-main",
												children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
													className: "dsh-wsa-row-body",
													children: [
														/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
															className: "dsh-wsa-row-label",
															children: t$1("policy.challengeTitle")
														}),
														/* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
															className: "dsh-wsa-row-desc",
															children: t$1("policy.challengeDesc")
														}),
														(needsRegistration || slideVerification === void 0) && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
															className: "dsh-wsa-row-hint",
															children: needsRegistration ? t$1("policy.challengeNeedsAdmin") : t$1("policy.challengeLoading")
														})
													]
												}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
													className: "dsh-wsa-row-control",
													children: /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("label", {
														className: `dsh-wsa-switch${slideVerification === true ? " is-on" : ""}${busy || slideVerification === void 0 ? " is-disabled" : ""}`,
														"aria-label": t$1("policy.challengeTitle"),
														children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("input", {
															type: "checkbox",
															checked: slideVerification === true,
															disabled: busy || slideVerification === void 0,
															onChange: (event) => void toggleSlideVerification(event.target.checked),
															className: "dsh-wsa-switch-input"
														}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
															className: "dsh-wsa-switch-thumb",
															"aria-hidden": "true"
														})]
													})
												})]
											}), notice?.owner === "challenge" && /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
												className: `dsh-wsa-notice ${notice.kind === "ok" ? "dsh-wsa-notice--success" : "dsh-wsa-notice--error"}`,
												role: notice.kind === "ok" ? "status" : "alert",
												children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)(NoticeIcon, { kind: notice.kind }), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { children: notice.text })]
											})]
										}),
										!needsRegistration && /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
											className: "dsh-wsa-row-stack",
											children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
												className: "dsh-wsa-row-main",
												children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
													className: "dsh-wsa-row-body",
													children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
														className: "dsh-wsa-row-label",
														children: t$1("policy.sessionTitle")
													}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
														className: "dsh-wsa-row-desc",
														children: t$1("policy.sessionDesc")
													})]
												}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
													className: "dsh-wsa-row-control",
													children: sessionMaxAgeDays === void 0 ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
														className: "dsh-wsa-row-desc",
														children: t$1("policy.sessionLoading")
													}) : /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", {
														className: "dsh-wsa-select-wrap",
														children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("select", {
															"aria-label": t$1("policy.sessionTitle"),
															value: sessionMaxAgeDays,
															disabled: busy,
															onChange: (event) => void saveSessionMaxAge(Number(event.target.value)),
															className: "dsh-wsa-select",
															children: SESSION_MAX_AGE_CHOICES.map((days) => /* @__PURE__ */ (0, react_jsx_runtime.jsx)("option", {
																value: days,
																children: t$1("policy.sessionDays", { days })
															}, days))
														}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
															className: "dsh-wsa-select-chevron",
															"aria-hidden": "true",
															children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)(Chevron, { up: false })
														})]
													})
												})]
											}), notice?.owner === "sessionMaxAge" && /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
												className: `dsh-wsa-notice ${notice.kind === "ok" ? "dsh-wsa-notice--success" : "dsh-wsa-notice--error"}`,
												role: notice.kind === "ok" ? "status" : "alert",
												children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)(NoticeIcon, { kind: notice.kind }), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { children: notice.text })]
											})]
										})
									]
								})]
							})
						]
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
						id: "dsh-wsa-panel-access",
						role: "tabpanel",
						"aria-labelledby": "dsh-wsa-tab-access",
						hidden: activeTab !== "access",
						className: "dsh-wsa-panel",
						children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)(RemoteAccessPanel, {
							active: activeTab === "access",
							registrationPending: needsRegistration
						})
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
						id: "dsh-wsa-panel-system",
						role: "tabpanel",
						"aria-labelledby": "dsh-wsa-tab-system",
						hidden: activeTab !== "system",
						className: "dsh-wsa-panel",
						children: [
							/* @__PURE__ */ (0, react_jsx_runtime.jsx)(UpdateCard, {
								takePrefetch: takeUpdatePrefetch,
								disabled: busy,
								onBusyChange: setUpdateBusy,
								onRestartAttention: setRestartAttention,
								onUpdateAvailable: setHasUpdate
							}),
							/* @__PURE__ */ (0, react_jsx_runtime.jsx)(DshUpgradeCard, {
								takePrefetch: takeDshUpgradePrefetch,
								disabled: busy,
								onBusyChange: setDshUpgradeBusy,
								onUpdateAvailable: setHasDshUpdate
							}),
							/* @__PURE__ */ (0, react_jsx_runtime.jsx)(RestartCard, {
								takePrefetch: takeRestartStatusPrefetch,
								disabled: busy,
								onBusyChange: setRestartBusy,
								attention: restartAttention
							})
						]
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
						id: "dsh-wsa-panel-logs",
						role: "tabpanel",
						"aria-labelledby": "dsh-wsa-tab-logs",
						hidden: activeTab !== "logs",
						className: "dsh-wsa-panel",
						children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)(LogsCard, { active: activeTab === "logs" })
					}),
					about !== void 0 && (about.version !== void 0 || about.repository !== void 0) && /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("footer", {
						className: "dsh-wsa-footer",
						children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
							className: "dsh-wsa-footer-meta",
							children: about.version !== void 0 ? t$1("about.version", { version: about.version }) : "dsh-web-startup-auth"
						}), about.repository !== void 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("a", {
							href: about.repository,
							target: "_blank",
							rel: "noopener noreferrer",
							"aria-label": t$1("about.githubAria"),
							className: "dsh-wsa-link",
							children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)(GitHubMark, {}), "GitHub"]
						})]
					})
				]
			});
		}
		/**
		* Register the auth section once the `settings.section` declaration is on
		* the ledger. The label is a plain string (no locale dependency).
		*
		* Note: 0.1.2 dropped the client-runtime aggregate type and the `slots`
		* Context member is not re-declared by any package we depend on, so the
		* service is read through a narrow structural assertion (cordis proxies the
		* property at runtime; the `inject` set above is what guarantees it).
		* @param ctx - client root context.
		*/
		function apply(ctx) {
			const disposeLocale = attachClientLocale(ctx);
			if (typeof ctx.effect === "function") ctx.effect(() => disposeLocale, "dsh-web-startup-auth: locale");
			const slots = ctx.slots;
			if (slots !== void 0) {
				slots.inject("settings.section", () => slots.register({
					name: "settings.section",
					id: SECTION_ID,
					order: 100,
					label: () => t("section.label")
				}, AuthSection));
				registerRemoteConnectionTakeover(slots, RemoteConnectionTakeover, (slot, error) => {
					console.warn(`[dsh-web-startup-auth] 官方“远程连接”接管注册失败（${slot}）：`, error);
				});
			}
			installAuthNavIcon();
			ensureSettingsStyles();
		}
		exports.AuthSection = AuthSection;
		exports.apply = apply;
		exports.inject = inject;
		return module.exports;
	}
});

//# sourceMappingURL=client.js.map