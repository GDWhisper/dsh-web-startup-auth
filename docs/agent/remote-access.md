# 远程访问：可撤销会话、设备管理与一次性登录

> 覆盖：`web-auth` 的会话账本（`dsh_sid` 带会话 ID、服务端撤销、密钥轮换清理、活动 WebSocket 关闭）、一次性登录邀请（二维码/可复制链接、登录页兑换）、设备配对申请与管理员审批（P2）、`远程访问` 设置子标签及其 API、访问地址判定。官方 `dsh-client-remote-connection` 的入口接管见 `settings-section.md`「官方「远程连接」入口接管」；剩余官方能力差距见 `official-remote-connection-gaps.md`。

## 会话账本（P0）

**Cookie 与账本**：`dsh_sid = base64url(JSON{u,e,s}).HMAC(secret)`。`u` 用户名、`e` 到期秒、`s` 是 32 字节随机会话 ID（仅存在 cookie 中）。账本文件 `authStateFile('sessions')`——与 `DSH_WEB_AUTH_FILE`（或 `$DSH_HOME/web-auth.json`）同目录的姐妹文件，默认 `web-auth-sessions.json`；只有 `sha256(s)` 会写入磁盘，cookie 值本身不落盘。账本 JSON：`{ version: 1, secretFingerprint, sessions: [{ id, username, createdAt, expiresAt, browser?, platform?, origin?, deferred? }] }`；`origin` 只在自动纳管时写入（`legacy` 表示由旧 `{u,e}` cookie 升级，`loopback` 表示本机免登录纳管），注册/登录/邀请/配对签发的普通会话不带；`deferred: true` 只出现在 WebSocket 握手先建立的延迟记录上，cookie 下发给浏览器后由 `markDelivered()` 清除。文件权限 `0600`，临时文件 + `rename` 原子替换；启动时读取坏文件只警告并清空（fail-closed），损坏记录/过期记录被丢弃，上限 512 条（超出时丢弃最旧）。

**校验**：`readSessionIdentity()` 先验 HMAC 和 cookie 过期，再对带 `s` 的载荷查账本：记录必须存在、`username` 相等且未过期。`origin === 'loopback'` 的记录在「本机登录校验」开启后会被直接拒绝（即使账本行尚未撤销），并受启动/策略切换时的 loopback 清理约束。没有 `s` 的 cookie 是升级前的旧会话，仍按自身签名与有效期接受，但**只有经过下述受控纳管后才进入设备列表**，旧 cookie 本身不能直接成为受管会话。`isAuthorized`、`validateSessionCookie` 以及 `webAuth.authenticate` 统一走这个判定。

**密钥轮换**：账本记录 `secretFingerprint = sha256(signing secret)`。`syncSessionSecret()` 在插件启动、新建/纳管会话、读取设备列表、兑换一次性邀请、配对与登出时与当前 secret 对齐；指纹变化（`auth-reset`、改密、改用户名、凭据重建）会清空所有记录，并在 `finally` 中调用 `closeAllSessionConnections()` 关闭已建立的 WebSocket、`invites.cancel()` 取消当前邀请、`pairing.clear()` 清空配对池、`deferredAdoptions.clear()` 丢弃纳管绑定、`revokedLoopbackRecords.clear()` 与 `loopbackRevocationCutoff = -1`。改密/改用户名路由先轮换 credential，再 `syncSessionSecret()`，最后给当前调用者签发新会话；`auth-reset` 离线发生时的清理由下次启动或下一次需要会话/邀请/配对/纳管/登出的请求触发。**限制**：运行中直接执行 CLI `auth-reset` 只轮换凭据文件；在触发上述下一次同步之前，已建立的 WebSocket 不会被主动断开（新请求与重连会因签名失效被拒），进程内的邀请也最多保留到 2 分钟 TTL。需要立刻踢掉活动连接时用改密/改用户名的 HTTP 端点或重启服务。兑换接口在兑换前先同步密钥，因此外部 `auth-reset` 后旧邀请第一次被兑换时会先被取消并返回 401，不会在新密钥下签发会话。

