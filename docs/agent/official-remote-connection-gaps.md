# 官方「远程连接」能力缺口与补齐顺序

> 用途：对照官方 `@deepseek-ai/dsh-client-remote-connection` 的能力，记录本插件已覆盖、未覆盖的范围、官方关键协议参数与下一步实现设计，避免下次再翻官方源码。
> 基线：DSH **0.4.0-rc.1**（官方包 `dsh-client-remote-connection`）；记录于 2026-12-30。已实现部分见 `remote-access.md`，入口接管与临时解锁见 `settings-section.md`。
> **更新（2026-12-30）**：配对申请与审批、**中英双语（I1–I4）** 与 **Device Hub 融合（D1 方案 A + D2 方案 B）** 已全部落地。仍保留刻意不做项（官方可复用 `?token=` 链接、官方 cookie 凭据互通）与若干小项；已知上游限制：官方 `DeviceSection` 仅从保留源 `dsh/gateway` 读取在线状态，经合成 `Peer` 注册的非网关会话在官方页显示「连接未知」，但设备名、最近登录与「退出登录」（联动撤销 `dsh_sid`）均正常工作。

## 结论与补齐顺序

我们的入口已经接管；官方远程登录的几条主链路里，访问地址、一次性二维码/登录链接、设备配对申请与审批、设备列表与按设备退登、会话账本由本插件用自己的 `dsh_sid` 体系实现。当前缺口与后续顺序：

1. ~~**配对申请 + 管理员审批（P2）**~~ —— **已实现（2026-12-30）**，下文保留官方行为与落地设计记录。
2. ~~**Device Hub 设备身份融合（方案 A + B）**~~ —— **已实现（2026-12-30）**：`src/device-info.ts`（`Accept-CH` + Client Hints/UA 解析）、`src/session-store.ts` 扩展可选字段、`src/device-hub-bridge.ts`（可选 `ctx.inject(['deviceHub', 'connection'])`，发布受管非回环会话与待审批配对、注册 `web-auth` 退登提供者联动撤销 `dsh_sid`）。
3. ~~**多语言 UI（中英双语）**~~ —— **已实现（2026-12-30）**：`src/i18n.ts`、`src/client/i18n.ts`（可选绑定 `dsh-client-locale`、`x-dsh-locale` + `Accept-Language` 协商），覆盖登录页、官方接管页、全部 4 个设置子标签及服务端 `error` 响应。
4. **官方可复用 Token 登录链接** —— 官方有进程级 `?token=` 链接与登录页 Token 输入框；我们刻意不做，保留一次性邀请。
5. **官方 Remote 凭据生命周期细节** —— Cookie v1/v2/v3 续期、`browserLogout`、`logoutRealm` 等；由我们的会话账本替代，不复制。
6. **小项** —— `--trusted-host` 前置校验、二维码过期/已使用/被替换状态细化、地址不可达时仍提供 Token 入口等（配对入口已不依赖地址）。

以下逐项记录“官方怎么做、我们为什么不能直接用、我们应该怎么做”。

---

## 1. 配对申请 + 管理员审批（已实现，P2）

> 落地结果（2026-12-30）：新增 `src/pairing-store.ts` 与 5 条路由（匿名 `/api/auth/pairing/{request,status,cancel}`、受保护 `/api/remote/pairing` 与 `/api/remote/pairing/decide`）；登录页新增「设备配对」卡片，设置页「远程访问」新增「配对申请」审批卡片。实现与本节设计的差异与加固：路径避开官方 `/pairing/*`；请求体上限 4 KiB（超限先读完丢弃再回 413）；不接 Device Hub；不实现官方完整超时重试预算/过点 HEAD 查登录；不接入密码失败计数/退避（改为每来源 IP 保留记录上限 4，pending/approved/denied/cancelled 都计入、completed 不计，终态 30 秒释放，创建/轮询节流；单 IP 创建→取消循环无法绕过）；`syncSessionSecret()` 检测到密钥变化时清空配对池（已批准未投递的请求不再签发）；取消进行中的投递会等待并返回 `completed` + 同一 cookie；登录页每个配对请求 10 秒超时 + AbortController；不暴露配对限额配置项。完整实现说明、测试与浏览器实测见 `remote-access.md`「设备配对申请与审批（P2）」。

### 官方行为（源码要点）

官方把配对作为独立于二维码邀请和 Token 登录的第三种登录方式，全程匿名申请、管理员在设置页审批：

