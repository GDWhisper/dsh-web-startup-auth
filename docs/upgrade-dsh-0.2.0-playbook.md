# dsh 0.2.0 适配性审查（0.2.0-rc.1）

> 对应 0.1.7 手册（`docs/upgrade-dsh-0.1.7-playbook.md`）的三层验证方法论：**静态 diff + 构建探针 + 隔离实例实机**。审查日期 2026-09-28，harness 源码拉至 `dsh-v0.2.0-rc.1`（`origin/master` = `4878cdabd8` = 该 tag），npm dist-tags：`next` = `0.2.0-rc.1`、`latest` = `0.1.7-rc.2`。
>
> 本次是**审查**：结论是「插件存活、源码零改动」；依赖 bump（`^0.1.7-rc.1` → `^0.2.0-rc.1`）是发版动作，已于同日随 v0.1.12 执行完毕（见「迁移动作」末尾的执行记录）。

## 结论速览

**插件存活，源码零改动。** 在 0.2.0-rc.1 上：`typecheck` 0 错误、`vitest` **201/201**、`tsdown` 构建通过；隔离实例（独立 `DSH_HOME=/tmp/dsh020-home` + 端口 3098/3099）上登录墙全链路、原生 cookie 补签、`auth-reset` 会话轮换、client bundle 闸门、`--host ::` 双栈启动与信任围栏、真实浏览器设置面板「认证」页**全部实测通过**，浏览器 54 请求 0 非 2xx。

⚠️ **依赖解析语义变化（与 0.1.7 那次相反）**：`^0.1.7-rc.1` 是 caret+prerelease 范围，**不会**自动解析到 0.2.x——0.2.0 的到来不会被动拉进来，bump 必须手动执行。这与 0.1.7 手册「稳定版一发布就会被解析进来」的紧迫性正好相反：**不 bump 不会坏，但会停留在 0.1.7-rc.2**（caret 当前解析到的 `latest`）。

**版本谱系事实**：`dsh-v0.1.7-rc.1` 是 `dsh-v0.1.7-rc.2` 的祖先，rc.2 又是 `dsh-v0.2.0-rc.1` 的祖先（同一条 master 线上的三次发布）。全部镜像对象文件在 **rc.1 → rc.2 → 0.2.0-rc.1 全程零 diff**，所以现有 caret 用户（解析到 rc.2）与 0.2.0 用户结论一致。

## 观察哨逐项（对照 0.1.7 手册的清单）

| # | 耦合点 | 0.1.7-rc.1 → 0.2.0-rc.1 | 结论 |
|---|---|---|---|
| 1 | `browser-auth.ts`（补签强耦合） | **零 diff** | ✅ cookie 名/格式/`credentialKey` 全部不变 |
| 2 | `api-request-trust.ts`（信任围栏） | **零 diff** | ✅ `parseAuthority`/`isTrustedAuthority`/`assertTrustedAuthority` 三条依据不变 |
| 3 | `rpc-host.ts`（双闸门） | **零 diff** | ✅ `requestRejection` 403+401 语义不变 |
| 4 | `web-app/src/startup.ts` 的 0.0.0.0 拒绝 | **零 diff** | ✅ 拒绝仍在 → `remote-web-startup` 替换仍是刚需 |
| 5 | patch 目标行与 inject 语义 | `web-app/cordis.patch.yml` 仅**增行**（telemetry/shortcuts/ui-settings-session-log，删一个 disabled 的 `ui-schedule`）；`web-startup`(161)、`connection`(216) 行形状逐字不变；`vendor/`（cordis/loader/include/schemastery）**整体零 diff** | ✅ 叠加语义不变（隔离实例 `--dump-config` 实测四注入 + trustedHosts 表达式组合正确） |
| 6 | webserver 三个注册口 | `host/webserver/src/index.ts` **零 diff** | ✅ `register`/`registerUpgrade`/`registerFallback` 与 `Config.host` schema（仍是 `'127.0.0.1' \| '0.0.0.0'`）不变 |
| 7 | `__DSH_TRANSPORT__` 钩子 | `client/connection` 包内仅 package.json/README 变；`client/web/src/boot.ts` 只加了 Electron 窗口拖拽（`window-drag/`） | ✅ 钩子读取与 `isLoopback` 判定逐字不变（浏览器实测 `ownsHost === true`） |
| 8 | 前端插件加载链 | `client/modules` 仅 package.json 变 | ✅ `__ModuleLoader__.load` / `dsh.client` 声明 / boot 图 URL 形状（`plugins/??<id>/client.js&rev=…`）不变 |
| 9 | 设置面板 slot | `slots.ts` 仅 `SettingsLauncherOwnerProps` **增字段**（`settingsOpen`/`settingsShortcut`，launcher 用） | ✅ `settings.section` 注册契约不变 |
| 10 | 导航图标 | `ui-settings-general/SettingsRoot.*` 有改动（新增快捷键行等） | ✅ DOM 注入式盾牌 SVG 实测仍在（属性序区别于上游图标，注入痕迹符合预期） |
| 11 | tsdown client preset | 仅 `INLINE_SAFE` 正则**增一项** | ✅ 我们的 `tsdown.config.ts` 自包含，不受影响 |
| 12 | 上游账号体系 | 0.2.0 无新增登录墙类能力 | ✅ 不是替代品 |
| 13 | 启动审计 | `web-app/src/index.ts` **零 diff** | ✅ fail-loud 因果链（auth 激活失败 → connection pending → 硬启动失败）保留，排查路径不变 |
| 14 | 版本与依赖面 | `dsh-credentials`/`dsh-cmdline` 源码零 diff（仅 package.json）；Node engine `^22.19.0 \|\| >=24.0.0`；React 仍 `^18.2.0`；schemastery 3.18.4 / cordis 4.0.4 满足我们的 peer/dep 范围 | ✅ 无阻塞 |
| 15 | webserver `host` schema 与 IPv6 拓宽 | schema 仍收窄（**上游未放开值域**）；`resolveLanTrust` 仍 IPv4-only；`profile-resolution/resolver.ts` 的变化只是错误信息重写 | ✅ shim 与围栏补齐**仍必需**，`ipv6-bind.md` 清理清单**不触发** |
| 16 | `connection/request` waterfall（0.2.0-rc.1 审查后新增闸门的耦合点） | **本次新增观察哨**：`connection/src/index.ts` 的 Events 声明（~57 行）与派发位置（`admit` 之后、bridge 之前）；0.2.0-rc.1 实测事件名/签名/位置与 0.1.7-rc.1 一致 | ✅ 闸门生效（集成测试走真实事件总线）；**每次升级必 diff 这两处**——事件改名/移位会让 waterfall 闸门静默失效（外层包装挡着未授权请求，冒烟电池看不出差别） |

**插件安装面（新增核查项）**：

- `plugin-compatibility.ts` 门槛**零改动**，且只查 `peerDependencies` 里的 `@deepseek-ai/dsh*`——本插件没声明这类 peer，**永远不会被「incompatible bundle」拒载**（双刃：也没有版本保护；将来若要保护可声明 peer，代价是每个新版本都要跟）。
- `plugin-manager/operations.ts` 新增 **run-record 锁**（`.plugin-manager/run.json`，前一个 `dsh plugin add/remove` 进程死后其 pnpm 树还在写 profile 时拒绝并发操作）：只影响安装操作的并发鲁棒性，与兼容性无关；`dsh plugin add` 流程实测正常。

## 构建探针（`/tmp/dsh-auth-probe-020`，不动本仓库）

仓库副本 5 个 `@deepseek-ai/dsh-*` 依赖 bump 到 `0.2.0-rc.1` 后：

- `npm run typecheck` → 0 错误；
- `npm test` → **201/201 通过**（6 个 spec）；
- `npm run build` → `lib/client.js` 48.81 kB / map 68.71 kB，构建成功。

## 隔离实例实机（`DSH_HOME=/tmp/dsh020-home`，`/tmp/dsh020/bin/dsh` = 0.2.0-rc.1）

`dsh plugin --profile web add <探针目录>` 从官方 web 模板初始化 profile；`--dump-config` 实测：`web-startup` disabled、`connection` inject `[webServer, webRuntime, webAuth, webLanHosts]` + `trustedHosts` 表达式、本插件三行齐全——patch 组合与 0.1.7 完全一致。

### A. 登录墙电池（端口 3099，`--host 0.0.0.0`，LAN `192.168.5.216`）

| 场景 | 结果 |
|---|---|
| 匿名 `GET /`（html 导航） | **302 → /login** |
| `/login`、`/api/auth/status` | 200 |
| 匿名 `/api/rpc` POST | **401** `{"error":"unauthorized"}`（本插件闸门） |
| 注册（首次） | 200，**2 个 Set-Cookie**（`dsh_sid` + 原生 `dsh-auth-<sha256(authority)>` 补签） |
| 密码错误 / 正确 | 401 / 200（登录响应下发双 cookie） |
| 仅 `dsh_sid` 的导航 | **200 + `Set-Cookie dsh-auth-*`**（补签跳板） |
| 双 cookie 重放 | 200，含 `__DSH_BOOT__` |
| 仅原生 cookie、无 `dsh_sid` | **302 → /login**（`dsh_sid` 仍是唯一边界） |
| client bundle 匿名 / 已认证 | **401 / 200**（48,850 B，`__ModuleLoader__.load` banner；`&rev=` 不可省，同 0.1.7） |
| 登出 | 双 cookie `Max-Age=0` |
| `auth-reset --password …` | 旧会话 **302**、旧密码 **401**、新密码 **200**（secret 轮换生效） |

### B. `--host ::` 与信任围栏（端口 3098，同实例双栈）

- **双实例拓宽哨点（`ipv6-bind.md` 观察哨 2）通过**：`--host ::` **正常启动**——`ensureIpv6BindSupport(ctx.baseUrl)` 拓宽的是 profile 根解析出的那份 schema，0.2.0 的 webserver 行解析方式未变。
- 围栏测试按 `ipv6-bind.md` 的姿势打 **POST `/api/rpc` + 有效 `dsh_sid`**（无会话会被本插件 401 拦在围栏之前；`/api/auth/status` 等本插件注册的路由不经 `connection.admit`，探不到围栏）：

| Host 头 | 结果 |
|---|---|
| `[::1]:3098`（回环） | 401（过围栏，撞上游原生 cookie 闸门） |
| `[2001:db8::99]:3098`（陌生 IPv6） | **403 forbidden**（围栏拒绝） |
| `192.168.5.216:3098`（双栈绑定下的 IPv4 LAN） | 401（`lanHosts('::')` 双家族覆盖，回归项） |
| `[240e:…:3c86]:3098`（本机全局 IPv6） | 401（`lanHosts` 枚举出的权威过围栏） |

- **回环隐式信任是设计行为**（易误判为回归，记录备查）：peer + `Host` 双回环的请求无会话即 `trusted:true`（`isTrustedOrigin`），`GET /` 直接 200 而非 302——只有**非回环**地址才走登录墙。

### C. 真实浏览器（chromium headless，LAN 地址）

- 登录表单 → 主界面完整加载；`__DSH_TRANSPORT__ === {"ownsHost":true}`；
- 0.2.0 新增的 **Preview Notice 与 API-key onboarding 弹窗**与登录墙共存正常（都在认证之后出现）；
- 设置面板导航 = **General / Models / Built-in plugins / Agent presets / 认证**；「认证」页六块齐全（账号 + 退出登录、修改用户名、修改密码、登录要求「本机登录校验」、人机验证「登录拼图验证」、会话有效期 14 天）；
- 「认证」导航行图标仍是我们的盾牌 SVG（`class="…navIcon"` 注入式，属性序与上游图标不同）；
- 「模型」页正常渲染（provider 卡片 + Add model provider），**无 `settings are unavailable`** → isLoopback 钩子生效；
- 全程 **54 个请求、0 个非 2xx**。

## 迁移动作（bump 时执行，可直接照抄 0.1.7 手册的清单）

1. `package.json` 5 个 `@deepseek-ai/dsh-*` 依赖 `^0.1.7-rc.1` → `^0.2.0-rc.1`，`npm install`；
2. 仓库层 `npm run typecheck && npm test && npm run build`；
3. `--dump-config` + 登录墙冒烟（本手册 A 表可直接复用，探针目录 `/tmp/dsh-auth-probe-020` 是同一套）；
4. baseline 文档四处同步（README 双语 / AGENTS / `native-auth-bridge`）；
5. 发版走 `docs/release-guide.md`。

**已执行（2026-09-28，随 v0.1.12）**：五步全部完成——5 依赖 bump 到 `^0.2.0-rc.1`（npm 解析到 0.2.0-rc.1，lock 根条目顺带同步 peer 声明）、全链路 213/213、隔离实例冒烟（dump-config 三行、登录墙 302、登录双 cookie、仅 `dsh_sid` 纯文本 401、仅原生 cookie JSON 401、双 cookie 过闸门到 bridge 404、补签 200 跳板）全绿、baseline 文档同步、发版走 release-guide。同批合并 Renovate #33（vitest 5.0.2）/#34（@types/node 24.19.0，均逐分支 `npm ci` + 全链路验证后 merge）。