**撤销**：
- `/api/auth/logout`：先 `syncSessionSecret()`（覆盖外部 `auth-reset`），当前 cookie 是受管会话时删除账本记录并关闭其活动 WebSocket；同时清理与当前浏览器身份绑定的延迟会话——旧 cookie 摘要对应的 legacy 延迟会话，以及受信本机 IP+UA 对应的 loopback 延迟会话——撤销记录并关闭 socket，然后清 cookie。退出登录不会再在服务端留下属于该浏览器的有效 `dsh_sid`（若浏览器仍持有未换发的旧 cookie，它自身在到期前仍按旧签名有效，见「兼容与迁移」）。
- `POST /api/remote/devices/revoke`（受保护，同源 JSON）：删除指定 `id` 的记录并关闭其活动 WebSocket；拒绝退出当前设备（409，请用「退出登录」）；目标记录 `origin === 'loopback'` 时返回 409（本机免登录设备不能在此退出，需开启「本机登录校验」）；不存在返回 404。
- 开启「本机登录校验」（`POST /api/auth/policy`）会立即撤销全部 `origin === 'loopback'` 记录与 `loopback:` 纳管绑定、关闭其 socket，并把记录 id 与撤销截止时间记入进程内拒绝状态；`readSessionIdentity` 同时拒绝这类记录。即使清理时账本写盘失败，开关已生效且读路径仍拒绝；关闭开关不会复活旧 loopback cookie（撤销集合 + 创建时间截止双重兜底），浏览器需要重新进入页面并重新纳管。插件每次启动都会撤销账本中遗留的 `origin === 'loopback'` 记录（这类记录可由浏览器下一次握手/面板自动重建），并清掉未投递的 `deferred` legacy 记录；已投递的 legacy 记录保留。
- 记录被撤销后，任何后续请求在 `protect` 与 `connection/request` 两层都失败；改密/改用户名路由的 `syncSessionSecret()` 还会 `closeAllSessionConnections` 主动 destroy 所有已建立升级连接（运行中 CLI `auth-reset` 直到下一次账本同步才关闭，见上）。

**在线状态**：`wrapUpgradeHandler` 在认证成功后把升级 socket 以账本 `id` 归组到内存 `Map<id, Set<socket>>`，监听 `close` 移除；设备列表的 `online` 当且仅当该会话当前有活动 WebSocket。对尚未受管的旧 cookie 或本机浏览器，升级时先建立**延迟会话**并以该记录 `id` 跟踪 socket，因此浏览器还没拿到新 cookie、页面未刷新时也会显示在线（见「兼容与迁移」）。纯 HTTP 会话（例如仅打开登录页）显示离线。Cookie 自然到期不强制关闭已建立的 WebSocket（与上游 Token/Remote 的已知行为一致）；撤销/密钥轮换会强制关闭。插件卸载时的 effect 会关闭所有跟踪的 socket，下一次连接由新实例重新登记。

**兼容与迁移（旧会话与本机免登录自动纳管）**：升级前签发的 `{u,e}` 旧 cookie 在自身到期前仍通过验签；未开启「本机登录校验」时，本机回环请求继续免登录。官方设备目录基于原生凭据，会照常显示这些浏览器；而本插件账本最初只收录升级后新签发的会话，于是出现“官方设备管理看得到、本插件设备列表为空”。现在旧 cookie 与本机免登录浏览器只通过以下两条受控路径纳入账本（**页面导航不再纳管**；`/` 与 `/index.html` 仍保留既有的原生 cookie 补签跳板，但不会签发受管 `dsh_sid`）：

- **打开「远程访问」面板（`GET /api/remote/access`）**：持有有效旧 cookie 且用户名等于当前管理员时直接纳管；无 cookie 的本机免登录浏览器仅当请求呈同源浏览器 fetch 特征时纳管——`Sec-Fetch-Site` 须为 `same-origin` 或 `none`、`Sec-Fetch-Mode` 须为 `cors` 或 `same-origin`；缺少 `Sec-Fetch-*` 时要求带同源 `Origin`；两种情况都还要通过 `isSameOriginRequest()`。未带同源证据的本机脚本/curl、跨站页面、页面导航均不纳管。纳管成功时签发新的 `{u,e,s}` cookie 并入账本，响应附 `adopted: true` 与 `Set-Cookie`；已有延迟会话或纳管绑定则复用同一记录并下发其 cookie（`adopted` 仅在本次响应下发 cookie 时为 `true`，后续带受管 cookie 的请求为 `false`）。纳管绑定（旧 cookie 摘要或本机 IP+UA → 记录/cookie）在投递后继续保留在进程内存中：浏览器无法写入新 cookie，或仍拿着未替换的旧 cookie 重开面板时，会拿回同一条记录，不会新增设备行。若此前没有 WebSocket 连接或会话，当前设备可能短暂显示离线，面板会提示刷新确认。
- **WebSocket 升级（`wrapUpgradeHandler`）**：旧 cookie（用户名等于当前管理员）或带同源 `Origin` 的本机免登录浏览器，会在升级时创建/复用一个延迟记录，立即入账并以该记录跟踪 socket；因此已打开页面、正在自动重连的浏览器无需刷新就会出现在设备列表并显示在线。延迟/纳管绑定以旧 cookie 摘要或本机 IP+UA 为键；下一次面板请求复用同一记录并下发 cookie，不重复入账。旧 cookie 升级的会话到期时间上限为旧 cookie 自身的 `e`，响应 `Max-Age` 也同步按剩余寿命封顶（不会借机续成完整会话期）；loopback 延迟会话使用正常会话有效期。

