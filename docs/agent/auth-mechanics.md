# 认证核心机制（node 半）

> 覆盖：会话认证、凭据与用户名净化、本机登录校验开关、信任判定、路由保护顺序与覆盖范围、tapIndex 注入、凭据文件。会话账本、设备撤销与一次性登录邀请见 `remote-access.md`；原生 cookie 补签桥接见 `native-auth-bridge.md`，设置面板前端行为见 `settings-section.md`。

## 会话认证

密码用 scrypt（随机盐，64 字节）散列存 `$DSH_HOME/web-auth.json`（默认 `~/.dsh/`，含 `username` / `passwordHash` / `secret`）；会话 cookie `dsh_sid` = `base64url(JSON{u,e,s}).HMAC-SHA256(secret)`，14 天有效、`HttpOnly` + `SameSite=Lax`。`s` 是 32 字节受管会话 ID（仅存在于 cookie；服务端账本只存 `sha256(s)`、设备标签与绝对到期时间，默认 `web-auth-sessions.json`、0600）。没有 `s` 的旧 cookie 仍按 HMAC+到期接受，但不在账本中（需经 `GET /api/remote/access` 或 WebSocket 升级自动纳管后才进入设备列表，见 `remote-access.md`「兼容与迁移」）；本机免登录纳管的记录带 `origin: 'loopback'`，开启「本机登录校验」即失效。`secret` 随机 32 字节，`auth-reset`/改密/改用户名时轮换；账本按 `secretFingerprint` 检测轮换并清空记录（详见 `remote-access.md`「会话账本」）。

**HTTPS 监听（0.2.1 的 `--tls-cert`/`--tls-key`）下追加 `; Secure`**：`secure = webServer.protocol === 'https:'`（0.2.0 线无 `protocol` → `false`，cookie 逐字节不变）。`dsh_sid` 与补签的原生 cookie 同步切换——set/clear 都带 `Secure`，原生 cookie 的 audience 从 host 变为完整 origin（见 `native-auth-bridge.md`）。

**有效期可调**：档位常量在 `src/session-limits.ts`（3/7/14/30/60/90/180 天，默认 14，无 node 依赖——client bundle 由 tsdown 内联它），持久化为 `web-auth.json` 的 `sessionMaxAgeDays` 字段（`getSessionMaxAgeDays`/`setSessionMaxAgeDays`，模仿 `requireLoopbackLogin` 的单次写模式，不轮换 secret）；`auth.ts` 的 `getSessionMaxAgeSec()` 在 `sessionCookieSet`/`createSessionCookie` 时运行时读值（账本记录的 `expiresAt` 与 cookie 的 `e` 同源），因此**调整只对新签发的会话生效**（exp 在签发时写死进 payload）。端点 `/api/auth/session-max-age`（GET/POST，模仿 `/api/auth/policy`：需认证、未注册 400、非法档位 400）。

## 用户名净化（issue #14）

`credential-store.ts` 的 `normalizeUsername` 剥除 C0 控制字符（0x00–0x1F）与 DEL（0x7F）再 trim（`trim()` 只剥空白，控制字符会原样入盘），register/login/change-username 入口统一走它，剥空则 400。

**`verifySession` 只验 HMAC+时效、不比对 payload 的 `u` 与存储 username**——带 `s` 的新 cookie 由 `readSessionIdentity` 再查账本（记录不在/用户名不符即拒绝）；不带 `s` 的旧 cookie 不走账本，因此改用户名（同改密码）必须轮换 `secret` 才能作废旧会话；`updateCredentials({ username?, password? })` 是统一的单次写+单次轮换入口，`resetPassword`/`changeUsername` 都是其薄封装。改密/改用户名后账本经 `syncSessionSecret` 清空、所有活动 WebSocket 被关闭，当前调用者重新签发一份新会话。

## 本机登录校验开关（`requireLoopbackLogin`，issue #27）

默认 `false`（真回环请求隐式信任、本机免登录）。开关打开后 `isTrustedOrigin` 直接返回 `false`（`src/auth.ts:343`），本机也必须出示 `dsh_sid`——于是本机未登录的首页导航会走既有的 302 `/login` 路径。持久化位置是 `web-auth.json` 的 `requireLoopbackLogin` 字段（`getRequireLoopbackLogin`/`setRequireLoopbackLogin`，单次写、**不轮换 secret**），端点 `/api/auth/policy`（GET/POST，需认证）。

