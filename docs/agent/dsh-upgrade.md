# DSH 本体安全升级渠道

> 覆盖：在设置页「更新与服务」里远程一键升级全局 `@deepseek-ai/dsh` 并重启；服务端准入闸门、独立 worker 进程、安装/启动/健康检查/回滚状态机、互斥锁与结构化事件。面向实现与维护，不替代用户 README。

## 目标与边界

- 仅升级 **全局安装的 `@deepseek-ai/dsh` CLI**，不升级 profile 里的插件（插件更新是另一条 `/api/plugin-update/*` 渠道，见 `settings-section.md`）。
- **只支持自重启模式（`self-respawn`）且固定端口**：新版本必须能沿用同一启动参数与监听端口，旧进程退出后才能替换全局包并拉起新进程。`exit` / `supervisor` 托管模式、CLI `--port 0` 或 profile `webserver.config.port: 0`（`random_port`）、缺少 `appExit` 一律在 `check` 阶段返回 `unsupported`，不展示可操作按钮。
- **只支持 npm / pnpm 全局安装**：安装位置必须能被 `npm root -g` 或 pnpm 的全局根解析到，且不是 `link:` 安装、不是 profile 本地依赖、不是由宿主 bundle 托管。当前实现识别 npm（优先使用启动当前进程的 node 相邻的 `npm-cli.js`，否则 PATH 中的 npm）与 pnpm（PATH 中的 pnpm；若 `pnpm root -g` 因全局 bin 目录不在 PATH 报 `ERR_PNPM_GLOBAL_BIN_DIR_NOT_IN_PATH`，会从错误信息取出该目录补进 PATH 重试一次，并把该目录沿安装参数传给 worker 的安装/回滚环境）。npm 全局包目录本身是符号链接、或 pnpm 包的真实路径落在 pnpm 全局根之外（`pnpm link --global` / `link:`）时返回 `linked_install`；pnpm 正常安装的 `.pnpm` 符号链接不算。无法识别时返回 `unsupported`，原因码见下。
- **只换官方通道**：读取 `@deepseek-ai/dsh` packument，目标取 `dist-tags.next` 与 `dist-tags.latest` 中 semver 更大者，忽略 `alpha` 通道、alpha 预发布与 deprecated 版本。
- **目标必须兼容当前插件、当前版本可供回滚；Node 版本仅软提醒**：目标版本要满足本插件 `package.json` 声明的 DSH 范围（`engines.dsh` 优先，否则全部 `@deepseek-ai/dsh*` peer 依赖，`includePrerelease`），且当前版本必须仍存在于同一 registry（否则无法保证回滚）——这两道硬闸门任一不通过返回 `blocked` + 原因，不写包、不重启。目标 `engines.node`（官方声明范围，如 `0.3.0-rc.5` / `0.4.0-rc.1` 声明 `^24.22.3 || >=26.13.1`）**不是硬闸门**：因 DSH 运行时与 npm 默认均不强制 `engines.node`，当前运行 Node 不在范围内时 `evaluateDshTarget` 返回 `ok: true, warning: 'node-incompatible', nodeRange`，`check` 返回 `status: 'available'` 并附 `warning: 'node-incompatible'` / `nodeRange` / `nodeVersion`，前端显示黄色提醒与确认区提示，用户确认后 `apply` 正常放行升级。本插件自身的 `package.json` 不可读/不可解析/不含 DSH 约束时以 `plugin-manifest-unreadable` 阻断（不采用 loader「无约束则放行」的缺省）。

## HTTP 路由（全部 `auth: required` + `protect`）

与插件更新/重启路由一样，注册在 `webServer.register` 包装之后，不在 `/api/auth/*` 匿名旁路内，且调用方必须持有效会话（0.3.0 起还受上游路由级 required 校验）。

| 路由 | 方法 | 作用 |
| --- | --- | --- |
| `/api/dsh-upgrade/check` | GET | 读取 registry、做全部闸门检查；返回 `status`（`available` / `current` / `blocked` / `unsupported` / `applying` / `busy` / `failed`）、当前/目标版本、能力、阻断原因与终态记录 |
| `/api/dsh-upgrade/status` | GET | 轻量读 journal/运行时状态，便于页面在服务重连后轮询；不访问 registry |
| `/api/dsh-upgrade/apply` | POST JSON `{ "version": "<目标>" }` | 重新检查、写 journal、拉起独立 worker；成功返回 202 并安排当前进程退出 |
| `/api/dsh-upgrade/ack` | POST JSON | 确认并清除终态横幅（成功/失败/已回滚），并尽力删除保留的 `<journal>.storage-backup` 存储备份目录（**`rollback-failed` 及 journal 已缺失/不可读时除外**：保留备份目录防二次 ack 误删人工恢复副本，目录存在时返回 `backupRetained: true` / `{ cleared: true, backupRetained: true }`，横幅提示用户恢复完成后手动删除）；进行中返回 409，不中断升级也不删备份 |

所有响应 `cache-control: no-store`；POST 必须 `Content-Type: application/json` 且通过同源校验（`Sec-Fetch-Site` / `Origin`，复用 `src/restart.ts` 的 `isSameOriginRequest`），否则 415/403。refusal 统一映射为 JSON `{ error, reason?, message? }`。

## 安全闸门与状态

### 目标版本

`src/dsh-upgrade-policy.ts` 提供纯函数：`pickDshTarget`（dist-tag 选择 + 跳过 alpha/deprecated）、`evaluateDshTarget`（硬闸门顺序 `target-unavailable` → `plugin-incompatible` → `rollback-unavailable` → `current`/`available`；`engines.node` 不满足时附软提醒 `warning: 'node-incompatible'`，不改 `ok`）、`satisfiesDshRanges`、`satisfiesNodeRange`。

### 部署能力

`DshUpgradeService` 用宿主能力判断是否支持升级，`unsupported` 的原因码：