**未决项（继承自 0.1.7 手册，不阻塞）**：真实 DeepSeek 账号 OAuth 回调端到端仍未实测（隔离实例无 DeepSeek 凭据）；0.2.0 上 `/oauth/callback` 路由仍由 P1 修复（v0.1.11）放行，回归测试覆盖「不被登录墙吃掉」一段。

---

# dsh 0.2.0-rc.2 复审（2026-10-07）

> 同一套方法论（静态 diff + 构建探针 + 隔离实例实机）。harness 源码 fetch 到 `origin/master`（`5badb15009`，含 0.2.1-alpha.1 发布），npm dist-tags：`next` = `0.2.0-rc.2`、`latest` = `0.2.0-rc.2`、`alpha` = `0.2.1-alpha.1`。**本次是「已发布版本复审」**：rc.2 已上线（`latest`+`next` 双指向），caret 范围 `^0.2.0-rc.1` 的用户会被动解析到它，故 bump 不是可选项。

## 结论

**插件存活，源码零改动。** rc.1 → rc.2 的全部 16 项观察哨耦合点**零 diff**；构建探针 213/213、`lib/` 产物逐字节未变；隔离实例登录墙/补签/`auth-reset`/client bundle/双栈围栏全部实测通过。

## 观察哨（rc.1 → rc.2）

| 耦合点 | 结论 |
|---|---|
| `browser-auth.ts` / `api-request-trust.ts` / `rpc-host.ts` | 零 diff——cookie 格式、围栏三函数、双闸门语义全部不变 |
| `host/webserver/src/index.ts`（含 `Config.host` union） | 零 diff——IPv6 shim 与 `lanHosts` 围栏仍必需，`ipv6-bind.md` 清理清单不启动 |
| `web-app/src/startup.ts` 的 0.0.0.0 拒绝 | 零 diff（rc.2 已发布产物）——`remote-web-startup` 替换仍是刚需 |
| patch 目标行与 inject 语义 | `web-startup`(161)/`connection`(216) 行形状逐字不变；dump-config 实测四注入 + `trustedHosts` 表达式正确 |

## 与 master 源码的差异（重要：rc.2 已发布产物 ≠ master）

上游 master 引入了 `--public-url`（公网反代前缀剥离）能力，`web-app/src/startup.ts` +25、`src/index.ts` +27、`cordis.patch.yml` +28/-10（新增 `schedule` / `ui-schedule` 行、`publicUrl` 配置）。**rc.2 已发布产物不含这些**（`npm view` + 隔离实例 `node_modules` 双重确认：`cordis.patch.yml` 无 `publicUrl` 行、`lib/startup.js` 无 `--public-url` 选项）。

该能力一旦随正式版到来，对本插件的影响已预先验证为**无**：

- `web-runtime` 行新增 `publicUrl: !!js ctx.webStartup.publicUrl`，而 web-app Config 是 `z.transform(z.string(), …)`（非 optional）；
- 用本地 schemastery 3.18.4 实测：`publicUrl: undefined` **被静默剔除**（返回对象无该 key，不抛校验错），上游源码 `?? undefined` 的注释亦印证"显式 YAML null = 未设置"；
- 我们的 `remote-web-startup` 不提供该字段，故 web-runtime 行求值与启动均正常。

## 构建探针（`/tmp/dsh-auth-probe-022`）

5 依赖 bump 到 `^0.2.0-rc.2`：typecheck 0 错 / **213/213** / `lib/client.js` 48.81 kB + map 68.71 kB（与 rc.1 产物逐字节一致，bump 是纯依赖动作）。

## 隔离实例实机（`DSH_HOME=/tmp/dsh022-home`，端口 3098/3099）

- `dsh plugin add` → 三行齐全；`--dump-config` → `web-startup` disabled、connection 四注入 + `webLanHosts` trustedHosts 表达式；
- `--host 0.0.0.0` 与 `--host ::` 均正常启动；
- 登录墙：匿名导航 302、匿名 API 401、注册 200 双 cookie、密码错 401、补签跳板 200、双 cookie 过闸门到 bridge **404 `not found`**、登出 Max-Age=0；
- client bundle：`plugins/??<boot 图>&rev=…` authed **200（10.47 MB，含本插件代码）** / 匿名 **401**；
- `auth-reset`：旧会话 LAN 下 401（secret 轮换生效）、新密码 200；
- 双栈围栏：`[::1]` 401 / 陌生 `[2001:db8::99]` **403** / IPv4 LAN 401 / 全局 IPv6 401——与 rc.1 记录逐字一致。

**排查记录（两个易误判为回归的现象）**：① 从回环登录的原生 cookie authority 绑的是 `127.0.0.1:3099`，换 LAN 地址访问必 401——上游行为，非本插件缺陷，用"从同一 authority 登录"的 cookie 重测即通；② client bundle 走 `plugins/??<ids>&rev=` 组合 URL（单包 `client.js` 直取会 404），`&rev=` 不可省。

## 待跟进项：0.2.1 线的 cordis peer 冲突（下次 bump 必须处理）

`@deepseek-ai/dsh-credentials@0.2.1-alpha.1` 要求 peer `@deepseek-ai/cordis@"~4.0.5-alpha.1"`，而我们装的是 cordis `4.0.4`、peer 声明 `^4.0.1` —— `npm install` 直接 **ERESOLVE**（`~4.0.4` 与 `^4.0.1` 都不接受 prerelease 的 4.0.5-alpha.1）。cordis 4.0.4 是 `latest`，4.0.5-alpha.1 已发布。

**影响**：当前 rc.2 无碍（三个核心依赖只要求 cordis `~4.0.4`）；等 0.2.1 正式版发布时若 cordis 仍走 4.0.5 线，bump 需**同步放宽我们的 `@deepseek-ai/cordis` peer 范围**。`@deepseek-ai/dsh` 门槛 `>=0.1.7-rc.1 <0.3.0-0` 本身不受影响（0.2.1 在范围内）。

## 可选改进落地（2026-09-28，审查同日执行）

审查产出的「可选改进」清单中两项已落地（其余项见审查讨论，未动）：

### 1. `@deepseek-ai/dsh` peer 版本门槛（新）

`package.json` 新增：

```json
"peerDependencies": { "@deepseek-ai/dsh": ">=0.1.7-rc.1 <0.3.0-0", … },
"peerDependenciesMeta": { "@deepseek-ai/dsh": { "optional": true } }
```

- **作用**：dsh 的 `plugin-compatibility.ts`（0.2.0-rc.1 零改动）求值 `peerDependencies` 里所有 `@deepseek-ai/dsh*` 范围，超出范围的 bundle **整包跳过并打印原因**（fail-loud，version exemption 可强行放行）。此前无声明 = 永不拒载也没有保护，正是「cookie 格式变了但登录墙静默失效」这类盲区。
- **`-0` 后缀是坑（实测）**：加载器用 `semver.satisfies(..., { includePrerelease: true })`，裸 `<0.3.0` **会放行 `0.3.0-rc.1`**——恰好放过门槛要拦的那条线。`<0.3.0-0` 的 `-0` 排在所有 prerelease 标识符之前（数字标识符优先级最低），整条 0.3 线（含 rc）拒之门外。用 dsh CLI 内置 semver 逐版本验证（`0.1.5-rc.3`✗ / `0.1.7-rc.1`✓ / `0.1.7-rc.2`✓ / `0.2.0-rc.1`✓ / `0.2.0`✓ / `0.3.0-alpha.1`✗ / `0.3.0-rc.1`✗）。`tests/package-manifest.spec.ts` 三条用例钉死拼写，防后人「简化」。
- **`optional: true` 必须有**：npm 7+/pnpm 8+ 会自动安装非 optional 的 peer，会把整个 `@deepseek-ai/dsh` CLI（500+ 包）拖进每个 profile 的 `node_modules`。加载器不读 `peerDependenciesMeta`，门槛不受影响。实测：隔离 profile 安装后 `node_modules` 无 `@deepseek-ai/dsh`。
- **实测（dsh 0.2.0-rc.1 隔离 profile）**：`dsh plugin add` 正常、`--dump-config` 三行齐全、无 `skipping profile bundle` 诊断——0.2.0-rc.1 在范围内。

### 2. 共享 API 会话闸门挂上官方 `connection/request` waterfall（P4 落地，双层形态）

`src/auth.ts` 新增第 4b 节：`ctx.on('connection/request', …)` 监听器对无会话请求回 JSON 401、不调 `next()`（到不了 bridge）；有效会话/真回环放行。测试 `tests/auth.spec.ts`「connection/request waterfall gate」6 例（含「仅原生 cookie 必须死在闸门」——那正是 30 天不可撤销 cookie 不可单独当 API 凭据的断言）+ `tests/waterfall-integration.spec.ts` 3 例（**真实 cordis 事件总线**：跨 context 派发可达、veto 真的阻断链尾 bridge）。

**为什么是「双层」而不是「替换」**（P4 原文的「替代 monkey-patch」在实测约束下不成立，此处记录取舍）：

1. **mint 时序**：waterfall 在 `admit`（信任围栏 403 + 原生 cookie 401）**之后**派发，监听器运行时原生 cookie 已经被索取过了——补签必须发生在 admit 之前，只能留在注册包装层；
2. **覆盖面**：waterfall 只看得见共享 API（connection 的 `/api` bridge）；index、upgrade、第三方 channel 路由它根本看不到，注册层的默认拒绝不可少；
3. **互备（决定性）**：只挂 waterfall 等于把「monkey-patch 静默锈蚀」换成「事件静默锈蚀」（事件被改名 → 监听器永不触发 → 无闸门）。双层之下任一接缝单独失效，另一层仍然设防，最坏只损失补签/302 等 UX。

**行为零变化**：冒烟电池（隔离实例 3097）与改动前逐字一致——匿名 `/api` JSON 401（包装层先答）、仅 `dsh_sid` 纯文本 401（上游 admit）、仅原生 cookie JSON 401、双 cookie 穿过 waterfall 闸门到达 bridge（`not found` 404）。typecheck 0 错、**210/210**（+6 waterfall、+3 manifest）、`lib/` 重建入库。

**独立审查（同日，独立子代理）**：结论「修复后可合并」——waterfall 语义/跨 context 送达/semver 逐格/optional peer/行为零变化/lib 一致性全部核验属实，无安全绕过。审查指出并已修复：① 互备范围表述过宽（「不损失安全」只对共享 API 成立，index/upgrade/第三方 channel 是包装层独守——已收窄 `auth-mechanics.md` 与代码注释）；② `connection/request` 耦合点未进升级观察哨（已加**观察哨 #16** + `native-auth-bridge.md`/AGENTS 升级指针）；③ waterfall 测试缺真实总线验证、fake `on` 语义与 cordis 不符（已加集成测试、fake 改为累积注册+按 identity 移除）；④ README fail-loud 措辞夸大（范围是 minor 线粒度，同线 rc/alpha 会照常加载——已改）；⑤ manifest 测试补 semver 复跑命令；⑥ 顺手修正既有文档矛盾（`lib/` 入库与否，`architecture.md`/`dsh-plugin-basics.md`）。

---

# 0.2.1-alpha.2 前瞻审查（2026-10-12，基线 rc.2 不变）

> 惯例三层验证（静态 diff + 构建探针 + 隔离实例实机）。对照对象：`origin/master` = `dsh-v0.2.1-alpha.2` = `d743267388`（2026-10-09）。npm dist-tags：`next` = `latest` = **0.2.0-rc.2**（我们的基线，未变，rc.2 线零动作）；`alpha` = `0.2.1-alpha.2`。**本次是前瞻预警**——rc.2 基线全绿，但 alpha 线（即 master，0.2.1 正式版的候选形态）含三处破坏性改动，**插件在其上完全无法启动**（实测回环 / `0.0.0.0` / `::` 三连败）。bump 到 0.2.1 线之前必须先完成文末适配清单。

## 改动落点与核实

- 两个提交：`cb9a590c86`「Support concrete Web listener bind addresses」（2026-10-08 18:25）+ `ac080346f0`「Support native HTTPS Web listeners」（19:49）。**均晚于 rc.2 复审窗口**（当时 master = `5badb15009`，2026-10-03）→ 属观察哨之外的新地雷，随 alpha.2 发布。
- 源码与 npm 产物双核实：`dsh-host-webserver@0.2.1-alpha.2` 的 `lib/index.js` 含通配拒绝、`isWildcardHost`/`normalizeBindAddress`、`protocol` getter；`dsh-web-app@0.2.1-alpha.2` 的 `lib/*.js` 中 `webRuntime`/`resolveLanTrust` 计数 **0**，`cordis.patch.yml` 含 `tls: !!js ctx.webStartup.tls`、`publicUrl`、`connection` 行 `inject: [webStartup]`。

## 三处硬破坏（隔离实例实测，`/tmp/dsh-alpha-e2e` CLI + `DSH_HOME=/tmp/dsh-alpha-home`）

