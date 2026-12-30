# 设置面板「远程&认证」标签页（前端插件 + UI 行为）

> 覆盖：前端插件机制在本项目的落地、slot 注册、官方「远程连接」入口接管、导航图标 DOM 替换、分段子标签页布局与 `<style>` 注入、暗黑模式 token、后端读的预取与未知态闸门、账号四态、插件升级区块（含 `NEW` 挂牌）、DSH 本体升级卡片（后台 worker 握手、重连轮询与终态横幅）、服务控制区块、日志子标签、页底插件信息条（版本/仓库）。`远程访问` 子标签的会话账本/邀请细节见 `remote-access.md`。通用前端插件知识见 `dsh-plugin-basics.md`。

## 机制总览

DSH 的 SPA 本身就是一组「前端插件」——后端 `ClientModuleRegistry`（`packages/client/modules/src/index.ts`）扫描所有已安装包的 `dsh.client` 声明，组合成 `window.__DSH_BOOT__`，浏览器 loader 按图加载每个包的 `lib/client.js` 并执行其 `apply`。设置面板是 slot 贡献点机制：`ui-settings` 声明 `settings.section` 契约（`packages/client/ui-settings/src/client/contract/slots.ts`），前端插件用 `ctx.slots.inject('settings.section', …)` 注册标签页（参考 `ui-settings-models/src/client/index.ts:118`）。本插件的 `src/client/index.tsx` 即按此注册「远程&认证」标签页。

要点：

- `package.json` 需声明 `dsh.client: { platform: "web", inject: [依赖包名] }` 与 `exports["./client"]`；`dsh.client` 与 `dsh.bundle`（patch 层）互不排斥。
- **必须插「包根行」**：`ClientModuleRegistry` 按 loader entry 的 `name`（patch 里 insert 的 `name` 字段）当包名去解析 `package.json` 读 `dsh.client`，所以 `cordis.patch.yml` 里除了 `remote-web-startup`/`web-auth` 两个子路径行，还插了一条 **`- id: dsh-web-startup-auth / name: dsh-web-startup-auth`**（纯包名）。删掉它标签页就不会出现。`src/index.ts` 的空 `apply()` 就是为这个包根行存在的（模仿 `ui-settings` 的 node half）。
- `lib/client.js` 由 `tsdown`（`tsdown.config.ts`，模仿 harness 的 `clientBundle` preset）打包，格式为 `window.__ModuleLoader__.load({ id, factory })`；`react`/`@deepseek-ai/cordis`/`ui-slots` 保持 external（loader 模块表提供），其余依赖内联。
- 组件 props 必须匹配 `PropsRuntime<'settings.section'>`（owner share 是 `{ close }`），不能用裸 `SettingsSectionOwnerProps`。
- 前端插件：单层插件 `inject: ['slots']`（等 slots 服务就绪）直接注册「远程&认证」标签页；标签页调 `/api/auth/*`、`/api/plugin-update/*`、`/api/dsh-upgrade/*`、`/api/remote/restart*`、`/api/remote/stop` 与 `/api/remote/logs` 走普通 `fetch`，不走 connection RPC。**镜像/持久化侧无需本插件处理**（远程 mirror host 化由 tapIndex 的 `__DSH_TRANSPORT__.ownsHost` hook 承担，见 `native-auth-bridge.md`「浏览器端 scope gate」）。
- **0.1.2 客户端类型变化**：`@deepseek-ai/dsh-client-runtime` 包（旧 `ClientContext` 来源）已被上游删除，客户端插件直接 `import type { Context } from '@deepseek-ai/cordis'`（cordis 代理在运行时按服务名取属性）；`slots`/`settingsScope` 等 Context 成员的类型合并由消费方的 assembly 包提供，本插件用**窄结构断言**读取（见 `src/client/index.tsx` 注释）而不声明 merge，避免依赖未安装的类型包。
- 改了 `cordis.patch.yml` 或前端插件后**必须重启 `dsh web`**（patch 按包名缓存、不热加载）。

## 官方「远程连接」入口接管（dsh 0.3.0+，2026-12-29）

DSH 0.3.0+ 自带 `@deepseek-ai/dsh-client-remote-connection`：它在 `settings.section` 注册 id `remote-connection`、order 25 的「远程连接」入口，并声明 `settings.remoteConnection.content`（single、root scope）和 `settings.remoteConnection.extensions`（list、root scope）两个子槽。官方默认面板以 priority 0 注册在 content 槽；设备管理卡片是 extensions 槽里 id `devices`、order 0 的列表项（priority 默认 0）。

本插件不集成官方那套远程登录（关键在于官方使用自己的 Remote cookie），而是用官方公开的替换/遮蔽点把入口接管：