| 原因码 | 含义 |
| --- | --- |
| `exit_mode` | 非 `self-respawn`（`exit` / `supervisor` 等托管模式） |
| `missing_app_exit` | 宿主无 `appExit`（无法让当前进程退出以被 worker 替换） |
| `random_port` | 使用 `--port 0` 或有效配置端口为 0（CLI 与 profile `webserver.config.port` 都检查），重启后新进程端口不可预测，无法做健康检查 |
| `host-version-unavailable` | 当前进程的 `hostVersion` 未读出（`options.hostVersion` 未提供或空白；`src/auth.ts` 传 `readHostVersion()` 结果），worker 无法可靠核对目标/回滚版本，fail-closed 判 `unsupported`（`check`/`status`/`apply` 一致拒绝，不请求 registry） |
| `no_install_anchor` | 没有可用的 `profileContext.installAnchor` 且 argv 也无法定位安装 |
| `linked_install` | 安装是链接（npm 包目录符号链接，或 pnpm 包真实路径指向全局根之外），替换链接无意义且会破坏开发环境 |
| `unmanaged_install` | 全局根里找不到严格同路径的 `@deepseek-ai/dsh` 包（例如 profile 内依赖或非 npm/pnpm 管理）；npm/pnpm root 查询失败时把错误摘要附在 message |
| `unreadable_install` | 找到安装但 `package.json` 不可读或版本不合法 |
| `no_plugin_manager` / `no_registry` | `pluginManager` 服务或 registry 配置缺失，无法查 registry |

`blocked` 原因还包括 `plugin-incompatible`、`rollback-unavailable`、`target-unavailable` 与 `plugin-manifest-unreadable`；`busy` 原因为 `restart_in_progress` / `plugin_update_in_progress`。`node-incompatible` 不再是阻断原因（已从 `DshUpgradeReason` 移除），改为 `available` 状态下的 `warning: 'node-incompatible'` 软提醒字段。`DshUpgradeService` 在既没有 `pluginDshRanges` 也没有 `pluginManifestError` 时同样按 `plugin-manifest-unreadable` 阻断（fail-closed）。

安装检测在 `src/dsh-upgrade-installation.ts`：先从 `profileContext.installAnchor`（`ctx.get('profileContext')`，无 inject 门禁）或 argv 上溯找到 `@deepseek-ai/dsh` 的 `package.json` 并验证 name/version，再与 `npm root -g`、`pnpm root -g` 报告的真实路径比对；**不按路径前缀猜测**。npm 全局包目录是符号链接直接判 `linked_install`；pnpm 分支要求真实路径位于该 pnpm 全局根之内（正常 `.pnpm` 符号链接允许；自定义 `virtual-store-dir` 落在此根之外会被判 `linked_install`，见仍存风险），否则判 `linked_install`。找不到匹配返回 `unmanaged_install`，并把 npm/pnpm root 查询失败的错误摘要附在 message。pnpm root 查询重试时补的 PATH 前缀记录在 `DshInstallation.pathPrepend`，随安装调用传给 worker 并在执行 `add -g` 时 prepend 到安装环境（目标安装与回滚安装都适用）。

`check` 的附加状态：
- `applying`：journal 中存在活跃 worker（PID 存活且记录在 10 分钟内更新过）；此时不访问 registry。超过 10 分钟未更新或 PID 不在则按 `failed` 收敛（见失联与恢复）。
- `busy`：宿主正在重启/停止（`restarting` / `stopping`），或插件更新正在 apply（`plugin_update_in_progress`）；此时不访问 registry。
- `failed`：registry 不可达、无服务/registry 配置等；非 200 的 registry 响应不会当作有效答案。
- `current`：官方最新不高于当前版本。
- `blocked`：目标存在但被上述闸门拒绝（附 `reason`、`nodeRange`、`dshRanges`、`pluginVersion` 等字段）；含本插件 DSH 范围无法读取的 `plugin-manifest-unreadable`；`plugin-incompatible` 另附 `pluginFix`、`latestPluginVersion?`、`latestPluginDshRanges?`（见下节）。

### `plugin-incompatible` 时的 npm 最新插件预检

安全闸门读的是**本机正在运行的插件版本**的 `peerDependencies`/`engines.dsh`。只要目标 DSH 超出该范围且插件没跟上 DSH `next`/`latest`，用户确实会被挡到插件发版为止——这是防止升级到 0.4 后宿主 loader 跳过本插件、远程入口失联的故意设计，不做静默绕过或「强制升级」按钮。为避免给用户一条走不通的「请先升级插件」指引，`check` 在 `reason === "plugin-incompatible"` 时做预检（`assessPluginCandidate` 纯函数 + `DshUpgradeService.lookupPluginFix`），返回 `pluginFix` 四种取值之一：

- **`source-install`（本插件为源码/link 安装）**：若注入了 `options.getPluginOnlineIneligibility`（`auth.ts` 接 `UpdateService.onlineIneligibilityStatus()`，内部复用 `UpdateService.check()` 同款 `bundleEligibility` 判定），当返回 `source-install`（`link:`/`file:` 等网页插件更新卡不承接安装来源）时直接返回 `pluginFix: 'source-install'`（不请求插件 packument）；前端提示「本插件为本地源码 / link 安装（非 npm registry 安装），本页插件升级不适用；请先更新插件代码并重新构建重启…」。返回其它非空状态（如 `restart-required`、`managed`）时返回 `pluginFix: 'unknown'`（不写死成源码安装）；谓词抛异常则忽略并回落到下面的 registry 预检。
- **与插件卡片完全对齐的 registry 遍历**：按 `registryPlan` 返回的 `bases` **原顺序**遍历（不再把 `best.registry` 提前，也不在某个源首次拉取成功就提前定死），用独立缓存键 `${base}
${UPDATE_PACKAGE}` 拉取 `${base}/dsh-web-startup-auth` packument（10 分钟 TTL、8s 超时），严格复刻 `UpdateService.check` 的选源循环：跳过不可达源、跳过 `pickUpdateTarget(packument, pluginVersion).version` 为空的源，**遇到第一个版本 `> 当前插件版本` 的源立即停下**——这个版本就是同页「插件升级」卡片会展示为 `available` 且 `apply` 会 pin 进 `lastTarget.registry` 安装的版本：
  - 对该候选版本用 `extractManifestDshRanges`（`src/plugin-manifest.ts`，与宿主 loader 同规则：`engines.dsh` 优先且非字符串/空值拒绝一切，否则全部 `@deepseek-ai/dsh*` peer）解析范围并用 `satisfiesDshRanges` 判定：范围支持目标 DSH 且版本 `> 当前插件版本` → **`upgrade-plugin`**（提示「npm 上最新插件 vX 已支持该版本，请先在本页升级插件并重启，再升级 DSH」）；该候选版本也不支持目标 DSH → **`wait-plugin`**（提示「npm 上最新插件（vX）也尚未声明支持该 DSH 版本，升级插件暂时无法解决…」）。注意若首选源 A 提供可升级的 `0.2.3` 但 `0.2.3` 不支持目标、次源 B 有支持目标的 `0.2.5`，这里**故意返回 `wait-plugin`（v0.2.3）**而非声称 `upgrade-plugin`，因为插件卡片实际会安装 A 的 `0.2.3`。
  - 没有任何源提供 `> 当前插件版本` 的插件（与 `UpdateService.check` 返回 `current` 一致）：若所有源都不可达（`reached === 0`）或所有可达源都没有可用稳定版本，返回 **`unknown`**（中性指引，不编造 npm 结论）；否则用遍历中见过的最高候选 `best`（`UpdateService.check` 的 `current.latest`）评估其范围，不支持目标时返回 **`wait-plugin`**（附 `latestPluginVersion`）。