- **申请端（匿名登录页）**：官方根页面渲染 `<dsh-device-pairing>` 元素并延迟加载 `./pairing/client.js`（`auth: 'anonymous'` 的 `GET /pairing/client.js`）。浏览器在发请求**之前**生成 `id`（UUID）和 `secret`（32 字节随机数的 base64url 编码，43 字符），两者保留在内存里用于重试和取消；页面显示 8 位配对码（字母表 `23456789ABCDEFGHJKLMNPQRSTUVWXYZ`，显示为 `XXXX XXXX`）、倒计时、`Request again`/`Cancel` 与等待/错误提示。
- **匿名协议（三条 POST 路由，`auth: 'anonymous'`，由 WebServer 做 Host/Origin/Fetch Metadata 校验）**：
  - `/pairing/request`、`/pairing/status`、`/pairing/cancel`。
  - 请求体严格为 `{ id, secret }`：`id` 必须是 UUID，`secret` 必须匹配 `/^[A-Za-z0-9_-]{43}$/`；`content-type` 必须是 `application/json`；请求体上限 **1 KiB**（超限 413 并关闭连接）；非 POST 405；格式错 400 `{status:'invalid'}`。
  - `/pairing/request` 成功返回 `{ id, code, authority, sourceIp, expiresInMs, secret, pollIntervalMs }`；创建被限速或请求池满返回 **429** `{status:'busy'}`；同一 `id` + 相同 `secret` + 相同 `authority` 重放返回**同一张 ticket**，不延长有效期、不改变已作出的批准/拒绝/取消决定（即创建重试是幂等的）。
  - `/pairing/status`：仅申请人持 `secret` 可查；返回 `{status}`，取值 `pending | denied | cancelled | expired | slow-down | unavailable | completed`。过早轮询返回 **429** `{status:'slow-down'}`；`unavailable` → 503；`expired` → 200（凭据不对/过期/不存在的统一状态）。批准后由 Host 沿用二维码签发链路发放官方 Remote cookie（仅放在 `Set-Cookie`，响应体只有 `{status:'completed'}`）；**同一 ticket 在过期前可重复取回同一 cookie**，不延长有效期；签发失败保留批准状态。`denied`/`cancelled`/过期/插件关闭都**不会**签发 cookie。
  - `/pairing/cancel`：申请人可取消 pending 或尚未完成投递的已批准请求；`completed` 或 `denied` 后取消无效（按 status 返回）。
  - 轮询节流：连续轮询间隔小于 `pollIntervalMs` 返回 `slow-down`；成功的状态查询会重置申请端重试预算。
- **审批端（已登录管理员）**：
  - 官方 Remote 方法 `remoteConnection/pairingRequests`（返回 `{ requests: PendingPairingRequest[], pollIntervalMs }`）与 `remoteConnection/decidePairing(id, 'allow' | 'deny')`（返回 `'approved' | 'denied' | 'unavailable'`）；两者要求 owner 调用权限。
  - 设置页在访问地址、二维码卡片之后显示「配对申请（Pairing requests）」卡片，列出每个待审批请求的**配对码**与**来源 IP**；`allow`/`deny` 按钮；有请求时显示“批准后该浏览器将获得完整访问权限，也可以批准其他设备”的警告；列表读取失败可重试；每 `pollIntervalMs` 轮询（读取失败后停止自动轮询，等待用户重试或重新打开）。**第一个决定生效**；决定结果 `approved`/`denied`/`unavailable` 立即从可见列表移除并弹全局提示；未知结果保留行等下一次轮询；其他设备的变更与过期靠轮询发现。
  - 来源 IP：取创建连接时的 `socket.remoteAddress` 并规范化（IPv4/IPv6），**忽略转发头**（位于反向代理后显示的是代理 IP）；`authority` 是应用 origin，用于绑定 ticket，不用于展示或鉴权。配对码**不能**查询/取消/取 cookie，只有申请人持有 `secret`。