- `src/client/remote-connection-slot.ts` 的 `registerRemoteConnectionTakeover(slots, component)` 在 `apply()` 里调用，分别 `slots.inject` 两个槽，等槽声明出现后：content 槽以 **priority -1**（低于官方默认 0）注册替换组件；extensions 槽以 `id: 'devices'`、priority -1 注册一个返回 `null` 的组件，占用官方设备管理项所在的**列表单元**。ui-slots 的列表槽按 id 分单元、各单元取 priority 最低的活项，因此只遮蔽官方 `devices` 这一项，其他插件注册在 extensions 的扩展卡片照常显示（0.3.0-rc.5 / 0.4.0-rc.1 的 `SlotCore.entriesOfSlot` 与 `register` 均如此）。官方导航项由官方插件保留；不装官方插件、`dshDesktop` 下官方 `apply` 提前返回、旧 DSH 无此槽时，这些 `inject` 回调根本不会运行。
- 替换 content 而不是在 extensions 追加“蒙版”：extensions 只在官方默认面板之后追加，默认面板仍会挂载并请求访问地址/配对状态；替换 content 才让官方默认面板不渲染，同时符合官方 README 写明的替换方式。官方 section owner 组件的 `visit()` 钩子仍会由官方组件执行（视其状态可能读一次官方登录链接）；被遮蔽的 `devices` 项不再挂载，第三方扩展仍挂载。
- 替换组件 `src/client/remote-connection-takeover.tsx` 默认只渲染说明和「解锁」按钮，不访问 DOM。文案以「远程&认证」插件署名（不写“本插件”），声明官方入口停用并指向「远程&认证 → 远程访问」使用本插件提供的一次性二维码/登录链接、设备配对与设备管理。
- **临时解锁**：接管条目的 `inject` 提供 `onUnlock`，点击「解锁」后 helper 先销毁 content 接管条目与 `devices` 遮蔽条目，槽位自动落到官方 priority 0 面板与官方设备管理卡片；同时保持 extensions 里不可见 sentinel（`id: 'dsh-web-startup-auth.takeover-sentinel'`、order 1000，`TakeoverSectionSentinel` 返回 `null`）挂载。离开「远程连接」设置页（切标签或关闭设置）时官方 section 卸载、sentinel 的 effect cleanup 调用 `lock()` 重新注册两个接管条目，因此下次进入恢复接管；整页刷新则由插件重新 `apply()` 恢复接管。解锁状态只存在当前页面内存，不写 storage、不影响其它标签页。若 sentinel 未注册（extensions 槽未声明或 sentinel 注册被拒），「解锁」会拒绝解锁并保持接管（经 `onError` 记录警告），避免解锁后无法恢复。解锁后官方配对/设备管理界面按其自身逻辑工作，不受本插件会话账本管理，本插件也不将其视为自己的功能。官方「设备管理」只管理官方凭据：在官方页面退登别的设备不会撤销本插件的 `dsh_sid` 会话，反而可能让仍持有失效官方 native cookie 的浏览器在上游 `auth: required` 路由暂时 401（本插件只在浏览器未带官方 cookie 时补签，见 `src/auth.ts` 的 `readBrowserCookie` 条件），重新访问 `/login` 即可恢复；要撤销本插件会话请使用「远程&认证 → 远程访问」的按设备退出登录。
- 注册失败会被 helper 的 `try/catch` 隔离并经 `console.warn` 报告，不会把已注册的「远程&认证」settings.section 一并拖垮。
- `ensureSettingsStyles()` 现在也在 `apply()` 里调用（`AuthSection` 挂载时的调用保留，幂等），因为浏览器可能首次点开的正是官方「远程连接」页，不能依赖「远程&认证」页先挂载。样式仍是同一个 `<style id="dsh-wsa-settings-styles">`。
- 单测 `tests/remote-connection-takeover.spec.ts` 钉住：文案以「远程&认证」插件署名且含解锁按钮（点击触发 `onUnlock`）、两个注入槽名、priority -1、`devices` 单元遮蔽只注册 `id: 'devices'`、sentinel 的 id/order、`content` 注册在 `slots.inject` 回调触发后才发生、解锁只移除 content+devices 并保留 sentinel、离开后重新注册且不重复、槽声明折叠时注销且重声明不重复、sentinel 不可用时拒绝解锁保持接管、某个注册被拒时不抛出且其余继续。真实浏览器（0.4.0-rc.1）实测：默认显示接管面板与「解锁」按钮、官方设备管理不出现；解锁后显示官方面板与官方设备管理；切到其它设置标签再回到「远程连接」、关闭设置再打开以及整页刷新后均恢复接管说明，浏览器控制台无报错。