| # | 改动 | 实测失败形态 |
|---|---|---|
| 1 | **`webRuntime` 服务被删**（`resolveLanTrust`/`WebRuntimeValues` 一并移除；官方 `connection` 行改为 `inject: [webStartup]` + `ctx.webStartup.trustedHosts`）→ 我们 patch 的表达式 `[...ctx.webRuntime.trustedHosts, ...]` 悬空，connection 行永远 pending | `--host 127.0.0.1` 与 `--host ::`：`startup failed: 1 required plugin did not activate / connection (required) Missing services: webRuntime`——**连回环都起不来** |
| 2 | **host schema 反转**：`z.union([const('127.0.0.1'), const('0.0.0.0')])` → 任意**具体** IP 字面量（含 IPv6）的 `z.transform`，**通配 `0.0.0.0`/`::` 被拒绝**（CLI 与 schema 双层；理由仍是「暴露 RCE 到网络」，改为「绑定单个具体接口地址」）。我们的 union 兜底救得了 `::`（IPv6 成员），救不了 `0.0.0.0`（两成员都拒） | `--host 0.0.0.0`：`webserver (required) ValidationError: $.host expected string \| string but got "0.0.0.0"`，级联 11 行 pending |
| 3 | **LAN 信任推导移除**：上游不再从绑定推导 LAN 字面量（新语义：具体绑定地址由围栏 `isBindAddressAuthority` 免条目即受信；通配绑定已不存在）。我们 `lanHosts` 只补 IPv6 侧，IPv4 侧**依赖 stock 推导**——依赖源已消失 | 修掉 1/2 后仍会 403：通配绑定下 LAN IPv4 客户端到不了登录页 |

**次生变化**（非硬破坏，影响设计取舍）：TLS 新能力（`--tls-cert/--tls-key`、`webserver.protocol`、`browser-auth` scheme-aware——HTTP 路径逐字不变，HTTPS 下 cookie audience 变 `https://host` 的 origin 且带 `; Secure`，补签将来若透传 TLS 需镜像 secure 分支）；`--public-url`（rc.2 复审已预验无害，本次产物再确认）；`tsdown.client.ts` 仅内部重构。`browser-auth.ts`/`api-request-trust.ts`/`rpc-host.ts` 的全部改动均为 scheme/TLS/具体绑定语义，**纯 HTTP 路径逐字兼容**（观察哨 1–3 的 HTTP 结论仍成立）。

**未变（继续成立）**：`connection/request` waterfall 事件零动（观察哨 16 绿）；`slots.ts`/`client/modules`/`boot.ts` 零 diff（「认证」标签页注册契约不变）；`credentialKey`/`parseCmdline` API 保持；`@deepseek-ai/dsh` peer 门槛 `>=0.1.7-rc.1 <0.3.0-0` 覆盖 0.2.1；`dsh plugin add` 与 `--dump-config`（patch 三行套用）正常。

## 构建探针

- 本仓库（rc.2 依赖）：`typecheck` 0 错 / **213/213**——基线健康，无需动作。
- 探针材料留在 `/tmp/dsh-alpha-probe`（产物解包）、`/tmp/dsh-alpha-e2e`（alpha.2 CLI）、`/tmp/dsh-alpha-home`（隔离实例）；启动日志 `/tmp/boot-*.log`。

## 适配清单（bump 到 0.2.1 线前执行）

1. **patch 表达式自给自足**：`trustedHosts` 不再引用 `webRuntime`；LAN 枚举（通配绑定下 IPv4 + IPv6 全家族）全部由 `lanHosts` 承担，并合并 `ctx.webStartup.trustedHosts`（显式 `--trusted-host` 的官方来源）。
2. **shim 从「union 拓宽」改为「校验替换」**：保留 stock 对具体字面量的校验，同时放行 `0.0.0.0`/`::` 通配（`--host` CLI 同步）；`widenHostMember` 的旧形状探测（union）需适配新 `z.transform` 形状，失败分支保持 fail-loud。
3. **决定 `--public-url`/`--tls-cert`/`--tls-key` 的去向**：透传或显式拒绝（当前我们的替换 startup 不认这三个旗标，用户传入会报 unknown option）。
4. **若透传 TLS**：补签镜像 secure 分支（audience = `https://host` origin + `; Secure`）。
5. **cordis peer**：alpha.2 全部包要求 `~4.0.5-alpha.1`；cordis `latest` = 4.0.4、4.0.5 仍 prerelease（临时 dist-tag `dsh-0-2-1-alpha-1`）。`^4.0.1` 对 4.0.5 **稳定版**自动兼容——bump 前看 cordis 是否已出稳定版，否则放宽 peer（继承自 rc.2 复审的待跟进项）。

---

# 0.2.1 适配落地（双时代兼容，2026-10-12；基线仍是 rc.2）

> 设计原则（用户指定）：**尽量使用官方模块、最小侵入**。落法 = 走官方消费路径（LAN 信任由 `webStartup.trustedHosts` 提供、patch 表达式与 alpha.2 stock 逐字一致）、官方 flag 原样透传；只保留通配 bind 必需的 schema 手术与补签镜像。**Phase 1（已落地）= 在当前 rc.2 依赖上让代码双时代兼容**（rc.2 行为字节级不变、alpha.2 可正常启动）；Phase 2（延后）= 0.2.1 进 `next` 时 bump 5 个 `@deepseek-ai/dsh-*` 依赖（含 cordis peer 复核）。**发版打 tag 的触发时机也在此时**（2026-10-12 决定）：适配期成果只推 `main` 不打 tag，等 dsh 的 alpha 线转为 `next`/`latest` 正式通道再发版——详见 `docs/release-guide.md`「发版触发时机」。

## 断点 ↔ 官方路径映射

| 断点 | 适配落法 |
|---|---|
| `connection` 行表达式与注入悬空（`webRuntime` 删除） | patch 行改为 `inject: [webServer, webStartup, webAuth]` + `trustedHosts: !!js ctx.webStartup.trustedHosts`——表达式与 alpha.2 stock 逐字一致；rc.2 上取代 `ctx.webRuntime.trustedHosts` 消费。**一份静态 patch 两时代通用**。行级 inject 并入模块自身 inject（`Inject.resolve(fiber.entry.options.inject, fiber.inject)`）；**`webServer` 是 E2E 抓出的回归**：connection 的 `register` 以调用方上下文跑 `owner.webServer.register(route)`，行里少了它，第三方 `connection.rpc.handle` 消费方（dsh-ntr）激活即抛 `cannot get property "webServer" without inject`（rc.2 与 alpha.2 同样；alpha.2 stock `[webStartup]` 同缺口）。另实测：patch 层之间对同一行 `inject` 是**整体替换**（profile 用户 patch 覆写 bundle 层会丢 `webServer`） |
| LAN 信任来源消失（`resolveLanTrust` 删除；通配绑定围栏需要显式条目） | 推导移进本插件 startup：`trustedHosts = [...--trusted-host, ...lanHosts(host)]`。`lanHosts` 矩阵全量接管：`0.0.0.0`→非 internal IPv4（镜像原 stock 语义）、`::`→双家族、具体字面量→自身、回环→`[]`。删除 `webLanHosts` cordis 服务（LAN_HOSTS_SERVICE） |
| 通配 bind 被 schema 拒 | `widenHostMember` 第二成员域放宽为 `isIPv4(v) \|\| isIPv6(v)`——alpha.2 的通配 plain-Error 被 schemastery union **无条件捕获**（`catch (error) { messages.push(error) }`，rc.2 与 alpha.2 的 vendored 副本双核对），fallthrough 命中我们；rc.2 顺带放行具体 IPv4 字面量。fixture 测试钉死 union 语义（未来副本收窄会立刻红） |
| TLS / `--public-url` 官方新能力 | 官方 flag 透传 + 本地镜像校验（`parsePublicUrl` 25 行自包含，包未导出该子路径）；能力门禁 `supportsTlsConfig` 探测 **boot 路径那份实例**（`.host-schema.cjs` 同款技巧）的 `Config.dict` 是否含 `tls` 成员——rc.2 上明确报「需要 dsh ≥ 0.2.1」，不静默 no-op |
| 补签/TLS (secure) | 镜像 `requestAudience(headers, secure)`（https→`url.origin`，http→`url.host` 字节级不变）与 `; Secure`（`dsh_sid` set/clear、原生 cookie set/clear 全部贯通）；secure 源 = `ctx.get('webServer')?.protocol === 'https:'`（rc.2 无此字段→false；**不新增 inject**，避免启动排序被 webserver 门禁） |

## 落地清单（代码与测试）

- `cordis.patch.yml`、`src/ipv6-shim.ts`、`src/startup.ts`、`src/auth.ts` 四处源改动；测试 `tests/ipv6-shim.spec.ts` / `startup.spec.ts` / `auth.spec.ts` / `waterfall-integration.spec.ts`（https 变体 + fake `webServer.protocol`）。
- **E2E 抓出的 patch 回归（已修）**：`connection` 行的 `inject` 一度只写 `[webStartup, webAuth]`（照 alpha.2 stock 形态），rc.2 canary 实测 dsh-ntr 激活失败——`webServer` 必须保留（见上表），patch 注释已钉死原因；该修复只动 `cordis.patch.yml`（不在 lib/ 产物内，无需重新 build）。
- 单测证据：`npm run typecheck` 0 错；**229/229**（rc.2 依赖上——rc.2 行为不变由此保证）。`program.error` 单测经 `ctx.appExit`（`exitCodes`）观测——修正 `ipv6-bind.md` 旧说「单测不触达非法 host 路径」。
- 文档同步：`AGENTS.md`（红线 1/11、速览、基线 bullet）、`docs/agent/ipv6-bind.md`（机制重写 + 观察哨重写：删「上游放开后清理 widen」期待——0.2.1 是明确收紧，widen 变永久特性；connection 行三注入与 patch 层替换语义）、`auth-mechanics.md`（路由保护顺序 inject 表述 + 补签 TLS 测试要点）、`native-auth-bridge.md`（audience/secure 镜像点）、`architecture.md`、`dsh-plugin-basics.md`、README 双语（`--host` 值域 / 新 flag / TLS 简述）。

## 双时代 E2E 实录（2026-10-12，`npm run build` 后的构建产物）

**rc.2（作者 profile `link:` 本插件，`DSH_WEB_AUTH_FILE=/tmp/dsh-e2e-rc2/web-auth.json` 隔离）**：

- `--host 0.0.0.0` 十二探针全绿：回环 303 补签 / 200 跳板；远程导航 302 `/login`、匿名 RPC 401；注册响应双 cookie；`/api/auth/status` 匿名态与登录态字段正确；登录后 `POST /api/rpc` → **404**（过围栏与原生 cookie 闸门、到达 bridge）；sid-only（有会话缺原生 cookie）→ **401**；陌生 Host → **403**；登出双 cookie 双清（`Max-Age=0`）。
- `--dump-config`：`web-startup` disabled；connection 行 `inject: [webServer, webStartup, webAuth]` + `trustedHosts` 展开为字面列表（`webLanHosts` 无痕消失）；三行 insert 齐全——patch 组合两时代同一份。
- `--host 192.168.5.216`（具体 IPv4 字面量，新值域）：可启动；`Host: 该字面量` + 会话 → **401**（rc.2 围栏无 `isBindAddressAuthority`，靠新 `lanHosts` `[自身]` 条目放行）；陌生 Host → 403。
- `--host ::`：`127.0.0.1` 与 `[::1]` 双通（回环补签）；LAN IPv4 与全局 IPv6 Host + 会话 → 401；陌生 `[2001:db8::99]` → 403。
- 能力门禁：`--tls-cert`/`--public-url` 在 rc.2 → **exit 1** 人话报错。
- **dsh-ntr canary**：干净激活（旧的 `[webStartup, webAuth]` 行在此炸出 `cannot get property "webServer" without inject`，即上述回归的发现现场）。

**alpha.2（`/tmp/dsh-alpha-e2e` 0.2.1-alpha.2 实机，`DSH_HOME=/tmp/dsh-alpha-home`，profile 同 link 构建产物）**：

- 通配 `--host 0.0.0.0`：启动（boot 打印 `listening on 0.0.0.0`）+ 上述探针 A1–A8 全绿（303 补签、200 跳板、302/401、注册双 cookie、authed RPC 404、sid-only 401、陌生 Host 403）。
- 通配 `--host ::`：启动 + `127.0.0.1`/`[::1]` 回环补签（200 跳板、cookie 名 = 该 authority 的哈希）+ LAN IPv4 401 + 全局 IPv6 401 + 陌生 IPv6 403。
- **TLS 自签全链**（`--tls-cert/--tls-key`，openssl 自签 SAN=LAN IP，port 3132）：https 导航（会话有效、缺原生 cookie）→ **200 跳板** + `Set-Cookie: dsh-auth-<base64url(sha256("https://192.168.5.216:3132"))>=…; …; Secure`；带真 cookie 二次导航 → **200 进 SPA**；https 登录 → 200 `{"ok":true}` + 双 cookie（`dsh_sid` 带 `Max-Age=1209600; Secure`，原生 cookie 带 `; Secure`）；登出 → 双 cookie `Max-Age=0` 且均带 `; Secure`；https 下 POST 陌生 Host → 403，LAN + 会话缺原生 cookie → 401。
- `--public-url https://app.example.com/`：启动打印 `https://app.example.com/?token=…`（透传生效）。
- flag 门禁：`--tls-cert` 单缺 / `--tls-key` 单缺 → `error: --tls-cert and --tls-key must be supplied together`，exit 1；畸形 `--public-url` → `error: --public-url must not contain ASCII whitespace or control characters`，exit 1。
- **dsh-ntr canary 双重钉死**：`[webServer, webStartup, webAuth]` 干净启动；把 profile 用户 patch 覆写成 stock 形态 `[webStartup, webAuth]` → `dsh: warning: 1 entry did not activate` + `dsh-ntr (dsh-ntr): Error: cannot get property "webServer" without inject`（connection lib:712）——同时证明 stock 行同缺口与 patch 层替换语义；恢复后干净。