- **配置默认值**（`pairing` 配置项）：`requestTtlMs = 300000`（5 分钟）、`maxRequests = 32`、`requestIntervalMs = 1000`、`pollIntervalMs = 2000`、`requestTimeoutMs = 10000`、`maxRetries = 3`、`retryMaxDelayMs = 10000`。请求池进程内保存、有界，过期或插件关闭即清空，不撤销已签发凭据。
- **申请端容错**：创建/状态/取消都有完整响应超时；网络失败、不可解析响应、429、5xx 按 `pollIntervalMs` 起步的指数退避自动重试（最多 `maxRetries` 次，上限 `retryMaxDelayMs`），其他 4xx 立即停止；创建响应未知时先用保留的凭据重放创建以拿回同一 ticket，再处理取消；取消未确认前不允许发起新申请；过期时先对干净的应用 URL 发 `HEAD` 判断是否已经登录（200 进入应用；401 再确认取消旧请求）。这些容错细节可简化，但**幂等重放**和**批准后重复取回同一 cookie**应保留。
- **Device Hub 联动**：官方把待审批请求以 `hub.pending(device)` 注册到 Device Hub，批准前的设备身份来自 Client Hints 与 UA；这部分依赖官方 `deviceHub`，我们的实现先不接（见第 2 项）。

### 为什么不能直接复用官方实现

- 官方配对与二维码/Token 登录最终只签发**官方 Remote cookie**；本插件的登录墙要求回环信任或有效的 `dsh_sid`，`isAuthorized` 不看官方 cookie（局域网/公网访问时过不了）。
- 官方设置入口已被本插件接管，官方配对卡片默认不显示；官方 `/pairing/*` 路由虽被我们的包装层按 `#62` 匿名放行，但只服务于官方页面，解锁后申请的浏览器仍无法通过本插件登录墙。
- 官方请求池、审批与设备管理在官方插件作用域内，和我们的会话账本、设备列表不联通；直接用会造成“官方配对页面提示成功，但浏览器仍停在登录页”的错觉。

### 落地设计（实现时以此为准，完成后回填状态）

- **存储**：新增 `src/pairing-store.ts`，进程内有界请求池（不落盘，重启即清空），记录 `{ id, code, secretDigest, authority, sourceIp, device, expiresAt, nextPollAt, outcome, delivery }`；只保存 `secret` 的 sha256 摘要并用 `timingSafeEqual` 比较；配对码生成与冲突检查对齐官方字母表与 8 位长度；默认限制对齐官方（TTL 5 分钟、池上限 32、创建间隔 1 秒、轮询间隔 2 秒、总 TTL 回收）。支持 `attach(deviceHub)` 留作后续扩展，本轮不接。
- **匿名路由**（走现有 `publicAuth` + `requireJsonPost` + 同源校验，`/api/auth/*` 前缀）：**不能复用官方 `/pairing/*` 路径**（官方插件会注册同名路由）。建议：
  - `POST /api/auth/pairing/request`、`POST /api/auth/pairing/status`、`POST /api/auth/pairing/cancel`。
  - 状态码与返回对齐官方语义：创建 200 ticket / 429 busy；状态 200 `{status}` / 429 slow-down；凭据不匹配或过期统一 `expired`（不泄露存在性）；成功投递返回 `Set-Cookie`（`dsh_sid` + 原生 cookie，与密码登录、邀请登录同一路径）；取消未完成时返回最终状态。
  - 创建/轮询的请求体上限建议 4 KiB（沿用既有 `parseBody` 上限更简单，但必须限制字段大小与格式）；失败计入现有登录失败计数/退避（至少与邀请兑换一致）。（实现时已放弃：见上方落地结果，改用每源配额与节流）
- **受保护路由**（`/api/remote/*`，`auth: 'required'` + `protect` + `requireJsonPost`）：
  - `GET /api/remote/pairing` → `{ requests: [{ id, code, sourceIp, expiresInMs }], pollIntervalMs }`；`cache-control: no-store`；不返回 `secret`。
  - `POST /api/remote/pairing/decide` → `{ id, decision: 'allow' | 'deny' }` → `{ result: 'approved' | 'denied' | 'unavailable' }`。第一个决定生效；过期/已取消/已投递返回 `unavailable`。批准签发 cookie 的动作发生在申请端轮询时（而不是审批时），保证 cookie 只出现在申请人自己的响应。