- **必须先有账号才能开**：`setRequireLoopbackLogin(true)` 在没有任何凭据时抛错（否则本机无人能登录、只剩 `auth-reset` 一条恢复路径），服务端回 400「请先注册管理员账号，再开启强制登录」。**因为 flag 寄存在凭据文件里，没有凭据就无处可写**——想支持"未注册也能开开关"就得给它独立存储，属于新的持久化状态，没做。
- **本机注册入口**（这段是 #27 的成因）：本机免登录时 `status.authenticated` 恒为 true，首页注入脚本不会跳 `/login`，浏览器里没有注册入口。补的两条：**①** 设置面板「远程&认证」标签页在 `registered === false` 时显示红色引导卡片 + 「前往设置管理员账号」按钮跳 `/login`；未注册时点「本机登录校验」开关也先跳注册页（不再打 policy 吃 400）。**②** `src/login-page.ts` 的 status 检查必须是 `data.authenticated && data.registered` 才 `replace('/')`——只判 `authenticated` 会把隐式信任的本机访客弹回首页，**把浏览器里唯一的注册入口整段关掉**。
- **CLI 不能首次建号**：`runAuthReset` 在未注册时抛「尚未注册管理员账号，无需重置」（`src/startup.ts:145`）。首次只能走 `/api/auth/register`（页面上就是 `/login` 的注册表单）。
- **翻转开关的前端联动**（重读 status、四态账号卡）见 `settings-section.md`。

## 登录人机验证与限流

`slideVerification` 布尔开关，默认关闭。开启后 `/api/auth/login` 在比对密码**之前**要求先解出滑块拼图，失败计入限流预算。端点：`GET /api/auth/challenge`（**匿名**签发拼图，`/api/auth/` 前缀天然豁免）、`GET|POST /api/auth/challenge-policy`（需认证，字段 `slideVerification`）。持久化在 `web-auth.json`（`getSlideVerification`/`setSlideVerification`）。**它是装饰品**：答案就画在图上，实测 30 行脚本 100% 读出——别当安全边界。与「本机登录校验」同样的约束：**未注册时拒绝开启**（设置寄存在凭据文件里，为存设置创建该文件会让 `hasCredentials()` 判真、注册表单永久关闭）。

**限流是两层，形状不同**：每 IP（10 分钟 5 次失败 → 锁 30 秒，原有）挡单源；**全局指数退避**（所有客户端累计失败超 20 次后按台阶翻倍，封顶 5 分钟，1 小时窗口清零）挡分布式——一千个地址各试几次，没有一个会触发每 IP 限制。全局惩罚对**真回环调用者豁免**（`isTrustedOrigin`，本机登录校验关着时），否则攻击者能用它把管理员锁在自己机器外面；开了本机登录校验则不再豁免。成功登录**不**重置全局计数。429 带 `Retry-After`。

**验证必须在密码之前**：若先比密码，攻击者可用伪造的 `challengeId` 无限探测密码（密码错时根本不碰挑战）。代价是任何被拒的登录都已消耗挑战，所以登录页必须**每次失败都重取**。

完整机制、实测攻击数据、分层、局限与观察哨见 **`human-verification.md`**（改 `src/slider/`、限流或登录页拼图控件前必读）。

## `authenticated` 不等于「已登录」（退出登录在本机是空操作）

`isAuthorized()` = `isTrustedOrigin() || 有效会话`，本机免登录时第一项恒真，所以**点退出登录后 `authenticated` 依然是 true**——清掉的 `dsh_sid` 本来就没被用到，`GET /` 还会被静默补签回原生 cookie（浏览器页面导航走 200 跳板，见 `native-auth-bridge.md`），用户全程无感，回到「远程&认证」页仍是「已登录」。前端把 `authenticated` 当「已登录」就会给出一个点了没任何效果的退出按钮。因此 status 端点（`src/auth.ts:545`）额外返回 **`session`（持有有效 `dsh_sid`）** 与 **`trusted`（靠本机隐式信任放行）**；`authenticated` 保持原义（tapIndex 跳转脚本、登录页、既有脚本都依赖它）。前端按 `session === true` 得 `signedIn`：`signedIn` 才显示「当前登录：xxx」+「退出登录」，否则显示「管理员账号：xxx」+ 一行说明「本机地址免登录……」且不渲染退出按钮（`origin: 'loopback'` 的被动纳管会话在免登录生效时也归入后者）。**username 取值同步改**：优先会话里的用户名，无会话才回落到 `getUsername()`（存储账号名，不是本调用者证明过的身份）。

## 信任判定：按请求，不按绑定地址（重要）

免认证（隐式信任）要求**两个条件同时成立**：TCP 对端地址（`req.socket.remoteAddress`，含 `::ffff:127.0.0.1` / `::1`）是回环 **且** `Host` 头 authority 是回环（`isTrustedOrigin`）。否则必须带有效会话 cookie。