补充观察（分类为非回归）：会话有效但 `Host` 陌生时，**GET/HEAD** 会先被补签分支接走（303/200 跳板 + 为该陌生 Host 签发的原生 cookie），**POST** 才落到围栏 403——rc.2 与 alpha.2 行为逐字节一致（旧代码同路径），且跳板后的后续请求仍被围栏 403，cookie 无从生效。威胁模型上：浏览器只会在**该 Host 自己登录过**的 origin 带 `dsh_sid`，与「反代真实 Host + `--trusted-host`」的合法补签同一路径。

---

# Phase 2 bump（2026-10-17，0.2.1-rc.2）

> 触发时机命中 `docs/release-guide.md`「发版触发时机」：dsh 的 0.2.1 线由 `alpha` 转入 `next` 正式通道，故本次 bump 与发版（v0.1.13）同批执行。**用户判定 `next` 可视同正式版**（10-17 会话决定）。

## dist-tag 快照（2026-10-17）

| dist-tag | `@deepseek-ai/dsh` | 说明 |
|---|---|---|
| `latest` | **0.2.0-rc.2** | 正式版仍未发布 |
| `next` | **0.2.1-rc.2** | 当日 03:17 发 rc.1、08:36 发 rc.2；6 包同步 |
| `alpha` | 0.2.1-alpha.5 | 停在 10-16 |

`^0.2.1-rc.1` 的 caret 范围 `>=0.2.1-rc.1 <0.3.0`，因 `0.2.1-rc.2` 与 comparator 同 `[0,2,1]` 元组而被自动解析——**0.2.1 线内的 rc 补丁不需手动 bump**（与「跨 minor 必须手动」不矛盾）。

## 审查结论：源码零改动

**rc.1 → rc.2 近乎空跑**：7 个关联包（web-app / client-connection / host-webserver / credentials / cmdline / client-ui-settings / client-ui-slots）的 `lib/` **逐字节相同**，只有 `package.json` 的版本号与 peer 稳定化（`~4.0.5-alpha.1` → `~4.0.5`、`~3.18.5-alpha.1` → `~3.18.5`），外加 web-app `cordis.patch.yml` 多一个无关 client 行 `ui-deepseek-model-label-1017`。**patch 目标行（`connection`/`web-runtime`/`webserver`）与全部镜像对象零 diff。**

**镜像对象核查（对照 alpha.2 → rc.1 → rc.2 三代）**：

| 镜像点 | 结论 |
|---|---|
| `COOKIE_PAYLOAD_VERSION = 1` | 未变——浏览器 cookie 仍 v1，我们补签的就是 v1（v2 只用于新 `/connect` 换发的 API operator cookie，带 `id` 字段） |
| `requestAudience` / `sessionCookie` / `cookieName` | 逐字未变（含 `; Secure` 分支） |
| `STORED_SECRET_VERSION = 1` / `SECRET_BYTES = 32` / `AUTH_RECORD_KEY` | 逐字未变 |
| `connection/request` waterfall | 未变——注册包装 + waterfall 双层闸门继续成立 |
| web-app `connection` 行 | rc.1 与 alpha.2 逐字一致（`inject: [webStartup]` + `trustedHosts` 表达式），我们的 `[webServer, webStartup, webAuth]` 是超集 |
| `parsePublicUrl` | 25 行逐字一致（含全部错误文案） |
| webserver `Config.host` schema | 未变；rc.1 只**新增** `bindUrlHost`/`getOrigin()` 导出（`port` getter 变 `number \| undefined`） |
| `authenticatedUrl` | 逐字未变——浏览器开 URL 仍走 `/?token=`（索引路由），被我们的墙接管 |
| `dsh-credentials` | **纯注释 diff**（1 hunk，0 行非注释变更） |
| `dsh-cmdline` | 只版本号 + peer 稳定化，`lib/` 未变 |
| `ui-slots` | 纯增量（`inline?: true`、`KeyedStandardSource` 增可选参） |
| `ui-settings` | `SettingsDescribeMirror` 去掉 `unavailable` 状态与 `persistence` 构造参——**我们不消费**（client 插件只注册 `settings.section`） |

**cordis peer 待跟进项消解**：cordis 4.0.5 **稳定版** 10-16 发布（`latest` = 4.0.5），`^4.0.1` 直接兼容，peer 未放宽。peer 门禁 `>=0.1.7-rc.1 <0.3.0-0` 对 rc.1/rc.2 实证干净安装（`npm install --dry-run` 无 ERESOLVE、无 peer 警告）。`schemastery` 解析到 3.18.5，满足 `^3.18.1`。

**0.2.1 新增 `/connect` exact 路由（非回归，设计取舍留档）**：rc.1 起 connection 自己注册 `GET /connect?token=…`，用 launch token 换 **v2** cookie 并 302 到 `./api/remote.mux`，供 API 客户端引导。它不在我们 `isPublicRoute` 里，会被墙挡住——但 alpha.2 的等价流程（`/?token=` 走索引路由）**也一直被墙挡住**，行为对等。是否放开是主动选择（放开属"放松"而非"修复"），本次未动。

## 构建探针

- 依赖 bump 后：`npm run typecheck` 0 错；**230/230**（rc.2 基线时为 229——拆了一个能力门禁用例成两个分支）；`npm run build` 通过，`lib/client.js` 48.81 kB 与 rc.2 基线逐字节未变。
- **两处测试改写（非缺陷）**：`tests/ipv6-shim.spec.ts`「reports false for the installed 0.2.0-line webserver」与 `tests/startup.spec.ts`「rejects TLS / --public-url on a harness without those capabilities」原本以「导入的 rc.2 webserver 无 `tls` 成员」为隐含前提；bump 后 `supportsTlsConfig()` **正确**返回 true、flag 正常透传，两个用例随之红。修法 = 把「无能力」形状显式化成 fixture（`dict: { host: {} }`），新增 `tlsIncapableBootRoot()` helper，**不把断言反过来**。凡以「当前安装的上游版本」为前提的断言都该这样显式化。

## 隔离实例实机（`/tmp/dsh-021-e2e` = 0.2.1-rc.2，`DSH_HOME=/tmp/dsh-021-home`）

完整探针矩阵（三形态 + flag 门禁 + canary + 踩坑记录）记在 `docs/agent/ipv6-bind.md`「0.2.1-rc.2 实机验收」。要点：

- `--dump-config`：`web-startup` disabled；connection 行 `inject: [webServer, webStartup, webAuth]` + `trustedHosts: !!js ctx.webStartup.trustedHosts`；webserver 行新增 `tls: !!js ctx.webStartup.tls`。
- `--host 0.0.0.0`（3199）十二探针全绿；`--host 192.168.5.216` + TLS 自签（3212）https 全链绿（原生 cookie 名 = `sha256("https://192.168.5.216:3212")`、双 cookie `; Secure`、真 SPA 200 41031 B）；`--host ::`（3198）双栈围栏矩阵全绿。
- flag 门禁三条文案与上游逐字一致。
- **dsh-ntr canary 三代钉死**：`[webServer, webStartup, webAuth]` 干净激活（零 warning）；覆写成 stock 形状 `[webStartup, webAuth]` → `cannot get property "webServer" without inject`，栈帧 **connection lib:871**（alpha.2 为 :712——上游行号变动、机制不变，canary 的价值正在于不依赖行号）。
- **探针踩坑（非产品缺陷）**：curl cookie jar 的 `#HttpOnly_` 行被 `grep -v '^#'` 滤掉致探针静默丢会话；`sed 's/.*=\([^;]*\).*/\1/'` 取 `Set-Cookie` 值时贪婪匹配咬到 `SameSite=`/`Max-Age=`，取回 `Strict`/`2592000`，上游随即返回 **400**（webserver 顶层 listener 把 handler 异常转 400）——一度被误判为兼容性回归，锚定 cookie 名后全绿。

---

## 基线复核（2026-11-03，0.2.1-rc.5）

`next` = `latest` = **0.2.1-rc.5**（`alpha` = 0.2.2-alpha.2）。**插件存活、源码零改动。**

- **静态 diff**（harness `dsh-v0.2.1-rc.2` → `dsh-v0.2.1-rc.5`）：9 个镜像/耦合对象逐字未变——`browser-auth.ts`、`api-request-trust.ts`、`rpc-host.ts`、`connection/src/index.ts`（`connection/request` waterfall）、`webserver/src/index.ts`（host schema）、`web-app/src/startup.ts`、`public-url.ts`、`ui-settings slots.ts`、`modules/src/index.ts`；前端钩子 `__DSH_BOOT__`/`__ModuleLoader__`/`__DSH_TRANSPORT__`/`isLoopback`/`ownsHost` 出现次数与 rc.2 一致。web-app `cordis.patch.yml` 仅多 5 行（新增 `ui-entry-customization` client 行，与本插件无关）；其余改动集中在 `llm-deepseek`（模型目录/官方列表）、`mcp-client` 与快照文件。
- **构建探针**（`/tmp/dsh-auth-probe-0215`，5 依赖装 rc.5 跑）：typecheck 0 错 / **230/230** / `lib/client.js` 48.81 kB，sha256 与仓库产物一致。
- **隔离实例实机**（rc.5 CLI + 独立 `DSH_HOME`）：`--dump-config` 三行齐全 + 四注入 + `trustedHosts` 表达式；`--host 0.0.0.0` LAN 电池全绿（匿名导航 302 `/login`、匿名 API 401、登录/注册双 cookie、authed 页面 200、authed API 到 bridge 404、仅原生 cookie 401、仅 `dsh_sid` 303 补签、登出清理、匿名 bundle 401、authed 合并 bundle 含本插件 `client.js`）；`--host ::` 双栈启动正常（v4/v6 回环 200、LAN 302 `/login`）。
- **依赖动作**：声明保持 `^0.2.1-rc.1`（caret 覆盖 rc.5），`npm update` 把 lock 解析到 rc.5；无需 bump 声明，也无需发版。
- **实测口径（易误判）**：**回环请求默认被信任**，从 `127.0.0.1` 探测只会看到 303 补签/200，不代表登录墙放行；匿名用例必须用 LAN 地址，且带 `accept: text/html` 才走 302（否则按非导航处理，返回 JSON 401）。

---

## Phase 3 bump（2026-11-04，0.2.2-rc.1）

`next` = **0.2.2-rc.1**（`latest` 仍 = 0.2.1-rc.5，`alpha` = 0.2.2-alpha.3）。**发现一处破坏性运行时改动并已适配。**

### 静态 diff（`dsh-v0.2.1-rc.5` → `dsh-v0.2.2-rc.1`）

- **观察哨 1–6 全绿**：webserver `Config.host`（0.2.1-line transform、通配拒绝、`bindUrlHost`/`getOrigin`）、web-app `startup.ts`/`public-url.ts`、`connection` 行（`inject: [webStartup]` + `trustedHosts: !!js ctx.webStartup.trustedHosts`）、`browser-auth.ts`/`api-request-trust.ts`/`rpc-host.ts`/`connection/src/index.ts`、cordis `Inject.resolve`（`registry.ts`）全部零 diff；`ui-settings` 仅新增 `settings.section.icon`，`ui-slots`/`credentials`/`cmdline` 只有版本号变化。
- **新增哨 7 触发**：webserver 增加 `WebResource`/`WebResourceRoute`（Fetch Request → Response），`register`/`registerFallback` 接受 `{ resource }`；`frontend-static` 的 SPA fallback 改为 `{ resource }`，`modules` 的 `/plugins/*` 也从 handler 改为 resource。附带 `webserver/index-inject` 多一个 `peer` 参数、`renderIndex`/`collectIndexInjections` 需要 `peer`（本插件未消费这两个 API）。
- **实测口径**：用旧产物（0.2.1-rc.5 构建）直接跑 0.2.2-rc.1 隔离实例——匿名 LAN 首页仍 302 `/login`（守卫抢在崩溃前返回），但**匿名 `/favicon.svg` 400**、**登录后 `GET /` 两次均 400**：`wrapFallback` 把 `{resource}` 对象当函数，webserver 按 handler 调用后 `handler(req,res)` 抛 TypeError，被顶层兜底转 400。匿名 `/plugins/*` 也变成可读（resource 绕过注册包装），旧行为是 401。

### 适配（`src/auth.ts`）

