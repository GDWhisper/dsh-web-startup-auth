window.__ModuleLoader__.load({
	id: "dsh-web-startup-auth",
	factory: (require) => {
		var module = { exports: {} };
		var exports = module.exports;
		Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });
		let react = require("react");
		let react_jsx_runtime = require("react/jsx-runtime");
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
		// src/client/restart-card.tsx
		/** Initial delay before polling the server after a restart begins. */
		const INITIAL_POLL_DELAY_MS = 1500;
		/** Delay between consecutive recovery poll requests. */
		const POLL_INTERVAL_MS = 1e3;
		/** Per-request timeout for recovery polling. */
		const POLL_REQUEST_TIMEOUT_MS = 2500;
		/** Overall recovery window before giving up and unlocking the UI. */
		const POLL_TIMEOUT_MS = 45e3;
		const REQUESTING_TEXT = "正在发送重启请求…";
		const WAITING_TEXT = "正在重启 dsh web，等待服务恢复…";
		const TIMEOUT_TEXT = "重启后 45 秒内未检测到服务恢复，请检查运行终端或服务管理器。";
		const STOPPING_TEXT = "正在发送停止请求…";
		const STOPPED_TEXT = "dsh web 已停止，如需再次使用请从终端或服务管理器重新启动。";
		const UNSUPPORTED_REASON_TEXT = {
			missing_app_exit: "当前宿主不支持退出重启。",
			random_port: "当前使用随机端口（--port 0），不支持原地重启。",
			invalid_exit_code: "环境变量 DSH_WEB_RESTART_EXIT_CODE 无效（需为 0-255 整数）。"
		};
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
					cache: "no-store"
				});
				if (!res.ok) return { failed: true };
				const body = parseRestartStatus(await res.json());
				if (body === void 0) return { failed: true };
				return { body };
			} catch {
				return { failed: true };
			}
		}
		function describeUnsupported(reason) {
			if (reason !== void 0 && reason in UNSUPPORTED_REASON_TEXT) return UNSUPPORTED_REASON_TEXT[reason];
			return "当前运行环境不支持重启。";
		}
		function describeStopUnsupported(reason) {
			if (reason === "missing_app_exit") return "当前宿主不支持停止服务。";
			return "当前运行环境不支持停止服务。";
		}
		function describeMode(status) {
			if (status.mode === "self-respawn") return "自重启模式：退出后自动在后台重新启动（日志写入 web-server.log，可用 dsh web status / stop 管理）。";
			if (typeof status.exitCode === "number") return `托管模式：以退出码 ${status.exitCode} 退出，等待外部管理器拉起。`;
			return "托管模式：退出后等待外部管理器拉起。";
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
		const POPOVER_STYLE = {
			position: "absolute",
			top: "calc(100% + 10px)",
			left: 0,
			zIndex: 10,
			minWidth: 260,
			maxWidth: "min(300px, calc(100vw - 48px))",
			padding: "12px 14px",
			background: "var(--dsw-alias-bg-layer-2, #ffffff)",
			border: "1px solid var(--dsw-alias-border-l3, #e5e5e5)",
			borderRadius: 8,
			boxShadow: "0 4px 12px rgba(0, 0, 0, 0.12)"
		};
		const POPOVER_ARROW_STYLE = {
			position: "absolute",
			top: -6,
			left: 28,
			width: 10,
			height: 10,
			background: "var(--dsw-alias-bg-layer-2, #ffffff)",
			borderLeft: "1px solid var(--dsw-alias-border-l3, #e5e5e5)",
			borderTop: "1px solid var(--dsw-alias-border-l3, #e5e5e5)",
			transform: "rotate(45deg)"
		};
		/**
		* Renders the "服务控制" card with pre-flight status awareness, anchored
		* confirmation popovers for restart and stop, and bounded recovery polling
		* until the server returns after a restart.
		*/
		function RestartCard({ takePrefetch, disabled, onBusyChange, cardStyle, buttonStyle, attention = false }) {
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
				const deadline = Date.now() + POLL_TIMEOUT_MS;
				let sawOffline = false;
				const failTimeout = () => {
					if (!pollingActiveRef.current || !mountedRef.current) return;
					pollTimedOutRef.current = true;
					cleanupPolling();
					setPolling(false);
					onBusyChange(false);
					setNotice({
						kind: "error",
						text: TIMEOUT_TEXT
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
						const res = await fetch("/api/remote/restart/status", {
							credentials: "same-origin",
							cache: "no-store",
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
						headers: { "content-type": "application/json" },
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
							text: "服务已在重启中，请稍候。"
						});
						setStatusNonce((value) => value + 1);
						return;
					}
					setRequesting(false);
					onBusyChange(false);
					if (res.status === 401) {
						setNotice({
							kind: "error",
							text: "未登录或登录已失效，请重新登录后再试。"
						});
						return;
					}
					if (res.status === 403) {
						setNotice({
							kind: "error",
							text: "请求未通过同源校验，请刷新页面后重试。"
						});
						return;
					}
					if (res.status === 415) {
						setNotice({
							kind: "error",
							text: "请求格式不受支持，请刷新页面后重试。"
						});
						return;
					}
					if (res.status === 503) {
						setNotice({
							kind: "error",
							text: describeUnsupported(payload.reason)
						});
						setStatusNonce((value) => value + 1);
						return;
					}
					if (res.status === 500 && payload.error === "restart_spawn_failed") {
						setNotice({
							kind: "error",
							text: "启动新进程失败，请检查运行终端或服务日志。"
						});
						return;
					}
					setNotice({
						kind: "error",
						text: "重启失败，请检查运行终端或服务日志后重试。"
					});
				} catch {
					if (!mountedRef.current) return;
					setRequesting(false);
					onBusyChange(false);
					setNotice({
						kind: "error",
						text: "重启请求失败，请检查网络连接或服务状态后重试。"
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
						headers: { "content-type": "application/json" },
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
							text: "服务已在重启中，请稍候。"
						});
						setStatusNonce((value) => value + 1);
						return;
					}
					setStopping(false);
					onBusyChange(false);
					if (res.status === 401) {
						setNotice({
							kind: "error",
							text: "未登录或登录已失效，请重新登录后再试。"
						});
						return;
					}
					if (res.status === 403) {
						setNotice({
							kind: "error",
							text: "请求未通过同源校验，请刷新页面后重试。"
						});
						return;
					}
					if (res.status === 415) {
						setNotice({
							kind: "error",
							text: "请求格式不受支持，请刷新页面后重试。"
						});
						return;
					}
					if (res.status === 503) {
						setNotice({
							kind: "error",
							text: describeStopUnsupported(payload.reason)
						});
						setStatusNonce((value) => value + 1);
						return;
					}
					setNotice({
						kind: "error",
						text: "停止失败，请检查运行终端或服务日志后重试。"
					});
				} catch {
					if (!mountedRef.current) return;
					setStopping(false);
					onBusyChange(false);
					setNotice({
						kind: "error",
						text: "停止请求失败，请检查网络连接或服务状态后重试。"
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
				style: attention ? {
					...cardStyle,
					borderColor: "var(--dsw-alias-state-warning-primary, #d48806)"
				} : cardStyle,
				children: [
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("h2", {
						style: {
							fontSize: 16,
							fontWeight: 600,
							margin: "0 0 4px",
							color: "var(--dsw-alias-label-primary, #333)"
						},
						children: "服务控制"
					}),
					attention && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
						style: {
							fontSize: 13,
							margin: "0 0 10px",
							color: "var(--dsw-alias-state-warning-primary, #d48806)"
						},
						children: "插件已更新，请点击「重启 dsh web」使新版本生效。"
					}),
					statusFailed ? /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
						style: {
							display: "flex",
							alignItems: "center",
							gap: 12,
							flexWrap: "wrap"
						},
						children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
							style: {
								fontSize: 13,
								color: "var(--dsw-alias-label-tertiary, #666)",
								margin: 0
							},
							children: "无法读取服务状态，请重试。"
						}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
							type: "button",
							onClick: retryStatus,
							disabled: locked || statusLoading,
							style: {
								...buttonStyle,
								padding: "4px 12px",
								background: "none",
								borderColor: "var(--dsw-alias-border-l2, #d9d9d9)",
								color: "var(--dsw-alias-label-primary, #333)",
								opacity: locked || statusLoading ? .5 : 1,
								cursor: locked || statusLoading ? "default" : "pointer"
							},
							children: "重试"
						})]
					}) : status === void 0 ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
						style: {
							fontSize: 13,
							color: "var(--dsw-alias-label-tertiary, #666)",
							margin: 0
						},
						children: "正在读取服务状态…"
					}) : /* @__PURE__ */ (0, react_jsx_runtime.jsxs)(react_jsx_runtime.Fragment, { children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
						style: {
							fontSize: 13,
							color: "var(--dsw-alias-label-tertiary, #666)",
							margin: "0 0 12px"
						},
						children: status.supported ? describeMode(status) : describeUnsupported(status.reason)
					}), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
						style: {
							display: "flex",
							gap: 8,
							flexWrap: "wrap"
						},
						children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
							style: {
								position: "relative",
								display: "inline-block"
							},
							children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
								type: "button",
								onClick: () => setConfirmAction("restart"),
								disabled: restartButtonDisabled,
								style: {
									...buttonStyle,
									background: "none",
									borderColor: "var(--dsw-alias-state-error-primary, #d4380d)",
									color: "var(--dsw-alias-state-error-primary, #d4380d)",
									opacity: restartButtonDisabled ? .5 : 1,
									cursor: restartButtonDisabled ? "default" : "pointer"
								},
								children: "重启 dsh web"
							}), confirmAction === "restart" && !restartButtonDisabled && /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
								role: "alertdialog",
								"aria-label": "确认重启 dsh web",
								style: POPOVER_STYLE,
								children: [
									/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
										"aria-hidden": true,
										style: POPOVER_ARROW_STYLE
									}),
									/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
										style: {
											fontSize: 13,
											color: "var(--dsw-alias-label-primary, #333)",
											marginBottom: 10
										},
										children: "重启期间连接会短暂中断，恢复后页面将自动刷新。"
									}),
									/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
										style: {
											display: "flex",
											justifyContent: "flex-end",
											gap: 8
										},
										children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
											type: "button",
											onClick: () => setConfirmAction(null),
											disabled: locked,
											style: {
												...buttonStyle,
												padding: "4px 12px",
												background: "none",
												borderColor: "var(--dsw-alias-border-l2, #d9d9d9)",
												color: "var(--dsw-alias-label-primary, #333)"
											},
											children: "取消"
										}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
											type: "button",
											onClick: () => void triggerRestart(),
											disabled: locked,
											style: {
												...buttonStyle,
												padding: "4px 12px",
												background: "var(--dsw-alias-state-error-primary, #d4380d)",
												color: "#ffffff"
											},
											children: "确认重启"
										})]
									})
								]
							})]
						}), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
							style: {
								position: "relative",
								display: "inline-block"
							},
							children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
								type: "button",
								onClick: () => setConfirmAction("stop"),
								disabled: stopButtonDisabled,
								style: {
									...buttonStyle,
									background: "none",
									borderColor: "var(--dsw-alias-state-error-primary, #d4380d)",
									color: "var(--dsw-alias-state-error-primary, #d4380d)",
									opacity: stopButtonDisabled ? .5 : 1,
									cursor: stopButtonDisabled ? "default" : "pointer"
								},
								children: "停止 dsh web"
							}), confirmAction === "stop" && !stopButtonDisabled && /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
								role: "alertdialog",
								"aria-label": "确认停止 dsh web",
								style: POPOVER_STYLE,
								children: [
									/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
										"aria-hidden": true,
										style: POPOVER_ARROW_STYLE
									}),
									/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
										style: {
											fontSize: 13,
											color: "var(--dsw-alias-label-primary, #333)",
											marginBottom: 10
										},
										children: "停止后网页连接会断开，需要回到终端（dsh web）或服务管理器重新启动。"
									}),
									/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
										style: {
											display: "flex",
											justifyContent: "flex-end",
											gap: 8
										},
										children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
											type: "button",
											onClick: () => setConfirmAction(null),
											disabled: locked,
											style: {
												...buttonStyle,
												padding: "4px 12px",
												background: "none",
												borderColor: "var(--dsw-alias-border-l2, #d9d9d9)",
												color: "var(--dsw-alias-label-primary, #333)"
											},
											children: "取消"
										}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
											type: "button",
											onClick: () => void triggerStop(),
											disabled: locked,
											style: {
												...buttonStyle,
												padding: "4px 12px",
												background: "var(--dsw-alias-state-error-primary, #d4380d)",
												color: "#ffffff"
											},
											children: "确认停止"
										})]
									})
								]
							})]
						})]
					})] }),
					(requesting || polling || stopping || stopped) && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
						style: {
							fontSize: 13,
							color: "var(--dsw-alias-label-tertiary, #666)",
							margin: "8px 0 0"
						},
						children: stopped ? STOPPED_TEXT : stopping ? STOPPING_TEXT : polling ? WAITING_TEXT : REQUESTING_TEXT
					}),
					notice !== void 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
						style: {
							fontSize: 13,
							color: notice.kind === "ok" ? "var(--dsw-alias-state-success-primary, #237804)" : "var(--dsw-alias-state-error-primary, #d4380d)",
							margin: "8px 0 0"
						},
						children: notice.text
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
		function asRecord(value) {
			return typeof value === "object" && value !== null ? value : {};
		}
		function sanitizeState(value, fallbackCurrent) {
			const row = asRecord(value);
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
			const row = asRecord(value);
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
			applying = false;
			generation = 0;
			notes = /* @__PURE__ */ new Map();
			notesInflight = /* @__PURE__ */ new Map();
			constructor(options = {}) {
				this.fetchImpl = options.fetchImpl ?? fetch;
				this.now = options.now ?? Date.now;
			}
			/** Last known state (for the card's initial render / tests). */
			currentState() {
				return this.state;
			}
			/** Read the update state, throttled to ten minutes unless `force`. */
			async check(force = false) {
				if (this.inflight !== void 0) return this.inflight;
				if (!force && this.state !== void 0 && this.now() - this.fetchedAt < UPDATE_TTL_MS) return this.state;
				const generation = this.generation;
				const read = (async () => {
					try {
						const response = await this.fetchImpl(UPDATE_CHECK_PATH, {
							credentials: "same-origin",
							cache: "no-store"
						});
						if (!response.ok) return void 0;
						const state = sanitizeState(await response.json(), this.state?.current ?? "");
						if (generation !== this.generation || state === void 0) return void 0;
						this.state = state;
						this.fetchedAt = this.now();
						return state;
					} catch {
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
						headers: { "content-type": "application/json" },
						body: JSON.stringify({ version })
					});
					const body = asRecord(await response.json().catch(() => ({})));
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
							cache: "no-store"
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
		const client = new PluginUpdateClient();
		const READING_TEXT = "正在读取更新状态…";
		const CHECKING_TEXT = "正在检查更新…";
		const CONFIRM_TEXT = "确认升级？将在 profile 目录执行 pnpm add 更新依赖，完成后需重启 dsh web 生效。";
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
		function describeState(state) {
			switch (state.status) {
				case "current": return {
					text: `当前已是最新版本 v${state.latest ?? state.current}`,
					tone: "success"
				};
				case "available": return {
					text: `发现新版本 v${state.latest ?? ""}（当前 v${state.current}）`,
					tone: "primary"
				};
				case "applying": return {
					text: "正在升级插件…",
					tone: "primary"
				};
				case "applied":
				case "restart-required": return {
					text: `已安装 v${state.installed ?? state.latest ?? ""}，请点击「重启 dsh web」使新版本生效`,
					tone: "success"
				};
				case "source-install": return {
					text: "当前为本地源码/链接安装，请在终端自行更新并重启",
					tone: "primary"
				};
				case "not-installed": return {
					text: "未检测到已安装的插件包",
					tone: "primary"
				};
				case "managed": return {
					text: "当前插件由宿主托管，无法在此升级",
					tone: "primary"
				};
				case "unsupported": return {
					text: "当前宿主不支持插件内升级，请手动更新",
					tone: "primary"
				};
				case "busy": return {
					text: "宿主正忙，请稍后重试",
					tone: "error"
				};
				case "failed": return {
					text: state.message !== void 0 ? `更新检查失败：${state.message}` : "更新检查失败",
					tone: "error"
				};
			}
		}
		function UpdateCard({ takePrefetch, disabled, onBusyChange, onRestartAttention, cardStyle, buttonStyle }) {
			const [prefetch] = (0, react.useState)(takePrefetch);
			const [state, setState] = (0, react.useState)(() => {
				const settled = prefetch.settled;
				return settled !== void 0 && "body" in settled && settled.body !== void 0 ? settled.body : void 0;
			});
			const [checking, setChecking] = (0, react.useState)(false);
			const [confirmApply, setConfirmApply] = (0, react.useState)(false);
			const [notesOpen, setNotesOpen] = (0, react.useState)(false);
			const [notes, setNotes] = (0, react.useState)(void 0);
			const [notesLoading, setNotesLoading] = (0, react.useState)(false);
			const [notice, setNotice] = (0, react.useState)(void 0);
			(0, react.useEffect)(() => {
				let active = true;
				if (prefetch.pending !== void 0) prefetch.pending.then((result) => {
					if (!active) return;
					if ("body" in result && result.body !== void 0) setState(result.body);
				});
				return () => {
					active = false;
				};
			}, [prefetch.pending]);
			(0, react.useEffect)(() => {
				onRestartAttention(state?.status === "applied" || state?.status === "restart-required");
			}, [onRestartAttention, state?.status]);
			const refresh = (0, react.useCallback)(async () => {
				setChecking(true);
				setNotice(void 0);
				setConfirmApply(false);
				try {
					const result = await client.check(true);
					if (result !== void 0) setState(result);
					else setNotice("无法读取更新状态，请稍后重试。");
				} finally {
					setChecking(false);
				}
			}, []);
			const apply = (0, react.useCallback)(async (version) => {
				setConfirmApply(false);
				setNotice(void 0);
				onBusyChange(true);
				try {
					const result = await client.apply(version);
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
					setNotes(await client.releaseNotes(version));
				} finally {
					setNotesLoading(false);
				}
			}, [notes, notesOpen]);
			const locked = disabled || checking || state?.status === "applying";
			const description = state === void 0 ? void 0 : describeState(state);
			const upgradeable = state?.status === "available" && typeof state.latest === "string";
			const noteVersion = state === void 0 ? void 0 : releaseNoteVersion(state);
			const simpleButton = {
				...buttonStyle,
				padding: "5px 12px",
				fontSize: 13,
				background: "none",
				borderColor: "var(--dsw-alias-border-l2, #d9d9d9)",
				color: "var(--dsw-alias-label-primary, #333)",
				opacity: locked ? .5 : 1,
				cursor: locked ? "default" : "pointer"
			};
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("section", {
				style: cardStyle,
				children: [
					/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
						style: {
							display: "flex",
							alignItems: "center",
							justifyContent: "space-between",
							gap: 8
						},
						children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("h2", {
							style: {
								fontSize: 16,
								fontWeight: 600,
								margin: 0,
								color: "var(--dsw-alias-label-primary, #333)"
							},
							children: "插件升级"
						}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
							type: "button",
							onClick: () => void refresh(),
							disabled: locked,
							style: simpleButton,
							children: checking ? CHECKING_TEXT : "检查更新"
						})]
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
						style: {
							fontSize: 13,
							margin: "10px 0 0",
							color: description?.tone === "error" ? "var(--dsw-alias-state-error-primary, #d4380d)" : description?.tone === "success" ? "var(--dsw-alias-state-success-primary, #237804)" : "var(--dsw-alias-label-tertiary, #666)"
						},
						children: description === void 0 ? READING_TEXT : description.text
					}),
					state?.status === "failed" && state.message !== void 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
						style: {
							fontSize: 12,
							margin: "4px 0 0",
							color: "var(--dsw-alias-label-tertiary, #666)"
						},
						children: state.message
					}),
					upgradeable && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
						style: {
							marginTop: 12,
							display: "flex",
							gap: 8,
							flexWrap: "wrap",
							alignItems: "center"
						},
						children: !confirmApply ? /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("button", {
							type: "button",
							onClick: () => setConfirmApply(true),
							disabled: locked,
							style: {
								...buttonStyle,
								padding: "5px 12px",
								fontSize: 13,
								background: "var(--dsw-alias-button-info-fill, #4d6bfe)",
								color: "#ffffff",
								opacity: locked ? .5 : 1,
								cursor: locked ? "default" : "pointer"
							},
							children: ["升级到 v", state.latest]
						}) : /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", {
							style: {
								display: "inline-flex",
								gap: 8,
								alignItems: "center",
								flexWrap: "wrap"
							},
							children: [
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
									style: {
										fontSize: 13,
										color: "var(--dsw-alias-label-primary, #333)"
									},
									children: CONFIRM_TEXT
								}),
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
									type: "button",
									onClick: () => void apply(state.latest),
									disabled: locked,
									style: {
										...buttonStyle,
										padding: "4px 12px",
										fontSize: 13,
										background: "var(--dsw-alias-state-error-primary, #d4380d)",
										color: "#ffffff",
										cursor: locked ? "default" : "pointer"
									},
									children: "确认升级"
								}),
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
									type: "button",
									onClick: () => setConfirmApply(false),
									style: simpleButton,
									children: "取消"
								})
							]
						})
					}),
					noteVersion !== void 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
						style: { marginTop: 10 },
						children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
							type: "button",
							onClick: () => void toggleNotes(noteVersion),
							disabled: checking,
							style: {
								background: "none",
								border: "none",
								padding: 0,
								fontSize: 13,
								cursor: "pointer",
								color: "var(--dsw-alias-link, #4d6bfe)",
								fontFamily: "inherit"
							},
							children: notesOpen ? "收起发布说明" : "查看发布说明"
						}), notesOpen && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
							style: {
								marginTop: 8,
								padding: "10px 12px",
								borderRadius: 6,
								background: "var(--dsw-alias-bg-layer-2, #f7f7f7)",
								fontSize: 13,
								lineHeight: 1.6,
								color: "var(--dsw-alias-label-primary, #333)",
								maxHeight: 280,
								overflowY: "auto"
							},
							children: notesLoading ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { children: "正在读取发布说明…" }) : notes !== void 0 && notes.version === noteVersion && notes.body !== void 0 ? /* @__PURE__ */ (0, react_jsx_runtime.jsxs)(react_jsx_runtime.Fragment, { children: [markdownNodes(pickReleaseLanguage(notes.body, "zh")), notes.truncated === true && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
								style: {
									margin: "6px 0 0",
									fontSize: 12
								},
								children: "发布说明已截断，完整内容请打开发布页。"
							})] }) : /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", { children: [
								"暂无发布说明正文，",
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)("a", {
									href: (notes?.url !== void 0 && isSafeHttpUrl(notes.url) ? notes.url : void 0) ?? `https://github.com/GDWhisper/dsh-web-startup-auth/releases/tag/v${noteVersion}`,
									target: "_blank",
									rel: "noreferrer noopener",
									style: { color: "var(--dsw-alias-link, #4d6bfe)" },
									children: "前往 GitHub 发布页"
								}),
								"。"
							] })
						})]
					}),
					notice !== void 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
						style: {
							fontSize: 13,
							margin: "8px 0 0",
							color: "var(--dsw-alias-state-error-primary, #d4380d)"
						},
						children: notice
					})
				]
			});
		}
		/** Prefetch at bundle load, mirroring `startPrefetch` in `src/client/index.tsx`. */
		function startUpdatePrefetch() {
			let inflight = client.check().then((body) => ({ body }), () => ({ failed: true }));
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
		/** Nav label, and the only DOM-visible identity of our nav row (see installAuthNavIcon). */
		const SECTION_LABEL = "远程&认证";
		/** Marks a nav row whose glyph was already swapped, so neither React nor the observer loops. */
		const GLYPH_ATTR = "data-dsh-auth-nav-icon";
		/** Shield + check glyph, drawn in the shell's idiom: 16px grid, currentColor, no fill. */
		const SHIELD_GLYPH_MARKUP = "<svg viewBox=\"0 0 16 16\" fill=\"none\" xmlns=\"http://www.w3.org/2000/svg\"><path d=\"M8 1.4 L13.6 3.35 V7.9 C13.6 11.1 11.3 13.45 8 14.6 C4.7 13.45 2.4 11.1 2.4 7.9 V3.35 Z\" stroke=\"currentColor\" stroke-width=\"1.3\" stroke-linejoin=\"round\" /><path d=\"M5.3 7.9 L7.3 9.9 L10.8 6.2\" stroke=\"currentColor\" stroke-width=\"1.6\" stroke-linecap=\"round\" stroke-linejoin=\"round\" /></svg>";
		/** How long a status/action message stays visible. */
		const MESSAGE_MS = 5e3;
		/** Reads `/api/auth/status`; never rejects, so callers need no try/catch. */
		async function readStatus() {
			try {
				const res = await fetch("/api/auth/status");
				if (!res.ok) return { failed: true };
				return { body: await res.json() };
			} catch {
				return { failed: true };
			}
		}
		/** Reads the loopback-login policy; `undefined` means "could not read". */
		async function readPolicy() {
			try {
				const res = await fetch("/api/auth/policy");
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
				const res = await fetch("/api/auth/session-max-age");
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
				const res = await fetch("/api/auth/challenge-policy");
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
				const res = await fetch("/api/auth/about");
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
				if (label.textContent?.trim() !== SECTION_LABEL) continue;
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
		/**
		* GitHub mark for the about card's repository row.
		*
		* A mark plus the word "GitHub" identifies the destination without printing the
		* address: the URL is long, wraps badly in the 460px card, and reads as noise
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
			const [restartAttention, setRestartAttention] = (0, react.useState)(false);
			const busy = authBusy || restartBusy || updateBusy;
			const [notice, setNotice] = (0, react.useState)(void 0);
			const [confirmingSignOut, setConfirmingSignOut] = (0, react.useState)(false);
			/** Which edit form (if any) is expanded; both start collapsed. */
			const [expanded, setExpanded] = (0, react.useState)(null);
			const flash = (0, react.useCallback)((notice) => {
				setNotice(notice);
				if (notice !== void 0) setTimeout(() => setNotice(void 0), MESSAGE_MS);
			}, []);
			const signOut = (0, react.useCallback)(async () => {
				setAuthBusy(true);
				try {
					await fetch("/api/auth/logout", { method: "POST" });
					window.location.href = "/login";
				} catch {
					setAuthBusy(false);
					setConfirmingSignOut(false);
					flash({
						kind: "error",
						text: "退出失败，请重试",
						owner: "account"
					});
				}
			}, [flash]);
			const changePassword = (0, react.useCallback)(async () => {
				if (newPassword !== confirm) {
					flash({
						kind: "error",
						text: "两次输入的新密码不一致",
						owner: "password"
					});
					return;
				}
				setAuthBusy(true);
				try {
					const res = await fetch("/api/auth/change-password", {
						method: "POST",
						headers: { "content-type": "application/json" },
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
							text: "密码已修改",
							owner: "password"
						});
					} else flash({
						kind: "error",
						text: data.error ?? "修改失败，请重试",
						owner: "password"
					});
				} catch {
					flash({
						kind: "error",
						text: "修改失败，请重试",
						owner: "password"
					});
				} finally {
					setAuthBusy(false);
				}
			}, [
				oldPassword,
				newPassword,
				confirm,
				flash
			]);
			const toggleLoopbackLoginCheck = (0, react.useCallback)(async (next) => {
				if (registered === false) {
					flash({
						kind: "error",
						text: "尚未设置管理员账号，正在前往注册页…",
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
						headers: { "content-type": "application/json" },
						body: JSON.stringify({ requireLoopbackLogin: next })
					});
					const data = await res.json();
					if (res.ok) {
						setLoopbackLoginCheck(data.requireLoopbackLogin === true);
						if (next && !signedIn) {
							flash({
								kind: "ok",
								text: "已启用：本机地址将要求登录，正在前往登录页…",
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
							text: next ? "已启用：本机地址将要求登录" : "已关闭：本机访问免登录",
							owner: "policy"
						});
					} else flash({
						kind: "error",
						text: data.error ?? "修改失败，请重试",
						owner: "policy"
					});
				} catch {
					flash({
						kind: "error",
						text: "修改失败，请重试",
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
				setLoopbackLoginCheck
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
						text: "尚未设置管理员账号，正在前往注册页…",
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
						headers: { "content-type": "application/json" },
						body: JSON.stringify({ slideVerification: next })
					});
					const data = await res.json();
					if (res.ok) {
						setSlideVerification(data.slideVerification === true);
						flash({
							kind: "ok",
							text: next ? "已开启：登录时出现拼图验证" : "已关闭：登录不再出现拼图验证",
							owner: "challenge"
						});
					} else flash({
						kind: "error",
						text: data.error ?? "修改失败，请重试",
						owner: "challenge"
					});
				} catch {
					flash({
						kind: "error",
						text: "修改失败，请重试",
						owner: "challenge"
					});
				} finally {
					setAuthBusy(false);
				}
			}, [
				flash,
				registered,
				setSlideVerification
			]);
			/** Persists the selected session lifetime immediately on change (mirrors
			* the policy toggle: load via hook, save on interaction, flash the outcome). */
			const saveSessionMaxAge = (0, react.useCallback)(async (next) => {
				setAuthBusy(true);
				try {
					const res = await fetch("/api/auth/session-max-age", {
						method: "POST",
						headers: { "content-type": "application/json" },
						body: JSON.stringify({ days: next })
					});
					const data = await res.json();
					if (res.ok) {
						if (typeof data.days === "number") setSessionMaxAgeDays(data.days);
						flash({
							kind: "ok",
							text: `已保存：会话有效期 ${next} 天（对新登录的会话生效）`,
							owner: "sessionMaxAge"
						});
					} else flash({
						kind: "error",
						text: data.error ?? "修改失败，请重试",
						owner: "sessionMaxAge"
					});
				} catch {
					flash({
						kind: "error",
						text: "修改失败，请重试",
						owner: "sessionMaxAge"
					});
				} finally {
					setAuthBusy(false);
				}
			}, [flash, setSessionMaxAgeDays]);
			const changeUsername = (0, react.useCallback)(async () => {
				setAuthBusy(true);
				try {
					const res = await fetch("/api/auth/change-username", {
						method: "POST",
						headers: { "content-type": "application/json" },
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
							text: "用户名已更新",
							owner: "username"
						});
					} else flash({
						kind: "error",
						text: data.error ?? "修改失败，请重试",
						owner: "username"
					});
				} catch {
					flash({
						kind: "error",
						text: "修改失败，请重试",
						owner: "username"
					});
				} finally {
					setAuthBusy(false);
				}
			}, [
				newUsername,
				usernamePassword,
				flash,
				setUsername
			]);
			/** Colors use the shell's theme tokens (ui-theme design-platform.css), which
			* flip via body[data-ds-dark-theme]; the literals are light fallbacks for
			* compositions where the theme stylesheet is absent. */
			const inputStyle = {
				width: "100%",
				boxSizing: "border-box",
				padding: "8px 10px",
				border: "1px solid var(--dsw-alias-border-l2, #d9d9d9)",
				borderRadius: 6,
				fontSize: 14,
				fontFamily: "inherit",
				background: "var(--dsw-specific-input-major, #ffffff)",
				color: "var(--dsw-alias-label-primary, #333)"
			};
			const buttonStyle = {
				padding: "8px 16px",
				borderRadius: 6,
				fontSize: 14,
				fontFamily: "inherit",
				cursor: "pointer",
				border: "1px solid transparent"
			};
			/** Card wrapper so the four settings blocks read as visually distinct units. */
			const cardStyle = {
				border: "1px solid var(--dsw-alias-border-l2, #e5e5e5)",
				borderRadius: 10,
				padding: "18px 20px",
				background: "var(--dsw-alias-bg-layer-1, #ffffff)",
				boxShadow: "0 1px 2px rgba(0, 0, 0, 0.04)"
			};
			/** Text-button look used to expand/collapse the username / password forms. */
			const linkStyle = {
				background: "none",
				border: "none",
				color: "var(--dsw-alias-button-info-fill, #4d6bfe)",
				fontSize: 13,
				cursor: "pointer",
				padding: 0,
				fontFamily: "inherit"
			};
			/** Accordion chevron drawn as a symmetric SVG so it rotates about its true
			* visual center (a border-drawn chevron's mass sits at the corner, which
			* drifts when rotated around the box center). */
			const Chevron = ({ up }) => /* @__PURE__ */ (0, react_jsx_runtime.jsx)("svg", {
				width: 14,
				height: 14,
				viewBox: "0 0 14 14",
				"aria-hidden": true,
				style: {
					color: "var(--dsw-alias-label-secondary, #333)",
					transform: up ? "rotate(180deg)" : "rotate(0deg)",
					transition: "transform 0.2s ease",
					transformOrigin: "center"
				},
				children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)("path", {
					d: "M3 5 L7 9 L11 5",
					fill: "none",
					stroke: "currentColor",
					strokeWidth: 2,
					strokeLinecap: "round",
					strokeLinejoin: "round"
				})
			});
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
				style: {
					display: "flex",
					flexDirection: "column",
					gap: 16,
					maxWidth: 460
				},
				children: [
					needsRegistration && /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("section", {
						style: {
							...cardStyle,
							borderColor: "var(--dsw-alias-state-error-primary, #d4380d)"
						},
						children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("h2", {
							style: {
								fontSize: 16,
								fontWeight: 600,
								margin: "0 0 12px",
								color: "var(--dsw-alias-label-primary, #333)"
							},
							children: "尚未设置管理员账号"
						}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
							type: "button",
							onClick: () => {
								window.location.href = "/login";
							},
							style: {
								...buttonStyle,
								background: "var(--dsw-alias-button-info-fill, #4d6bfe)",
								color: "#ffffff"
							},
							children: "前往设置管理员账号"
						})]
					}),
					!needsRegistration && /* @__PURE__ */ (0, react_jsx_runtime.jsxs)(react_jsx_runtime.Fragment, { children: [
						/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("section", {
							style: cardStyle,
							children: [
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)("h2", {
									style: {
										fontSize: 16,
										fontWeight: 600,
										margin: "0 0 4px",
										color: "var(--dsw-alias-label-primary, #333)"
									},
									children: "账号"
								}),
								!statusUnknown && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
									style: {
										fontSize: 13,
										color: "var(--dsw-alias-label-tertiary, #666)",
										margin: "0 0 12px"
									},
									children: signedIn ? `当前登录：${username ?? "管理员"}` : `管理员账号：${username ?? "管理员"}`
								}),
								failed ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
									style: {
										fontSize: 13,
										color: "var(--dsw-alias-label-tertiary, #666)",
										margin: 0
									},
									children: "无法读取登录状态，请重新打开此设置页。"
								}) : statusUnknown ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
									style: {
										fontSize: 13,
										color: "var(--dsw-alias-label-tertiary, #666)",
										margin: 0
									},
									children: "正在读取登录状态…"
								}) : signedIn ? /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
									style: {
										position: "relative",
										display: "inline-block"
									},
									children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
										type: "button",
										onClick: () => setConfirmingSignOut(true),
										disabled: busy,
										style: {
											...buttonStyle,
											background: "none",
											borderColor: "var(--dsw-alias-state-error-primary, #d4380d)",
											color: "var(--dsw-alias-state-error-primary, #d4380d)"
										},
										children: "退出登录"
									}), confirmingSignOut && /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
										role: "alertdialog",
										"aria-label": "确认退出登录",
										style: {
											position: "absolute",
											top: "calc(100% + 10px)",
											left: 0,
											zIndex: 10,
											minWidth: 260,
											padding: "12px 14px",
											background: "var(--dsw-alias-bg-layer-2, #ffffff)",
											border: "1px solid var(--dsw-alias-border-l3, #e5e5e5)",
											borderRadius: 8,
											boxShadow: "0 4px 12px rgba(0, 0, 0, 0.12)"
										},
										children: [
											/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
												"aria-hidden": true,
												style: {
													position: "absolute",
													top: -6,
													left: 28,
													width: 10,
													height: 10,
													background: "var(--dsw-alias-bg-layer-2, #ffffff)",
													borderLeft: "1px solid var(--dsw-alias-border-l3, #e5e5e5)",
													borderTop: "1px solid var(--dsw-alias-border-l3, #e5e5e5)",
													transform: "rotate(45deg)"
												}
											}),
											/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
												style: {
													fontSize: 13,
													color: "var(--dsw-alias-label-primary, #333)",
													marginBottom: 10
												},
												children: "退出登录将回到登录页"
											}),
											/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
												style: {
													display: "flex",
													justifyContent: "flex-end",
													gap: 8
												},
												children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
													type: "button",
													onClick: () => setConfirmingSignOut(false),
													disabled: busy,
													style: {
														...buttonStyle,
														padding: "4px 12px",
														background: "none",
														borderColor: "var(--dsw-alias-border-l2, #d9d9d9)",
														color: "var(--dsw-alias-label-primary, #333)"
													},
													children: "取消"
												}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
													type: "button",
													onClick: () => void signOut(),
													disabled: busy,
													style: {
														...buttonStyle,
														padding: "4px 12px",
														background: "var(--dsw-alias-state-error-primary, #d4380d)",
														color: "#ffffff"
													},
													children: "确认退出"
												})]
											})
										]
									})]
								}) : signedOut ? /* @__PURE__ */ (0, react_jsx_runtime.jsxs)(react_jsx_runtime.Fragment, { children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
									style: {
										fontSize: 13,
										color: "var(--dsw-alias-label-tertiary, #666)",
										margin: "0 0 12px"
									},
									children: "当前未登录，或登录已失效。"
								}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
									type: "button",
									onClick: () => {
										window.location.href = "/login";
									},
									style: {
										...buttonStyle,
										background: "var(--dsw-alias-button-info-fill, #4d6bfe)",
										color: "#ffffff"
									},
									children: "前往登录"
								})] }) : /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
									style: {
										fontSize: 13,
										color: "var(--dsw-alias-label-tertiary, #666)",
										margin: 0
									},
									children: "本机地址免登录；需要强制登录时，打开下方「登录要求」的开关。"
								}),
								notice?.owner === "account" && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
									style: {
										fontSize: 13,
										color: notice.kind === "ok" ? "var(--dsw-alias-state-success-primary, #237804)" : "var(--dsw-alias-state-error-primary, #d4380d)",
										margin: "8px 0 0"
									},
									children: notice.text
								})
							]
						}),
						/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("section", {
							style: cardStyle,
							children: [
								/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
									style: {
										display: "flex",
										alignItems: "center",
										justifyContent: "space-between"
									},
									children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("h2", {
										style: {
											fontSize: 16,
											fontWeight: 600,
											margin: 0,
											color: "var(--dsw-alias-label-primary, #333)"
										},
										children: "修改用户名"
									}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
										type: "button",
										onClick: () => setExpanded(expanded === "username" ? null : "username"),
										disabled: busy,
										"aria-label": expanded === "username" ? "收起" : "修改用户名",
										"aria-expanded": expanded === "username",
										style: {
											...linkStyle,
											padding: 12,
											margin: -12,
											display: "inline-flex",
											alignItems: "center",
											justifyContent: "center"
										},
										children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)(Chevron, { up: expanded === "username" })
									})]
								}),
								expanded === "username" && /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("form", {
									onSubmit: (event) => {
										event.preventDefault();
										changeUsername();
									},
									style: {
										display: "flex",
										flexDirection: "column",
										gap: 12,
										marginTop: 12
									},
									children: [
										/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("label", {
											style: {
												display: "flex",
												flexDirection: "column",
												gap: 4,
												fontSize: 13
											},
											children: ["新用户名", /* @__PURE__ */ (0, react_jsx_runtime.jsx)("input", {
												type: "text",
												value: newUsername,
												onChange: (event) => setNewUsername(event.target.value),
												autoComplete: "username",
												style: inputStyle
											})]
										}),
										/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("label", {
											style: {
												display: "flex",
												flexDirection: "column",
												gap: 4,
												fontSize: 13
											},
											children: ["当前密码", /* @__PURE__ */ (0, react_jsx_runtime.jsx)("input", {
												type: "password",
												value: usernamePassword,
												onChange: (event) => setUsernamePassword(event.target.value),
												autoComplete: "current-password",
												style: inputStyle
											})]
										}),
										/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
											style: {
												display: "flex",
												alignItems: "center",
												gap: 12
											},
											children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
												type: "submit",
												disabled: busy,
												style: {
													...buttonStyle,
													background: "var(--dsw-alias-button-info-fill, #4d6bfe)",
													color: "#ffffff"
												},
												children: "修改用户名"
											})
										})
									]
								}),
								notice?.owner === "username" && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
									style: {
										fontSize: 13,
										color: notice.kind === "ok" ? "var(--dsw-alias-state-success-primary, #237804)" : "var(--dsw-alias-state-error-primary, #d4380d)",
										margin: expanded === "username" ? "12px 0 0" : "8px 0 0"
									},
									children: notice.text
								})
							]
						}),
						/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("section", {
							style: cardStyle,
							children: [
								/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
									style: {
										display: "flex",
										alignItems: "center",
										justifyContent: "space-between"
									},
									children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("h2", {
										style: {
											fontSize: 16,
											fontWeight: 600,
											margin: 0,
											color: "var(--dsw-alias-label-primary, #333)"
										},
										children: "修改密码"
									}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
										type: "button",
										onClick: () => setExpanded(expanded === "password" ? null : "password"),
										disabled: busy,
										"aria-label": expanded === "password" ? "收起" : "修改密码",
										"aria-expanded": expanded === "password",
										style: {
											...linkStyle,
											padding: 12,
											margin: -12,
											display: "inline-flex",
											alignItems: "center",
											justifyContent: "center"
										},
										children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)(Chevron, { up: expanded === "password" })
									})]
								}),
								expanded === "password" && /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("form", {
									onSubmit: (event) => {
										event.preventDefault();
										changePassword();
									},
									style: {
										display: "flex",
										flexDirection: "column",
										gap: 12,
										marginTop: 12
									},
									children: [
										/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("label", {
											style: {
												display: "flex",
												flexDirection: "column",
												gap: 4,
												fontSize: 13
											},
											children: ["当前密码", /* @__PURE__ */ (0, react_jsx_runtime.jsx)("input", {
												type: "password",
												value: oldPassword,
												onChange: (event) => setOldPassword(event.target.value),
												autoComplete: "current-password",
												style: inputStyle
											})]
										}),
										/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("label", {
											style: {
												display: "flex",
												flexDirection: "column",
												gap: 4,
												fontSize: 13
											},
											children: ["新密码", /* @__PURE__ */ (0, react_jsx_runtime.jsx)("input", {
												type: "password",
												value: newPassword,
												onChange: (event) => setNewPassword(event.target.value),
												autoComplete: "new-password",
												style: inputStyle
											})]
										}),
										/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("label", {
											style: {
												display: "flex",
												flexDirection: "column",
												gap: 4,
												fontSize: 13
											},
											children: ["确认新密码", /* @__PURE__ */ (0, react_jsx_runtime.jsx)("input", {
												type: "password",
												value: confirm,
												onChange: (event) => setConfirm(event.target.value),
												autoComplete: "new-password",
												style: inputStyle
											})]
										}),
										/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
											style: {
												display: "flex",
												alignItems: "center",
												gap: 12
											},
											children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
												type: "submit",
												disabled: busy,
												style: {
													...buttonStyle,
													background: "var(--dsw-alias-button-info-fill, #4d6bfe)",
													color: "#ffffff"
												},
												children: "修改密码"
											})
										})
									]
								}),
								notice?.owner === "password" && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
									style: {
										fontSize: 13,
										color: notice.kind === "ok" ? "var(--dsw-alias-state-success-primary, #237804)" : "var(--dsw-alias-state-error-primary, #d4380d)",
										margin: expanded === "password" ? "12px 0 0" : "8px 0 0"
									},
									children: notice.text
								})
							]
						})
					] }),
					/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("section", {
						style: cardStyle,
						children: [
							/* @__PURE__ */ (0, react_jsx_runtime.jsx)("h2", {
								style: {
									fontSize: 16,
									fontWeight: 600,
									margin: "0 0 4px",
									color: "var(--dsw-alias-label-primary, #333)"
								},
								children: "登录要求"
							}),
							/* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
								style: {
									fontSize: 13,
									color: "var(--dsw-alias-label-tertiary, #666)",
									margin: "0 0 12px"
								},
								children: needsRegistration ? "设置管理员账号后可启用此开关：启用后本机地址也要求登录。" : loopbackLoginCheck === void 0 ? "正在读取登录要求…" : "若启用，本机地址将要求登录，建议在多人共享服务器、需禁止同机其他账号免登录时启用。"
							}),
							/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("label", {
								style: {
									display: "inline-flex",
									alignItems: "center",
									gap: 8,
									cursor: loopbackLoginCheck === void 0 ? "default" : "pointer",
									fontSize: 13
								},
								children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", {
									style: {
										position: "relative",
										width: 40,
										height: 22,
										borderRadius: 11,
										background: loopbackLoginCheck === true ? "var(--dsw-alias-button-info-fill, #4d6bfe)" : "var(--dsw-alias-bg-overlay, #c4c4c4)",
										opacity: loopbackLoginCheck === void 0 ? .5 : 1,
										transition: "background 0.2s",
										flexShrink: 0
									},
									children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("input", {
										type: "checkbox",
										checked: loopbackLoginCheck === true,
										disabled: busy || loopbackLoginCheck === void 0,
										onChange: (event) => void toggleLoopbackLoginCheck(event.target.checked),
										style: {
											position: "absolute",
											inset: 0,
											margin: 0,
											width: "100%",
											height: "100%",
											opacity: 0,
											cursor: "inherit"
										}
									}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { style: {
										position: "absolute",
										top: 2,
										left: loopbackLoginCheck === true ? 20 : 2,
										width: 18,
										height: 18,
										borderRadius: "50%",
										background: "#ffffff",
										transition: "left 0.2s",
										boxShadow: "0 1px 2px rgba(0, 0, 0, 0.2)"
									} })]
								}), "本机登录校验"]
							}),
							notice?.owner === "policy" && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
								style: {
									fontSize: 13,
									color: notice.kind === "ok" ? "var(--dsw-alias-state-success-primary, #237804)" : "var(--dsw-alias-state-error-primary, #d4380d)",
									margin: "8px 0 0"
								},
								children: notice.text
							})
						]
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("section", {
						style: cardStyle,
						children: [
							/* @__PURE__ */ (0, react_jsx_runtime.jsx)("h2", {
								style: {
									fontSize: 16,
									fontWeight: 600,
									margin: "0 0 4px",
									color: "var(--dsw-alias-label-primary, #333)"
								},
								children: "人机验证"
							}),
							/* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
								style: {
									fontSize: 13,
									color: "var(--dsw-alias-label-tertiary, #666)",
									margin: "0 0 12px"
								},
								children: "应网友要求加上了没什么用的防人机验证，有兴趣可以开启试试 XD"
							}),
							/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("label", {
								style: {
									display: "inline-flex",
									alignItems: "center",
									gap: 8,
									cursor: slideVerification === void 0 ? "default" : "pointer",
									fontSize: 13
								},
								children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", {
									style: {
										position: "relative",
										width: 40,
										height: 22,
										borderRadius: 11,
										background: slideVerification === true ? "var(--dsw-alias-button-info-fill, #4d6bfe)" : "var(--dsw-alias-bg-overlay, #c4c4c4)",
										opacity: slideVerification === void 0 ? .5 : 1,
										transition: "background 0.2s",
										flexShrink: 0
									},
									children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("input", {
										type: "checkbox",
										checked: slideVerification === true,
										disabled: busy || slideVerification === void 0,
										onChange: (event) => void toggleSlideVerification(event.target.checked),
										style: {
											position: "absolute",
											inset: 0,
											margin: 0,
											width: "100%",
											height: "100%",
											opacity: 0,
											cursor: "inherit"
										}
									}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { style: {
										position: "absolute",
										top: 2,
										left: slideVerification === true ? 20 : 2,
										width: 18,
										height: 18,
										borderRadius: "50%",
										background: "#ffffff",
										transition: "left 0.2s",
										boxShadow: "0 1px 2px rgba(0, 0, 0, 0.2)"
									} })]
								}), "登录拼图验证"]
							}),
							(needsRegistration || slideVerification === void 0) && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
								style: {
									fontSize: 12,
									color: "var(--dsw-alias-label-tertiary, #666)",
									margin: "8px 0 0"
								},
								children: needsRegistration ? "需先设置管理员账号才能开启。" : "正在读取设置…"
							}),
							notice?.owner === "challenge" && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
								style: {
									fontSize: 13,
									color: notice.kind === "ok" ? "var(--dsw-alias-state-success-primary, #237804)" : "var(--dsw-alias-state-error-primary, #d4380d)",
									margin: "12px 0 0"
								},
								children: notice.text
							})
						]
					}),
					!needsRegistration && /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("section", {
						style: cardStyle,
						children: [
							/* @__PURE__ */ (0, react_jsx_runtime.jsx)("h2", {
								style: {
									fontSize: 16,
									fontWeight: 600,
									margin: "0 0 4px",
									color: "var(--dsw-alias-label-primary, #333)"
								},
								children: "会话有效期"
							}),
							/* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
								style: {
									fontSize: 13,
									color: "var(--dsw-alias-label-tertiary, #666)",
									margin: "0 0 12px"
								},
								children: "登录后会话 cookie 的有效天数。调整后对新登录的会话生效，已登录的会话不受影响。"
							}),
							/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("label", {
								style: {
									display: "inline-flex",
									alignItems: "center",
									gap: 8,
									fontSize: 13
								},
								children: ["有效期", sessionMaxAgeDays === void 0 ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
									style: { color: "var(--dsw-alias-label-tertiary, #666)" },
									children: "正在读取…"
								}) : /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", {
									style: {
										position: "relative",
										display: "inline-flex",
										alignItems: "center"
									},
									children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("select", {
										value: sessionMaxAgeDays,
										disabled: busy,
										onChange: (event) => void saveSessionMaxAge(Number(event.target.value)),
										style: {
											...inputStyle,
											width: "auto",
											appearance: "none",
											WebkitAppearance: "none",
											paddingRight: 28,
											cursor: "pointer"
										},
										children: SESSION_MAX_AGE_CHOICES.map((days) => /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("option", {
											value: days,
											children: [days, " 天"]
										}, days))
									}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
										style: {
											position: "absolute",
											right: 9,
											display: "inline-flex",
											pointerEvents: "none"
										},
										children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)(Chevron, { up: false })
									})]
								})]
							}),
							notice?.owner === "sessionMaxAge" && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
								style: {
									fontSize: 13,
									color: notice.kind === "ok" ? "var(--dsw-alias-state-success-primary, #237804)" : "var(--dsw-alias-state-error-primary, #d4380d)",
									margin: "8px 0 0"
								},
								children: notice.text
							})
						]
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)(UpdateCard, {
						takePrefetch: takeUpdatePrefetch,
						disabled: busy,
						onBusyChange: setUpdateBusy,
						onRestartAttention: setRestartAttention,
						cardStyle,
						buttonStyle
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)(RestartCard, {
						takePrefetch: takeRestartStatusPrefetch,
						disabled: busy,
						onBusyChange: setRestartBusy,
						cardStyle,
						buttonStyle,
						attention: restartAttention
					}),
					about !== void 0 && (about.version !== void 0 || about.repository !== void 0) && /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("section", {
						style: cardStyle,
						children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("h2", {
							style: {
								fontSize: 16,
								fontWeight: 600,
								margin: "0 0 12px",
								color: "var(--dsw-alias-label-primary, #333)"
							},
							children: "插件信息"
						}), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("dl", {
							style: {
								display: "grid",
								gridTemplateColumns: "auto 1fr",
								gap: "6px 12px",
								margin: 0,
								fontSize: 13,
								lineHeight: 1.7
							},
							children: [about.version !== void 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsxs)(react_jsx_runtime.Fragment, { children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("dt", {
								style: { color: "var(--dsw-alias-label-tertiary, #666)" },
								children: "版本"
							}), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("dd", {
								style: {
									margin: 0,
									color: "var(--dsw-alias-label-primary, #333)"
								},
								children: ["v", about.version]
							})] }), about.repository !== void 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsxs)(react_jsx_runtime.Fragment, { children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("dt", {
								style: { color: "var(--dsw-alias-label-tertiary, #666)" },
								children: "仓库"
							}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("dd", {
								style: { margin: 0 },
								children: /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("a", {
									href: about.repository,
									target: "_blank",
									rel: "noopener noreferrer",
									"aria-label": "在 GitHub 打开本插件仓库",
									style: {
										display: "inline-flex",
										alignItems: "center",
										gap: 6,
										color: "var(--dsw-alias-link, #4d6bfe)",
										textDecoration: "none"
									},
									children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)(GitHubMark, {}), "GitHub"]
								})
							})] })]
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
			const slots = ctx.slots;
			slots?.inject("settings.section", () => slots.register({
				name: "settings.section",
				id: SECTION_ID,
				order: 100,
				label: () => SECTION_LABEL
			}, AuthSection));
			installAuthNavIcon();
		}
		exports.AuthSection = AuthSection;
		exports.apply = apply;
		exports.inject = inject;
		return module.exports;
	}
});

//# sourceMappingURL=client.js.map