**本机免登录（被动 loopback）语义**：由 loopback 纳管的记录带 `origin: 'loopback'`。只要本机免登录仍生效，它不会把账号页从「本机地址免登录」变成「当前登录」：`/api/auth/status` 对该请求返回 `session: false, trusted: true`，账号卡片不显示「退出登录」；设备列表给它标「本机免登录」、隐藏退出按钮，`POST /api/remote/devices/revoke` 对这行返回 409，因为即使删除记录，本机信任也会立刻重新纳管。要强制本机登录，请在「账号与安全」开启「本机登录校验」：立即撤销所有 loopback 记录与延迟会话并关闭 socket，之后本机请求不再免登录、也不再纳管（旧 cookie 仍可按 legacy 路径纳管）。关闭该开关后，被撤销的旧 loopback cookie 不会恢复，浏览器需要重新进入页面并重新纳管。

**纳管失败与残余限制**：
- 未设置管理员、旧 cookie 用户名与当前管理员不一致、或缺少浏览器证据的 loopback 请求都不纳管；此时面板返回 `currentManaged: false` 并提示刷新页面或重新登录。延迟记录投递时若 `markDelivered()` 写盘失败，本次不下发 cookie（绑定保留，下一次面板请求可重试），避免浏览器拿到重启后会被清理的会话。
- 同源请求头只是尽力而为的启发式（防止跨站页面误触发），不是身份证明：未伪造同源证据的本机脚本/curl 不纳管，但本机脚本可以伪造 `Origin`/`Sec-Fetch-*`；真正的信任边界是回环来源本身（本机与同机其他进程本来即可访问）。
- 旧 cookie 在自身 `e` 之前始终直接通过验签，撤销延迟/已投递记录只会关闭 socket 并删除账本行：若浏览器仍持有未换发的旧 cookie，重连会再次纳管并新建记录，直到它拿到受管 cookie（或旧 cookie 到期/密钥轮换）；本机免登录延迟会话被撤销后重连也会重新建立，直到开启「本机登录校验」。这是保留旧 cookie 与本机免登录兼容的固有代价。
- loopback 纳管绑定以「规范化来源 IP + User-Agent 摘要」为键，同一 IP 下 UA 相同的多个浏览器会共享一个记录/cookie；不同 UA 或来源地址各自独立。其中一个登出/被撤销后，另一浏览器持有的共享 cookie 同时失效，其下一次请求会按当前开关状态重新纳管或要求登录。
- 纳管绑定只在进程内存中；重启后 loopback 记录一律撤销、未投递 legacy 记录清理，已投递 legacy 记录保留并依赖浏览器保存的受管 cookie。若浏览器当时没能保存新 cookie 而仍反复出示旧 cookie，重启后可能重新出现一条记录（旧记录保留到到期）；旧 cookie 的 `e` 上限保证这种残留不超过旧会话自己的寿命。
- 纳管事件写入事件日志（`session_adopted`，含 `username`/`ip`/`mode`，不含 cookie 或 secret）。