- handler 形态路径（0.2.1 及更早）**原样保留**，同一份产物双时代可用。
- resource 形态的会话边界移到 `serveResource`（HTTP 分发点，入参仍持有 node req）：named resource 路由走同一 `protect`（302/401 + 补签），fallback 只守 `/` 与 `/index.html`，dist 资源保持公开——与 handler 时代语义逐条一致。**不能**在 resource 函数层做回环判定（Fetch Request 无 socket，只能信 Host=可伪造）；也**不能**把 resource 转成 handler（`readResource` 的进程内读取会 404，liveshare 依赖它）。
- `registerFallback` 对 resource 对象不再包装；事后追溯只包装 handler 形态的 fallback/route。
- `assertResourceDispatch`：resource 出现而 `serveResource` 不可拦截时直接抛 `web-auth: ... not interceptable`，拒绝激活（fail-closed），不静默降级。
- 新增 5 个夹具用例（`tests/auth.spec.ts` 的 "resource-form routes and fallback (dsh 0.2.2+)"）：fallback index 守卫/资源公开、回环补签后放行、named resource 路由 401→authed 200、注册后 resource 保持形态、无分发点时 fail-closed。

### 依赖与构建

- 5 个 `@deepseek-ai/dsh-*` 依赖 `^0.2.1-rc.1` → `^0.2.2-rc.1`（手动 bump；caret+prerelease 不跨 0.2.2）。
- **lock 必须重生成**：旧 lock 的 cordis 4.0.x 与 `dsh-client-ui-settings@0.2.2-rc.1` 的 peer `~4.1.0` ERESOLVE；全新安装解析到 cordis 4.1.0（仍在我们的 peer `^4.0.1` 内）。实测 `rm package-lock.json` + 清 `node_modules` 后 `npm install` 干净通过。
- 构建探针：typecheck 0 错 / **235/235** / `lib/client.js` sha256 与既有产物一致（48.76 kB，前端插件未动）。

### 隔离实例实机（`/tmp/dsh-022-e2e` = 0.2.2-rc.1，`DSH_HOME=/tmp/dsh-022-home`）

- `--dump-config`：`web-startup` disabled、connection 四注入 `[webServer, webStartup, webAuth]` + `trustedHosts` 表达式、本插件三行齐全。
- `--host 0.0.0.0`（3299）：匿名 LAN index → 302 `/login`；匿名 `/favicon.svg` → **200**；匿名 POST `/api/rpc` → 401；匿名 `/plugins/whatever` → **401**；注册 → 双 cookie；authed `GET /` → **200 43621 B**（含 `__DSH_BOOT__` 与本插件 `client.js`）；authed bundle → 200 / 匿名同 URL → 401；回环 `GET /` → 200 补签跳板（150 B），第二次 → 200 SPA；登出 → 200 且随后 index 302。
- `--host ::`（3298）：v4/v6 回环 200、LAN index 302 `/login`、LAN RPC 401、LAN favicon 200。
- **0.2.1-rc.5 回归**（`/tmp/dsh-021-e2e`，同一份 0.2.2 构建产物 link 进 0.2.1 实例）：匿名 index 302、favicon 200、RPC 401、注册成功、authed index 200 41490 B、回环补签 200 后 200 SPA、匿名 `/plugins/*` 401——handler 路径零回归。

---

## 基线复核（2026-11-29，0.2.2-rc.5）

`next`/`latest` 均指向 **0.2.2-rc.5**（`alpha` = 0.2.3-alpha.3）。rc.1 → rc.5 **三层验证全绿、源码零改动**。

### 静态 diff（`dsh-v0.2.2-rc.1` → `dsh-v0.2.2-rc.5`）

- 9 个镜像/耦合对象**逐字未变**：`browser-auth.ts`/`api-request-trust.ts`/`rpc-host.ts`/`connection/src/index.ts`/`webserver/src/index.ts`/`index-inject.ts`/`web-app/src/startup.ts`/`public-url.ts`/`modules/src/index.ts`；`connection`/`web-startup` 行形状不变。
- web-app `cordis.patch.yml` 的改动全部是无关 client 行（account-notifications / mcp-manager / office-kit / workspace-dependencies / skill-office / ui-agent-team）。
- `ui-settings` 仅 `openSettings(sectionId?: string)` 加可选参数（向后兼容）；`tsdown.client.ts` 预设加 `minify: { compress: false, mangle: false }` 与 `postBanner`（只影响官方预设构建，本插件自带 tsdown.config 不受影响）；`modules/src/client/entries.ts` 行创建失败改为记录日志、不再中止启动。

### 构建探针（临时 `npm install --no-save` 切 rc.5）

typecheck 0 错 / **236/236** / `npm run build` 后 `lib/` 与入库产物逐字节一致（`lib/client.js` sha256 `4d0fa772…`）。

### 隔离实例实机（`/tmp/dsh-025-e2e` = 0.2.2-rc.5，`DSH_HOME=/tmp/dsh-025-home`）

- `--dump-config`：`web-startup` disabled、connection 四注入 `[webServer, webStartup, webAuth]` + `trustedHosts` 表达式、本插件三行齐全。
- `--host 0.0.0.0`（3399）：匿名 LAN index → 302 `/login`；匿名 `/favicon.svg` → 200；匿名 POST `/api/rpc` → 401；匿名 `/plugins/whatever` → 401；注册 → 双 cookie；authed `GET /` → **200 44703 B**（含 `__DSH_BOOT__`，bundle 批含本插件 `client.js`）；modules bundle authed → 200 / 匿名 → 401；仅 `dsh_sid` 请求 bundle → 401（上游原生 cookie 闸门，双层设计预期）；回环补签 150 B 跳板 → 44703 B SPA；登出双清、随后 index 302。
- `--host ::`（3398）：v4/v6 回环 200、LAN index 302 `/login`、LAN RPC 401、LAN favicon 200。
- **真实浏览器**（agent-browser/chromium，LAN 地址）：登录 → SPA → Settings → 「认证」页六块齐全（账号/退出登录、修改用户名、修改密码、本机登录校验、登录拼图验证、会话有效期 14 天），截图 `/tmp/dsh-025-auth-settings.png`。

### 依赖与结论

- lock 仍解析 rc.1；依赖声明 `^0.2.2-rc.1`（caret 覆盖 rc.5），**无需 bump**；如需 dev 环境对齐 `next` 可 `npm update`。
- **前瞻（alpha 线，2026-11-29 观察，不阻塞）**：`0.2.3-alpha.3` 删除 `connection/src/browser-auth.ts`，原生 Token 认证搬到 `packages/host/authentication-token/src/browser-auth.ts`（cookie 协议常量原样保留：`dsh-auth-` 前缀、payload v1/v2、secret v1、`CONNECT_PATH='/connect'`），`connection` 新增 `ConnectionAuthentication` 注册表；webserver 新增**路由级 `auth` 策略（默认 `required`）**、`webserver/authorize` bail 事件、`webserver/request`/`webserver/upgrade` waterfall，handler/resource 开始接收 `peer`。0.2.3 进 `next` 前需重新适配：公开路由（`/login`、`/api/auth/*`）与 fallback 要显式声明匿名，注册包装/`serveResource` 守卫与 webserver 内建 auth 的语义要重新对齐，补签镜像对照新位置复核。

---

## 复核（2026-12-09，0.2.2-rc.5 复核 + 0.2.3-alpha.4 前瞻实机）

`next`/`latest` 仍 = **0.2.2-rc.5**（2026-11-18 发布，四周未动），`alpha` = **0.2.3-alpha.4**（12-05）。**发布触发时机未命中**（alpha 线尚未转 `next`/`latest`），故当日动作只有三项：合并 Renovate 三连、复核 rc.5、给 alpha 线做破坏性实机取证。**不打 tag、不发版。**

### 合并的 PR（Renovate，2026-12-09）

`#56`（`@types/node` 26.6.11）、`#55`（vitest 5.1.2）、`#57`（tsdown 0.23.9）。三个都是**纯 lockfile** 变更（`package.json` 范围不变），逐个分支 `npm ci` 验证、合入后再在 main 上复验：typecheck 0 错 / **236/236** / `npm run build` 只改 `lib/client.js.map`（tsdown 0.23.9 的 mappings 变化，`lib/client.js` sha256 `4d0fa772…` 逐字节不变），按 `e0412d2` 先例重建入库。

### rc.5 复核（`/tmp/dsh-next-probe` = 0.2.2-rc.5 CLI，端口 3410/3412）

- 静态：9 个镜像/耦合对象对 rc.1 仍逐字未变（与 11-29 结论一致，当天重跑 `git show` 比对）。
- 构建探针（`npm update` 切 rc.5 后）：`0.2.2-rc.5` / typecheck 0 错 / **236/236** / build 后 `lib/` 仅 `client.js.map` 差（tsdown 影响，与 dsh 无关）。
- 实机全绿：匿名 LAN index 302 `/login`、匿名 favicon 200（3634 B）、匿名 POST `/api/rpc` 401、匿名 `/plugins/*` 401；注册 → 双 cookie（`dsh-auth-*` + `dsh_sid`）；authed SPA **200 44703 B**（含 `__DSH_BOOT__` 与本插件 `client.js`）；bundle authed 200 / 匿名 401；回环补签 **200 150 B 跳板 → 200 44703 B SPA**；登出 200 后 index 302；错误口令 401、正确登录 200。`--host ::`（3412）：v4/v6 回环均 303 补签、LAN index 302、favicon 200、RPC 401。
- 结论：**rc.5 上插件零适配需求**，v0.1.15 产物即可用。

### 0.2.3-alpha.4 前瞻实机（`/tmp/dsh-alpha-probe` = 0.2.3-alpha.4 CLI，`DSH_HOME=/tmp/dsh-a4-home`，端口 3411）

**插件激活但整体不可用**：登录页打不开，任何客户端都无法完成认证。两个独立根因，都能在源码里对上：

1. **路由级 `auth` 默认 `required`**（`webserver` `handle()` 先 `authorize(req, responder.auth)` 再派发；`responder.auth` 为 `undefined` 时默认策略是 `required`）。我们所有路由（`/login`、`/api/auth/*`）注册时**不写 `auth` 字段**，于是上游在进入我们 handler 之前就以 `401 unauthorized` 拒绝——响应体是上游的 `12 B "unauthorized"`、`Cache-Control: no-store`，不是我们的 JSON。
2. **`serveResource` 签名扩为 6 参**（`req, res, target, resource, signal, peer`）。我们的分发点守卫是 4 参包装，调用时丢掉 `signal`/`peer`：`signal` 为 `undefined` 后 `writeResponse` 里 `signal.aborted` 抛 TypeError → 顶层兜底 `res.destroy()`（`res.headersSent` 已 true），于是**状态 200、body 0 字节、curl 退出码 18**。`peer` 缺失还让上游 `frontend-static` 的 `renderIndex(html, pagePeer)` 拿不到 `PeerScope`。

实机矩阵（LAN `192.168.5.216:3411`）：

| 请求 | 结果 | 来源 |
|---|---|---|
| 匿名 `/` + `accept: text/html` | 302 `/login` | 我们的 `protect`（守卫在分发点仍生效） |
| 匿名 `/`（无 accept） | 401 `{"error":"unauthorized"}` 24 B | 我们的 `protect` |
| 匿名 `/login`、`/api/auth/status`、`/api/auth/register`、`/index.html` | **401 `unauthorized` 12 B** | **上游 authorize 拦在 handler 之前（根因 1）** |
| 匿名 `/favicon.svg` | **200 但 0 字节、curl rc=18** | 根因 2（`signal === undefined`） |
| 回环 `/` hop1 | 200 + 150 B 补签跳板 + `Set-Cookie` | 我们的补签（正常） |
| 回环 `/` hop2（带 minted cookie） | **200 但 0 字节** | 根因 2 |
| 上游 stock alpha.4（`/tmp/dsh-a4-stock2`，端口 3414） | `?token=` → 303 → **200 48163 B SPA** | 上游自身正常 ⇒ 失败由适配缺口造成，非上游 bug |

另有一处结构性变化要注意：`0.2.3-alpha.4` 里 `dsh-client-remote-connection` 把 **`/` 本身注册成 `{ kind: 'exact', path: '/', auth: 'anonymous', resource }`**（配对/二维码登录的落地页，`readRoot`），不再是 0.2.2 行的「fallback 独占 `/`」。我们的回环补签与 `/` 守卫挂在 `serveResource` 分发点，因此仍能拦到；但**适配时必须显式给它 `auth: 'anonymous'` 并让它自己处理未认证者**，否则上游先 401。

### alpha 线适配落地（2026-12-09，分支 `feat/dsh-0.2.3-adapt`，未合入 main）

提前适配已在该分支完成并双版本实机验证，等 0.2.3 进 `next`/`latest` 时只需 bump 依赖 + 合入 + 打 tag。实际改动与验证记录见本节末尾「落地结果」；下列清单保留为审计对照。

#### 原清单（审计对照）