### 互斥

- 升级记录写入 journal 后，`RestartController`（`src/restart.ts`）的 `isBlocked` 会阻止重启/停止，返回 409 `dsh_upgrade_in_progress`。
- 插件更新 `UpdateService.apply` 在升级进行中返回 `busy`（不执行 profile 安装）。
- 插件更新进行中（`UpdateService.isApplying()`）时，DSH 升级的 `check` 返回 `busy` + `plugin_update_in_progress`，`apply` 409 拒绝，避免旧服务退出后 profile 还处于半更新状态。
- `DshUpgradeService.apply` 自身拒绝：非法版本 400、非更新版本 400、目标在两次请求间变化 409 `version_changed`、已有升级 409 `upgrade_in_progress`、重启/停止中 409 `restart_in_progress`、插件更新中 409 `plugin_update_in_progress`、闸门拒绝 409 `blocked`、不支持 503、worker 无法启动/未就绪 500。

## Journal 与后台 worker

### 文件

- journal：默认 `$DSH_HOME/web-dsh-upgrade.json`（`DSH_WEB_UPGRADE_FILE` 覆盖；空值回落 `~/.dsh`），原子写（临时文件 + rename，权限 `0o600`）。
- 升级日志：默认 `$DSH_HOME/web-dsh-upgrade.log`（`DSH_WEB_UPGRADE_LOG_FILE` 覆盖），记录阶段、`[backup]`/`[restore]` 存储备份恢复结果、安装输出尾部与失败诊断；进程退出日志另写入既有 `web-server.log`。
- 新 dsh 子进程按既有重启约定继承 `DSH_WEB_ACTIVE_LOG_FILE`，stdout/stderr 重定向到 `web-server.log`（复用启动前 5 MiB 轮转逻辑）。

journal 记录包含 `id`、`phase`、`from`、`to`、`startedAt`、`updatedAt`、`workerPid?`、`logFile?`、`message?`、`finishedAt?`、`notified?`、`failure?`、`storageBackupFiles?`（非负整数）、`storageRestored?`（布尔，回滚恢复成功时为 `true`）。阶段（含新增的 `backing-up`）：

`prepared → backing-up → installing → verifying → restarting → succeeded`

任一环节失败：

`backing-up / installing / verifying / restarting → rolling-back → rolled-back`（若回滚或存储恢复也无法完成，最终 `failed`；`target-not-stopped` 直接 `failed` 跳过回滚）

- 存储备份目录：`dshUpgradeStorageBackupDir(journalFile)` 恒等于 `${journalFile}.storage-backup`（由路径派生而非信任 journal 内容字段），最多保留一份备份集，不与用户可见配置耦合。
- `storageBackupFiles` / `storageRestored` 与 `phase` 一样经过 `parseDshUpgradeRecord` 严格类型/范围校验；`backing-up` 是非终态，在 `check`/`status` 中按活跃升级处理（10 分钟失联判定同样适用）。

### 启动握手与父进程退出

`POST /apply` 的调用链：

1. `DshUpgradeService.apply` 重新 `check`，校验请求版本等于最新可用目标，写 `prepared` 记录（无 `workerPid`）。该次 `check` 绕过 10 分钟 packument 缓存强制抓取 registry（服务端 `check()` 默认仍走缓存）。
2. 用 `node <lib>/dsh-upgrade-worker.js <payload JSON>` 拉起 **detached** worker（`src/dsh-upgrade-spawn.ts`；stdio 忽略、`unref`，环境继承）。
3. 轮询 journal 直到 worker 写入 `workerPid`（默认 5s 超时，`workerReadyTimeoutMs` 可调）。**未就绪则终止 worker、把记录置 `failed` 并返回 500 `worker_not_ready`，当前服务不退出**，避免 worker 启动失败就失去服务。
4. 就绪后返回 202；路由层 `scheduleExitAfterResponse` 在响应 finish（或 1s fallback）后调用 `appExit(0)`。升级过程不在活着的旧进程里改自己的全局包。

worker 自身：
1. 校验 payload、轮转升级日志。
2. 等父 PID 退出（默认最多 15s；父进程仍存活则写 `failed`/`parent-timeout` 退出，**不安装也不备份**——绝不在旧进程仍写盘时热拷贝存储）。
3. `backing-up`：执行 `backupStorageFiles` 备份升级前存储（详见「失败回滚与存储备份」），成功后把 `storageBackupFiles` 写入下一条 journal 记录。
4. `installing`：用目标 registry 安装 `@deepseek-ai/dsh@<to>`（npm：`install -g @deepseek-ai/dsh@<to> --prefix=<全局前缀> --no-audit --no-fund`；pnpm：`add -g @deepseek-ai/dsh@<to>`；仅在 check 给出 registry 时追加 `--registry=<base>`；单次安装超时 5 分钟）。
5. `verifying`：读取目标 `package.json`，版本必须精确等于目标版本。旧版本仍在同一 registry 中存在这一「可回滚」条件已在 `check` 阶段由 `evaluateDshTarget` 校验，worker 不再重复查询 registry。
6. `restarting`：以相同 `execPath` / `execArgv` / 重启参数 / cwd 拉起新进程（`execPath` 为旧进程 `process.execPath`，nvm 下不会自动换用其它 Node 版本）；重启参数由 `buildRestartArgs` 保留原启动参数并确保 `--no-open` 等既有语义。
7. 健康检查：`GET <protocol>://<local-host>:<port>/api/auth/about`（从绑定 Host 推导本地探针地址，`0.0.0.0` → `127.0.0.1`、`::` → `::1` + `127.0.0.1`），要求返回 200 且 JSON 含非空字符串 `version`（插件版本）并且 **`hostVersion === payload.to`**，连续 2 次才判定成功；超时默认 60s。子进程提前退出立即失败。
8. `succeeded` 后 worker 退出；新服务继续运行。存储备份目录保留在磁盘直到 `ack`（「知道了」；`rollback-failed` 除外，见下）或下一次新备份原子替换。