- **为什么不能只看绑定地址**：`--host 127.0.0.1` + nginx 反代时，绑定地址是回环但访问者是远程的——只按绑定地址判定会让反代后的所有人免认证（issue #6 的第二种场景）。
- **为什么两个条件都要**：只看 `Host` 头 → LAN 攻击者伪造 `Host: 127.0.0.1` 即可绕过认证；只看对端地址 → 同机反代（从 127.0.0.1 连入）会被误判为本机用户。两者都满足的访问者本来就能连回环，免认证安全。
- **`X-Forwarded-For` 不采信**（客户端可伪造）。反代要让其客户端按远程处理，只需转发真实 `Host`（nginx 默认即 `proxy_set_header Host $host;`）；若把 `Host` 写死成回环，本插件就认为请求来自本机并放行——README 的安全说明里明确写了这条配置禁忌。
- **前端跳转必须与判定一致**：`tapIndex` 注入的首页脚本只在 `!authenticated` 时跳 `/login`。曾经额外要求 `registered`（`!registered || !authenticated`），导致回环模式下未注册时 `authenticated=true` 而首页仍跳 login、login 页又跳回首页的死循环（issue #6）。`authenticated` 语义已含回环信任，前端不要再叠加 `registered` 条件。
- **0.1.2 的回环体验闭环**：上游对回环也强制原生 cookie，但本机浏览器免登录体验不受影响——回环请求过 `isTrustedOrigin` 后由「原生 cookie 补签」的单跳补发 cookie（页面导航现在是 **200 跳板**，见 `native-auth-bridge.md`），用户无感。注意**补签只发生在 GET/HEAD**：回环下裸 `curl` GET `/`（不带 `Accept: text/html`，即非页面导航）不带 cookie 得到 **303 + Set-Cookie**（我方补签），而 POST 类 RPC 不跳转（303 会把 POST 变 GET）、直接撞上游原生闸门返回 **401**；远程（无 `dsh_sid`）则是页面导航 302 `/login`、RPC 401。CLI/脚本请走 `/api/auth/login` 换取 `dsh_sid` 会话——**启动打印的 token URL 会被我方登录墙拦下（远程拿到 302 `/login`），不是远程旁路**，也无需使用（见 README「全程无需接触启动打印的 token URL」）。

## 路由保护顺序（重要）

会话边界在**两层**，刻意重复、互为保险（2026-09-28 起，可选改进 P4）：

1. **注册包装层（默认拒绝 + mint）**：`web-auth` 在 `apply` 里同步包装 `webServer.register`/`registerUpgrade`/`registerFallback`，每个受保护请求先过 `isAuthorized`（未认证：页面导航 302 `/login`、其余 JSON 401），通过者缺原生 cookie 时先补签（见 `native-auth-bridge.md`）。**dsh 0.2.2+ 的 resource 形态**（`{ resource }`：Fetch Request → Response，`frontend-static` 与 `modules` 的 `/plugins/*` 已切换）不在注册对象上做函数包装——resource 收到的 Request **没有 socket**，无法做回环判定；守卫改在该形态的 HTTP 分发点 `serveResource`（入参仍持有 node req，语义与 handler 包装一致：named resource 路由走同一 `protect`，fallback 只守 `/` 与 `/index.html`）。resource 出现而 `serveResource` 不可拦截时直接抛错拒绝激活（fail-closed）。所以 `cordis.patch.yml` 必须给 `connection` 行保留 `inject: [webServer, webStartup, webAuth]`——`webAuth` 保证 auth 插件在 connection 注册 API 路由**之前**激活，否则包装覆盖不到 `/api`（API 不设防，安全红线）；`webStartup` 是 `trustedHosts: !!js ctx.webStartup.trustedHosts` 表达式访问的服务；`webServer` 是第三方 `connection.rpc.handle` / `connection.fetch.register` 消费方的必需项（connection 的 `register` 以调用方上下文跑 `owner.webServer.register(route)`，行 inject 少了它即抛 `cannot get property "webServer" without inject`，dsh-ntr 实测，双时代同样）。行级 `inject` 与模块自身 inject 是**并入**（但 patch 层之间是替换）——改动 patch 时三个都要保留，详见 `docs/agent/ipv6-bind.md`「connection 行走官方消费路径」。
2. **共享 API 权威闸门（上游官方扩展点）**：`connection/request` waterfall（上游 0.1.6-alpha.2 引入、本插件跟踪的各版本线均有；connection 的 `/api` 路由在 upstream 准入之后、bridge 之前派发——0.2.x 的准入是 `admit()`＝信任围栏 403 + 原生 cookie 401；0.3.0 起改为路由 `auth: 'required'` + `webserver/authorize` bail 监听，同一套 trust + 原生凭据语义）挂着第二个 `isAuthorized` 闸门：只带原生 cookie（30 天、无账号、不可撤销）而无 `dsh_sid` 的请求在此被拒（JSON 401），`next()` 不被调用，到不了 bridge。