1. 注册的所有路由按语义补 `auth`：公开路由（`/login`、`/oauth/callback`、`/api/auth/*`）写 `'anonymous'`；受保护路由保持默认 `'required'`（我们的 `protect` 仍在其前，双层语义不变）。
2. `serveResource` 守卫扩成 6 参透传，或改用上游新的 `webserver/request` waterfall 做守卫（后者是官方扩展点，但要重新确认「resource 层无 socket」这一红线 12 的前提是否仍成立）。
3. `webserver/authorize` 若我们要参与决策，注意它是 **bail** 事件、connection 已是权威实现（`isTrustedRequest` → `authentication.authenticate`），重复接管会与原生 cookie 闸门打架。
4. 补签镜像（`browser-auth.ts`）在新位置 `packages/host/authentication-token/src/browser-auth.ts` 复核：cookie 协议常量与 secret 存储 key 未变（`connection/request` waterfall 仍在 connection 侧，本插件双层闸门第 2 层继续有效）。
5. `/` 的所有权转移（见上）要纳入 `matchesNamedRoute` 的判断：它现在是 named route 而非 fallback，守卫分支会走「named resource 路由」路径。

#### 落地结果（2026-12-09）

清单前四条已落地，第五条经实测**不需要改**（原因见下）：

1. ✅ 公开路由补 `auth: 'anonymous'`：新增注册期辅助函数 `publicAuth`，`/login` 与全部 `/api/auth/*` 经它注册。0.2.2 上该字段是惰性属性，行为零变化。
2. ✅ 参数透传：`serveResource` 守卫、`protect`、`wrapFallback`、`wrapUpgradeHandler` 全部改为原样转发尾随参数（`...rest`），不再固定元数。**实测这是三个独立故障的共同根因**：丢 `signal` → `writeResponse` 读 `signal.aborted` 抛错 → 200 空 body；丢 resource/handler 的 `peer` → `frontend-static` 的 `renderIndex` 拿不到 `PeerScope`；丢 upgrade 的 `peer` → `api-gateway` 的 `bindPeer(websocket, undefined)` 抛错 → `close(1001)` → 前端「重连中」死循环。**最后一条是真机才发现、单测与 HTTP 探针都看不到的**：HTTP 接口全部 200，只有 SPA 的连接状态卡住。
3. ⏸ 未接管 `webserver/authorize`（保持 connection 为唯一权威，避免与原生 cookie 闸门打架）。
4. ⏸ 补签镜像仍指向 0.2.2 行的 `browser-auth.ts` 位置；0.2.3 的新位置待 bump 时复核（cookie 协议常量与 `connection/request` waterfall 均未变，第 2 层闸门继续有效）。
5. ❎ **不需要改**：`/` 在 0.2.3 变成 `remote-connection` 的 named route（`auth: 'anonymous'`），但上游是**先按该策略准入、再到达我们的分发点**，所以 `matchesNamedRoute('/')` 为真、`isPublicRoute('/')` 为假、请求照常落入 `protect`——登录墙语义在两条线上完全一致，未认证访客看到的仍是**我们的**登录页而非上游的配对页。

**验证（同一份产物，两个 CLI 版本）**：

- 0.2.2-rc.5：匿名 index 302 `/login`、favicon 200 3634 B、RPC 401、`/plugins/*` 401、注册/登录 200、authed SPA **200 44703 B**、回环补签 150 B→44703 B、登出后 302——与适配前基线逐字节一致。
- 0.2.3-alpha.4：登录页 **200 30013 B**（适配前 401）、`/api/auth/status` 200、匿名 index 302、favicon 200 3634 B、注册/登录/改密可用、authed SPA **200 51682 B**、回环补签 150 B→51682 B、`/api/rpc` 与 `/plugins/*` 401、**真实浏览器**登录后 WebSocket 连接正常（不再「重连中」）。
- 测试：**239/239**（新增 3 例：尾随参数透传的匿名分支与受保护分支各一、公开路由声明 anonymous 一）。三个用例均做变异验证——去掉真正的转发点后前两个失败，把 `publicAuth` 改成空操作后第三个失败。
- **落地后独立复核修正的两处自身缺陷**：① `publicAuth` 返回类型原本只是 `T`，把 `auth` 写成任意字符串都能编译，一个笔误就会静默退回 `required`、再次锁死登录页——已改为显式 `T & { auth: 'anonymous' }` 注解，笔误现在是编译错误（实测）；② 透传用例最初只覆盖匿名分支（dist 资源），受保护分支 `protect(forward)` 未被钉住，已补一例。同一轮还清掉了 `serveResource` 守卫里一处冗余展开（`forward` 已闭包捕获 `dispatch`）。

## 0.3.0-rc.1 审查与 bump（2026-12-12）

`next` = **0.3.0-rc.1**（2026-12-12 发布；`latest` 仍 = 0.2.2-rc.5，npm 上**没有 0.3.0 稳定版**，`alpha` = 0.3.0-alpha.1），harness tag `dsh-v0.3.0-rc.1`。按 `docs/release-guide.md` 的「发版触发时机」，0.3.0 线进入 `next` 正式通道，bump 与适配触发。

### 结论

**插件在 0.3.0-rc.1 上可用，需要两处适配**：① **peer 版本门槛必须放宽**——`>=0.1.7-rc.1 <0.3.0-0` 把 0.3.0-rc.1 排除在外，dsh 会跳过整个 bundle（随后 stock web-startup 拒绝 `--host 0.0.0.0`，服务起不来）；② `registerFallback` 的公开类型新增 `{ handler, auth }` 形态（上游内部把裸函数归一为 `{ handler }`），本插件的 fallback 包装需接受对象形态。其余（`publicAuth`、尾随参数透传、`serveResource` 守卫、补签格式）**零改动**。

### 静态观察哨（0.2.2-rc.5 → 0.3.0-rc.1）

| 耦合点 | 变化 | 结论 |
|---|---|---|
| `web-app/src/startup.ts`、`public-url.ts` | **零 diff** | ✅ 0.0.0.0 拒绝仍在 → `remote-web-startup` 替换仍是刚需；`parsePublicUrl` 镜像不变 |
| `host/webserver` 的 `Config.host` | **逐字未变**（`parseIpLiteral`/`isWildcardAddress`/通配拒绝/`bindUrlHost`/`getOrigin`） | ✅ `ipv6-shim` widen 与 `lanHosts` 富化无需调整 |
| `cordis.patch.yml` 的 `connection` / `web-startup` 行 | 形状不变（`inject: [webStartup]` + `!!js ctx.webStartup.trustedHosts`） | ✅ 我们的 patch 行与四注入语义不变；上游新增无关行（typert-loader、script-realm、authentication-token 等） |
| `host/authentication-token/src/browser-auth.ts`（新位置） | 从 `connection/src/browser-auth.ts` 搬入；v1 payload 新增 `deviceKind`/`nonce`/可选 `loginAt` | ✅ cookie 名/值格式/`credentialKey('client-connection','browser-session')`/secret 存储不变；旧 payload 被向后兼容接受（`deviceKind='unknown'`、`nonce` 由签名确定性派生、ledger 对未知 fingerprint 判 allowed）→ **补签镜像零改动** |
| `connection/src/index.ts`、`rpc-host.ts`、新 `authentication.ts` | `HostConnectionService` 构造时注册 `webserver/authorize` bail 监听；认证提供者链 `connection.authentication`；`admit()`/`requestRejection`/`authorizeIndex`/`authorizeConnect`/`authenticatedUrl` 从 connection 移除（`/connect` 与 token 流程移到 `host/authentication-token`） | ✅ 本插件不调用这些被移除的 API（只镜像 cookie）；`connection/request` waterfall 仍在 `/api` handler 内、bridge 之前派发 |
| `host/webserver/src/index.ts` 的 `serveResource` | 6 参（`req,res,target,resource,signal,peer`），上游在 handler 前按路由 `auth` 裁决（默认 required） | ✅ 我们的尾随参数透传已覆盖；`assertResourceDispatch` 仍可拦截 private `serveResource` |
| `frontend-static` fallback | `{ resource, auth: selector }`：index 路径 `required`、静态资源 `anonymous` | ✅ `/` 是 remote-connection 的 `anonymous` named route，仍由我们的 `serveResource` 守卫做登录墙；匿名 `/index.html` 上游先 401（`/` 不受影响） |
| `modules/src/index.ts` | `/plugins` 路由改 `auth: 'anonymous'`；index 注入改 `graphFor(peer.principal)`；`webserver/index-inject` 改为 subject-scoped emit | ✅ 匿名 `/plugins` 仍被我们的守卫 401；本插件不订阅 `index-inject`；boot 图与 `client.js` 引用形状不变 |
| `ui-settings` slots | `settings.section` 契约不变（`settings.section.view` 是新 Factory，shell 内部用） | ✅ 设置面板「认证」页注册与 `close` props 不变 |
| `webserver/index-inject.ts` | 零 diff | ✅ |
| `tsdown.client.ts`、`client/modules` 其余 | 大幅重构（script-realm / isolation / synced config） | ✅ 我们的 `tsdown.config.ts` 自包含，构建正常 |

### 适配改动

1. `package.json`：5 个 `@deepseek-ai/dsh-*` 依赖 `^0.2.2-rc.1` → `^0.3.0-rc.1`；peer `@deepseek-ai/dsh` `<0.3.0-0` → `<0.4.0-0`；重生成 lock（0.3.0 包 peer `cordis ~4.2.0`，旧 lock 的 cordis 4.1.0 ERESOLVE；全新解析到 **cordis 4.2.0 / schemastery 3.20.0**，仍在我们的 `^4.0.1` / `^3.18.1` 内，且各包去重到同一份副本）。
2. `src/auth.ts`：`FallbackLike` 接受 `{ handler, auth }`；追溯包装与 `registerFallback` 两路在对象形态下包装 `handler` 并保留 `auth` 字段（0.2.x 的 `handle` 本就有 `responder.handler` 分支，双时代安全）。
3. `tests/package-manifest.spec.ts`：门槛断言改为 `<0.4.0-0`，`-0` 原则与 semver 验证示例同步到 0.4.0；`tests/auth.spec.ts` 新增 1 例 `{ handler, auth }` 包装。

### 构建探针

typecheck 0 错 / **257/257**（较上一基线 +1）/ `npm run build` 通过（`lib/client.js` 54.57 kB —— v0.1.17 的插件信息卡与 tsdown 版本所致，与 dsh 无关）。

### 隔离实例实机（`/tmp/dsh-030` = 0.3.0-rc.1 CLI，`DSH_HOME=/tmp/dsh-030-home`，端口 3431/3432）

- `--dump-config`：`web-startup` disabled、`connection` inject `[webServer, webStartup, webAuth]` + trustedHosts 表达式、`authentication-token` 行存在、本插件三行齐全。
- `--host 0.0.0.0`（LAN `192.168.5.216:3431`）：匿名 index 302 `/login`、`/login` 200 30013 B、`/api/auth/status` 200、favicon 200 3634 B、匿名 POST `/api/rpc` 401（**上游纯文本 `unauthorized`**，不再到我们的 JSON——状态码语义不变）、匿名 `/plugins/*` 401；注册 200 下发**双 cookie**（`dsh_sid` + `dsh-auth-*`）；authed SPA **200 53062 B**（含 `__DSH_BOOT__`）、`/index.html` 200、client bundle authed 200（3.8 MB combo）/ 匿名 401；错误口令 401、正确登录 200；**仅 `dsh_sid` 的回环/远程导航 200 跳板 + mint 原生 cookie，第二跳通过 `required` 的 `/index.html` → 200 SPA**（证明旧格式补签被 0.3.0 的 authentication-token + ledger 接受）；登出双清后匿名 index 302；`auth-reset` → 旧会话 302、旧口令 401、新口令 200、authed SPA 200。
- `--host ::`（端口 3432）：v4/v6 回环各自 200 跳板并 mint 对应 audience（`127.0.0.1:3432` / `[::1]:3432`）、IPv6 minted cookie 通过 `/index.html` → 200 SPA；LAN index 302、favicon 200、RPC 401。
- **0.2.2-rc.5 回归**（同一份产物，`DSH_HOME=/tmp/dsh-022-home`，端口 3433）：匿名 index 302、favicon 200 3634 B、RPC **JSON 401**（0.2.x 无 authorize 前移）、`/plugins` 401、注册/登录、authed SPA **200 44703 B 与基线逐字节一致**、仅 `dsh_sid` 跳板 mint——双时代兼容成立。
- **完整真实 profile 副本**（`/tmp/dsh-realprobe-home`，含 dsh-ntr/dshmarket/dsh-superagent/ds-bot/tinyfish）：0.3.0 上可启动；**dshmarket@1.86.1 与 dsh-superagent@0.1.0 被其自身版本门槛跳过**（前者要求旧 `@deepseek-ai/dsh-settings` 范围，后者 `engines.dsh ^0.2.1-alpha.2`；需等作者更新或 `dsh plugin allow-version` 显式豁免），dsh-ntr 正常激活；用**真实凭据文件副本** + `auth-reset` 后登录全链路通过（匿名 302、登录 200、SPA 200 52997 B 含本插件 client bundle）。

### 本机升级（2026-12-12）