**边界与已知限制**：账本假定同一凭据文件只被一个 `dsh web` 进程使用（没有跨进程锁；多实例各自缓存会互相覆盖）；写盘是临时文件 + `rename`，不含 `fsync`，突然断电可能丢失最近的撤销记录。纳管绑定（旧 cookie 摘要 / 本机 IP+UA → 记录）只在进程内存中；未投递的 legacy 延迟记录带 `deferred: true`，启动时会被清掉（浏览器用旧 cookie 重连时重新纳管，避免留下重复的离线行），已投递的 legacy 记录在账本中保留并跨重启有效；loopback 记录一律在启动时撤销。CLI `auth-reset` 在触发下一次账本同步前无法取消运行中进程内的邀请；这些邀请最多保留到 2 分钟 TTL。注册、改密、改用户名都会触发密钥轮换同步，因此同时取消当前邀请。若轮换时账本写盘失败，内存记录已清空、活动连接已关闭；磁盘上的旧记录会保留到下一次成功写盘或进程重启（旧 cookie 因密钥失效已不可用）。

## 一次性登录邀请（P1）

`LoginInviteStore`（`src/login-invite.ts`）是单活动邀请的内存存储：默认 TTL 2 分钟、32 字节随机 token、仅保存 `sha256(token)`、`timingSafeEqual` 比较；成功兑换即消费，生成新邀请会替换旧的，`cancel()` 清除，进程重启后全部失效。token 从不写入日志或磁盘。

路由：

| 路由 | 保护 | 行为 |
|---|---|---|
| `GET /api/remote/access` | 包装层 + 上游 `auth: 'required'` | 返回 `{ publicUrl?, inviteTtlMs, currentManaged, adopted, devices[] }`，`devices` 含 `{ id, browser?, platform?, origin?, current, online, createdAt, expiresAt }`（`origin` 仅纳管记录携带）；当前设备置顶；必要时自动纳管并附 `Set-Cookie`（见「兼容与迁移」）；`cache-control: no-store` |
| `POST /api/remote/invite` | 同上 + 同源 JSON | 必须有管理员账号；返回 `{ token, expiresAt, ttlMs }`，不记录 token；客户端只留在内存里 |
| `POST /api/remote/invite/cancel` | 同上 + 同源 JSON | 取消当前邀请 |
| `POST /api/remote/devices/revoke` | 同上 + 同源 JSON | `{ id }`；删除记录并关闭该会话的活动连接 |
| `POST /api/auth/invite/redeem` | 匿名（`/api/auth/*`） + 同源 JSON | `{ token }`；验证/消费邀请，`getUsername()` 存在时签发正常的受管 `dsh_sid` 与原生 cookie；失败 401，并计入既有失败计数（与密码登录共享全局退避；兑换前只检查本 IP 锁定） |

所有 POST 都经 `requireJsonPost()`：方法必须 POST（405）、`content-type: application/json`（415）、`isSameOriginRequest(req, publicUrl, protocol)`（403）。请求体上限沿用 `MAX_BODY_BYTES`（1 MiB）；邀请创建/取消也读取并丢弃 JSON 体以正确释放 HTTP 流。

**登录页**：`src/login-page.ts` 在脚本开头读取 URL fragment `#invite=<token>`，但保留在地址栏直到得到结果（状态检查失败、429 锁定、5xx 或兑换网络失败时刷新即可重试）；在 `/api/auth/status` 确认当前不是已登录管理员且管理员已注册后 POST `/api/auth/invite/redeem`。成功跳 `/`；失败把服务端错误显示在表单错误区、恢复副标题并把密码表单交还给用户；401/409/403 等终止性结果清除 fragment（429/5xx 保留）。同一标签页里通过仅改变 hash 的导航收到新邀请时会整页刷新并重新兑换。兑换网络失败提示刷新确认结果（不自动重试，避免重复消费）。已经登录的浏览器打开邀请链接会被状态检查直接送回 `/` 并清除 fragment，不会消费邀请。