**当前边界**：官方入口默认由接管页面停用，可在接管页点「解锁」临时查看官方界面（离开设置或刷新后恢复接管）；本插件已在「远程&认证 → 远程访问」提供访问地址、一次性二维码/登录链接、设备配对申请与管理员审批（P2，见 `remote-access.md`）、设备目录/按设备退登与会话账本。**尚未**迁移多语言 UI、按浏览器配置指纹合并设备（Device Hub），也不照搬进程级启动 token 登录链接；完整缺口清单、官方协议参数与补齐顺序见 `official-remote-connection-gaps.md`。官方 Host 插件本身仍在运行：`/?login=qr` → 302 `/login`，`/?token=` 不建立我们的会话；官方 `pairing/*` 是 anonymous handler 路由，按 #62 本插件包装层会原样放行（`GET /pairing/client.js` 200、`POST /pairing/status` 可被调用），官方匿名根页面仍被我们的登录墙取代；官方设置页默认被接管面板取代，点「解锁」可临时进入官方页面，但该路径不受本插件会话账本与撤销控制（官方设备管理只管理官方凭据，不能替代本插件「远程访问」的按设备退出），本插件也不把它作为自己的功能（owner 直接调官方 RPC 的边角路径不在本插件的 UI 覆盖内）。

**观察哨**：升级 dsh 后先用浏览器打开官方「远程连接」页复核：若默认接管面板消失，检查上游 `dsh-client-remote-connection` 的 content 槽名/默认 priority；若默认设备管理重新出现，检查其 devices 扩展的 id、extensions 槽名与 ui-slots 的列表单元遮蔽语义；若第三方扩展也不见了，检查我们是否误注册了其它 id 或优先级；若「解锁」无效或离开后不恢复接管，检查 content 槽注销/重注册是否生效、extensions sentinel 是否仍挂载并在卸载时触发 `onLeave`。官方导航入口消失则检查其 `settings.section` id/order。槽名、priority、`devices` id 与 sentinel 行为由单测钉死，实际界面由浏览器实测。

## 翻转开关后必须重读 status（浏览器实测 2026-09-15）

`useAccountStatus` 用 nonce 触发重拉（`refresh()`），因为 policy 一变 `trusted` 就变，而组件只在挂载时读过一次——不刷新的话，打开开关后卡片仍写着「本机地址免登录」（开关已 on），是个事实错误。

**开启成功且当前无会话时直接跳 `/login`**：那一刻本浏览器的隐式信任已经撤掉，SPA 里所有受保护 RPC 都在 401，只刷新卡片等于留个半死的界面。账号卡因此是**四态**：`signedIn`（退出按钮）/ 免登录（`trusted === true`，说明文案、无按钮）/ 未登录且不受信（`前往登录` 按钮）/ **未知**（见下条）。

## 标签页的读都必须预取，且读不到时不得拿默认值充数（浏览器实测 2026-09-16）

「远程&认证」页读六处后端数据——`/api/auth/status`（账号卡）、`/api/auth/policy`（登录要求开关）、`/api/auth/session-max-age`（有效期档位）、`/api/auth/challenge-policy`（拼图验证开关）、`/api/remote/restart/status`（服务控制卡）、`/api/auth/about`（页底插件信息卡）。最初四处原本都在**面板挂载时**才发请求，于是出生在 SPA 启动请求波的正中间，要和其余请求抢同源 6 条连接。实测（资源计时）：请求自身只要 4-8ms（stalled 1ms + TTFB 2-5ms）、干净实例最慢的启动请求 74ms，但用户实机（会话/插件/工作区数据量大得多）会看到认证页停在「正在读取登录状态…」**十几秒**——等待不来自请求本身，而来自它排队的时机。

修复分两半：

**① 预取**：`startPrefetch` 通用工具在模块顶层（bundle 初始化执行模块体时）就发起读并缓存（`inflight` + settle 后的 `settled`），交给首个挂载的标签页**一次性消费**（`useState` 惰性初值）。实测这些请求都在 ~433ms 发出、面板打开**不新增请求**、首帧即正确（开关直接是 ON、账号卡直接是「当前登录：admin」）；重挂载与 `refresh()` 一律新发请求（实测关面板再开、翻转开关各新增 1 条），陈旧结果不会被当成当前状态。

**② 未知态不用默认值充数**：policy/session-max-age/challenge-policy 的 state 类型是 `boolean | undefined` / `number | undefined`，**`undefined` = 没读到**：开关此时 `disabled` + 半透明 + 文案「正在读取登录要求…」/「正在读取设置…」，档位显示「正在读取…」。**绝不能拿 `useState` 的默认值（`false` / 14 天）当渲染值**——那会让「实际已打开」的开关显示成关闭（用户实测反馈；本地复现：开关先 OFF 117ms 再 ON，实机则是十几秒），status 侧同理只走 `statusUnknown` / `failed` 两态，服务控制卡（`src/client/restart-card.tsx`）同样不假定可重启或可停止（未知态显示「正在读取服务状态…」、失败态显示「无法读取服务状态，请重试。」+「重试」按钮，两种状态下重启与停止按钮均禁用）。about 不是状态判定而是静态元数据：读不到（或读失败）时**整张插件信息卡不渲染**，而不是显示一个服务端可能没在跑的版本号——它没有「未知」的单独文案，因为缺的只是展示，不影响任何操作。