- **登录页**（`src/login-page.ts`）：在已有密码表单与一次性邀请之外新增「设备配对」卡片。浏览器生成 `id`（UUID v4 或等效回退）与 43 字符 `secret`（32 随机字节的 base64url 编码）并保存在内存；点击「申请配对」→ 显示配对码（分两段）、倒计时与等待状态 → 按 `pollIntervalMs` 轮询 `status`（指数退避、429 等待、5xx 重试；`completed` 后跳 `/`）；支持「取消申请」/「重新申请」；拒绝/过期/取消显示对应提示；创建结果未知时用同一 `id`/`secret` 重放创建。应在服务端确认「管理员已注册」后才显示配对入口（未注册时只保留注册表单）。保留现有 `#invite=` 兑换逻辑与密码登录，互不影响。
- **设置页**（`src/client/remote-access-panel.tsx`）：在「一次性登录邀请」卡片之后新增「配对申请」卡片：
  - 进入「远程访问」子标签时按既有 5 秒轮询一起读 `/api/remote/pairing`（或独立 2 秒轮询，跟随 `pollIntervalMs`）；无请求时显示空态/不显示均可，有请求时显示警告、配对码（`XXXX XXXX`）、来源 IP、剩余有效期。
  - 每行「批准」「拒绝」两个按钮；请求进行中禁用；决定成功后立即从本地列表移除并刷新；失败显示「无法确认审批结果，请刷新列表后再试」；结果消息可复用现有 `Notice` 机制。
  - 批准后提示申请端浏览器回连登录；不把官方设备管理/官方请求混入本卡片。
- **会话与设备**：批准时在申请端轮询里调用 `createSessionCookie(req, username)` 并补签原生 cookie，入我们的会话账本；设备标签沿用 `describeDevice(user-agent)`；同一 ticket 的重放返回同一 cookie 直到过期，**只入账一次**（首次签发时入账，重复投递不重复入账）；拒绝/取消/过期不入账。与一次性邀请、密码登录并存，互不替换。
- **审批权限**：仅已登录管理员可看可批；`GET /api/remote/pairing` 与 `decide` 走 `protect`；不额外区分 owner 角色（我们只有一个管理员账号体系，等价于官方 owner）。
- **边界与不做**：不接 Device Hub `pending`/识别；不做官方 `dsh-device-pairing` 匿名脚本与官方 `/pairing/*` 兼容层；不做配对码换设备的官方 RPC；不要求与此前的一次性邀请互斥；不做官方那套完整的超时/退避/HEAD 查登录恢复（保留幂等重放、轮询节流、批准后重复取回 cookie 三项）。
- **测试**：`tests/pairing-store.spec.ts`（创建/重放幂等、码格式、限速/池上限/按源上限、过期、取消、先到决定、批准后投递与重放、进行中投递遇取消、跨过期守卫、只存摘要、拒绝/取消不签发）；`tests/auth.spec.ts` 增加匿名/受保护路由、同源 JSON、跨站、无会话、过期/取消/拒绝/批准签发、密钥轮换清空、真实 socket 上 413 与非对象体行为；`tests/login-page.spec.ts` 对配对卡片脚本做静态断言（超时/中止/取消/状态文案）；真实浏览器双实例验证「未登录浏览器申请 → 设置里出现配对码与来源 IP → 批准 → 申请浏览器跳转进入应用 → 设备列表出现新设备」。完成后更新 `remote-access.md`、`settings-section.md`、`README` 双语、`AGENTS.md`，并同步本文件状态。

### 需要特别注意的既有约束

- 新增任何签发 `dsh_sid` 的入口都必须走 `createSessionCookie()` 并进入会话账本（红线 13）；新增删除凭据的入口要同步 `syncSessionSecret()`。
- 只加路由，**不改** `cordis.patch.yml` 的 `connection` 行注入列表（红线 1）。
- 匿名配对路由经 `publicAuth` 声明 `auth: 'anonymous'`，包装层原样放行；`pairing/request|status|cancel` 的请求体必须限长并只接受 JSON（防跨站与滥用）。

---

## 2. Device Hub 与设备身份融合（待处理）