**客户端**：`src/client/remote-access-panel.tsx` 在 `远程访问` 子标签里按需读取（切换进来才请求，每 5 秒轮询；不参与模块顶层启动预取）：
- 访问地址取 `publicUrl`（`webStartup.publicUrl`），否则当前 `window.location.origin`；回环/通配 host 禁用生成邀请并提示改用局域网 IP 或 `--public-url`；`http:` 显示明文传输警告。
- 生成邀请后展示 `QRCodeSVG`（`qrcode.react` 是 devDependency，打进 `lib/client.js`，QR 固定白底黑码便于深色主题扫码）与链接；链接 = `<base>login#invite=<token>`；倒计时按服务端 `ttlMs` 在本地计算，状态只在 React state，不写 storage；过期自动清除并提示重新生成。
- 复制使用 `navigator.clipboard`，失败回退 `textarea + execCommand`。
- 设备列表第 1 行是当前设备（不进确认退出流程），其余设备需两次点击确认；撤销成功显示提示并立即刷新。普通会话的副文案为「当前浏览器/其他设备 · 最近登录 <时间> · 到期 <时间>」；`origin === 'loopback'` 的行显示「本机免登录」标签、副文案为「当前浏览器/本机浏览器 · 记录于 <纳管时间> · 免登录不设到期时间」且不提供退出按钮——账本里那条记录确实带着 `dsh_sid` cookie 的到期时间，但本机免登录由回环信任决定，cookie 到期后仍会自动重新纳管，因此不把该日期展示给用户；列表下方提示需到「账号与安全」开启「本机登录校验」才能强制本机退出。`currentManaged: false` 时提示当前浏览器尚未纳入受管范围，刷新页面或重新登录后可管理。纳管响应 `adopted: true` 时显示一次提示（下次轮询看到 `adopted: false` 即消失）。
- 地址、邀请、设备各自有短时提示（`NOTICE_MS`，错误/成功/信息三种）。

**不是本轮覆盖的**：按浏览器配置指纹合并设备（Device Hub 设备身份融合）、多语言 UI、启动 token 登录链接（进程级可复用凭据，刻意不复制）。完整对照、官方协议参数与补齐顺序见 `official-remote-connection-gaps.md`。`--public-url` 的主机是否已加入 `--trusted-host` 不由本页校验；配错时另一台设备在打开 `/login` 时会被上游信任围栏拒绝。

## 设备配对申请与审批（P2）

`PairingRequestStore`（`src/pairing-store.ts`）是进程内有界、不落盘的配对请求池（插件卸载/重启清空）。未登录浏览器在登录页发起配对并展示 8 位配对码；已登录管理员在「远程访问」核对配对码与来源 IP 后批准或拒绝；批准只记录状态，**真正的会话在申请人自己的状态轮询里签发**（`dsh_sid` + 原生 cookie，统一走 `createSessionCookie` 入账本）。

路由：

| 路由 | 保护 | 行为 |
|---|---|---|
| `POST /api/auth/pairing/request` | 匿名（`/api/auth/*`，同源 JSON POST，请求体上限 4 KiB） | 提交 `{ id, secret }`（UUID + 43 字符 base64url 的 secret）；`getUsername()` 为空返回 409 `{status:'unregistered'}`；成功 200 `{id, code, sourceIp, expiresInMs, pollIntervalMs}`（`code` 8 位，不含 secret）；同 `id`/`secret`/authority 重放返回同一票且不续期；冲突/创建限速/池满 429 `{status:'busy'}`；格式错 400 `{status:'invalid'}` |
| `POST /api/auth/pairing/status` | 同上 | 提交 `{ id, secret }`；返回 `{status}`：`pending`、`denied`、`cancelled`、`expired`（不存在/secret/authority 不符统一）、`slow-down`（429，轮询间隔 2 秒）、`unavailable`（503，签发失败可重试）；`completed` 时 200 + `Set-Cookie`（仅首次投递创建会话，重放返回同一 cookie、不重复入账）；批准后同一票在 TTL 内可重放取回 cookie |
| `POST /api/auth/pairing/cancel` | 同上 | 申请人取消 pending 或已批准未投递的票；返回 `{status}`；已 completed/denied 在 30 秒保留期内不变（denied/cancelled 终态 30 秒后回收，再查返回 expired） |
| `GET /api/remote/pairing` | 包装层 + 上游 `auth: 'required'` | 返回 `{ requests: [{id, code, sourceIp, expiresInMs}], pollIntervalMs }`（无 secret、`cache-control: no-store`） |
| `POST /api/remote/pairing/decide` | 同上 + 同源 JSON POST | `{ id, decision: 'allow'|'deny' }` → `{ result: 'approved'|'denied'|'unavailable' }`；首个决定生效，已完成/已取消/过期返回 `unavailable` |