**③ 新增读照抄这套模式**：任何在设置面板打开时就要显示的读（如拼图验证开关、插件信息）都必须是「模块顶层 `startPrefetch` + 首次挂载 `useState` 惰性消费 + 重挂载/刷新重新发请求」，不要退回挂载时请求。只在用户切入某个子标签时才需要的读（日志、远程访问）按需请求，不占启动预算。

**观察哨**：预取依赖「client bundle 被加载时即执行模块体」（tsdown 的 `__ModuleLoader__.load` 语义）——上游若改成惰性/按需执行 client bundle，预取会退化成挂载时请求（功能不受影响，只是等待回来）。

## 读不到状态时不得下结论（浏览器实测 2026-09-16）

`session`/`trusted` 在首次 status 应答之前是 `undefined`，而 `signedOut = !signedIn && trusted !== true` 在 `undefined` 时成立——于是刚登录完打开「远程&认证」页会先渲染「当前未登录，或登录已失效。」+「前往登录」，`username` 还会回落成字面量「管理员」。实测热态只闪现 ~25ms（status 请求 4ms、无缓存问题），但**把 status 请求拦掉后这段错误文案会一直停留**，与"这个浏览器持有有效会话"的事实相反——用户报告的「登录成功后显示未登录、等一会儿才变回我设置的用户」正是这个窗口（"变回"的时刻 = 请求最终成功，或面板被重建）。

修复（`src/client/index.tsx`）：新增 `statusUnknown`（`failed || session === undefined || trusted === undefined`）——未知态**不渲染身份行、不渲染任何按钮**，只显示「正在读取登录状态…」；新增 `failed`（非 2xx 或网络错）显示「无法读取登录状态，请重新打开此设置页。」，同样不下"未登录"的结论；`setUsername` 改为每次应答**显式赋值**（有值设值、无值清空），避免旧身份残留到新状态。

**观察哨**：以后任何按 status 推断身份/登录态的新 UI 都必须先过 `statusUnknown` 这道闸。

## 插件升级卡片（`src/client/update-card.tsx` + `src/client/update-store.ts`）

参考 `dsh-ntr` 的内置升级渠道实现（`/home/pax/coding/dsh-ntr/src/update.ts`），但走本插件的 HTTP `/api/plugin-update/{check,notes,apply}` 通道而不是 ACP RPC：

- **服务端**（`src/update.ts` + `src/plugin-update-routes.ts` + `src/plugin-update-install.ts`）：`ctx.get('pluginManager')` 惰性探测（cordis `Context.get` 无 inject 门禁，故不写进 `inject`，宿主无服务时降级 `unsupported`）；纯函数 `compareVersions` / `registryPlan` / `pickUpdateTarget` / `isRegistrySpec` / `bundleEligibility` 直接移植自 dsh-ntr；`check()` 按宿主 registry 链查 npm packument，只提供稳定未 deprecated 的 `x.y.z`（10min 缓存、8s 超时）；`releaseNotes(version)` 读 GitHub Releases API `tags/v<version>`，失败仅给发布页 URL。
- **为什么不能用宿主 `updateBundle`（隔离实例实测 0.3.0-rc.2）**：`updateBundle` 在 HMR 下先 `removeBundle` 再 `installBundle`。本插件 owns `--host 0.0.0.0` / `::` 的 startup 入口，卸载瞬间 stock `web-app/startup` 恢复并拒绝通配地址（`program.error`），正在运行的 `dsh web` 直接退出，安装无法完成且 profile 的 `dsh.profile.bundles` 停在半卸载状态。因此 `apply(version)` 改为注入 `createProfileInstaller(ctx)`，在 `profileContext.dir` 执行 `pnpm add dsh-web-startup-auth@<version>`（可带 `--registry=<answering base>`，execFile 无 shell、version 受 `STABLE_SEMVER` 约束），**不触发 HMR 卸载**，成功后固定返回 `restart-required`，由用户点击「重启 dsh web」使新版本生效。实测（`--host 0.0.0.0`）：`check` → `available`、同源 `POST apply` → `restart-required`（期间 SPA 保持 200）、重启后 `check` → `current`。
- **安全**：三条路由在 `/api/auth/*` 之外、`auth: 'required'`，注册在 `src/auth.ts` 包装 `webServer.register` 之后（dsh 0.3.0 上还叠加原生 `dsh-auth-*` cookie 准入）；`POST` 另验 `Content-Type: application/json`、`isSameOriginRequest`（Origin/Sec-Fetch-Site）、1MB 上限与 `STABLE_SEMVER` 且 `> current`，全部 `cache-control: no-store`。`apply` 会拉起 `pnpm add` 子进程，因此执行边界同样依赖会话门禁 + 同源校验 + `execFile` 无 shell + 版本/registry 白名单（无凭据 http(s) URL），只改 profile 依赖、不触碰系统或宿主包目录。
- **前端**：`startUpdatePrefetch()` 与其余读一样在模块顶层预取（见上「预取」节）；`PluginUpdateClient` 做 10min TTL、共享 in-flight、`applying` 防重入与 `generation` 丢弃晚到 check；网络中断（响应未到）落 `restart-required` 并清 `installed`，而 400/403/415/503 等预检拒绝落 `failed`/`unsupported`，不误判成「可能已装上」。发布说明按 `---` 选中文/英文半，用 React 元素做极简 markdown 渲染（仅 http(s) 链接，**禁止 `dangerouslySetInnerHTML`**）。当 `state.status === 'available'` 时，通过 `onUpdateAvailable(true)` 通知父组件在「更新与服务」标签旁显示 **`NEW` 挂牌**。
- **升级后联动**：`applied` / `restart-required` 时给紧邻的 `<RestartCard>` 传入 `attention={true}`（警示边框 + 警示横幅「插件已更新，请点击『重启 dsh web』使新版本生效」并在「更新与服务」标签旁显示琥珀色圆点），**不自动重启**。`source-install`（含本机 `link:` 开发安装）、`managed`、`unsupported` 只展示提示并禁用升级按钮，不触碰本地文件。