**0.3.0 的准入前移（当前基线 0.3.0-rc.5）**：上游在进入 handler **之前**按路由 `auth` 策略裁决（默认 `required`，`webserver/authorize` 是 **bail**，connection 是唯一权威实现），因此匿名 `/api` 请求现在由上游回 401 纯文本、不再到达我们的 JSON 401（状态码语义不变）；`/login` 与 `/api/auth/*` 因 `publicAuth` 的 `anonymous` 声明照常放行；`/`（remote-connection named route）与 `/plugins`（modules resource）上游声明 `anonymous`，仍由我们的 `serveResource` 守卫做登录墙裁决（匿名 `/` 依旧 302 `/login`）。frontend-static 的 fallback `auth` 选择器对 index 路径返回 `required`——匿名 `/index.html` 会被上游先 401（`/` 不受影响）；已登录用户（双 cookie）照常。**handler/upgrade 形态的 anonymous 路由（`/connect`、`/pairing/*` 等）不被注册包装层拦截**，凭据由路由自己校验（#62，见「覆盖范围」）。我们的注册包装层与 `connection/request` waterfall 语义不变；`webserver/authorize` 不要接管（会与原生 cookie 闸门打架）。

**为什么两层都要**：上游若改路由注册形态导致包装静默失效，**共享 API** 仍有 waterfall 闸门兜住（可撤销性不失守）；waterfall 事件若被上游改名/删除，包装层仍然守全量路由。但互备范围仅限共享 API：waterfall 看不见的面（index fallback、upgrade、第三方 channel）只有包装层在守，包装层若单独锈蚀，这些面退回到上游原生 cookie 闸门——按本插件威胁模型**可撤销性失守**（正是原生 cookie 不可单独当凭据的原因），另可能损失补签/302 等 UX。**mint 不能迁到 waterfall**：监听器运行时 `admit` 已经索取过原生 cookie（补签正是为它服务），而且非共享 API 的路由 waterfall 根本看不见。两层共享同一 `isAuthorized` 判定（单一事实源，不存在两套「什么算会话」的定义）。测试：`tests/auth.spec.ts` "connection/request waterfall gate"（含「仅原生 cookie 必须死在闸门」用例）与 `tests/waterfall-integration.spec.ts`（真实 cordis 事件总线派发）。

**升级 dsh 时**：diff `packages/client/connection/src/index.ts` 的 `connection/request` **声明与派发位置**（`admit` 之后、bridge 之前）——事件改名/移位会让内层闸门静默失效（外层包装挡着未授权请求，冒烟电池看不出差别），观察哨清单见 `docs/upgrade-dsh-0.2.0-playbook.md`。

## 覆盖范围（所有路由 + index fallback，含事后追溯）

包装**不只限 `/api` 前缀**——所有经 `webServer.register`/`registerUpgrade` 注册的路由（含第三方插件的非 `/api` channel，如 `/dsh-automation`、技能管理器）都做「认证 + 原生 cookie 补签（0.1.2）」；只有 `/login`、`/api/auth/*`、`/oauth/callback`，以及宿主显式声明 `auth: 'anonymous'` 的 handler/upgrade 路由（见下）保持匿名。

**`/oauth/callback` 的豁免（0.1.7 适配发现，P1）**：base bundle 的 `@deepseek-ai/dsh-deepseek-account-platform` 用 `ctx.effect(...)` 在**一次 DeepSeek 账号登录尝试期间**动态注册该路由（跨站顶层导航、redirect URI = `<origin>/oauth/callback`）。`dsh_sid` 是 `SameSite=Lax` 顶层 GET 会带上，但**没有会话的浏览器**（换设备点链接、清过 cookie、别的容器打开）会被 302 `/login`、授权码直接丢失；而该路由本身受单次 `state` + PKCE 校验器绑定、仅在尝试期内存在，放行不增加可达面。测试：`tests/auth.spec.ts` 的 "leaves a dynamically registered /oauth/callback anonymous"（注册后调 handler，无会话直达上游）。