### 失败回滚与存储备份

**存储备份（`backing-up` 阶段，`backupStorageFiles(storageDir, backupDir)`）**：
- `storageDir`：`DshUpgradeService` 默认取 `options.storageDir`（`auth.ts` 传入 `join(profileContext.home, "storages")`，与上游 `dshHomePath("storages")` 同源，兼容自定义 home），否则回落 `join(resolveRuntimeDir(env), "storages")`，写入 `payload.storageDir` 传给 worker。
- 覆盖范围：`storageDir` 根目录用 `statSync` 校验目录（跟随 `storages -> /data/...` 根目录软链），内部条目仍用 `lstatSync` 只收普通文件（跳过内部符号链接），直接下一层的普通文件（`lstatSync().isFile()`，符号链接跳过），文件名匹配 `\.(json|sqlite|sqlite3|db)(-(wal|shm|journal))?$`（忽略大小写）且不以 `.` 开头——覆盖 `workspace.json`、`schedule.json` 等单文件存储域与顶层 SQLite 文件。`per-record` 子目录与点开头临时文件不碰。
- 上限与原子性：单文件 ≤ 64 MiB、总量 ≤ 256 MiB，超限 fail-closed 视为备份失败。源文件以 `O_RDONLY | O_NOFOLLOW` 打开、`fstat` 校验普通文件并核对字节数；先完整写入 `<backupDir>.tmp-<pid>-<rand>/`（前已 best-effort 清理 mtime 超 1 小时的孤儿同名前缀 .tmp-* 临时目录）  best-effort 清理 `dirname(backupDir)` 下 mtime 超过 1 小时的孤儿 `.tmp-<pid>-<rand>` 备份目录（崩溃残留不累积，1 小时阈值不误删正在写的临时目录）；先在 `<backupDir>.tmp-<pid>-<rand>/` 完整写入（含 `manifest.json` `{ version: 1, files }` 和 `files/` 子目录，目录 `0700`、文件 `0600`），全部成功后才删除旧 `backupDir` 并 `rename` 就位——**新备份失败不会毁掉上一份完好备份**。`storageDir` 不存在时生成 `files: []` 的合法空备份。

**目标安装/验证/启动/健康检查失败（或备份失败）时**：
- 备份失败：不执行目标安装、不做存储恢复，直接进入回滚段把未改动的旧服务重新拉起（磁盘版本仍为 `from` 时跳过重装包），message 明确 `no packages were changed`；若旧服务也起不来则 `failed`/`rollback-failed`。
- 若已有目标子进程则先停止（最多 10s 退出宽限）；仍不退出则记 `failed`/`target-not-stopped` 并**跳过回滚与存储恢复**（目标进程还握着存储句柄）。
- 若目标安装已经改写了全局包（磁盘 `package.json` 版本不等于 `from`），用同一 registry 重装 `from`；重装失败时若磁盘版本仍是 `from` 仍尝试拉起，否则 `rollback-failed` 并跳过存储恢复与拉起。
- **存储恢复（`restoreStorageFiles`，在拉起旧进程之前执行，且仅在目标曾启动（`targetLaunched`）且升级前备份完整成功时执行；纯安装失败或版本校验失败未运行目标代码，跳过恢复以免覆盖外部写入）**：先校验 `manifest.json`（版本、文件名为安全 basename 且匹配存储文件后缀、拒绝路径穿越）并把全部备份副本读入内存验证大小；全部可读后才写 `storageDir/.wsa-restore-*.tmp`（`0600`）并逐个 `rename` 覆盖，不在备份清单里的匹配存储文件**不删除**，而是移动到 `<backupDir>/deferred/` 子目录完整保留字节（跨设备 rename 时 copy+unlink）——既避免 0.3 在 `storages/` 打开目标新建的同名 v3 域文件（如 `schedule.json`），也不丢失窗口内其它共享 `DSH_HOME` 进程写入的数据（`deferred/` 随备份目录在 ack 时清理；`rollback-failed` 下 ack 保留备份目录，由人工恢复后手动删除）。字节已与线上相同的备份文件跳过写入（保留原 inode/mtime）。若恢复中途 `rename` 失败（如目标把某存储名建成了同名非空目录），诊断消息把**已覆盖数量、备份 `files/` 路径和「停止 dsh 后把 `files/` 内容拷回 `storageDir`」指引放在错误原因之前**（防长度截断丢失关键路径）。
- 存储恢复失败时**不启动旧服务**（避免旧版对着半恢复或 v3 数据启动），直接记 `failed`/`rollback-failed`，message 开头附备份目录完整路径（防 700 字符截断丢失路径）供人工拷回。
- 恢复成功（或无需恢复）后重新拉起旧版本并对 `payload.from` 走同一严格 `hostVersion` 健康检查：成功记录 `rolled-back`（`storageRestored: true`，message 注明已恢复旧版本和升级前存储文件），再失败记录 `failed`/`rollback-failed`。
- 回滚版健康检查失败时，先停止该不健康的回滚子进程，再记录 `failed`，不留下占用端口或自行重启的孤儿进程。
- worker 遇到未预期异常时直接记录 `failed`（`worker-error`），不保证已尝试回滚，需按状态未知人工确认（存储备份若已写好仍保留在 `<journal>.storage-backup`，可人工拷回）。
- 失败/回滚后的终态会由下一次 `check` / `status` 展示；页面用「知道了」调用 `ack` 清除（同时删除 `<journal>.storage-backup` 备份目录，但 **`rollback-failed` 只清 journal 不删备份目录**，返回 `backupRetained: true`，前端横幅明确提示备份仍保留及恢复后手动删除，避免删掉用户正要拷回的唯一恢复副本），不对运行中的升级生效。`failed` 不一定表示旧服务已被替换或回滚失败：`worker-start` 下旧服务从未停止（无需人工修复服务）；`parent-timeout` 未改包也未备份，但旧进程之后可能完成退出，需要确认服务状态；`rollback-failed`（含**存储恢复失败**——此时刻意不启动旧服务，message 给出备份目录位置）与 `target-not-stopped` 需要终端介入；`worker-error` 状态未知。具体由 `failure` 字段和前端横幅文案区分。