## DSH 本体升级卡片（`src/client/dsh-upgrade-card.tsx` + `src/client/dsh-upgrade-store.ts`）

服务端准入闸门、journal、独立 worker 状态机与回滚见 `dsh-upgrade.md`，这里只记前端：

- **显隐与预取**：`startDshUpgradePrefetch()` 在模块顶层预取 `/api/dsh-upgrade/check`，首个挂载的卡片一次性消费；重挂载与手动刷新重新请求（与其它读一致）。卡片位于 `<UpdateCard>` 之后、`<RestartCard>` 之前，只有 `available` 才显示确认区与新版本号；`current` 与 `blocked` 正常渲染状态和原因，网络/格式失败显示「无法读取 DSH 更新状态」+ 重试，不用默认值冒充。
- **状态文案**：`available`（当前/目标版本 + 「确认升级并重启」折叠确认区，说明会全局安装、短暂断连、升级前自动备份存储文件且失败回滚时尝试恢复）、`blocked`（按 `reason` 展示插件不兼容/无法回滚/插件清单不可读及对应范围）、`unsupported`（按原因码展示退出模式/随机端口/安装方式限制/宿主 `hostVersion` 不可读 `host-version-unavailable`）、`applying`（「正在升级 DSH 并重启服务…」并自动轮询）、`busy`（重启/停止或插件更新进行中）、`failed`（附消息）。服务端返回的 `upgrade` 终态记录优先于 check 状态呈现为横幅。
- **NEW 挂牌**：`state.status === 'available'` 时通过 `onUpdateAvailable(true)` 与插件更新共享「更新与服务」标签的 `NEW` 挂牌（父组件 `hasUpdate || hasDshUpdate`）；`onBusyChange` 在 apply 与恢复轮询期间持有整个标签页的 busy 锁，阻止其它卡片插件升级/重启/停止。
- **确认与恢复轮询**：确认后 `DshUpgradeClient.apply(version)`（10min TTL、共享 in-flight、`generation` 丢弃 apply 开始后晚到的 check、apply 防重入、网络中断返回 unknown 而非假装失败）。收到 202 立即清空可操作区、展示等待文案并持锁，等 `1500ms` 后每 `1500ms` 轮询 `/api/dsh-upgrade/status`：`active: false` 且服务返回 200 后 `window.location.reload()`；与重启轮询一样，网络错/未确认的 401 只置离线标记，不提前刷新；总窗口约 15 分钟，超时释放锁并提示检查升级日志/终端，同时解锁「检查更新」按钮（点击后重置超时状态并可重新进入轮询）。新的 check 状态若为 `applying`（另一浏览器发起或刷新页面遇到）也自动进入同一轮询。
- **终态横幅**：重载后 `check`/`status` 带终态 `upgrade`（`succeeded` / `rolled-back` / `failed`）时显示对应横幅（成功：新版本已生效；回滚：已恢复旧版本与原因，存储备份恢复成功时技术详情注明已恢复存储文件；失败按 `failure` 字段区分「未执行，未修改文件，需确认服务状态」「未能启动，当前服务未受影响」「新服务未退出且未能自动回滚」「未能恢复旧版本，需人工处理」（含存储恢复失败，详情附备份目录路径及「知道了不会删除备份」提示）「状态未知/中断」，并展示技术原因）；「知道了」调用 `POST /api/dsh-upgrade/ack` 清除 journal 终态并清理 `<journal>.storage-backup` 存储备份目录（**`rollback-failed` 例外**：仅清 journal、返回 `backupRetained: true` 并保留备份目录供人工恢复，完成恢复后由用户手动删除），不影响正在进行的升级（409 时继续轮询/保留横幅）。
- **阻断原因文案**：`plugin-incompatible` 统一由纯函数 `formatPluginIncompatibleReason(state)`（`src/client/dsh-upgrade-store.ts`）生成：读服务端预检后返回的四种 `pluginFix`：`upgrade-plugin`（服务端按 `UpdateService.check` 同款 registry 顺序选出的候选版本支持目标）才提示「请先在本页升级插件并重启」；`wait-plugin` 明确「npm 当前提供的插件也尚未声明支持…升级插件暂时无法解决」；`source-install`（`link:`/`file:` 本地源码安装，来自 `UpdateService.onlineIneligibilityStatus()`）提示更新插件源码重新构建而非网页升插件；`unknown` 给中性指引。四种文案均由 `tests/client-dsh-upgrade.spec.ts` 钉死，不再无条件让用户升级插件。`node-incompatible` 自 2026-12-29 起改为**软提醒**（不再出现在 `reason`/`blocked` 中）：服务端 `evaluateDshTarget` 对不满足 `engines.node` 的目标返回 `ok: true, warning: 'node-incompatible'`，`check` 在 `status: 'available'` 上附 `warning` / `nodeRange` / `nodeVersion`，`apply` 同样放行。前端在卡片行下方渲染黄色 `dsh-wsa-notice--warning` 横幅（纯函数 `formatNodeWarning` 生成，`tests/client-dsh-upgrade.spec.ts` 钉死，文案收敛在 130 字内）：一句话写明官方声明 `nodeRange` 与当前 `nodeVersion`、不在声明范围但官方未强制限制仍可升级，并提示升级沿用当前 Node 二进制（nvm 切版本须先重启本服务才生效）。确认条文案保持原样不重复追加 Node 说明，用户可直接点击「确认升级并重启」。
- **测试**：`tests/client-dsh-upgrade.spec.ts` 覆盖 check 节流/共享 in-flight、check 失败、HTTP 202/拒绝/网络中断三种 apply 结果、防重入、apply 开始后丢弃晚到 check、ack 的 cleared/active/failed，以及 `pluginFix`/`backing-up`/`storageRestored` 解析与三态文案；服务端 `tests/dsh-upgrade-routes.spec.ts` 覆盖四路由的 405/415/403/400/409/500 与 `scheduleExitAfterResponse` 的 finish/fallback 单次触发。

