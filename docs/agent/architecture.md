# 本插件架构总览

## 仓库文件布局

`src/*.ts`、`src/slider/*.ts` 与 `src/client/*.{ts,tsx}`（源码，唯一修改入口）、`lib/`（构建产物，**入库**——`npm run build` 后随改动一并提交；发布时由 `files` 字段带上；删源码必须清理旧产物，否则死产物会跟着发布）、`tsdown.config.ts`（前端 bundle 打包）、`cordis.patch.yml`（bundle patch）、`tests/*.spec.ts`（vitest）、`renovate.json`（依赖更新机器人配置，见 `renovate.md`）、`README.md`（用户文档）、`AGENTS.md`（本索引）+ `docs/agent/`（本目录，按任务展开的细节）。

## 它做了什么（与原版的差异）

原版 `@deepseek-ai/dsh-web-app/startup`（`packages/bundle/web-app/src/startup.ts`）对 `--host` 值域设墙（rc.2：`0.0.0.0` 硬拒绝于 ~69 行；0.2.1 行反转：通配全拒、只收具体 IP 字面量）。本插件用两个子模块替换并补上认证：

1. **`remote-web-startup`**：行为与原版一致，只是**放开 `--host` 值域**——通配 `0.0.0.0`/`::`（上游 0.2.1 起硬拒，由我们原地拓宽 schema 恢复）与任意具体 IPv4/IPv6 字面量（#35，上游 webserver 的 `host` schema 原地拓宽，见 `ipv6-bind.md`），并提供 `--public-url`/`--tls-cert`/`--tls-key` 官方新能力透传（0.2.1+，0.2.0 线明确报错拒绝）。安全责任转移到 auth 插件。
2. **`web-auth`**：强制远程访问者登录——登录/注册页（`/login`）+ 签名会话 cookie（带会话账本，可按设备撤销）+ 全部 `/api` 路由保护（`/api/auth/*` 除外）。免认证的只有**真正的回环请求**（见 `auth-mechanics.md`「信任判定」），与启动参数无关。**dsh 0.1.2 起**上游自带浏览器认证且回环不豁免，本插件额外做「原生 cookie 补签」桥接（见 `native-auth-bridge.md`）——0.1.1 时代的「Host/Origin 回环改写」已随上游删除 `PRIVILEGED_METHODS` 而移除。
3. **`auth-reset` 子命令**：`dsh --profile web auth-reset [--password <pwd>] [--username <name>]`，重设管理员密码和/或修改用户名并**轮换签名密钥**（所有已发会话 cookie 立即失效）——忘记密码、忘记用户名、修复含控制字符用户名的恢复路径。只给 `--username` 时密码保持不变；都不给时交互式输入新密码（历史行为）。
4. **设置面板「远程&认证」标签页**：前端插件通过 `ctx.slots.inject('settings.section', …)` 注册，下设「账号与安全」「远程访问」「更新与服务」「日志」四个子标签：账号与安全提供退出登录（调 `/api/auth/logout`）、修改用户名与修改密码（分别调 `/api/auth/change-username` / `/api/auth/change-password`，服务端校验当前密码后轮换密钥并重签当前会话）、会话有效期档位选择（调 `/api/auth/session-max-age`，下拉即选即存）；远程访问提供访问地址、一次性二维码/登录链接和按设备退登（`remote-access.md`）；页底**「插件信息」卡**（版本 + GitHub 图标/名称形式的仓库入口，读 `/api/auth/about`，值来自服务端自身的 `package.json`，见 `settings-section.md`「插件信息卡」）。详见 `settings-section.md`。
5. **DSH 本体安全升级渠道**：在「更新与服务」中新增独立于插件更新的 **DSH 升级**：全局安装 `@deepseek-ai/dsh` 新版本并重启，带注册表通道、插件兼容/Node 兼容/回滚可用性闸门、部署方式能力判断、独立 detached worker、安装→校验→启动→健康检查→失败尝试回滚状态机、父进程退出前 worker 就绪握手、journal 与超时/失联恢复；升级期间阻止重启/停止与插件升级。详见 `dsh-upgrade.md`。