### 失联与恢复

- worker journal 有活跃 PID、但 worker 已死（Linux 用 `/proc/<pid>/cmdline` 核验 `dsh-upgrade-worker.js`，非 Linux/PID 复用或无法核验时只看 PID）或记录已超过 **10 分钟**未更新时，下一次 `check`/`status` 会把它收敛为 `failed`（`failure: worker-lost`，消息说明 worker 提前退出/停止汇报），并触发失败事件。10 分钟上界大于最长合法静默期（一次安装 5 分钟 + 健康 60s + 停止宽限），避免非 Linux 或 PID 复用永久锁死升级通道与重启/停止。
- 刚刚写完 `prepared`、进程还没来得及写 `workerPid` 的短暂窗口（默认 5s）按活跃处理。
- 当前进程被重启/停止唤醒后，新进程读取 journal 决定展示 `succeeded` / `rolled-back` / `failed` 横幅；客户端轮询 `/status` 直到服务回来并刷新页面。

### 事件

结构化事件写入既有事件日志（`source: update`，全局去重，每个记录只通知一次，写回 `notified: true`）：

- `dsh_upgrade_started`（info）
- `dsh_upgrade_succeeded`（info）
- `dsh_upgrade_rolled_back`（warn）
- `dsh_upgrade_failed`（error）

## 前端卡片与交互

文件：`src/client/dsh-upgrade-card.tsx`、`src/client/dsh-upgrade-store.ts`；修改 `src/client/index.tsx` 挂载到「更新与服务」中插件更新卡片之后、服务控制卡片之前。

- `startDshUpgradePrefetch()` 在 client bundle 模块顶层预取 `GET /check`，首个挂载的卡片一次性消费；重挂载/手动刷新重新请求（与其它读一致）。
- `DshUpgradeClient`：10 分钟 check 节流、共享 in-flight、`generation` 丢弃 apply 开始后的过期 check；`apply` 防重入；网络中断返回未知态而非假装失败。
- 新版本与插件更新共享「更新与服务」标签的 `NEW` 挂牌（`hasUpdate || hasDshUpdate`）；卡片自身可折叠确认区，按钮文案「确认升级并重启」，确认说明中写明升级前自动备份存储文件并在失败回滚时恢复。
- apply 成功后展示「正在升级 DSH 并重启服务…」，清除可操作状态，卡片持本地 busy 锁（禁用其它章节操作），每 1.5s 轮询 `/status`；服务恢复且 `active: false` 后 `location.reload()`。重载后若 journal 为终态，卡片显示成功/回滚/失败横幅与「知道了」，通过 `POST /ack` 关闭。`failed` 横幅按 `failure` 分别说明「未执行，旧版本继续运行」「未能启动，当前服务未受影响」「新服务未退出且未能自动回滚」「未能恢复旧版本」「状态未知/中断」。
- `blocked` 卡片显示不可升级原因（插件不兼容统一走 `formatPluginIncompatibleReason`：按服务端 `pluginFix` 区分「npm 新插件已支持→请先在本页升级插件」「npm 最新插件也未支持→升级插件暂时无法解决，需等插件发版或终端手动升级」「unknown→中性指引」，附当前插件版本与 DSH 范围；本插件清单不可读时显示 `plugin-manifest-unreadable`）；`available` 若带 `warning: 'node-incompatible'` 额外显示简洁黄色软提醒横幅（`formatNodeWarning`：官方声明范围与当前版本、官方未强制仍可升级、沿用当前 Node 二进制 nvm 需先重启本服务生效）；`unsupported` 显示能力原因；`applying`（例如另一浏览器发起）自动进入轮询；`busy` 按原因显示宿主正在重启/停止或插件更新中。确认区文案说明升级前会自动备份存储文件并在失败回滚时恢复。
- 轮询遇 401 纯文本等网关响应时不把页面当已恢复；网络错误/未确认的 401 继续轮询，超过约 15 分钟后提示失败并释放 busy 锁、允许点击「检查更新」重新开始轮询（不会循环刷新）。

## 代码与测试地图

| 文件 | 职责 |
| --- | --- |
| `src/dsh-upgrade-policy.ts` | semver/范围/通道选择纯逻辑、`assessPluginCandidate`（npm 最新插件是否支持目标的纯判定） |
| `src/dsh-upgrade-journal.ts` | journal 类型（含 `backing-up` 与存储字段）、路径、`dshUpgradeStorageBackupDir` 派生备份目录、解析、原子写/清除 |
| `src/dsh-upgrade-installation.ts` | 全局安装解析与 npm/pnpm 调用构造 |
| `src/dsh-upgrade-engine.ts` | 无 I/O 的升级/回滚状态机（注入 backup/restore/install/launch/probe） |
| `src/dsh-upgrade-worker.ts` | 独立 worker 入口、子进程/日志/严格 `hostVersion` HTTP 探针、`backupStorageFiles`/`restoreStorageFiles` |
| `src/dsh-upgrade-spawn.ts` | worker 路径解析与 detached 启动 |
| `src/dsh-upgrade.ts` | `DshUpgradeService`：check/status/apply/ack、能力与锁、事件 |
| `src/dsh-upgrade-routes.ts` | 四个 HTTP 路由与响应后退出调度 |
| `src/plugin-manifest.ts` | `readPluginDshRanges()` / `readPluginDshCompatibility()` / `extractManifestDshRanges()`（engines.dsh 优先，否则 peer；读取/解析失败 fail-closed）、`readHostVersion()`（`runtimeVersion` 优先，回落 `installAnchor`） |
| `src/restart.ts` / `src/update.ts` | `isBlocked` 互斥接入；`UpdateService.isApplying()` 供反向互斥 |
| `src/auth.ts` | 服务/路由装配、事件桥接、health/capability 注入 |
| `tests/dsh-upgrade-*.spec.ts`、`tests/client-dsh-upgrade.spec.ts` | 单测与 worker 组件测试 |