全局 CLI `0.2.2-rc.5` → `0.3.0-rc.1`（nvm node v24.15.0 全局），停旧进程后以 `dsh web --host 0.0.0.0 --no-open` 重启于 3080；实机复核：匿名 index 302 `/login`、`/login` 200 30013 B、favicon 200 3634 B、RPC 401、`/plugins` 401、`/api/auth/status` `registered:true`（真实凭据未动）。**待用户决定**：dshmarket / dsh-superagent 两个 bundle 在 0.3.0 上可用性（等上游更新，或显式豁免）；0.3.0 稳定版发布后再按 `docs/release-guide.md` 复核并打 tag。

## 基线复核（2026-12-14，0.3.0-rc.2）

`next`/`latest` 均指向 **0.3.0-rc.2**（2026-12-14 发布，`alpha` = 0.3.0-alpha.1），harness tag `dsh-v0.3.0-rc.2`。同日完成三层复核。

### 静态观察哨（0.3.0-rc.1 → rc.2）

| 耦合点 | 变化 | 结论 |
|---|---|---|
| `web-app/src/startup.ts`、`public-url.ts`、`cordis.patch.yml` | **零 diff** | ✅ 0.0.0.0 拒绝仍在；`parsePublicUrl` 镜像不变；patch 目标行形状不变 |
| `host/webserver/src`（含 `serveResource`、host schema） | **零 diff** | ✅ resource 守卫与 `ipv6-shim` widen 无需调整 |
| `host/authentication-token/src`（`browser-auth.ts`） | **零 diff** | ✅ 补签镜像零改动；发布产物 `lib/` 逐字节相同（仅 `package.json` 版本） |
| `client/connection/src`（`connection/request` waterfall、`rpc-host.ts`、`api-request-trust.ts`） | **零 diff** | ✅ 双层闸门位置与信任围栏不变 |
| `frontend-static` | **零 diff** | ✅ fallback `auth` 选择器与 resource 形态不变 |
| `client/modules/src/index.ts` | 1 行**注释** | ✅ 逻辑零变更；`lib/` 逐字节相同 |
| `client/ui-settings/src/client/index.ts` | 1 行**注释** | ✅ `settings.section` 契约不变 |
| `web-app/cua.patch.yml`（新增）、`app-boot/src/migrate-cua.ts`（新增） | Computer Use 补丁层 + profile 迁移 | ✅ 迁移只处理已退休的 `@deepseek-ai/dsh-cua-bundle`，普通 web profile 不触发；新增行与本插件无交集 |
| `bundle/base/cordis.patch.yml` | 仅注释 | ✅ 无行为变化 |

**依赖范围不变**：`^0.3.0-rc.1` 覆盖同一 `0.3.0` 预发布线（caret 允许同 tuple 的 prerelease），`npm update` 后 lock 解析到 rc.2（7 个包，`cordis 4.2.0` / `schemastery 3.20.0` 不变）；无需改 `package.json` 版本范围。

### 构建探针

typecheck 0 错 / **257/257** / `npm run build` 通过，`lib/` 与入库产物**逐字节一致**（`lib/client.js` 54.57 kB）；仅 `package-lock.json` 变化。

### 隔离实例实机（`/tmp/dsh-rc2-e2e` = 0.3.0-rc.2 CLI，`DSH_HOME=/tmp/dsh-rc2-home`，端口 3441/3442）

- `--dump-config`：`connection` inject `[webServer, webStartup, webAuth]` + `trustedHosts: !!js ctx.webStartup.trustedHosts`、`authentication-token` 行存在、本插件三行齐全。
- `--host 0.0.0.0`（LAN `192.168.5.216:3441`）：匿名 index 302 `/login`、`/login` 200 **30013 B**、`/api/auth/status` 200、favicon 200 **3634 B**、匿名 POST `/api/rpc` 401 `unauthorized`（12 B）、匿名 `/plugins/*` 401；注册 200 下发**双 cookie**（`dsh_sid` + `dsh-auth-*`）；authed SPA **200 53062 B**（含 `__DSH_BOOT__`）、`/index.html` 200、client bundle authed 200 **3846178 B** / 匿名 401；错误口令 401、正确登录 200；**仅 `dsh_sid`** 的回环与 LAN 导航均 200 跳板（150 B）+ mint 对应 audience 的原生 cookie，第二跳通过 `required` 的 `/index.html` → 200 SPA；登出双清（`Max-Age=0`）后匿名 index 302；`auth-reset` 后旧会话失效（`session:false`）、旧口令 401、新口令 200、authed SPA 200。
- `--host ::`（端口 3442）：LAN index 302 `/login`、favicon 200、RPC 401、`/plugins` 401；v4/v6 回环各自 200 跳板并 mint 对应 audience（`127.0.0.1:3442` / `[::1]:3442`）、该 cookie 通过 `/index.html` → 200 SPA。
- 全部数值与 0.3.0-rc.1 基线一致（登录页 30013 B、favicon 3634 B、authed SPA 53062 B）。

### 结论

**源码零改动、无需适配**；按 `docs/release-guide.md` 的「发版触发时机」，纯 lockfile/文档变动**只推 `main`、不打 tag**。0.3.0 稳定版发布后再按发版流程复核。

## 基线复核（2026-12-25，0.3.0-rc.5）

`next` = **0.3.0-rc.5**（2026-12-23 发布），`latest` = **0.3.0-rc.4**（12-17），`alpha` = 0.4.0-alpha.1（不跟进），harness tag `dsh-v0.3.0-rc.5`。本轮在作者本机升级全局 CLI 到 rc.4 后触发（升级时旧服务仍在运行，随后启动报 `EADDRINUSE`——见文末运维提示），同日完成 rc.2 → rc.5 三层复核。

### 静态观察哨（0.3.0-rc.2 → rc.5；含 rc.3 / rc.4 逐 tag 检查）

| 耦合点 | 变化 | 结论 |
|---|---|---|
| `web-app/src/startup.ts`、`public-url.ts`、`cordis.patch.yml` | **零 diff** | ✅ 0.0.0.0 拒绝仍在；`parsePublicUrl` 镜像不变；patch 目标行形状不变 |
| `host/webserver/src`（含 `Config.host`、`serveResource`、`bindUrlHost`/`getOrigin`） | **零 diff** | ✅ resource 守卫与 `ipv6-shim` widen / `lanHosts` 无需调整 |
| `host/authentication-token/src`（`browser-auth.ts`）、`host/frontend-static/src` | **零 diff** | ✅ 补签镜像零改动；fallback `auth` 选择器与 resource 形态不变 |
| `client/connection/src`（`connection/request` waterfall、`rpc-host.ts`、`api-request-trust.ts`） | **零 diff** | ✅ 双层闸门位置与信任围栏不变 |
| `client/modules/src`、`client/ui-settings/src`、`client/ui-slots/src`、`client/ui-primitives/src` | **零 diff** | ✅ 前端插件扫描与 `settings.section` 契约不变 |
| `boot/app-boot/src`（含 `compatibility-preflight.ts`） | **零 diff** | ✅ 兼容性预检机制在 rc.2 已存在，行为未变（见下） |
| `credentials`、`boot/cmdline`、`boot/plugin-manager` 的 `src` | **零 diff** | ✅ 我们直接 import 的库 API 不变（`lib/` 仅版本号变） |
| 跨 rc.3/rc.4/rc.5 的其余变化 | 版本号；`web-app/presets/chat.patch.yml`（chat 预设收窄到 `web_search`/`web_fetch`、加工作目录上下文）与相关 README/测试；无关的 CUA/app-cast/user-questions/bash/pwsh 改动 | ✅ 与本插件无交集 |

**兼容性预检（`boot/app-boot` `unmetRequirements` / `evaluatePluginCompatibility`）实测语义**：

- 用 `semver.satisfies(runtimeVersion, range, { includePrerelease: true })` 求值（所以 `>=0.1.7-rc.1 <0.4.0-0` 对 `0.3.0-rc.4`/`rc.5` 为 true、对 `0.4.0` 为 false）；
- 若插件声明 `engines.dsh`，只按它裁决并忽略 `peerDependencies`；否则只检查 `peerDependencies` 中的 `@deepseek-ai/dsh` 与 `@deepseek-ai/dsh-*` 名字；`peerDependenciesMeta.optional: true` **不豁免**；
- 不满足时 bundle 级在组合期被跳过（`skipping profile bundle …`），bundle 内行由预检逐行禁用（`disabling profile plugin row …`）；豁免方式是 profile 的 `compatibility.json` / `dsh plugin allow-version`。

**依赖范围不变**：`^0.3.0-rc.1` 覆盖同一 `0.3.0` 预发布线，`npm update` 后 lock 解析到 rc.5（`cordis 4.2.1` / `schemastery 3.20.1`，仍在 peer `^4.0.1` / dep `^3.18.1` 内）；无需改 `package.json` 版本范围。

### 构建探针

typecheck 0 错 / **401/401** / `npm run build` 通过；`lib/client.js` 与入库产物逐字节一致，仅 `lib/client.js.map` 因重新构建产生映射差异（sources 未变，按既往基线复核惯例不提交该 map 抖动，已还原），本轮实际文件变动为 `package-lock.json` + 文档。

### 隔离实例实机

**rc.5（`/tmp/dsh-rc5-e2e` = 0.3.0-rc.5 CLI，`DSH_HOME=/tmp/dsh-rc5-home`，端口 3451/3452；同机另建 rc.4 实例 `/tmp/dsh-rc4-home` 端口 3453 对照）**

- `--dump-config`（rc.5/rc.4）：`connection` inject `[webServer, webStartup, webAuth]` + `trustedHosts: !!js ctx.webStartup.trustedHosts`、本插件三行齐全。
- `--host 0.0.0.0`（LAN `192.168.5.216:3451`）：匿名 index 302 `/login`、`/login` 200 **30013 B**、`/api/auth/status` 200、favicon 200 **3634 B**、匿名 POST `/api/rpc` 401 `unauthorized`（12 B）、匿名 `/plugins/*` 401；注册 200 下发**双 cookie**（`dsh_sid` + `dsh-auth-*`）；authed SPA **200 53062 B**、`/index.html` 200、client bundle authed 200 **3905100 B** / 匿名 401；仅 `dsh_sid` 的回环导航（`accept: text/html`）200 跳板 **150 B** + mint 原生 cookie，第二跳 `/index.html` → 200 SPA（无 `accept: text/html` 时为 303 `/`，与原行为一致）；登出双清（2 条 `Max-Age=0`，会话 cookie 为无状态签名，登出仅清浏览器侧）；`auth-reset` 后旧会话 `session:false`、旧口令 401、新口令 200、authed SPA 200。
- `#62` anonymous 路由：`GET /connect` 401 纯文本（68 B，上游原生 handler 接管）、`GET /pairing/client.js` 200（19894 B）、`POST /pairing/status` 400 `{"status":"invalid"}`；同时 `/` 仍 302 `/login`、`/plugins/*` 仍 401。
- 服务控制与升级渠道（本插件新功能在 rc.5 上实测）：`GET /api/remote/restart/status` 200（`supported:true, mode:self-respawn`）/ 匿名 401；`GET /api/plugin-update/check` 200 `{"status":"source-install","current":"0.1.19"}` / 匿名 401；`GET /api/plugin-update/notes?version=0.0.1` 200（`source:none, github 404`）；`POST /api/remote/restart` 202 → 新 PID 2252344、`web-server.log` 记录 `respawning` 并重定向日志、`/login` 200、匿名 `/` 302；`--host ::`（端口 3452）：LAN 302 `/login`、favicon 200、RPC 401、`/plugins/*` 401，v4/v6 回环各自 200 跳板（150 B）mint → `/index.html` 200 53062 B。
- rc.4 实例（端口 3453）同组探针数值与 rc.5 完全一致（登录页 30013 B、favicon 3634 B、authed SPA 53062 B）；`POST /api/remote/stop` 202 后进程退出、端口释放、runtime state 清空（`running:false`），`dsh web stop` 对两实例正常。
- 隔离实例均验证后清理；作者本机生产实例（3080）保持运行。

### 结论

**源码零改动、无需适配、无需发版**；按 `docs/release-guide.md`，纯 lockfile/文档变动**只推 `main`、不打 tag**。

**运维提示**：升级全局 dsh 前先 `dsh web stop`。若在旧 `dsh web` 进程仍在运行时执行 `npm i -g @deepseek-ai/dsh@…`，npm 会原地替换全局包目录，旧进程热重载撞上半替换状态会刷出大量 `disabling profile plugin row … ENOENT`（内存插件树残缺），随后尝试启动新实例又会因端口被旧进程占用报 `EADDRINUSE`；先停旧实例再升级/启动即可避免。0.3.0 稳定版发布后再按发版流程复核。

---

## bump 与适配复核（2026-12-29，0.4.0-rc.1）

**触发背景**：npm `next` 与 `latest` 均已从 `0.3.0-rc.5` 推进到 **`0.4.0-rc.1`**（发布于 2026-12-26，`alpha` = `0.4.0-alpha.3`）。用户在新加的网页「DSH 升级」卡片看到 `plugin-incompatible` 拦截。本机仓库存在上一会话未提交的远程 DSH 升级功能改动（基线版本号 `0.2.2`、原 581 测试），本次改动在其上叠加，改前工作区完整快照备份在 `/tmp/dsh-auth-before-04-snapshot`（临时路径，不入库）。本次**只做适配与回滚加固，未提交 commit、未打 tag、未 `npm publish`**。