**宿主声明的 `auth: 'anonymous'` 的豁免（0.3.0+，issue #62）**：0.3.0 引入路由级 `auth` 策略后，宿主在**派发前**按策略裁决，`anonymous` 档直接放行并把凭据校验交给路由自己（官方 `docs/subsystems/web-server.md`：「匿名路由可省略 Peer」；上游 `/connect` 校验启动 Token、remote-connection 的 `/pairing/*` 校验配对票据、第三方 Bearer 端点自校验）。注册包装层若照旧套 `protect`，这些路由对无 `dsh_sid` 的调用方永远到不了自己的 handler——LAN 上表现为页面导航 302 `/login`、API 401，即「插件自认证」一整档被门禁吃掉。现在 `wrapHandler`/`wrapUpgradeHandler` 按上游语义解析 `route.auth`（字面量、或同步选择器；每次派发时读取，缺省 `required`），解析为 `anonymous` 时原样转发给路由 owner，`required`/`deny` 与 0.2.x 的无 `auth` 字段继续全量包装。选择器按「纯函数」对待：上游在准入时调用一次、本插件的包装层在派发时再调用一次（拿不到上游的裁决结果）；上游 `WebAuthRequest` 的 `signal` 未镜像，依赖它的选择器会抛错，按失败关闭处理。**resource 形态不在此豁免内**：`serveResource` 守卫继续守 `/`、`/index.html` 与 `/plugins/*`（fallback 也只守 index 路径；dist 里的公开构建产物如 `/favicon.svg` 按基线保持匿名）——上游把 `/`、`/plugins` 声明 anonymous 是因为它们是前端资产，放行会把我们的登录页替换成上游认证页，并让启动打印的 token URL 成为可用入口（实测 token URL 仍只能落到 `/login`）。同理，0.3.0 的 `{ handler, auth }` fallback 形态也不按 `auth` 豁免；0.2.2 上第三方路由若自带前瞻的 `auth: 'anonymous'` 声明会被同样豁免（与其声明语义一致，stock 路由无此字段）。测试：`tests/auth.spec.ts` 的 7 个用例（事后追溯、动态注册、显式 `required`、选择器、upgrade、抛错选择器失败关闭、匿名 resource 仍被守）。0.3.0-rc.2 隔离实例实测：`GET /connect` 401 纯文本（原生 handler 接管，不再是 302 `/login`）、`GET /pairing/client.js` 200、`POST /pairing/status` 400 `{"status":"invalid"}`，同时 `/` 仍 302 `/login`、匿名 `/plugins/*` 仍 401、authed SPA 仍 200（本机实测 53062 B，与同实例改动前一致）。

**远程控制路由（`src/restart.ts`）与运行时状态（`src/runtime-state.ts`）**：`GET /api/remote/restart/status`、`POST /api/remote/restart` 与 `POST /api/remote/stop` 在包装 `webServer.register` 之后注册，**刻意不在 `/api/auth/*` 匿名旁路内，也不带 `publicAuth`**，因此同时受上游路由级 `auth: 'required'` 与本插件 `protect` 双重保护——调用方必须持有效 `dsh_sid` 会话，或在关闭「本机登录校验」时满足真回环信任（在 dsh 0.3.0 上，上游 `auth: 'required'` 先于 `protect` 校验原生 `dsh-auth-*` cookie；本机浏览器访问 `/` 时已补签该 cookie 可免登录调用，未持该 cookie 的裸回环请求如直接 `curl` 会先被上游拒 `401`）。`POST /api/remote/restart` 与 `POST /api/remote/stop` 均另验 `Content-Type: application/json`（否则 `415`）与同源校验（`Sec-Fetch-Site` 仅允许缺省 / `same-origin` / `none`；`Origin` 若存在则须匹配 `Host` 或 `webStartup.publicUrl`，否则 `403`）。重启与停止互斥，冲突返回 `409`（`already_restarting` / `already_stopping`）。重启模式由 `DSH_WEB_RESTART_MODE`（`'exit'` / `'supervisor'` 为退出码托管，`'self'` / `'respawn'` / `'self-respawn'` 为自重启；未设或为空时若 `DSH_WEB_RESTART_EXIT_CODE` 非空则走托管，否则默认自重启；未知值回落自重启）与 `DSH_WEB_RESTART_EXIT_CODE`（`0–255` 整数，默认 `75`）控制；`--port 0` 下自重启不可用（`503` `random_port`；`self-respawn` 下该检测基于 CLI `--port 0`，若通过 profile patch 设 `webserver.config.port: 0` 不会被检测），而 `POST /api/remote/stop` 即使在 `--port 0` 或 `exit` 模式下也以退出码 `0` 停止（仅当缺少 `appExit` 时返回 `503 stop_unsupported` / `missing_app_exit`）。`self-respawn` 后台拉起新进程时将 stdout/stderr 重定向到 `web-server.log`（`DSH_WEB_LOG_FILE` 可覆盖，子进程注入 `DSH_WEB_ACTIVE_LOG_FILE` 标记实际生效路径；有界轮转：单文件上限 5 MiB，保留 2 份备份 `web-server.log.1`/`.2`，权限 `0o600`，总保留上限约 15 MiB，超大历史文件只保留尾部最多 5 MiB 到 `.1`；两层机制，无新增公开环境变量、零常驻转发进程：① `self-respawn` 拉起新进程前调用 `rotateBeforeOpen` 轮转旧日志；② 运行期间仅在存在 `DSH_WEB_ACTIVE_LOG_FILE` 且拥有 `appExit` 时，每 60 秒检查一次，确认仍是普通文件且与当前 `stdout`/`stderr` 的 `dev`/`ino` 一致后，以 copytruncate 方式备份尾部并 `ftruncate` 截断）；存在 `appExit` 时同时原子写入 `$DSH_HOME/web-server.pid`（`DSH_WEB_PID_FILE` 可覆盖，纯数字 PID）与 `web-server.json`（`DSH_WEB_META_FILE` 可覆盖，`{ pid, host?, port?, protocol?, startedAt, logFile? }`），卸载时仅在记录的 PID 与 `process.pid` 一致时清理。配套 CLI 子命令：`dsh web status [--json]`（运行中退出码 `0`，否则 `1`）、`dsh web stop [--force]`（发 `SIGTERM`，默认等 8s；`--force` 超时后发 `SIGKILL`；`--profile web` 等效）。