- **官方**：Remote 把二维码/配对登录的 Peer 注册到 `deviceHub`（`bindLogin`、`pending`），登录时用 `newBrowserIdentity(request, secure)` 生成官方 `deviceId`，从 Client Hints/UA 读取设备型号、系统版本、浏览器名与版本（`readBrowserDeviceDetails`）；Device Hub 用 `browser-profile` 识别（每 origin 的 IndexedDB 私钥派生的设备 ID）把同一浏览器的多个登录合并成一行；设备目录显示设备行、当前/在线/最近登录、待审批的“Pairing”行；配对审批与官方设备退登都作用于这套 `deviceId`。
- **我们**：`src/session-store.ts` 的 `describeDevice()` 只按 UA 正则解析浏览器名与平台；会话账本只存 `browser`/`platform`；没有把登录 Peer 注册给 `deviceHub`（`src/` 中无 `deviceHub` 引用）；因此我们的设备列表与官方设备目录是两套，互相看不到设备，官方设备管理退登也撤销不了我们的会话（见 `settings-section.md` 的边界说明）。
- **现状（2026-12-30 更新）**：实机曾出现“官方设备管理能看到两台，本插件设备列表为空”——原因是官方目录用原生凭据，而本插件账本当时只收录升级后新签发的 `dsh_sid`，旧 `{u,e}` 会话与本机免登录浏览器都不在账本。现已加入自动纳管：旧 cookie 在打开 `GET /api/remote/access` 或 WebSocket 升级时升级为受管会话并跟踪 socket；本机免登录浏览器在带同源证据的面板请求/WebSocket 升级时纳管为 `origin: 'loopback'` 的被动设备（打开面板或重连即可在线；开启「本机登录校验」即撤销）；页面导航只保留原生 cookie 补签、不再纳管；尚未投递的延迟记录在重启时清理，避免重复离线行（详见 `remote-access.md`「兼容与迁移」）。两边设备可见性因此基本对齐，但这只是让现有浏览器进入我们自己的账本，**不是** Device Hub 融合：设备标识仍仅按 UA、不读 Client Hints、不参与 `browser-profile` 识别，未纳管的官方凭据仍不会出现在本插件列表，本插件会话也不会出现在官方 Device management。
- **影响**：设备管理能看到“Chrome on Linux”，但无法显示设备型号/系统版本/浏览器版本；同一个浏览器配置在不同设备上的合并、跨登录识别都没有；解锁官方页面看到的设备目录只含官方凭据。
- **难点**：要接 Device Hub 需要把我们的登录 Peer/连接绑定到 `deviceHub`，涉及 `connection` 的 Peer 生命周期与设备识别策略，并会触及 `connection` 行注入约束（红线 1），且等于要把会话账本与官方目录做映射；改动面大于 P2，应先独立设计再动。可选折中：只在本插件设备列表上增加 Client Hints 解析（型号/系统版本/浏览器版本），不做官方目录融合。
- **决策提示**：如果产品目标只是“设备管理显示更完整”，先做折中；只有需要和官方设备目录/自动化界面统一身份时才做完整融合。

---

## 3. 多语言 UI（待处理）

- **官方**：设置面板内置 8 种语言（en、zh、ja、es、fr、de、ru、pt），登录页支持中/英；文案由各插件 locale 字典提供。
- **我们**：设置面板与登录页的界面文案目前全部是中文硬编码（`src/client/*.tsx`、`src/login-page.ts`）；README 双语只是文档。
- **建议顺序**：先做登录页与「远程访问」卡片的中英双语（按浏览器 `Accept-Language`/`navigator.language` 切，或沿用上游语言服务），再扩展设置面板其余卡片；注意用户可见文案与错误提示一起抽表，测试钉关键文案。工作量分散在多个卡片，适合放在 P2 之后单独做。

---

## 4. 官方可复用 Token 登录链接（不做）

- **官方**：`loginUrl()` 读取 WebServer 的 `webserver/entry-url`（进程启动 token），生成 `?token=…` 链接，服务重启前可重复使用；登录页有 Token 输入框，也可粘贴完整链接；只在部署满足地址/信任条件时提供；仅管理员可读取；不落盘、不写日志。
- **我们**：不做。原因：进程级可复用链接一旦泄露可持续登录到重启，风险高于一次性邀请；一次性邀请（2 分钟、单次、只存摘要）已覆盖“给另一台设备登录”的主要场景。**若要提供**，需实现登录页 Token 表单、`webserver/entry-url` 读取和权限判断，并明确与我们的 `dsh_sid` 会话的桥接方式；当前不列入计划。

---

## 5. 官方 Remote 凭据生命周期（不复制）

- **官方**：Remote cookie 带 `authority`（协议 + Host）、绝对过期时间；v2/v3 携带设备身份与登录时间，同一 authority 的有效 cookie 再兑换时保留身份并更新过期；`browserLogout` 可设 `revoke`/`none`，`logoutRealm` 在换端口时保留凭据绑定，`logoutCloseTimeoutMs` 控制关闭连接等待时间；设备退登会撤销该设备的二维码/配对凭据并关闭 Peer/WebSocket（`partial` 可重试）；签名的密钥存 `client-remote-connection/browser-session`。
- **我们**：`dsh_sid = {u,e,s}` + 服务端账本，绝对过期、按设备撤销、改密/改用户名/`auth-reset` 时清空并关闭活动连接；没有 `browserLogout` 开关、`logoutRealm` 概念，也没有 cookie 续期；不管理官方凭据。两套机制独立且各自自洽，不复制官方的这些细节，也不因解锁官方页面而改为官方凭据管理。