### 1. 官方升级指南核对（遵循 `dsh-doc/references/upgrading.md` 的相邻目录规则）

起点是精确版本 `0.3.0-rc.5`，目标 `0.4.0-rc.1`。按「`v<T>` 目录描述从 `vT` 到其下一个版本」的规则，适用目录为 `v0.4.0-alpha.1`、`v0.4.0-alpha.2`、`v0.4.0-alpha.3`（`v0.3.0-rc.4` 等更早目录描述的是进入 rc.5 之前的变更，已在当前 0.3.0-rc.5 基线中生效——例如 `credentials-required-at-startup` 已实测在 0.3.0-rc.5 上生效）。索引来自 0.4.0-rc.1 npm tarball 内 `docs/upgrade-guide/README.md`。

**已读 `guide.zh.md` 并逐项核对的指南**：
- `v0.4.0-alpha.1/workspace-environment` 与 `v0.4.0-alpha.1/workspace-identity-by-id`：**与远程升级的回滚直接相关**（与本插件代码 API 无关）。0.4 把 `<DSH_HOME>/storages/workspace.json` 和 `schedule.json` 升为 `version`（`unit.version`）3，旧版以 `version-mismatch` 拒绝；0.4 下运行过一轮的会话日志写入 `environment/change` 事件，0.3 拒绝。官方要求回退前备份、回退时还原这两个文件——直接催生了本次 worker 的存储备份/恢复加固；会话日志不随文件回滚的残余限制已写入 `docs/agent/dsh-upgrade.md`「仍存风险」。
- `v0.4.0-alpha.1/cordis-event-options`：`ctx.on()` 第三参布尔简写删除（选项对象仍兼容）。本插件全仓唯一 `ctx.on` 在 `src/auth.ts`（`ctx.on('connection/request', async (...) => ...)`，2 参数）→ 不受影响。
- `v0.4.0-alpha.1/cordis-associate-colon`：关联服务键 `.` 改 `:`（如 `connection.authentication` → `connection:authentication`，属性访问 `ctx.connection.authentication` 不变，旧点号键仍有兼容层）。本插件源码不含 `connection.authentication` 键字符串（grep 验证）→ 不受影响。
- `v0.4.0-alpha.2/cordis-std-timer`：`timer` 服务键改 `std:timer`、`ctx.timer` → `ctx.std.timer`。本插件不 `inject` `timer`、不用 `ctx.timer`（直接用 `node:timers`/全局 `setTimeout`/`setInterval`）→ 不受影响。
- `v0.4.0-alpha.2/agent-loop-create`：`ctx.agentLoop.create()` → `ctx.agents.create()`。本插件不调用 `agentLoop.create` 或 `ctx.agents`（grep 验证）→ 不受影响。

**只看索引摘要并判定跳过（不适用于本插件触及的面）的指南**：
- `v0.4.0-alpha.3/llm-type-map-declarations`：插件不在 `dsh-llm` 上声明类型映射（无 `dsh-llm` 依赖/导入）。
- `v0.4.0-alpha.2/client-commands` 与 `input-trigger`：针对自定义替换内置组合（custom Web compositions）的加载顺序；本插件通过 `cordis.patch.yml` 叠加在 stock `@deepseek-ai/dsh-web-app` 之上，不自定义 composition 的这两个行。
- `v0.4.0-alpha.2/conversation-scroll-marks`、`v0.4.0-alpha.2/forge-domain-services`（及 forge 相关条目）、`transcript-width-variables`、`session-fork-options`、`session-persistence-*`、`session-directories`、`subagent-*`、`compaction-*`、`worktree-*`、`ssh-*`、`tool-registry-*`、`cua-*`、`explicit-hostid-workspace-files`：分别属于聊天滚动/Forge 域、会话 fork 与持久化/子代理/压缩/worktree/SSH/工具注册/CUA/Workspace Files RPC 等本插件不 import、不 inject、不调用也不读写的接口面（本插件只碰 `webServer` 路由/resource 包装、`webStartup` 服务与 `connection` 行 patch、`credentials` 只读 secret、`pluginManager.registries()` 读取与 `settings.section` slot）。`Workspace.path`/`status()` 被删不影响本插件（不 import `@deepseek-ai/dsh-workspace` 的 `Workspace` 类型/实例 API，存储备份直接按文件系统读写）。

### 2. 包源码 diff 观察哨（0.3.0-rc.5 安装树 vs 0.4.0-rc.1 官方 tarball / 完整安装树）

- **零功能差异（对本插件）**：`dsh-web-app` 的 `src/startup.ts`、`src/public-url.ts`、`cordis.patch.yml` 的 `connection` 行（`inject: [webStartup]`、`trustedHosts: !!js ctx.webStartup.trustedHosts`）与 `webserver` 行形状；`dsh-host-webserver/src/index.ts`（仅 doc 注释精简与 `IndexInjection` 类型移到 `src/types.ts` 再导出）；`dsh-host-authentication-token` 的 `src/browser-auth.ts` 与其余 `src/`（仅 `src/index.ts` 的 `inject` 数组把 `connection.authentication` 改成 `connection:authentication`）；`dsh-client-connection` 的 `src/api-request-trust.ts`（注释 only）与 `src/index.ts`/`src/rpc-host.ts`/`src/authentication.ts`（仅内部服务键 `connection:authentication` 冒号化）；`webserver/authorize` bail 监听语义（trust 403、`anonymous` 直接 allow、`required` 走认证）逐行未变；`dsh-host-frontend-static`（fallback `auth` 选择器 index=`required`、其它=`anonymous` 未变）；`settings.section` 的 `slots.ts`（注释 only）；`parseDshClient` 的 `dsh.client` 字段（`platform`/`inject`/`external`/`immediately` 未变）；`dsh-cmdline/src/index.ts`（注释 only）与 `dsh-credentials/src`（零 diff）；`pluginManager.registries()`（`plugin-manager` 仅 `OPTIONAL_BUNDLES` 比较写法 2 行代码变化）。
- **`app-boot` 版本门槛语义未变**：`unmetRequirements` 仍是 `engines.dsh` 存在时只按它裁决，否则遍历全部 `@deepseek-ai/dsh` 与 `@deepseek-ai/dsh-*` 的 `peerDependencies`（`semver.satisfies(..., { includePrerelease: true })`，`optional` meta 不豁免；`workspace:^|~|*` 按 runtimeVersion 替换，本插件无此写法）。0.4 新增 `dsh plugin allow-version` 的精确版本对豁免（`exemptions`），默认空，不影响正常包。
- **`profileContext` 新增字段**：`runtimeVersion`（运行 dsh 版本，0.4 由 launcher 注入；0.3.0-rc.5 无此字段）与 `telemetryModeEnv`；`installAnchor` 与 `home`（= `resolveDshHome()`）保持。因此 `readHostVersion` 用 `runtimeVersion` 优先、`installAnchor` 读包版本兜底，两个时代都实测返回正确 `hostVersion`。
- **`client-modules` 结构调整（内部重构）**：`client/manifest.ts` 的 `parseDshClient` 等移到新 `src/protocol.ts`、boot 注入移到 `boot-graph.ts`；组合 bundle URL 仍是 `/plugins/??<pkg1>/client.js,...&rev=...` 经 `prefix` 路由 `/plugins` 提供（不是 `/plugins/<pkg>/client.js` 直连路径——直连路径本来就不存在，带 `rev` 的合并 URL 才是真相）。实测 SPA `<link rel="preload">` 与 `<script src>` 中正确包含 `dsh-web-startup-auth/client.js`。
- **Node 版本要求上调**：`@deepseek-ai/dsh@0.4.0-rc.1` 的 `engines.node` 为 **`^24.22.3 || >=26.13.1`**；复核发现 **`@deepseek-ai/dsh@0.3.0-rc.5` 的 `engines.node` 同样已经是这个范围**（当前线上 3080 跑在 Node v24.15.0 只是 npm 默认不强制 `engine-strict` 且宿主运行时未硬性拒绝）。这解释了为什么远程升级卡片在放宽 peer 后一定会遇到第二道 `node-incompatible` 检查（后于同日改为软提醒 `warning: 'node-incompatible'`，不再拦截，见 `docs/agent/dsh-upgrade.md`）。
- **存储格式版本盘点**：全量对比 0.3.0-rc.5 与 0.4.0-rc.1 的 persistence schema catalog，只有 `workspace`（v2→v3）与 `schedule`（v2→v3）存储域升版本（`session-projection-cache` 域版本保持 `7`，其 `per-record` 目录为缓存）。上游存储封装外层是 `unit: { name, version }` + `global` + `tables`（`dsh-storage-json` `single` 布局，root 来自 `dsh-base/cordis.patch.yml` 的 `!!js dshHomePath('storages')`）。**实测发现 workspace 域懒打开**：0.4 服务启动且 `/api/auth/about` 健康后 `workspace.json` 仍是 `unit.version: 2`，懒迁移风险已如实写入 `dsh-upgrade.md`。

### 3. 依赖与 lock 变更

- `dependencies`：`@deepseek-ai/dsh-cmdline`、`@deepseek-ai/dsh-credentials`、`@deepseek-ai/dsh-host-webserver` 由 `^0.3.0-rc.1` → `^0.4.0-rc.1`；`devDependencies` 的 `dsh-client-ui-settings`、`dsh-client-ui-slots` 同步 → `^0.4.0-rc.1`。
- `peerDependencies["@deepseek-ai/dsh"]`：`>=0.1.7-rc.1 <0.5.0-0`（`tests/package-manifest.spec.ts` 与 `tests/plugin-manifest.spec.ts` 已钉死；`tests/package-manifest.spec.ts` 额外断言不含裸 `<0.5.0`）。`cordis` peer 保持 `^4.0.1`（覆盖 4.3.0），`schemastery` 保持 `^3.18.1`（覆盖 3.21.0）。`package.json` 版本号保持 `0.2.2`（未发版）。
- **lock 踩坑**：直接 `npm install` 报 `ERESOLVE`（旧 lock 和旧 `node_modules` 里的 `cordis@4.2.1` / `ui-settings@0.3.0-rc.5` 参与解析，与 0.4 包要求的 `cordis ~4.3.0` 冲突）。仅删 lock 不够（npm 仍参考现存 `node_modules`），必须**删掉 lock 并把 `node_modules` 移走后在干净目录重新 `npm install`**（旧 lock 备份在 `/tmp/package-lock.before-04.json`），全新解析到 `cordis 4.3.0` / `schemastery 3.21.0`。

### 4. 验证结论

- `npm run typecheck` 0 错；`vitest run tests` **603/603**（审核后）；`npm run build` 通过；`npm pack` 的 `prepack`（typecheck + test + build）全链路通过，产物 `lib/` 已重建且 `lib/dsh-upgrade-worker.js` 等独立入口齐全。
- 双时代隔离实例实机（0.4.0-rc.1 与 0.3.0-rc.5 同 tarball、`0.0.0.0` 与 `::` 双栈）全绿；真实 HTTP `apply` 从 0.3.0-rc.5 升到 0.4.0-rc.1 成功；真实 worker 失败回滚完成真实包重装 + `workspace.json` 从 v3 逐字节恢复回 v2 + 拉起真实 0.3.0-rc.5 成功。详细探针数值与临时环境说明见 `docs/agent/dsh-upgrade.md`「代码与测试地图」。
- 本机生产实例（PID 2386361，3080 端口，`~/.dsh`）全程未重启、未改包、未写数据；隔离测试进程均已确认退出。按当日早前硬闸门设计，本机网页卡片升 0.4 需先把本机 Node 升到 `^24.22.3 || >=26.13.1` 并在新 Node 下重启 `dsh web`（后于同日将 Node 检查改为软提醒，不升 Node 也可确认升级，但仍建议升 Node；普通 npm 安装用户仍需发布/安装支持 0.4 的新插件版本才能跨过 `plugin-incompatible`）。

### 5. 独立只读审核门禁结论（2026-12-29）

独立 review 子智能体（未参与本次实现）对照接手前快照 `/tmp/dsh-auth-before-04-snapshot` 的精确 diff 与 0.3.0-rc.5 / 0.4.0-rc.1 上游源码审核：结论 **无 Blocker / High**；它独立在 `/tmp` 重编译比对 `lib/` 全部服务端 `.js` 与 `client.js` 逐字节一致、跑 typecheck 与单测全过，并把 tests 纳入临时 tsc 检查确认新增/改动测试 mock 签名 0 类型错误（唯一报错为基线未触碰的 `tests/runtime-state.spec.ts:600` `TS1487` 八进制转义序列，未擅自改动超范围文件）。审核提出 2 Medium + 2 Low + 1 Nit，本次全部修复并补回归测试（测试从 593 增至 **603**，typecheck 0 错），随后 `npm run build` 重建并用最终 `lib/dsh-upgrade-worker.js` 重跑真实 npm 回滚 E2E（`workspace.json` v3→v2 逐字节还原、目标新建 `schedule.json` 移入 `deferred/` 完整保留、拉起真实 0.3.0-rc.5 通过 `hostVersion` 探针）再次通过。