## 服务控制卡片（`src/client/restart-card.tsx`）

「服务控制」卡位于插件信息卡上方，调 `GET /api/remote/restart/status`、`POST /api/remote/restart` 与 `POST /api/remote/stop`（接口安全语义见 `auth-mechanics.md`「路由保护顺序」与「覆盖范围」）。

- **预取与状态态**：模块顶层 `startPrefetch(readRestartStatus)` → `takeRestartStatusPrefetch` 一次性消费；响应含可选字段 `stopping` 与 `canStop`。组件区分四态——未知态（「正在读取服务状态…」，按钮禁用）、失败态（「无法读取服务状态，请重试。」+「重试」按钮）、不支持态（重启按后端 `reason` 渲染：`missing_app_exit` / `random_port`（`--port 0`）/ `invalid_exit_code`，重启按钮禁用；停止仅在 `missing_app_exit` / 未知 / 失败 / 锁定时禁用，`--port 0` 或 `exit` 模式下仍可用）、可用态（显示当前模式文案：`self-respawn` 自重启并提示日志写入 `web-server.log` 与 `dsh web status / stop`，或带退出码的 `exit` 托管模式）。
- **独立锚定确认弹窗**：卡内含「重启 dsh web」与「停止 dsh web」两个按钮，各自在下方打开独立的 `role="alertdialog"` 气泡弹窗（非原生 `confirm`）：重启提示「重启期间连接会短暂中断，恢复后页面将自动刷新。」（「取消」/「确认重启」）；停止提示「停止后网页连接会断开，需要回到终端（dsh web）或服务管理器重新启动。」（「取消」/「确认停止」）。
- **重启触发与恢复轮询**：确认后发 `POST /api/remote/restart`（`content-type: application/json`，body `{}`）。收到 `202`（或带 `bootId` 的 `409 already_restarting`）即通过 `onBusyChange(true)` 持有整个标签页的 busy 锁（`authBusy || restartBusy`），等 `1500ms` 后每 `1000ms` 轮询 `/api/remote/restart/status`（单次超时 `2500ms`，总窗口 `45s`）；一旦观测到离线（网络错 / `502` / `503` / `504` / 未确认的 `401`）后恢复 `200`、或 `bootId` 改变、或收到 `web-auth` 自身的 JSON `401`（`content-type` 媒体类型为 `application/json` 且 `{ error: 'unauthorized' }`），立即 `window.location.reload()`。收到 `409 already_stopping` 则直接进入已停止态。未确认的 `401`（例如 `dsh 0.3.0-rc.2` 新进程启动空窗期内上游返回的纯文本 `unauthorized`）只置位离线标记并继续轮询，不提前刷新。超出 `45s` 释放锁并提示检查终端或服务管理器。
- **停止触发**：确认后发 `POST /api/remote/stop`（`content-type: application/json`，body `{}`）。收到 `202` 或 `409 already_stopping` 进入已停止态并保持 busy 锁（不轮询恢复），提示从终端或服务管理器重新启动；收到 `409 already_restarting` 则切入重启恢复轮询。
- **已知初始状态**：首次读取到 `stopping === true` 直接进入已停止态；`restarting === true` 直接进入恢复轮询。

