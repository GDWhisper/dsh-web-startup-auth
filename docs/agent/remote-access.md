# 远程访问：可撤销会话、设备管理与一次性登录

> 覆盖：`web-auth` 的会话账本（`dsh_sid` 带会话 ID、服务端撤销、密钥轮换清理、活动 WebSocket 关闭）、一次性登录邀请（二维码/可复制链接、登录页兑换）、`远程访问` 设置子标签及其 API、访问地址判定。官方 `dsh-client-remote-connection` 的入口接管见 `settings-section.md`「官方「远程连接」入口接管」；配对申请（owner 审批）**尚未实现**。

## 会话账本（P0）

**Cookie 与账本**：`dsh_sid = base64url(JSON{u,e,s}).HMAC(secret)`。`u` 用户名、`e` 到期秒、`s` 是 32 字节随机会话 ID（仅存在 cookie 中）。账本文件 `authStateFile('sessions')`——与 `DSH_WEB_AUTH_FILE`（或 `$DSH_HOME/web-auth.json`）同目录的姐妹文件，默认 `web-auth-sessions.json`；只有 `sha256(s)` 会写入磁盘，cookie 值本身不落盘。账本 JSON：`{ version: 1, secretFingerprint, sessions: [{ id, username, createdAt, expiresAt, browser?, platform? }] }`。文件权限 `0600`，临时文件 + `rename` 原子替换；启动时读取坏文件只警告并清空（fail-closed），损坏记录/过期记录被丢弃，上限 512 条（超出时丢弃最旧）。

**校验**：`readSessionIdentity()` 先验 HMAC 和 cookie 过期，再对带 `s` 的载荷查账本：记录必须存在、`username` 相等且未过期。没有 `s` 的 cookie 是升级前的旧会话，仍按自身签名与有效期接受，但**不进入设备列表、不能单设备撤销**。`isAuthorized`、`validateSessionCookie` 以及 `webAuth.authenticate` 统一走这个判定。

**密钥轮换**：账本记录 `secretFingerprint = sha256(signing secret)`。`syncSessionSecret()` 在插件启动、新建会话、读取设备列表、兑换一次性邀请时与当前 secret 对齐；指纹变化（`auth-reset`、改密、改用户名、凭据重建）会清空所有记录，并在 `finally` 中调用 `closeAllSessionConnections()` 关闭已建立的 WebSocket、`invites.cancel()` 取消当前邀请。改密/改用户名路由先轮换 credential，再 `syncSessionSecret()`，最后给当前调用者签发新会话；`auth-reset` 离线发生时的清理由下次启动/下一次会话创建/设备列表读取/兑换邀请触发。**限制**：运行中直接执行 CLI `auth-reset` 只轮换凭据文件；在触发上述下一次同步之前，已建立的 WebSocket 不会被主动断开（新请求与重连会因签名失效被拒），进程内的邀请也最多保留到 2 分钟 TTL。需要立刻踢掉活动连接时用改密/改用户名的 HTTP 端点或重启服务。兑换接口在兑换前先同步密钥，因此外部 `auth-reset` 后旧邀请第一次被兑换时会先被取消并返回 401，不会在新密钥下签发会话。

**撤销**：
- `/api/auth/logout`：当前 cookie 是受管会话时删除账本记录并关闭其活动 WebSocket，再清 cookie（旧版会话只能清 cookie）。退出登录不会再在服务端留下有效 `dsh_sid`。
- `POST /api/remote/devices/revoke`（受保护，同源 JSON）：删除指定 `id` 的记录并关闭其活动 WebSocket；拒绝退出当前设备（409，请用「退出登录」）；不存在返回 404。
- 记录被撤销后，任何后续请求在 `protect` 与 `connection/request` 两层都失败；改密/改用户名路由的 `syncSessionSecret()` 还会 `closeAllSessionConnections` 主动 destroy 所有已建立升级连接（运行中 CLI `auth-reset` 直到下一次账本同步才关闭，见上）。

**在线状态**：`wrapUpgradeHandler` 在认证成功后把升级 socket 以账本 `id` 归组到内存 `Map<id, Set<socket>>`，监听 `close` 移除；设备列表的 `online` 当且仅当该会话当前有活动 WebSocket。纯 HTTP 会话（例如仅打开登录页）显示离线。Cookie 自然到期不强制关闭已建立的 WebSocket（与上游 Token/Remote 的已知行为一致）；撤销/密钥轮换会强制关闭。插件卸载时的 effect 会关闭所有跟踪的 socket，下一次连接由新实例重新登记。