- **限制与安全**：默认 TTL 5 分钟、池上限 32、创建间隔 1 秒、轮询间隔 2 秒（对齐官方 `pairing.*` 默认值，当前不暴露配置项）；另有**按来源 IP 的保留记录上限 4**（pending/approved/denied/cancelled 全部计入，completed 不计；拒绝/取消不会立即释放该 IP 名额，需等终态 30 秒回收）与**终态保留 30 秒**（denied/cancelled 记录保留 30 秒供申请端读取结果后释放池容量）。`id` 为 UUID，`secret` 43 字符（32 随机字节 base64url），服务端只存 sha256 摘要并用 `timingSafeEqual` 比较；配对码字母表 `23456789ABCDEFGHJKLMNPQRSTUVWXYZ`，只用于人工核对，不能查询/取消/取 cookie。来源 IP 取 `socket.remoteAddress`（IPv4-mapped 折叠为 IPv4），**忽略 `X-Forwarded-For`**。匿名路由走 `/api/auth/*` 的 `publicAuth` 与 `requireJsonPost`（POST + JSON + 同源校验），不套会话门禁；审批路由受 `protect` + 上游 `auth: 'required'` 双重保护。请求体超过 4 KiB 时先读完丢弃再回 413（`connection: close`），不会把响应丢在已销毁的连接上；非对象/格式错误一律 400。**残余风险**：每来源上限把 pending/approved/denied/cancelled 一并计入（completed 不计，避免成功登录阻塞后续配对），因此单 IP「创建→立即取消」循环最多每 30 秒占 4 次创建闸门，无法持续独占；多个来源 IP 仍可各自占用最多 4 个名额在 32 池内制造配对申请层面的拥塞（密码登录与一次性邀请不受影响；5 分钟 TTL 与终态 30 秒回收兜底）。另有两项已知边缘未处理：创建与取消请求乱序时可能留下一个最长 5 分钟的孤儿待审批请求（需管理员拒绝或等过期）；超过 4 KiB 的请求体会先读完丢弃再回 413，匿名慢速超大 body 可占用连接更久（内存有界，未按 `content-length` 提前拒绝）。
- **密钥轮换**：`/api/auth/pairing/{request,status,cancel}` 入口先调用 `syncSessionSecret()`；`syncSessionSecret()` 检测到指纹变化时除清空账本会话、关闭活动连接、取消一次性邀请外，也会**清空配对池**（含已批准但尚未投递的请求），因此改密/改用户名/`auth-reset` 后旧配对请求不能在新密钥下签发会话。
- **投递语义**：并发轮询共享一次投递；**投递与取消/过期竞态**由两道检查约束：`stillWanted()` 守卫在 `issuePairingCookies` 的异步原生 cookie 取出前后各检查一次（记录仍存在、状态为 approved、未过期），会话的同步创建放在最后一次守卫之后；若投递已经开始，取消请求会等待这次投递结束并返回 `completed` + 同一 cookie（而不是先显示「已取消」却留下已入账会话）；若取消发生在投递开始前，则记录 cancelled、永不签发。过期跨越投递 await 时守卫返回 false，不创建会话并清除记录。签发失败（返回空或抛异常）保留批准状态可重试，状态端点返回 503 并记录 `pairing_delivery_failed` 警告事件；拒绝/取消/过期从不签发；同一票的 `dsh_sid` 只入账一次。配对与一次性邀请互不影响。
- **与官方实现的差异**：不复用官方 `/pairing/*` 路由（避免与官方插件冲突）；不接 Device Hub `pending`/设备指纹；不实现官方那套完整超时重试预算、过点 HEAD 查登录恢复；**不接入密码登录的失败计数/全局退避**（`secret` 是 256 位随机值，且已有每源并发上限、池上限与创建/轮询节流；无效 status/cancel 不计入密码锁定，避免匿名端点被用来锁管理员）；比官方更严格处：按来源 IP 配额、终态 30 秒释放、轮换清空配对池、取消等待进行中的投递。审批与登录页使用本插件自身 API 与文案。
- **登录页**：状态确认 `registered` 且为登录模式后才显示「设备配对」卡片；本地生成 UUID（`randomUUID`，非安全上下文回退 `getRandomValues` 生成 UUID v4）与 43 字符 secret；提交后显示 `XXXX XXXX` 配对码与「剩余 N 秒」倒计时（独立 `role="timer" aria-live="off"` 节点，避免屏幕阅读器反复播报）；每次配对 fetch 都有 **10 秒超时 + AbortController**，并用 `epoch` 丢弃已取消/被替代请求的迟到回调；按 `pollIntervalMs` 轮询（429 等待、网络/5xx 指数退避最多 3 次后显示「重试查询」、取消结果不确定时恢复轮询）；创建/轮询进行中都可点「取消申请」（会中止在途请求；创建结果不确定时按取消处理）；到点做最后一次状态查询；`completed` 后才跳 `/`；拒绝/取消/过期显示对应提示并可重新申请；凭据只在内存，不写 storage、不进 URL。
- **设置页**：`远程访问` 在一次性登录与设备管理之间新增「配对申请」卡片；进入子标签后立即读取 `/api/remote/pairing`，之后按服务端返回的 `pollIntervalMs`（当前 2 秒）串行调度下一次读取；显示待审批请求的配对码（两段）、来源 IP、剩余约时间与「批准后该浏览器将获得完整访问权限…」警告；批准/拒绝请求带 15 秒超时/中止，成功后本地移除并立即刷新；无请求时显示空态；读取失败显示错误与重试；未设置管理员时提示不可用。