## 日志子标签（`src/client/logs-card.tsx` + `src/client/logs-store.ts`）

在「远程&认证」设置页内与「账号与安全」「远程访问」「更新与服务」并列为第 4 个子标签「日志」，消费后端 `GET /api/remote/logs`（见 `auth-mechanics.md`「结构化事件日志」）。

- **按需加载**：首次切入「日志」子标签时才发起请求（不在模块顶层预取，避免打开设置页时产生非必要查询）。
- **筛选与分页**：支持级别（信息/警告/错误）+ 来源（认证/策略/服务/更新/轮转）+ 时间范围（全部/近 1 小时/近 24 小时/近 7 天/近 30 天/自定义）组合筛选、手动刷新与「加载更多」（对应 `level`/`source`/`since`/`until`/`limit` 1..500/`offset` 0..5000）。
- **数据边界**：仅展示本插件结构化事件日志 `web-auth-events.jsonl`（前后台启动均记录、敏感字段已过滤、2 MiB × 3 份），不包含 `web-server.log` 中的宿主或其他插件 stdout/stderr 输出。

## 插件信息卡（版本 + 仓库，2026-12-11）

页底「插件信息」卡两行：**版本**（`v` + `package.json` 的 `version`）与**仓库**（GitHub 图标 + 「GitHub」文字的链接，`target="_blank" rel="noopener noreferrer"`，`href` 指向折叠后的完整仓库地址；**地址本身不在界面上明文显示**——长 URL 在 460px 卡里换行难看、和版本号并列只是噪音，识别靠图标与名称，`aria-label` 说明去处）。两个值都由 node 半的 `src/plugin-manifest.ts` 从**本包自己的 `package.json`** 读出，经 `GET /api/auth/about` 交给前端；响应另带可选 `hostVersion`（宿主 DSH 版本，由 `readHostVersion` 从 `profileContext.runtimeVersion` 或 `installAnchor` 的 `package.json` 读取，供 DSH 升级 worker 健康探针核对宿主真实版本，前端插件信息卡忽略该附加字段）。

- **为什么不在前端内联（build-time define）**：这两个值描述的是「这台服务器实际在跑的插件」。内联值来自构建那一刻的 manifest，浏览器缓存旧 `lib/client.js`（或服务端升级后页面未刷新）时会显示旧版本；服务端读文件才是真相。上游 `ui-settings-general` 的 `CurrentVersionRow` 用 `process.env.DSH_CLIENT_VERSION` 内联，是因为它显示的是 **client build 自己的身份**、且 harness 有完整 build record；本插件没有那套记录，服务端读更简单也更准。
- **读文件的位置**：`new URL('../package.json', import.meta.url)`——`lib/plugin-manifest.js` 上一级即包根；测试导入 `src/plugin-manifest.ts` 时上一级是仓库根，是同一个文件。`readPluginManifest()` **绝不抛错**：读不到文件、或读到的 manifest 的 `name` 不是本包时返回 `{}`，卡片整张不渲染（fail-soft，不拿默认值充数，也不为展示细节拖垮 auth 层）。真正损坏的 `package.json` 会让 Node 在加载模块时就拒绝（它靠这个文件判定模块格式），属于上游 fail-loud，轮不到这里兜。
- **仓库链接折叠**：npm 接受多种 `repository` 拼法（`git+https://…git`、`git@host:owner/repo`、`ssh://…`、`github:owner/repo`，对象或字符串形式）。`repositoryHref()` 把它们折叠成 `http(s)://host/owner/repo`（不升级 transport：写的 http 保持 http）；折不出可浏览链接（裸 scheme、ssh 拼法带端口——端口是 git 传输细节不是网页地址）就返回 `undefined`，卡片只显示版本行。拼法表与 `package-manifest.spec.ts` 的 provenance 表一致，另列了拒绝用例。
- **端点**：`GET /api/auth/about`，**匿名**（`/api/auth/` 前缀天然豁免）、只收 GET（其余 405）、响应带 `cache-control: no-store`（否则缓存答会抵消「服务端是真相」这个设计）。数据是公开的 registry 信息，且设置页在未持会话时也可能渲染（回环隐式信任）——要求登录反而会缺卡片。
- **观察哨**：若将来 manifest 读不到、或读到的不是本包（打包工具剥离/改名 `package.json`，插件被内联进别的安装形态），卡片会静默消失、`GET /api/auth/about` 返回 `{}`/缺字段，启动日志里有一条 `web-auth: package manifest unreadable; …` 警告；若上游改掉 `/api/auth/` 的匿名豁免，这个端点会跟着登录墙 401、卡片消失（不影响其它功能）。改折叠规则时同步两份测试的拼法表。