测试文件：`tests/dsh-upgrade-policy.spec.ts`、`tests/dsh-upgrade-journal.spec.ts`、`tests/dsh-upgrade-installation.spec.ts`、`tests/dsh-upgrade-engine.spec.ts`、`tests/dsh-upgrade.spec.ts`、`tests/dsh-upgrade-routes.spec.ts`、`tests/dsh-upgrade-worker.spec.ts`、`tests/client-dsh-upgrade.spec.ts`，以及 `tests/plugin-manifest.spec.ts` / `tests/package-manifest.spec.ts` / `tests/restart.spec.ts` / `tests/update.spec.ts` / `tests/auth.spec.ts` / `tests/waterfall-integration.spec.ts` 的增量用例。全量 **606/606 通过**（`npm run typecheck`、`npm test`、`npm run build` 均已跑通）。新增覆盖包括：目标 `engines.node` 不满足时 `check` 返回 `available` 且附 `warning: 'node-incompatible'` / `nodeRange` / `nodeVersion` 且 `apply` 仍被 accepted、Node 软提醒不掩盖 `rollback-unavailable` 硬闸门、前端 `warning` 字段解析与 `formatNodeWarning` 文案，`backing-up` 阶段顺序、父进程未退出零备份零改动、备份失败不改包直接拉回旧服务且不恢复备份、存储恢复发生在旧服务拉起之前、存储恢复失败不启动旧服务报 `rollback-failed`、目标拒绝退出跳过回滚与存储恢复、纯安装/版本校验失败未启动目标不恢复存储、目标 OS 层 spawn 抛错未产生子进程不恢复存储、worker 真实文件备份/恢复（字节级还原、清单外文件移入 deferred 保留字节、跳过子目录/内部符号链接/点文件、`0700`/`0600` 权限、坏 manifest 与路径穿越拒绝、新备份失败保留旧备份、根目录软链跟随、字节相同跳过重写、第 2 个 rename 失败的部分恢复诊断与 tmp 清理、超 1h 孤儿 tmp 目录清理）、严格 `hostVersion` 探针与当前 `hostVersion` 缺失 fail-closed（`host-version-unavailable`）、`readHostVersion` 两路来源、`plugin-incompatible` 四种 `pluginFix`（含 `source-install`）与多 registry 顺序/跳过空源/精确匹配插件卡片选中版本的边界及前端四态文案、dismiss 清理备份目录（活跃时不删、`rollback-failed` 仅清 journal 保留备份目录并返回 `backupRetained: true`）。

隔离环境真实进程 E2E（脚本写在 `/tmp` 临时文件、不提交；测试实例全部使用隔离 `DSH_HOME` 与独立 npm prefix，测完已确认无残留进程，未触碰本机 3080 服务与 `~/.dsh`）：使用官方 nodejs.org Node `v24.24.0`（放在 `/tmp/dsh-04-e2e-tools/`，满足 `^24.22.3`）运行真实 DSH，全部通过：

- **E2E 一（同 tarball 双时代双栈冒烟）**：`npm pack` 产出的同一个 tarball 经 `dsh plugin --profile web add <tgz>` 装进隔离 `0.4.0-rc.1` 与隔离 `0.3.0-rc.5` profile，`--dump-config` 的 `connection` 行均为 `inject: [webServer, webStartup, webAuth]` + `trustedHosts: !!js ctx.webStartup.trustedHosts`。两边分别在 `--host 0.0.0.0` 与 `--host ::` 下实测通过：LAN 匿名 `/` 302 `/login`（真实 LAN IPv4 `192.168.5.216` 与全局 IPv6 地址）、`/login` 200、`favicon.svg` 200、匿名受保护 API / 升级 `check` 401、回环补签 native cookie 并过 `required` `/index.html` 200、注册/登录 `dsh_sid`、LAN 会话 + 按 audience 补签跳板（首跳 140 B → SPA 0.4 为 54205 B / 0.3 为 53060 B）→ 含 `dsh-web-startup-auth/client.js` 的真实合并 bundle authed 200（4,087,871 B / 3,903,179 B）/ 匿名 401、`/api/auth/about` `hostVersion` 分别为 `0.4.0-rc.1` / `0.3.0-rc.5`（0.3 走 `installAnchor` 回落）。0.4 上 `/api/dsh-upgrade/check` 返回 `current` + `capability.supported: true (npm)`；0.3 上返回 **`available`（`latest: 0.4.0-rc.1`）**，证明插件与 Node 闸门在合规 Node 下均已放行。探针踩坑记录：不能用 Node 原生 `fetch` 测页面导航（undici 强制 `sec-fetch-mode: cors` 覆盖用户头，导致 `protect` 走非导航分支返回 JSON 401）；`waitReady` 也不能只等 `/login` 200（`remote-connection` 异步 `Service.init` 未完成前 `/` 尚未注册，会落进 `frontend-static` `required` fallback 被上游先 401）——需同时等 `/pairing/client.js` 200 或用 `curl` 无 `sec-fetch-mode` 请求。
- **E2E 二（真实 HTTP 远程升级全链路，0.3.0-rc.5 → 0.4.0-rc.1）**：隔离 prefix 预装真实 `0.3.0-rc.5`（`npm_config_prefix` 指向隔离 prefix，Node `v24.24.0` 运行），登录后 `POST /api/dsh-upgrade/apply` `{ "version": "0.4.0-rc.1" }` → **202** → 旧服务 `appExit` → detached worker 就绪 → 备份存储（journal `storageBackupFiles: 2`）→ 真实 `npm install -g @deepseek-ai/dsh@0.4.0-rc.1` → 同参数/端口拉起新服务 → 严格 `hostVersion` 健康检查 → journal `succeeded`；验证隔离全局包 `package.json` 为 `0.4.0-rc.1`、运行中服务 `/api/auth/about` 返回 `hostVersion: "0.4.0-rc.1"`、LAN 匿名 `/` 仍 302 `/login`、存储标记完好、备份目录保留至 `POST /api/dsh-upgrade/ack`（200 后 journal 与备份目录均被清除）。
- **E2E 三（真实 worker 回滚 + 存储恢复 + 真实旧版拉起）**：隔离 prefix 真实 `0.3.0-rc.5` 为 `from`，预置 `unit.version: 2` 的 `workspace.json` 与标记文件；以真实 `lib/dsh-upgrade-worker.js` 主入口执行 payload：目标安装为真实 `npm install -g @deepseek-ai/dsh@0.4.0-rc.1`，目标拉起包装器模拟目标把 `workspace.json` 写成 `unit.version: 3`、改写标记文件并新建 `schedule.json`（v3）同时应答错误 `hostVersion` 使目标健康检查超时；worker 随后停掉目标进程、**真实 `npm install` 重装回 `0.3.0-rc.5`**、**在拉起前把 `workspace.json` 与标记文件恢复为逐字节原始内容、把目标新建的 `schedule.json` 从线上 `storages/` 移入备份 `deferred/` 目录完整保留（线上不再存在，字节在 deferred 中完好）**（journal `rolled-back`、`storageRestored: true`、`storageBackupFiles: 2`，message 含 `pre-upgrade storage files`），最后拉起**真实 `0.3.0-rc.5`** 服务并探测到 `/api/auth/about` `hostVersion === "0.3.0-rc.5"`。回滚路径的强制健康失败是通过真实 worker 主入口注入的（HTTP `apply` 的 `launch` 固定为真实 dsh CLI，无法在不改代码的前提下可控地让它健康检查失败）。