## 核心代码路径

| 文件 | 职责 |
|---|---|
| `src/startup.ts` | `remote-web-startup` 插件：commander 解析 `--host/--port/--trusted-host/--public-url/--tls-cert/--tls-key`（`--host` 经 `normalizeBindHost` 校验，`--public-url` 本地镜像上游校验器），`provide('webStartup', values)`——**`trustedHosts` = `--trusted-host` 条目 + `lanHosts(host)` 推导**（官方消费路径，patch 表达式直接读）；启动时拓宽 webserver host schema（`ensureIpv6BindSupport`）与 TLS 能力探测（`supportsTlsConfig`）；`auth-reset` 子命令（`runAuthReset`）；`WEB_STARTUP_SERVICE` 常量 |
| `src/ipv6-shim.ts` | `--host` 值域支持（#35 + 0.2.1 双时代，见 `ipv6-bind.md`）：原地拓宽 `WebServer.Config.dict.host`（通配经 schemastery union fallthrough）、`normalizeBindHost`、`lanHosts`（两时代 `connection` 信任围栏的权威列表）、`supportsTlsConfig`（boot 路径实例的 `Config.dict` 是否含 `tls` 成员） |
| `src/auth.ts` | `web-auth` 插件：登录页路由、`/api/auth/*` 端点（status/about/register/login/logout/change-password/change-username/policy/session-max-age/challenge/challenge-policy、一次性邀请兑换 `/api/auth/invite/redeem`、设备配对 `/api/auth/pairing/{request,status,cancel}`）、会话账本接入（`dsh_sid` 的 `s`/撤销/活动 WebSocket 跟踪、旧 `{u,e}` 与本机免登录浏览器自动纳管/延迟会话）、受保护的 `/api/remote/{access,invite,invite/cancel,devices/revoke,pairing,pairing/decide}`、包装 `webServer.register`/`registerUpgrade`/`registerFallback` 做全路由保护（认证 + 原生 cookie 补签，见 `native-auth-bridge.md`）；dsh 0.2.2+ 的 resource 形态在 `serveResource` 分发点守卫（见 `auth-mechanics.md`「路由保护顺序」）、`tapIndex` 注入 randomUUID polyfill + 未登录跳转、`provide('webAuth')` |
| `src/plugin-manifest.ts` | 读本包自身的 `package.json`（`lib/plugin-manifest.js`，由 `lib/auth.js` 导入 → `../package.json`，测试里的 `src/…` 同一文件）得到版本，并把各种 npm 认可的 `repository` 拼法折叠成可点击的 http(s) 仓库链接——`/api/auth/about` 的数据源（见 `settings-section.md`「插件信息卡」）；`readPluginDshRanges()` / `extractManifestDshRanges()` 读取 DSH 兼容范围（`engines.dsh` 优先，否则全部 `@deepseek-ai/dsh*` peer）供升级闸门与 npm 插件预检使用，`readHostVersion()` 读取宿主版本供 `/api/auth/about` 暴露 `hostVersion` |
| `src/dsh-upgrade*.ts`（policy / journal / installation / engine / worker / spawn） | DSH 本体升级的纯策略、journal 持久化、全局安装解析（npm/pnpm）、状态机引擎、独立 worker（子进程、日志、HTTP 健康探针、超时）与 detached 启动。worker 的入口文件是构建产物 `lib/dsh-upgrade-worker.js`，由 `src/dsh-upgrade-spawn.ts` 按 `import.meta.url` 定位 |
| `src/dsh-upgrade.ts` / `src/dsh-upgrade-routes.ts` | `DshUpgradeService`（check/status/apply/ack、能力/锁、事件、worker 就绪握手）与四条 `auth: 'required'` 路由（POST 同源 JSON）、响应后退出调度 |
| `src/credential-store.ts` | 凭据持久化：scrypt 散列、`normalizeUsername`（剥 C0+DEL）/ `registerCredentials` / `validateCredentials` / `updateCredentials`（单次写+轮换）/ `resetPassword` / `changePassword` / `changeUsername` / `getUsername` / `signSession` / `verifySession` / `hasCredentials`；开关类配置 `requireLoopbackLogin` / `sessionMaxAgeDays` / `slideVerification`；`DSH_WEB_AUTH_FILE` 覆盖 |
| `src/session-store.ts` | 可撤销会话账本（`SessionLedger`）：`dsh_sid` 的随机会话 ID 只存 cookie，账本保存 `sha256(id)`、设备标签（UA 解析）、创建/到期时间；权限 0600、原子写、过期/上限裁剪、`secretFingerprint` 轮换清理；`revoke`/`revokeAll`、`validate`、`get`、`list`、`markDelivered`；记录可带 `origin`（`legacy`/`loopback`）与 `deferred`（WebSocket 握手未投递标记）。旧 `{u,e}` 与本机免登录浏览器的纳管、延迟会话与策略撤销在 `src/auth.ts`，不在本模块 |
| `src/login-invite.ts` | 一次性登录邀请（`LoginInviteStore`）：单活动邀请、默认 2 分钟、32 字节随机 token、仅存摘要、`timingSafeEqual`、单次消费、创建即替换、`cancel` |
| `src/pairing-store.ts` | 设备配对请求池（`PairingRequestStore`）：进程内有界（默认 TTL 5 分钟、上限 32、创建间隔 1 秒、轮询间隔 2 秒、每来源 IP 活跃上限 4、denied/cancelled 终态保留 30 秒后释放）、只存 secret 摘要、8 位核对码（`XXXX XXXX` 显示）、幂等重放、首决定生效、批准后单次签发并保留同 cookie 重放、签发前 `stillWanted()` 守卫（取消/过期不可签发）、进行中投递遇取消等待并返回 completed、失败可重试、拒绝/取消/过期不签发；来源 IP 规范化忽略转发头；密钥轮换由 `auth.ts` 的 `syncSessionSecret()` 清空本池 |
| `src/slider/` | 滑块拼图验证（默认关闭、装饰性，见 `human-verification.md`）：`index.ts` 编排（`auth.ts` 只 import 它）、`challenge.ts` 领域（几何/容差/路径/剪影抽签——真缺口五种形状随机/假缺口生成，答案线上只走坐标点）、`render.ts` 表现（程序化背景 + 缺口 + 形状不同的假缺口 + 拼图块 → SVG） |
| `src/challenge-store.ts` | 一次性挑战表（工厂；TTL/上限/取即删），滑块签发与校验共用 |
| `src/session-limits.ts` | 会话有效期档位常量（`SESSION_MAX_AGE_CHOICES` / `DEFAULT_SESSION_MAX_AGE_DAYS` / `isValidSessionMaxAgeDays`）——node 半与 browser 半共享，必须保持零依赖 |
| `src/login-page.ts` | 自包含登录/注册页 HTML（黑白蓝风格 + brand wordmark SVG + 人机验证控件）；读取 `#invite=`（结果确定前保留在地址栏，hash-only 导航自动刷新），非已登录管理员时调用 `/api/auth/invite/redeem`，失败保留密码登录表单；另有设备配对卡片（本地生成 UUID+43 字符 secret、申请/轮询/取消、配对码与倒计时、`completed` 后才跳 `/`），仅在登录模式且管理员已注册时显示 |
| `src/client/dsh-upgrade-card.tsx` / `src/client/dsh-upgrade-store.ts` | 「DSH 升级」卡片与 client store：模块顶层预取、10min TTL/共享 in-flight、确认/apply、恢复轮询与自动刷新、终态横幅与 ack（见 `settings-section.md`） |
| `src/client/remote-access-panel.tsx` | 「远程访问」子标签：访问地址与可达性/HTTP 提示、一次性二维码/链接（`qrcode.react`）、配对申请卡片（进入子标签立即读取并按服务端 `pollIntervalMs` 串行轮询，显示配对码/来源 IP/剩余时间，批准/拒绝，见 `remote-access.md`）、设备列表与两次确认退登、每 5 秒活动轮询 |
| `src/client/remote-connection-slot.ts` / `remote-connection-takeover.tsx` | 官方「远程连接」入口接管：content 槽 priority -1 替换、extensions 槽以 `id: 'devices'` priority -1 遮蔽官方设备管理项；接管页提供临时「解锁」（解除两项接管、由不可见 sentinel 在离开设置后恢复）（见 `settings-section.md`） |
| `src/client/index.tsx` | **前端插件**：向设置面板 `settings.section` 注册「远程&认证」标签页（账号与安全、远程访问、更新与服务、日志四个子标签；退出登录 + 修改用户名 + 修改密码 + 会话有效期 + 人机验证开关 + 远程访问面板 + 插件升级卡片 + DSH 本体升级卡片 + 服务控制/日志卡片 + 页底插件信息卡），打包为 `lib/client.js` |
| `tsdown.config.ts` | 前端插件打包配置（`window.__ModuleLoader__.load` 格式、external 列表） |
| `src/index.ts` | 仅类型导出（`WebStartupValues`、`AuthConfig`、`WebAuthService`） |
| `cordis.patch.yml` | bundle patch：禁用 `web-startup`、insert 三个插件（含包根行 `dsh-web-startup-auth`，客户端扫描必需）、`connection` 注入 `[webServer, webStartup, webAuth]`（`webAuth` 是排序红线——auth 必须先于 connection 注册 API 路由激活；`webStartup` 是表达式访问的服务；`webServer` 是第三方 `connection.rpc.handle` 消费方必需，见 `docs/agent/ipv6-bind.md`「connection 行注入」）+ `trustedHosts: !!js ctx.webStartup.trustedHosts`（两时代通用的官方消费路径，LAN/IPv6 权威由本插件 startup 富化） |