## 导航图标靠 DOM 替换

标签页左侧那枚图标（盾牌+勾）**不是注册方能指定的**——`settings.section` 的 spec 只有 `{ id, order, label }`（`ui-slots` 的 `BaseOptions`/`KindOptions` 没有 `icon`，且写入 ledger 时按白名单拷贝，多余字段直接丢），图标由 shell 的 `ui-settings-general/src/client/SettingsRoot.tsx` 里 `navIcon(id)` 一条**硬编码 if-chain** 决定（只认 `models`/`agent-presets`/`plugins`，其余一律回落 `IconSettingsOutline16` 齿轮），安装产物 0.1.2-rc.1 已核对一致。

所以 `apply()` 里调 `installAuthNavIcon()`：`MutationObserver` + `requestAnimationFrame` 合并扫描，按 `nav button span` 的**文案等于 `SECTION_LABEL`** 定位本行（按钮不带 id 属性——React 的 `key` 不落 DOM），把行内 `<svg>` 换成内联盾牌+勾，并从原 svg 复制 `width`/`height`/`class`（保住 `.navIcon{flex:none}` 与 `currentColor` 配色），同时在按钮上打 `data-dsh-auth-nav-icon` 标记防重复。面板关闭即整行卸载，所以观察者要负责每次重新挂载；**匹配不上时退化为齿轮**，属纯装饰失败、不影响功能。

**观察哨**：上游若给 `settings.section` 加原生 `icon` 字段、改 `navIcon` 的 id 判定、或改了行结构（span/按钮嵌套、文案来源），这段就要跟着换或删掉。文案常量 `SECTION_LABEL` 与注册 `label` 共用，别分叉。

## 布局与暗黑模式（issue #25；分段子标签页改造 2026-12-25）

标签页采用**分段子标签页（Segmented Tabs）**布局（`max-width: 580px`）：

- 简洁页头 + 水平分段控制器（`role="tablist"`，支持 `ArrowLeft` / `ArrowRight` / `Home` / `End` 切换）：**账号与安全** / **远程访问** / **更新与服务** / **日志**。四个 `tabpanel` 均通过 `hidden` 常驻挂载（`LogsCard` 与 `RemoteAccessPanel` 仅首次切入时按需发请求；后者仅在活动时每 5 秒轮询），确保打开面板即可消费预取、在「更新与服务」旁立即显示 **`NEW` 挂牌**（有可用更新时）与琥珀色圆点（待重启时），且切换标签不丢失展开状态、邀请码状态、已加载日志或重复发请求。
- 「账号与安全」使用低嵌套平面行布局（左文案 / 右控件），分为「账号」（身份与退出确认气泡、行内展开修改用户名/修改密码）与「认证策略」（本机登录校验、登录拼图验证、会话有效期）。
- 「更新与服务」整合 `<UpdateCard>`、`<DshUpgradeCard>` 与 `<RestartCard>`，区分可逆操作（「重启 dsh web」，警示描边）与危险操作（「停止 dsh web」/「退出登录」，红色描边）；DSH 升级确认与恢复期间整个标签页拿 busy 锁。
- 「日志」渲染 `<LogsCard>`，展示本插件结构化事件日志并提供级别/来源/时间范围组合筛选、刷新与「加载更多」。
- 样式通过 `ensureSettingsStyles()` 幂等注入 `<style id="dsh-wsa-settings-styles">`（全部类名前缀 `.dsh-wsa-`，无外部 CSS 文件），提供 `:hover` / `:active` / `:focus-visible` 与过渡反馈。

标签页样式**不硬编码颜色**，全部走 shell 主题 token——`--dsw-alias-*` / `--dsw-specific-*`（定义于 ui-theme 的 `styles/design-platform.css`，随 `body[data-ds-dark-theme]` 明暗翻转；字面量仅作无主题组合时的浅色回退）。用到的 token：`bg-layer-1`（卡片/激活标签）/ `bg-layer-2`（分段控制器底槽、确认气泡、行内表单与发布说明框）/ `bg-overlay`（开关关闭态）/ `border-l2`/`border-l3`/`label-primary`/`label-secondary`/`label-tertiary`/`button-info-fill`（品牌蓝、开关开启态、`NEW` 挂牌）/ `alias-link`（发布说明与仓库链接）/ `state-error-primary`/`state-success-primary`/`state-warn-primary`（升级待重启联动与重启警示按钮）/ `specific-input-major`（输入框与下拉框），配合 `color-mix()` 派生柔和语义底色与悬停态。

**观察哨**：上游若改名/删除这些 token 或把 token 挪进 shadow DOM（继承断掉则回退生效、暗色失效），需跟着调；验证方式可参照 ui-theme 的 token 表在静态 harness 里渲染 `AuthSection` 对比明暗两态。

**登录页不在 shell 内**：用 `prefers-color-scheme` 独立明暗变量（见 `auth-mechanics.md`「登录页品牌字标」），与本条 shell token 体系并行，勿混用。