## 测试与证据

- `tests/session-store.spec.ts`：设备 UA 分类、创建/校验/持久化、过期、撤销、写盘失败时回滚撤销、密钥轮换清理、容量上限、损坏/未知格式文件、无效/过期记录过滤、权限。
- `tests/login-invite.spec.ts`：单次消费、替换、过期、错误 token 不消费、取消。
- `tests/pairing-store.spec.ts`：票创建与码格式、幂等重放不续期（含批准后重放不重开审批）、id 冲突、创建限速/池上限/按来源 IP 活跃上限、终态保留窗口释放容量、列表数与首决定生效、拒绝幂等、secret/authority 校验、轮询节流、批准后单次签发与同 cookie 重放（含完成后再 cancel 返回 completed）、并发共享投递、进行中投递遇到取消时等待并返回 completed、投递 await 跨过期时经守卫拒绝签发并清理、签发返回空或抛异常后重试、拒绝/取消/过期不签发、批准后取消、默认限制与清理、只存 secret 摘要且响应不含 secret、来源 IP 规范化、凭据格式校验（含 null/数组/字符串）。
- `tests/auth.spec.ts`「remote pairing routes」：匿名路由声明与审批路由保护、格式错误/非 JSON/跨站/无会话拒绝、无管理员 409、申请→列表→批准→轮询取 cookie→重放同 cookie 且设备列表新增在线设备、拒绝/取消不签发、外部密钥轮换后已批准配对返回 expired 且不签发、真实 HTTP socket 上 >4 KiB 返回 413 与 `null` JSON 返回 400。
- `tests/auth.spec.ts`「remote access sessions and devices」：登录产生账本会话并列为当前设备（纯 HTTP 无 WS 时 `online:false`）、登出撤销、撤销另一设备、邀请单次兑换、受保护路由无会话 401、活动 WebSocket 显示 `online:true` 且撤销另一设备时关闭它、非 JSON/跨站 POST 415/403、缺失账本记录的 `s` 被拒、改密取消邀请、外部密钥轮换后下一次同步关闭活动 WebSocket 并取消邀请、外部轮换后旧邀请兑换被拒、登出/设备撤销写盘失败返回 500 且保留未持久化撤销的会话；旧 cookie 在 `GET /api/remote/access` 时纳管（`adopted`、Set-Cookie 与 `Max-Age` 随旧 `e` 封顶、后续 `currentManaged:true`）、旧 cookie/loopback 的 WebSocket 延迟会话在线/复用/撤销关闭/登出清理/外部密钥轮换清理、同键多次握手共享一条记录并一起关闭 socket、延迟记录 `deferred` 标记在投递后清除且投递/旧 cookie 重试复用同一记录（含 cookie-less loopback 重复打开面板不新增行，已投递 legacy 绑定用旧 cookie 登出仍能撤销并关闭 socket）、loopback 面板 fetch 仅接受同源 `Sec-Fetch-*`（脚本、跨站、same-site、navigate 与坏 `Origin` 均不纳管）、页面导航不签发受管 cookie、反斜杠跳板安全、`dsh_sid` 精确 cookie 名解析、被动 loopback 的 status（`session:false,trusted:true`）/设备不可撤销（409）/开启「本机登录校验」后旧 cookie 与 WS 均被拒、关闭开关后旧 loopback cookie 对回环与非回环调用均不复活、启动清理遗留 loopback 与未投递 legacy 行而保留已投递 legacy/普通会话。
- `tests/login-page.spec.ts`「login page device pairing」：静态钉住脚本的配对卡片与登录模式显示、本地生成凭据与三个同源 JSON 端点、不写 URL/storage、`aria-live="off"` 倒计时节点与终态文案、`completed` 后才跳转、429/退避/到期检查、10 秒超时/AbortController/epoch 丢弃迟到回调、进行中/不确定/待审批状态都可取消。注意这些是对内联脚本字符串的静态断言；登录页状态机与审批面板尚无 DOM/VM 或组件级自动化测试，实际行为由下面的真实浏览器 E2E 验证（列为残余测试缺口）。
- 真实隔离实例（`0.4.0-rc.1`，`--host 0.0.0.0` + LAN IP，上一轮基线）：密码登录 → 设置「远程&认证 → 远程访问」显示当前会话在线 → 生成邀请 → 第二个浏览器打开链接登录 → 设备页显示两台在线 → 对第二台执行退出 → 其刷新回到 `/login`；随后用密码重新登录该浏览器；服务重启后当前浏览器与重新登录的会话均继续有效（账本持久化）。
- 真实隔离实例（同上，本轮最终构建重跑；`DSH_HOME` 临时隔离、端口 3468，未触碰真实 `~/.dsh`）：管理员浏览器 A 注册后，本机回环浏览器 C 打开 `http://127.0.0.1:3468/` 但**不打开远程访问面板**——仅 WebSocket 握手就让 A 的设备列表出现一条 `origin: loopback`、`online: true` 的记录；C 打开「远程访问」后 `adopted: true`，行标「本机免登录」且无退出按钮，`/api/auth/status` 返回 `session:false, trusted:true`，账号页仍显示「本机地址免登录」；开启「本机登录校验」后 C 立即被撤销并被带到 `/login`（`authenticated:false, trusted:false`），关闭开关后 C 重新访问可再次纳管。带旧 `{u,e}` cookie（1 小时有效）的浏览器 B 打开 `/`：页面正常加载且导航不签发受管 cookie，仅 WebSocket 握手即在 A 的设备列表出现 `origin: legacy`、`online: true`；B 打开「远程访问」后复用同一记录并换发 `{u,e,s}` cookie（到期随旧 cookie 封顶 1 小时、`adopted:true`），设备总数不增加；B 账号页显示「当前登录」，退出登录后回到 `/login`、账本与 A 的设备列表都移除该记录。未登录的新浏览器发起配对 → A 看到同一配对码与来源 IP → 批准后约 2 秒自动进入 `/`，设备列表新增在线会话。服务重启后 A 与配对产生的受管会话保留；尚未投递的延迟记录（含 loopback 与 legacy）在启动时被清掉，浏览器重连后各自重新纳管，未出现重复的离线设备行；浏览器控制台无报错。既有密码登录、一次性邀请、按设备退登与重启持久化沿用上一轮基线实测。
**观察哨**：后续修改 `wrapUpgradeHandler`/`protect`/`isAuthorized` 时保持账本校验在两条闸门共享同一入口；新增会签发 `dsh_sid` 的入口必须走 `createSessionCookie()`/`issueManagedSession()`（自动入账本），新增会删除凭据的入口必须同步 `syncSessionSecret()`/撤销账本；改纳管逻辑时复核「只有 `GET /api/remote/access`（同源浏览器 fetch）与 WebSocket 升级（旧 cookie 或同源 `Origin` 的本机浏览器）两条路径能纳管、页面导航不纳管也不签发受管 cookie、延迟/纳管绑定只建一次（投递后保留绑定复用之，投递时清 `deferred`）、跨站/无头/无同源证据请求不纳管、loopback 被动语义与不可撤销/策略切换即时撤销且旧 cookie 不复活、登出与密钥轮换清绑定并关闭 socket、启动清 loopback 与未投递 legacy 记录、未设置管理员/用户名不符不纳管」；新增匿名配对/邀请路由必须保持同源 JSON + 请求体上限，状态端点不得泄露他人 secret/会话。改配对流程后复核：登录页错误信息不泄露 secret、配对码不能在 `status`/`cancel` 中替代 secret、审批列表不含 secret、批准重放不重复入账、取消/拒绝/过期不签发。`qrcode.react` 升级后检查 tsdown 产物体积与二维码渲染。