**DSH 本体升级路由（`src/dsh-upgrade.ts` + `src/dsh-upgrade-routes.ts`）**：`GET /api/dsh-upgrade/check`、`GET /api/dsh-upgrade/status`、`POST /api/dsh-upgrade/apply` 与 `POST /api/dsh-upgrade/ack` 同样在包装 `webServer.register` 之后注册、`auth: 'required'`、不在 `/api/auth/*` 匿名旁路内，与重启/更新路由同受上游准入 + 本插件 `protect` 双重保护；响应带 `cache-control: no-store`。两个 POST 另验 `Content-Type: application/json`（415）、同源（`isSameOriginRequest`，403）与 1 MiB 请求体上限（400），apply 的版本必须是 `check` 返回的最新官方目标。`apply` 成功（202）后由路由层在响应 flush/1s fallback 后通过 `appExit(0)` 退出旧进程，独立 detached worker 接管全局安装、拉起并健康检查；它与插件更新/重启互斥（升级中重启/停止 409 `dsh_upgrade_in_progress`、插件更新 `busy`）。完整的闸门、journal、worker 状态机、自动回滚与事件见 `dsh-upgrade.md`。

**远程访问/设备路由（`src/auth.ts` + `src/session-store.ts` + `src/login-invite.ts`）**：`GET /api/remote/access`、`POST /api/remote/invite`、`POST /api/remote/invite/cancel`、`POST /api/remote/devices/revoke` 与上面的重启/日志路由同模式——注册在包装 `webServer.register` 之后，声明 `auth: 'required'`，POST 另验同源与 JSON、1 MiB 上限；`POST /api/auth/invite/redeem` 在 `/api/auth/*` 匿名旁路内，自己校验单次 token 与同源 JSON。`dsh_sid` 带会话账本 id（`{u,e,s}`），`readSessionIdentity` 同时用于注册包装层、`connection/request` waterfall 与 upgrade 认证；`logout`/设备撤销会持久化撤销并关闭活动 WebSocket。完整机制、cookie 兼容策略与测试见 `remote-access.md`。

**结构化事件日志（`src/event-log.ts` + `src/event-log-routes.ts`）**：默认文件 `$DSH_HOME/web-auth-events.jsonl`（空值回落 `~/.dsh/web-auth-events.jsonl`），可用 `DSH_WEB_EVENT_LOG_FILE` 覆盖。**前后台启动均记录**，仅记录本插件事件（认证、策略、服务、更新、轮转），不含宿主或其他插件输出；写入前过滤敏感 key（`password`/`secret`/`token`/`cookie`/`authorization` 等）并限制字段长度。采用有界轮转：单文件上限 **2 MiB**，保留 **2 份备份**（`.1`、`.2`，权限 `0o600`，总上限约 **6 MiB**）。查询路由 `GET /api/remote/logs` 在包装 `webServer.register` 之后注册、不在 `/api/auth/*` 匿名旁路内，与重启/更新路由同受上游 `auth: 'required'` + 本插件 `protect` 双重保护，响应带 `cache-control: no-store`；支持 `level`、`source`、`since`、`until`、`limit`（`1..500`）与 `offset`（`0..5000`）。注意与 `web-server.log` 区分：`web-server.log` 仅用于 `self-respawn` 后台拉起的新进程的完整 stdout/stderr（5 MiB × 3 份），`web-auth-events.jsonl` 始终生效且仅记录本插件结构化事件。