## 对照原版与上游

- 想对照原版行为时看 harness 的 `packages/bundle/web-app/src/startup.ts`（原版 startup 逻辑）。
- 涉及 `--host` 绑定与信任权威时，对照 harness 的：
  - `packages/host/webserver/src/index.ts` — `WebServer.Config` 的 `host` 成员（rc.2：`127.0.0.1` | `0.0.0.0` union；0.2.1 行：任意具体 IP 字面量 + 通配硬拒）是本插件拓宽（`src/ipv6-shim.ts`）的对象，升级 dsh 后先 diff 它的形状；`tls` 成员是否存在是 `supportsTlsConfig` 的能力信号。
  - `packages/bundle/web-app/src/startup.ts` — `trustedHosts` 权威列表的生产者（本插件接管照做）；rc.2 的 LAN 推导在其 `resolveLanTrust`（只枚举 IPv4 且只对 `0.0.0.0` 绑定生效），0.2.1 已删除该函数，权威来源统一为 `webStartup.trustedHosts`。
  - `packages/bundle/web-app/src/public-url.ts` — `--public-url` 校验器（未导出子路径，本插件 `src/startup.ts` 本地镜像；升级先 diff）。
- 涉及认证/信任语义时，对照 harness 的：
  - `packages/host/authentication-token/src/browser-auth.ts` — 原生浏览器认证：cookie 格式、secret 存储（0.3.0 起；0.2.x 在 `packages/client/connection/src/browser-auth.ts`）。**本插件「原生 cookie 补签」是对它的精确镜像，升级 dsh 后先 diff 此文件。**
  - `packages/client/connection/src/api-request-trust.ts` — 浏览器信任围栏（DNS rebinding / 跨站防护，403 部分）。
  - `packages/client/connection/src/rpc-host.ts` — `requestRejection` 双闸门（403 信任围栏 + 401 原生 cookie）。
  - 0.1.1 时代的 `PRIVILEGED_METHODS` 已在 0.1.2 删除，不要重建。