---

## 6. 小项（低优先级）

- **`--trusted-host` 前置校验**：官方面板会区分 `unreachable-host`（回环/通配等不可达）与 `untrusted-host`，并在不可信时提示先加入 trusted hosts；我们的 `remote-access-panel` 只判断回环/通配与 `http:` 警告，未校验 `--public-url`/地址是否在 `--trusted-host` 中，配错时由另一台设备访问 `/login` 被上游信任围栏拒绝（`remote-access.md` 已注明）。
- **二维码状态细化**：官方有 `used`/`replaced`/`expired` 状态、凭据警告与重试提示；我们是一次性邀请的简化版（过期提示、复制、取消、倒计时），没有“被替换”等独立状态。
- **地址不可达时的登录入口**：官方在 QR 地址不可达时仍保留配对审批与（回环下的）Token 登录；我们已在 P2 落地后让配对申请不依赖访问地址（回环/通配/HTTP 下登录页照常显示配对卡片，设置页配对卡片也不受可达性限制），目前仍缺的是回环/不可达地址下的官方 Token 入口（刻意不做）与官方式地址可达性提示细化。
- **官方 `settings.remoteConnection.extensions`**：我们保留第三方扩展（只遮挡 `devices` 项），已覆盖。

---

## 源码速查（官方包路径）

官方包根：`<dsh 安装目录>/node_modules/@deepseek-ai/dsh-client-remote-connection/`

| 文件 | 内容 |
|---|---|
| `src/index.ts` | 插件配置（`cookieMaxAgeDays`、`browserLogout`、`logoutRealm`、`pairing.*` 等）、匿名路由与 owner 方法（`pairingRequests`、`decidePairing`、`loginUrl`） |
| `src/pairing-types.ts` | 配对数据类型与状态联合、`PairingDecisionResult`、`PairingStatus` |
| `src/pairing-requests.ts` | 内存请求池、码生成、幂等创建、轮询节流、先到决定、批准后投递与重放、Device Hub `pending` |
| `src/pairing-routes.ts` | `/pairing/request|status|cancel` 协议、1 KiB 限制、状态码与响应体 |
| `src/anonymous-assets.ts`、`src/anonymous/index.ts` | 匿名 `GET /pairing/client.js` 脚本与 `dsh-device-pairing` 前端 |
| `src/login-page.ts`、`src/login-locales.ts` | 官方登录页（配对卡片 + Token 表单 + `?login=qr` 兑换） |
| `src/remote-auth.ts`、`src/remote-sessions.ts` | 官方 Remote cookie v1/v2/v3、设备身份、Cookie 签发与设备注销 |
| `src/client/PairingRequests.tsx`、`pairing-approval.ts`、`pairing-resource.ts` | 设置页配对审批卡片、轮询与结果状态机 |
| `README.md` | 官方行为与限制的完整说明（配对、登录、设备管理、配置） |
| `dsh-device-hub/README.md` | Device Hub 的设备注册、`bindLogin`/`pending`、`browser-profile` 识别、Client Hints |

本插件相关文件：`src/auth.ts`（路由/保护/会话）、`src/session-store.ts`、`src/login-invite.ts`、`src/pairing-store.ts`、`src/login-page.ts`、`src/client/remote-access-panel.tsx`、`src/client/remote-connection-slot.ts`、`src/client/remote-connection-takeover.tsx`、`docs/agent/remote-access.md`、`docs/agent/settings-section.md`。

---

## 状态清单

- [x] 2026-12-30：记录本缺口清单与协议要点（本文档）
- [x] P2：配对申请 + 管理员审批（匿名 `request/status/cancel`、受保护列表/决定、登录页卡片、设置卡片、测试与 E2E；2026-12-30 完成；独立审查两轮后的加固已合入，691/691、最终构建真实浏览器复跑通过）
- [x] Device Hub 设备身份融合（D1 Client Hints/UA + D2 可选接入官方目录与退登联动；2026-12-30 完成并通过独立审查）
- [x] 多语言 UI（中英双语：登录页、设置页 4 子标签、接管页、服务端错误响应；2026-12-30 完成并通过独立审查）
- [ ] 小项：trusted-host 校验、二维码状态细化、回环/不可达地址下的官方 Token 入口（配对入口已不依赖可达地址）
- [x] 明确不做：官方 Token 登录链接；官方 cookie 续期/`browserLogout`/`logoutRealm` 复制