**重复启动预检（`src/startup.ts` + `findRunningInstanceConflict`）**：`remote-web-startup` 在提供 `webStartup` 前，按生效的监听地址/端口（CLI `--host`/`--port`，缺省 `127.0.0.1:3080`，与 web-app patch 默认值一致）读取运行时状态：若记录的进程仍存活且确实是 dsh 进程（Linux 上以 `isLikelyDshProcess` 核验 cmdline，再用 `/proc/<pid>/stat` + `/proc/stat btime`（`getconf CLK_TCK`，失败回落 100）核对进程启动时间不晚于记录 `startedAt` + 2s，排除 PID 复用；非 Linux 或 `/proc` 不可读时退化为 cmdline 启发式）、端口相同且地址重叠（同一地址；`::` 视为双栈通配与任意地址冲突；`0.0.0.0` 仅与 IPv4 地址冲突；历史 `::0`/`*` 按通配处理；`[...]`、非规范 IPv6 拼写与 zone 后缀先规整并把规整后的 host 写进结果），则通过 `program.error` 打印友好提示（对方 PID、协议/地址/端口、启动时间，以及 `dsh web stop` / `dsh web status`）并走 `appExit(1)`，不再提供 `webStartup`，从而避免上游 webserver 抛原始 `EADDRINUSE` 堆栈。`--port 0`（OS 分配端口）、已失效 PID、非 dsh 的存活 PID、启动时间晚于 `startedAt` 的复用 PID、缺少 host/port 的旧记录、自身 PID 记录一律不拦截。局限：检测依据是运行时状态与 CLI/默认值，如果 profile patch 改写了 `webserver.config` 的 host/port，可能与实际绑定不一致（可能漏检或极少数误判）；同一 `DSH_HOME` 只保留最近写入的一份运行时状态（在其他端口再起一个实例会覆盖记录）；并发启动存在竞态窗口；真正占用端口的非本插件进程仍由上游 `EADDRINUSE` 兜底。`web-auth` 写入运行时状态时，`resolveRuntimeStartedAt` 只用 `globalThis` 上的进程级 memo（按 `PID + metaFile` 键）跨过 HMR 卸载/重载的空档——旧 effect 的清理（`clearRuntimeStateIfOwner`）会先删除运行时文件，新 effect 随后在同进程重新激活时从 memo 取回原 `startedAt`；memo 为空（新进程）时一律生成新时间戳，不信任陈旧文件里碰巧相同的 PID。

**0.1.2 的 index.html 走 `webServer.registerFallback`（frontend-static），不在 exact/prefix 路由表里，必须单独包装**（fallback 是 webserver 的私有单座属性 + `registerFallback` 方法，包装方式 = 事后追溯替换私有 `fallback` 字段 + 包装 `registerFallback` 方法两路都做）——漏了它，远程/回环访问 `/` 都直接撞上游 `authorizeIndex` 的 401 纯文本（实测发现）。**fallback 包装只保护 index 入口路径（`/` 与 `/index.html`）**：其余 fallback 路径都是 dist 里的公开构建产物（favicon.svg、打包 JS/CSS），未认证 GET/HEAD 直接转发（登录页引用的 `/favicon.svg` 否则会 401 破图）；解析不了的请求目标保守走完整防护。

**0.2.2+ 的两形态并存**：0.2.1 及更早的 fallback 是 node handler（`wrapFallback` 包装函数）；0.2.2 起是 `{ resource }`（不包装对象，守卫在 `serveResource`）。**不要为了统一而把 resource 转成 handler**：`webserver.readResource`（liveshare 的进程内读取，带 Peer）只认 resource 形态，转成 handler 会让它 404；也**不要在 resource 函数里补守卫**：Request 没有 socket，Host-only 回环判定可被局域网伪造。同一份构建产物要同时兼容两代（0.2.1 的 handler 路径原样保留）。测试夹具见 `tests/auth.spec.ts` 的 "resource-form routes and fallback (dsh 0.2.2+)"。

**关键坑**：cordis 的激活顺序**不是 bundle/树顺序**（动态 import 完成顺序不定，实测无论 bundle 怎么排，第三方插件都可能先于 web-auth 激活），所以包装必须在 apply 时**遍历 webserver 路由表（`exact`/`prefixes`/`upgrades` Map）把已注册的路由事后包装**（WeakSet 防重复），再包装未来的注册。只包装 `register` 而不做事后追溯时：先激活插件的路由（技能管理器 `/api/dsh-skills-manager`）、非 `/api` channel（`/dsh-automation/snapshot`）以及 WebSocket 升级（`/api/events.*`）都会绕过认证对远程用户开放。

## tapIndex 注入的 randomUUID polyfill

通过局域网 IP + 明文 HTTP 访问时页面处于非安全上下文，`crypto.randomUUID` 不存在，DSH 前端每个 RPC 都会抛错（表现为 "WebSocket is closed..." + 无限重连）。`web-auth` 通过 `webServer.tapIndex` 向 SPA 注入基于 `crypto.getRandomValues` 的 polyfill，在客户端 bundle 运行前生效。

## 凭据文件可覆盖

`credential-store.ts` 的路径优先级：`DSH_WEB_AUTH_FILE`（整个文件路径）> **`$DSH_HOME`** > `~/.dsh`（文件名 `web-auth.json`）。读 `$DSH_HOME` 与 harness 自身的 `resolveDshHome` 对齐（`packages/util/home-paths`：空/全空白视为未设置，不会把路径解析到 cwd），自定义 home 的部署因此不会和真实 `~/.dsh` **共用**凭据——0.1.7 适配时实测踩过（P2：全新 `DSH_HOME` 的隔离实例读到了宿主机的管理员账号）。测试用 `DSH_WEB_AUTH_FILE` 指向临时文件，**不碰真实凭据**。

## 登录页品牌字标