### 独立审核门禁与审核后修复（2026-12-29）

由独立只读审核子智能体（未参与实现，对照 `/tmp/dsh-auth-before-04-snapshot` 精确 diff 与上游 0.3.0-rc.5 / 0.4.0-rc.1 源码）审核，结论：**无 Blocker / High**，并独立复验了 loader `<0.5.0-0` `includePrerelease` 边界、`profileContext` 两时代字段、`storageDir` 上游默认根、`/api/auth/about` 双层匿名准入、最长 journal 静默期约 6.3 分钟（< 10 分钟失联上界）、`lib/` 服务端 `.js` 与 `client.js` 和源码重编译逐字节一致。审核提出的 2 个 Medium、2 个 Low 和 1 个 Nit **已全部处理**：
1. Medium-1（预检 registry 顺序与插件卡片不一致）：改为按 `bases`（`registryPlan`）顺序严格复刻 `UpdateService.check` 遍历；在首选源提供「可升级但不支持目标」版本时如实 `wait-plugin`（技术核对结果：这比跨源挑 `upgrade-plugin` 更贴合插件卡片实际会 pin 安装的版本）。补多 registry 跳过 `{}`/502、首选源滞后候选与次源候选对比单测，并新增 `source-install` 分支（`UpdateService.onlineIneligibilityStatus()`）。
2. Medium-2（未运行目标也恢复、删除非清单文件误伤外部写入）：engine 增加 `targetLaunched` 门（纯安装/校验失败不恢复存储）；恢复对清单外文件改为 `deferred/` 隔离保留字节而非删除、相同字节跳过写入，并在文档说明升级窗口内避免同一 `DSH_HOME` 并行其它 `dsh` 进程。补纯安装/版本校验失败不恢复单测，并用仓库最终构建的 `lib/dsh-upgrade-worker.js` 重跑真实 npm + 真实 0.3 拉起的 E2E 回滚全过（含 `deferred/schedule.json` 断言）。
3. Low-1 / Low-2 / Nit：`storages` 根目录软链改 `statSync`（补单测）；部分覆盖失败给出明确覆盖计数与拷回指引、`pendingTemps` 精确跟踪（用真实非空目录阻塞第二次 rename 的单测验证）、下次备份清理超 1 小时孤儿 `.tmp-*`（补单测）；engine 测试文件补回末尾换行。最终 `typecheck` 0 错、全量 **603/603** 单测通过。

## 仍存风险与未验证项