**兼容与迁移**：升级前签发的 `{u,e}` 旧 cookie 继续有效到自身到期，但不显示、不能按设备撤销；升级后注册/登录的会话才入账本。设备页在无法识别当前会话（旧 cookie 或本机免登录）时返回 `currentManaged: false` 并显示提示。

**边界与已知限制**：账本假定同一凭据文件只被一个 `dsh web` 进程使用（没有跨进程锁；多实例各自缓存会互相覆盖）；写盘是临时文件 + `rename`，不含 `fsync`，突然断电可能丢失最近的撤销记录。CLI `auth-reset` 在触发下一次账本同步前无法取消运行中进程内的邀请；这些邀请最多保留到 2 分钟 TTL。注册、改密、改用户名都会触发密钥轮换同步，因此同时取消当前邀请。若轮换时账本写盘失败，内存记录已清空、活动连接已关闭；磁盘上的旧记录会保留到下一次成功写盘或进程重启（旧 cookie 因密钥失效已不可用）。

## 一次性登录邀请（P1）

`LoginInviteStore`（`src/login-invite.ts`）是单活动邀请的内存存储：默认 TTL 2 分钟、32 字节随机 token、仅保存 `sha256(token)`、`timingSafeEqual` 比较；成功兑换即消费，生成新邀请会替换旧的，`cancel()` 清除，进程重启后全部失效。token 从不写入日志或磁盘。

路由：

| 路由 | 保护 | 行为 |
|---|---|---|
| `GET /api/remote/access` | 包装层 + 上游 `auth: 'required'` | 返回 `{ publicUrl?, inviteTtlMs, currentManaged, devices[] }`，`devices` 含 `{ id, browser?, platform?, current, online, createdAt, expiresAt }`；当前设备置顶；`cache-control: no-store` |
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
- 设备列表第 1 行是当前设备（不进确认退出流程），其余设备需两次点击确认；撤销成功显示提示并立即刷新。`currentManaged: false` 时显示旧会话/本机免登录提示。
- 地址、邀请、设备各自有短时提示（`NOTICE_MS`，错误/成功/信息三种）。

**不是本轮覆盖的**：官方 `dsh-client-remote-connection` 的配对申请与 owner 审批、按浏览器配置指纹合并设备、多语言 UI、启动 token 登录链接（进程级可复用凭据，刻意不复制）。`--public-url` 的主机是否已加入 `--trusted-host` 不由本页校验；配错时另一台设备在打开 `/login` 时会被上游信任围栏拒绝。

## 测试与证据

- `tests/session-store.spec.ts`：设备 UA 分类、创建/校验/持久化、过期、撤销、写盘失败时回滚撤销、密钥轮换清理、容量上限、损坏/未知格式文件、无效/过期记录过滤、权限。
- `tests/login-invite.spec.ts`：单次消费、替换、过期、错误 token 不消费、取消。
- `tests/auth.spec.ts`「remote access sessions and devices」：登录产生账本会话并列为当前设备（纯 HTTP 无 WS 时 `online:false`）、登出撤销、撤销另一设备、邀请单次兑换、受保护路由无会话 401、活动 WebSocket 显示 `online:true` 且撤销另一设备时关闭它、非 JSON/跨站 POST 415/403、旧 cookie 不入设备列表、缺失账本记录的 `s` 被拒、改密取消邀请、外部密钥轮换后下一次同步关闭活动 WebSocket 并取消邀请、外部轮换后旧邀请兑换被拒、登出/设备撤销写盘失败返回 500 且保留未持久化撤销的会话。
- 真实隔离实例（`0.4.0-rc.1`，`--host 0.0.0.0` + LAN IP）：密码登录 → 设置「远程&认证 → 远程访问」显示当前会话在线 → 生成邀请 → 第二个浏览器打开链接登录 → 设备页显示两台在线 → 对第二台执行退出 → 其刷新回到 `/login`；随后用密码重新登录该浏览器；服务重启后当前浏览器与重新登录的会话均继续有效（账本持久化）。

**观察哨**：后续修改 `wrapUpgradeHandler`/`protect`/`isAuthorized` 时保持账本校验在两条闸门共享同一入口；新增会签发 `dsh_sid` 的入口必须走 `createSessionCookie()`（自动入账本），新增会删除凭据的入口必须同步 `syncSessionSecret()`/撤销账本。`qrcode.react` 升级后检查 tsdown 产物体积与二维码渲染。