`src/login-page.ts` 内联了从 `packages/client/ui-primitives/src/BrandWordmark.tsx` **原样提取**的 SVG（deepseek 字母 + HARNESS 徽章板，鲸鱼已删）。徽章字母的 `fill="var(--dsw-alias-label-primary-inverted)"` 与徽章板 `fill="var(--dsh-wordmark-plate)"` 都依赖页面 `:root` 变量——明色下板深字白、暗色下板浅字深；删除任一变量会看不见字。登录页是**独立文档**，不继承 shell 的 `--dsw-*` token，主题走 `@media (prefers-color-scheme: dark)`（系统偏好，不跟随应用内主题）。品牌元素必须**照搬原版 SVG**，不要用 CSS 手绘模拟。**卡片顶部的鲸鱼 logo 走另一路**：`<img class="logo" src="/favicon.svg">` 引用上游静态资源，它是透明底纯黑（`#000`）鲸鱼，不吃页面变量；深色下靠同一个媒体查询里的 `.logo { filter: invert(1) }` 反白，否则黑鲸鱼直接融进 `#111111` 背景（issue #54）。明色不加滤镜，保持原样——滤镜只能待在 dark 查询里。

## 测试要点（`tests/`）

- `tests/auth.spec.ts`：用 fake Context（mock `webServer`/`effect`）验证 `webAuth.authenticate`——真正回环请求放行、远程无 cookie 拒绝、有效 cookie 通过、过期 cookie 拒绝、同机反代（回环 IP + 公网 Host）需会话、伪造回环 Host 的远程请求不放行；`/api/auth/status` 的五种判定（本地未注册 / 反代未登录 / LAN 未登录 / 已登录带用户名 / **本机已注册但无会话：`authenticated:true` 而 `session:false`**，即退出登录后的本机状态）；`/api/auth/about`（插件版本与 `package.json` 一致、仓库折叠成 https 链接、另带可选宿主 `hostVersion`、匿名可达、非 GET 405，见 `settings-section.md`「插件信息卡」）；认证端点（register/login/change-password/change-username：用户名净化、限速、密钥轮换、重签会话、旧/当前密码校验、同名 no-op 不轮换）；以及**原生 cookie 桥接**（0.1.2）：已认证页面导航缺原生 cookie → 200 跳板 + Set-Cookie + meta refresh 回原路径（非导航 GET 仍 303）、cookie 名随 audience（http 为 host、https 为 origin，均 sha256）、值可 HMAC 校验对齐上游格式、回环免登录也补签、已带 cookie 直接转发、secret 缺席（fake provider 返回空）不 mint、非导航（POST RPC）不 303、未认证页面导航 → 302 /login、未认证 XHR → 401、登出清两 cookie、登录响应双 cookie。**TLS 监听（`fakeWebAuthContext(..., protocol: 'https:')`）**：mint 的 audience 是 origin（默认端口 `:443` 剥离）、cookie 名 = origin 的 sha256、set/clear 全带 `; Secure`、已持 origin cookie 的请求不再重签。fake 的 `credentials` 服务通过 `fakeWebAuthContext(..., credentials)` 注入，secret 缓存按服务实例隔离（WeakMap）。
- fake 请求**必须同时给 `socket.remoteAddress` 和 `headers.host`**——信任判定两个都读，缺一个就按远程处理（`requestWithCookie` / `httpRequest` / `jsonRequest` 默认给回环值）。
- `tests/startup.spec.ts`：验证 `--host 0.0.0.0` 被接受、`webStartup` 服务值（**`trustedHosts` 富化**：`--trusted-host` 条目 + `lanHosts(host)` 推导）、`auth-reset` 子命令（改密/改用户名、密钥轮换、退出码）、`--public-url` 校验与 `--tls-cert`/`--tls-key` 成对检查；无 TLS 能力的 harness（显式「无能力」fixture 根）上报「需要 dsh ≥ 0.2.1」——`program.error` 走 `ctx.appExit`，单测经 `exitCodes` 观测（fixture `baseUrl` 决定能力探测走哪份实例）。**注意**：2026-10-17 bump 到 0.2.1 后，无 `baseUrl` 的那条探测路径返回 **true**（导入的包就是 0.2.1 线），原以「导入的 rc.2 webserver 无 `tls` 成员」为隐含前提的断言已改为显式 fixture，见 `ipv6-bind.md`「测试要点」。
- `tests/challenge-store.spec.ts` / `tests/slider.spec.ts`：拼图验证（含几何自洽、二维容差边界、五种剪影轮换、纹理同源、缺口无描边、盲猜命中率）与全局退避台阶/回环豁免；清单见 `human-verification.md`。
- 每个测试 `beforeEach` 用 `mkdtempSync` + `DSH_WEB_AUTH_FILE` 隔离凭据文件，`afterEach` 清理。
- **注意**：`npm pack` / `npm publish` 会触发 `prepack`（typecheck + test + build 全跑），测试不过无法发布。