- ~~健康检查不核对 DSH 本体版本~~（已修复）：`/api/auth/about` 现返回 `hostVersion`，worker 严格按 `to`/`from` 核对，端口上另一个旧实例或错误版本应答不会再误判健康。
- **worker 被强杀/断电**：父进程退出后没有守护进程重启 worker；journal 会停在非终态，最多 10 分钟后收敛为 `failed`/`worker-lost`，需要人工 `dsh web status` / 启动确认。
- ~~真实重启路径未做隔离实例全链路验证~~（已补齐核心链路）：HTTP `apply` 真实成功路径与真实 worker 回滚（真实 npm 重装 + 真实存储恢复 + 真实旧版拉起探活）已在隔离实例实测通过（见「代码与测试地图」）。尚未做**真实浏览器**在整段真实升级后自动重连刷新并点击「知道了」的 DOM 级走查（E2E 以 HTTP 轮询和 API `ack` 替代浏览器点击）。
- **存储域懒加载迁移发生在自动升级窗口之后的可能**：`workspace` 等存储域是懒打开的——实测 0.4 实例启动并过健康检查时 `workspace.json` 仍为 `unit.version: 2`，首次真正访问工作区后才迁移为 v3。存储恢复只发生在自动 `rolling-back` 路径内；若升级已 `succeeded`，之后懒迁移不会触发自动回滚（备份保留至 ack 供人工恢复参考）。
- **备份不覆盖 per-record 子目录与会话日志**：自动备份只覆盖 `storages/` 顶层单文件存储文档；`session_projcache/` 等按记录子目录（域版本在 0.3/0.4 同为 7，且可重建）和会话日志不在备份内。官方 0.4 指南明确：在 0.4 下跑过一轮的会话会写入 `environment/change` 事件，回退到 0.3 后**这些会话仍打不开**。升级窗口内远程重启/停止被禁用，但定时任务投递或外部会话写入理论上仍可能发生。
- **nvm 下沿用旧 Node 二进制（软提醒重点告知的风险）**：`payload.launch.execPath` 取旧进程 `process.execPath`（`restart.ts` 同款）。目标 `0.3.0-rc.5` 与 `0.4.0-rc.1` 的 `engines.node` 均为 `^24.22.3 || >=26.13.1`；当前服务跑在旧 Node（如 v24.15.0）下时只触发 `warning: 'node-incompatible'` 软提醒、仍可确认升级（因为官方未硬性拒绝旧 Node），但新服务将跑在官方声明范围外的 Node 上。且用户即便 `nvm install` 或改了默认 alias，只要没有**在新版 Node 下重启当前 `dsh web` 服务**，worker 仍会用旧 Node 二进制——软提醒文案已明确写出这一点。
- **升级窗口内共享同一 `DSH_HOME` 的外部写入**：`<DSH_HOME>/storages` 按 `DSH_HOME` 而非 profile 共享。若升级/回滚期间用户在终端跑其它 `dsh` 命令或另一个同 `DSH_HOME` 实例修改了已在备份清单内的 `workspace.json`/`schedule.json`，回滚恢复会用升级前字节覆盖这些文件（清单外文件移入 `deferred/` 不删除，但仍从线上目录挪走）。因此远程升级期间请勿在同一 `DSH_HOME` 上并行执行其它 `dsh` 命令或实例操作。
- **`DshUpgradeCard` 无 DOM 组件测试**：轮询超时后的重试、`failure` 分类横幅、「知道了」交互与 `formatPluginIncompatibleReason` 的实际 DOM 渲染没有组件测试（`formatPluginIncompatibleReason` 纯函数本身有单测）。
- **apply 与插件更新之间的并发互斥**：两侧都在首次 `await` 之前同步完成「检查对方锁 → 置自身 applying 标志」（`DshUpgradeService.apply` 置 `applyInFlight = true`；`UpdateService.apply` 置 `this.applying = true` 且紧邻 `isBlocked` 检查），Node 单线程 run-to-completion 下后进入的请求必然看到对方标志已置位而被拒；随后还有 `check(true)` 重读 journal 与 `deploymentIssue()` 二次复查，不存在「同时进入双过」窗口。
- **pnpm 自定义 store 不自动识别**：若用户配置 `virtual-store-dir` 指向 pnpm 全局根之外，合法全局安装会被 fail-closed 判为 `linked_install`（不会破坏任何东西）；当前不查询 pnpm 配置来扩展允许路径。
- **10 分钟失联上界是硬编码**：当前默认安装超时 5 分钟 × 一次 / 健康 60s / 停止宽限 12s 下成立；如果未来调大这些超时或做成可配置，必须同步调大 `WORKER_STALE_AFTER_MS`（或改为 worker 心跳），否则可能在 worker 仍存活时误收敛并放开第二次升级。

## 维护观察哨

- 升级 dsh 后确认 `profileContext.installAnchor`、`profileContext.home`（或 `runtimeVersion`）、`pluginManager.registries()`、`appExit`、`webServer.protocol`、`/api/auth/about` 响应形状存在；路由级 `auth` 语义变化需重新审视。
- 新版本若改变 npm 全局布局或 pnpm 全局 `root -g` 输出，同步改 `src/dsh-upgrade-installation.ts` 与对应测试；**不要按路径前缀猜测安装**。
- worker 以 **独立文件** 运行（`lib/dsh-upgrade-worker.js`），不要在构建/重命名时改掉文件名或删除该文件；`defaultDshUpgradeWorkerPath()` 与日志中的 worker 进程名判断均依赖它。
- 父进程退出后若 worker 自身死亡，只能通过 journal 的终态或手工恢复；父进程退出前的握手只能覆盖「worker 根本没起来」这一层。
- 健康检查地址使用本机回环，因此必须保证新版本仍保留 `/api/auth/about` 的匿名可达性与 `hostVersion` 字段（该字段由 `src/plugin-manifest.ts` 的 `readHostVersion` 提供：优先 `profileContext.runtimeVersion`，回落读 `profileContext.installAnchor` 的 `package.json`）。
- 非 POSIX 平台 `/proc` 不可用（或 PID 被复用），worker 活跃性由「PID 存活 + journal 10 分钟内更新」共同判定，最多可能假活跃 10 分钟；之后自动收敛为 `failed`/`worker-lost`。
- 健康检查的成功条件是 `GET /api/auth/about` 连续 2 次返回 200、JSON 的 `version` 为非空字符串（插件版本）且 `hostVersion` **严格等于期望的宿主 DSH 版本**（目标阶段核对 `to`，回滚阶段核对 `from`），从而同时排除「端口被旧实例/其它实例占用」与「宿主版本不对」。
- 本渠道不会自动回滚由宿主 Supervisor 重启的情况；手动 `dsh web stop` / `restart` 在升级进行中会被 409 拒绝。
- **现状（2026-12-29，已完成 0.4.0-rc.1 适配与回滚加固，未打 tag / 未发布到 npm）**：npm `next`/`latest` 均为 `0.4.0-rc.1`（`alpha` 为 `0.4.0-alpha.3`，目标 `engines.node` 为 `^24.22.3 || >=26.13.1`）。仓库工作区插件 peer 已放宽为 `>=0.1.7-rc.1 <0.5.0-0` 并通过 0.4.0-rc.1 / 0.3.0-rc.5 双栈实机验证，但**尚未发布 npm 新版本**——普通用户从网页升级插件目前只能拿到旧版（如 `0.2.2`），仍会被 `plugin-incompatible` 拦截（卡片现在会通过 `pluginFix: "wait-plugin"` 如实提示 npm 最新插件尚未支持，不再误导升级插件）。本机（作者本机）profile 以 `link:` 指向仓库，磁盘 `lib/` 已是新构建；当前 3080 服务仍跑在 **Node v24.15.0** 进程上，重载新插件代码后卡片会正常显示 `available` 并附 `warning: 'node-incompatible'` 黄色软提醒（说明官方声明范围与沿用当前 Node 二进制的风险），用户确认即可继续升级。
