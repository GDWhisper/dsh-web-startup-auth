<div align="center">

<img src="https://raw.githubusercontent.com/GDWhisper/dsh-web-startup-auth/main/icon.svg" alt="dsh-web-startup-auth" width="84" height="84" />

<h1>dsh-web-startup-auth</h1>

<p><b>为 dsh web 加上登录认证，安全开启远程访问</b></p>

<p>
  <a href="https://www.npmjs.com/package/dsh-web-startup-auth"><img alt="npm" src="https://img.shields.io/npm/v/dsh-web-startup-auth?style=flat-square&color=4d6bfe" /></a>
  <a href="https://www.npmjs.com/package/dsh-web-startup-auth"><img alt="npm monthly downloads" src="https://img.shields.io/npm/dm/dsh-web-startup-auth?style=flat-square&color=10b981" /></a>
  <a href="https://www.npmjs.com/package/dsh-web-startup-auth"><img alt="npm total downloads" src="https://img.shields.io/npm/dt/dsh-web-startup-auth?style=flat-square&color=0ea5e9" /></a>
  <a href="./LICENSE"><img alt="License: MIT" src="https://img.shields.io/badge/license-MIT-blue?style=flat-square" /></a>
  <img alt="dsh peer range" src="https://img.shields.io/badge/dsh-%E2%89%A50.1.7--rc.1%20%3C0.5.0-64748b?style=flat-square" />
</p>

<p>
  <b>简体中文</b> · <a href="./README.en.md">English</a>
</p>

<p>
  <a href="#核心特性">特性</a> ·
  <a href="#安装">安装</a> ·
  <a href="#快速开始">快速开始</a> ·
  <a href="#常见问题">常见问题</a> ·
  <a href="#安全说明">安全说明</a> ·
  <a href="./docs/agent/architecture.md">文档</a>
</p>

</div>

```sh
dsh plugin --profile web add dsh-web-startup-auth@latest
```

![登录页](docs/login-page.png)

> 仅跟进官方 dsh `next` 通道（不跟 `alpha`），当前基线 **0.4.0-rc.1**（已实测兼容 **0.4.0-rc.2**），peer 范围 `>=0.1.7-rc.1 <0.5.0-0`；同一份产物兼容 dsh 0.2.2 与 0.2.3+。详见 [docs/upgrade-dsh-0.2.0-playbook.md](docs/upgrade-dsh-0.2.0-playbook.md)。

---

## 核心特性

替换 [DSH（DeepSeek Harness）](https://github.com/deepseek-ai/deepseek-harness) 原版 Web 启动器的硬拒绝限制，补齐登录/注册页、会话认证与远程运维能力。

<table>
  <tr>
    <td width="50%" valign="top">
      <b>远程与 IPv6 绑定</b><br />
      放行 <code>--host 0.0.0.0</code>、<code>::</code> 及具体 IP 字面量，自动推导局域网信任域名；在 dsh ≥ 0.2.1 上透传 <code>--public-url</code> 与 <code>--tls-cert</code> / <code>--tls-key</code>（<a href="./docs/agent/ipv6-bind.md">说明</a>）。
    </td>
    <td width="50%" valign="top">
      <b>登录认证与会话</b><br />
      首次远程访问引导注册管理员，默认本机回环免登录，可开启「本机登录校验」；下发带会话 ID 的签名 <code>dsh_sid</code> cookie（服务端会话账本支持按设备退出登录、密钥轮换即失效），有效期 3–180 天可调，跟随系统明暗主题（<a href="./docs/agent/auth-mechanics.md">说明</a> · <a href="./docs/agent/remote-access.md">会话账本</a>）。
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <b>API 双层保护</b><br />
      注册层默认拒绝叠加官方 <code>connection/request</code> 闸门；放行宿主声明 <code>auth: 'anonymous'</code> 的 handler/upgrade 路由，并自动桥接原生 <code>dsh-auth-*</code> cookie 与 <code>crypto.randomUUID</code>。
    </td>
    <td width="50%" valign="top">
      <b>设置面板「远程&amp;认证」</b><br />
      内置「账号与安全」「远程访问」「更新与服务」「日志」四个子标签，集中管理账号密码、会话有效期、远程接入、更新、服务启停、结构化事件日志与运行版本。在 dsh 0.3.0+ 上保留官方「远程连接」入口，内容替换为「远程&amp;认证」接管说明，并提供临时「解锁」按钮查看官方页面（离开设置或刷新后恢复接管）（<a href="./docs/agent/settings-section.md">说明</a>）。
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <b>远程接入与设备管理</b><br />
      提供访问地址、2 分钟单次有效二维码 / 登录链接、设备配对申请与管理员审批，以及设备列表与按设备退出登录（旧会话与本机免登录浏览器自动纳入列表）。在 dsh 0.4.0+ 存在官方 Device Hub 时，自动同步受管非回环会话与待审批配对，借助 Client Hints 补全浏览器 / 系统 / 型号信息，并联动官方页退出登录（<a href="./docs/agent/remote-access.md">远程访问</a>）。
    </td>
    <td width="50%" valign="top">
      <b>中英双语界面</b><br />
      登录页、设置面板四个子标签、官方入口接管页与服务端错误提示均支持中文 / English，自动跟随 DSH 语言设置或浏览器首选语言切换，无需手动配置。
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <b>服务控制与 DSH 升级</b><br />
      支持一键升级本插件与全局 <code>@deepseek-ai/dsh</code>（先备份存储、后台安装与健康检查，失败时尝试自动回滚；目标 Node 版本不符仅作软提醒不拦截），以及一键重启 / 停止 <code>dsh web</code>（自重启与退出码托管双模式）；附 <code>dsh web status</code>、<code>dsh web stop</code>、重复启动提示与日志有界轮转（<a href="./docs/agent/dsh-upgrade.md">升级说明</a>）。
    </td>
    <td width="50%" valign="top">
      <b>限流与拼图彩蛋</b><br />
      提供每 IP 限流与全局指数退避；另附可选滑块拼图验证——<b>纯装饰彩蛋，没什么用，别当安全边界</b>（<a href="./docs/agent/human-verification.md">实测说明</a>）。
    </td>
  </tr>
</table>

---

## 安装

本插件是 DSH **bundle**，安装后配置补丁自动生效，无需手动编辑任何配置文件。

<table>
  <tr>
    <td width="50%" valign="top">
      <b>方式一：官方界面安装（推荐）</b><br /><br />
      打开 DSH 侧边栏 <b>插件 → 添加插件</b>，输入 <code>dsh-web-startup-auth</code> 安装并重启 <code>dsh web</code>。<br /><br />
      <sub>DSH 的 npm 渠道有 24 小时防范期；如需立即安装刚发布的新版，请带版本号，例如 <code>dsh-web-startup-auth@0.3.0</code>。</sub>
    </td>
    <td width="50%" valign="top">
      <b>方式二：npm 安装</b><br /><br />
      <code>dsh plugin --profile web add dsh-web-startup-auth@latest</code><br /><br />
      <sub>升级重跑同一条命令（<b>务必带 <code>@latest</code></b>，否则包管理器会锁住首次版本）。<br />卸载：<code>dsh plugin --profile web remove dsh-web-startup-auth</code></sub>
    </td>
  </tr>
</table>

<details>
<summary><b>其他安装方式</b>（dsh-market 插件市场 / 从源码安装 / 版本范围说明）</summary>

### dsh-market 插件市场

```sh
dsh plugin --profile web add dshmarket
```

重启 `dsh web`，打开**插件 → 插件市场**（旧版在**设置 → 插件市场**），搜索 `dsh-web-startup-auth` 一键安装并重启；官方桌面 App 自带该市场。市场清单来自 [awesome-dsh-plugin](https://awesome-dsh-plugin.com)（每日刷新），暂未搜到时用 npm 方式即可。

### 从源码安装

```sh
git clone https://github.com/GDWhisper/dsh-web-startup-auth.git
cd dsh-web-startup-auth
npm install && npm run build
dsh plugin --profile web add .
```

- `dsh plugin` 是 pnpm 转发器，`--profile <name>` 必填；`add .` 会以 `link:` 方式挂载当前目录。改动源码后需重新 `npm run build` 并重启 `dsh web`。
- 安装后补丁自动生效，**不要再用 `--patch` 叠加**，否则会重复插入插件。
- 支持 dsh `>=0.1.7-rc.1 <0.5.0-0`；超出范围时 dsh 会跳过本 bundle 并在启动日志打印原因。

</details>

---

## 快速开始

```sh
dsh web --host 0.0.0.0                                          # 监听所有 IPv4 接口
dsh web --host :: --port 8080                                   # IPv6 双栈监听
dsh web --host 192.168.1.5                                      # 指定局域网 IP
dsh web --host 0.0.0.0 --trusted-host example.com               # 反向代理/自定义域名
dsh web --host 0.0.0.0 --tls-cert cert.pem --tls-key key.pem    # 启用 HTTPS（dsh 0.2.1+）
```

<table>
  <tr>
    <td width="50%" valign="top">
      <b>1. 首次注册与登录</b>
      <ol>
        <li>浏览器访问 <code>http://&lt;主机IP&gt;:&lt;端口&gt;/</code>（IPv6 需加方括号，如 <code>http://[::1]:&lt;端口&gt;/</code>）。</li>
        <li>远程首次访问自动跳到 <code>/login</code> 注册管理员；本机默认免登录，需手动访问 <code>/login</code> 或在设置页点「前往设置管理员账号」。</li>
        <li>忘记密码可在本机执行 <code>dsh --profile web auth-reset</code>（支持 <code>--password</code> / <code>--username</code>，轮换密钥使旧会话失效），或删除 <code>$DSH_HOME/web-auth.json</code> 后重启重注册（不影响历史会话数据）。</li>
      </ol>
    </td>
    <td width="50%" valign="top">
      <b>2. 日常管理与排障</b>
      <ol>
        <li>打开 <b>设置 → 远程&amp;认证</b> 管理账号、会话有效期、远程访问（二维码 / 配对 / 设备）、拼图开关、插件与 DSH 升级、服务启停与日志。</li>
        <li>命令行查看状态：<code>dsh web status</code>（或加 <code>--json</code>，运行中退出码 <code>0</code>，否则 <code>1</code>）。</li>
        <li>命令行停止服务：<code>dsh web stop</code>（发 <code>SIGTERM</code> 等待 8 秒），超时可加 <code>--force</code> 发送 <code>SIGKILL</code>。</li>
      </ol>
    </td>
  </tr>
</table>

<details>
<summary><b>环境变量与运行时文件一览</b>（默认值均位于 <code>$DSH_HOME</code>，未设置时回落 <code>~/.dsh</code>）</summary>

| 环境变量 | 默认路径 / 值 | 用途 |
| --- | --- | --- |
| `DSH_WEB_AUTH_FILE` | `$DSH_HOME/web-auth.json` | 管理员凭据（scrypt）、会话密钥与策略配置（权限 `0600`） |
| `DSH_WEB_RESTART_MODE` | `self-respawn` | 重启模式：`self` / `respawn` / `self-respawn` 为自重启；`exit` / `supervisor` 为退出码托管 |
| `DSH_WEB_RESTART_EXIT_CODE` | `75` | 托管模式退出码（`0–255` 整数）；未设模式但设了本项时自动切换为托管模式 |
| `DSH_WEB_PID_FILE` | `$DSH_HOME/web-server.pid` | 当前运行实例的纯数字 PID |
| `DSH_WEB_META_FILE` | `$DSH_HOME/web-server.json` | 实例元数据（PID、监听地址、端口、协议、启动时间、日志路径） |
| `DSH_WEB_LOG_FILE` | `$DSH_HOME/web-server.log` | 仅自重启后台拉起新进程时重定向的 stdout/stderr（自动轮转） |
| `DSH_WEB_ACTIVE_LOG_FILE` | 运行期内部标记 | 标记当前进程实际写入的 `web-server.log` 路径 |
| `DSH_WEB_EVENT_LOG_FILE` | `$DSH_HOME/web-auth-events.jsonl` | 插件自身结构化事件日志（前后台均记录，敏感字段脱敏，自动轮转） |
| `DSH_WEB_UPGRADE_FILE` | `$DSH_HOME/web-dsh-upgrade.json` | DSH 本体升级 journal（原子写、权限 `0600`；阶段、版本、worker PID 与回滚结果；升级前存储备份存于其派生目录 `<该路径>.storage-backup`，ack 时清理，`rollback-failed` 除外保留供人工恢复） |
| `DSH_WEB_UPGRADE_LOG_FILE` | `$DSH_HOME/web-dsh-upgrade.log` | DSH 本体升级 worker 日志（阶段、安装输出与失败诊断） |

会话账本 `web-auth-sessions.json`（权限 `0600`，仅存会话摘要与设备信息）默认存放在 `DSH_WEB_AUTH_FILE` 同目录下，无独立环境变量。

</details>

---

## 常见问题

<details>
<summary><b>如何在本地设置账号密码？</b></summary>

本机默认免登录，不会自动跳转到登录页。请手动访问 `http://127.0.0.1:<端口>/login` 注册，或进入 **设置 → 远程&amp;认证** 点击「前往设置管理员账号」。注意 `dsh --profile web auth-reset` 只能修改已有账号，**不能**用于首次建号。

</details>

<details>
<summary><b>访问某个接口返回 403，是本插件拦的吗？</b></summary>

本插件的认证失败**只会返回 401 或跳到 `/login`，从不返回 403**。请按响应体判断来源：

| 响应体 | 来源 | 处理方式 |
| --- | --- | --- |
| 401 或跳转到 `/login` | 本插件（会话无效） | 重新登录 |
| 纯文本 `forbidden` | 上游 dsh 的 Host 信任围栏 | 检查反代是否保留真实 `Host`，必要时加 `--trusted-host <域名>` |
| `{"error":"request-not-trusted"}` | 第三方插件自带的回环限制 | 见下一条 |
| `transport failure ... HTTP 403` | 第三方插件自带的回环限制 | 见下一条 |

</details>

<details>
<summary><b>第三方插件（如 dsh-im、dsh-workbuddy-connect）在局域网返回 403？</b></summary>

这是该插件自身的回环地址限制，本插件管不到其他插件挂载的路由。`dsh-im` 可在 profile 的 `cordis.patch.yml` 里配置 `rpcAuthority: trusted-host`（新版默认放行）；无开关的插件需向对方仓库提 issue。临时绕过可在本地执行 SSH 端口转发：

```sh
ssh -L 3080:127.0.0.1:3080 用户名@<服务器IP>
```

之后浏览器访问 `http://127.0.0.1:3080`。注意此时请求会被视为本机访问，**请勿在不可信网络上使用**。

</details>

<details>
<summary><b>忘记密码或想修改用户名？</b></summary>

```sh
dsh --profile web auth-reset                         # 交互式重设密码
dsh --profile web auth-reset --password <新密码>      # 非交互重设密码
dsh --profile web auth-reset --username <新用户名>    # 修改/修复用户名
```

重置会轮换会话密钥，所有已登录浏览器需重新登录。兜底方案是删除 `$DSH_HOME/web-auth.json` 并重启后重新注册，不影响 `~/.dsh/sessions/` 历史会话数据。

</details>

<details>
<summary><b>升级 dsh 之后插件行为异常？</b></summary>

npm 安装的用户可在 **设置 → 远程&amp;认证 → 更新与服务** 一键升级并重启，或重跑 `dsh plugin --profile web add dsh-web-startup-auth@latest`。源码安装需 `npm run build` 后重启。若启动日志出现 `skipped`，说明当前 dsh 超出了 `>=0.1.7-rc.1 <0.5.0-0` 范围。

</details>

<details>
<summary><b>如何远程一键升级 DSH 本体并重启？</b></summary>

在 **设置 → 远程&amp;认证 → 更新与服务 → DSH 升级** 中检查更新并确认。插件会先写 journal，再启动独立后台 worker：等旧进程退出，**先自动备份 `$DSH_HOME/storages/` 下的存储文件**（工作区、定时任务等），再用 npm 或 pnpm 全局安装目标版本，以原启动参数和端口拉起新服务，并连续两次通过 `/api/auth/about` 健康检查（严格核对宿主版本 `hostVersion` 等于目标版本）才算成功；安装、启动或健康检查失败会自动尝试回滚旧版本（目标曾启动过时**一并恢复这份存储备份**，不删除窗口内新建的文件而是隔离保留）。升级期间请避免在同一数据目录并行运行其它 `dsh` 命令（若回滚或存储恢复本身也失败，卡片会明确提示需要到终端处理并给出备份目录位置）。点击「知道了」确认结果后通常会清理这份备份；但若回滚本身未成功（`rollback-failed`），只关闭提示并保留备份目录供你拷回文件（横幅有提示，恢复完成后请手动删除该 `.storage-backup` 目录）。升级期间请保持浏览器打开，页面会在服务恢复后自动刷新并显示结果。

只有 `self-respawn` 模式、固定端口（CLI 的 `--port 0` 与 profile 的 `webserver.config.port: 0` 都会拒绝）、由 npm/pnpm 全局安装且不是 `link:` 的 DSH，且当前服务能读出宿主版本 `hostVersion`（健康检查需严格核对版本）时才能使用。目标版本必须在本插件声明的兼容范围内，且旧版本仍在 registry 中供回滚（这两项不满足是硬拦截）。目标 `engines.node`（官方声明的 Node 版本范围，如 DSH 0.3.0-rc.5 / 0.4.0 声明 `^24.22.3 || >=26.13.1`）**只做软提醒、不拦截**：当前服务 Node 不在该范围内时卡片会显示简短黄色警告，说明官方声明范围与当前版本、官方未强制限制仍可升级，以及升级沿用当前服务 Node 二进制（nvm 切版本须先重启本服务才生效），确认后仍可继续升级。硬拦截条件不满足时卡片会直接说明原因，不会改包也不会重启：「插件不兼容」会顺带查询 npm 最新插件的支持范围——预检选源与本页插件更新卡片完全一致（且会识别 `link:`/源码安装并提示更新源码，不提示去网页升插件），只有插件卡片实际会安装的那版插件支持目标 DSH 时才提示先升级插件，否则明确告知升级插件也无法解决或需等待适配。实现与状态机见 [docs/agent/dsh-upgrade.md](docs/agent/dsh-upgrade.md)。

</details>

<details>
<summary><b>设置面板不可用，或登录页与首页循环重定向？</b></summary>

通常是装到了旧版本或存在旧 cookie。请执行 `dsh plugin --profile web add dsh-web-startup-auth@latest`（务必带 `@latest`）重启服务，并清理该站点的浏览器 cookie 后重试。

</details>

<details>
<summary><b>滑块拼图验证能挡住脚本吗？</b></summary>

挡不住。答案画在图上，几十行脚本即可读取。详见 [docs/agent/human-verification.md](docs/agent/human-verification.md)，当个乐子，别当安全边界。

</details>

---

## 安全说明

- **传输加密**：本插件不加密 HTTP 流量，公网或不可信网络请置于 HTTPS 反向代理后，或在 dsh ≥ 0.2.1 上启用 `--tls-cert` / `--tls-key`（启用 TLS 后 cookie 自动携带 `; Secure`）。
- **会话可撤销**：新签发的 `dsh_sid` 带会话 ID，由服务端账本校验有效性与撤销；「退出登录」和「远程访问」里的设备退出会立即撤销对应会话并关闭其活动 WebSocket。旧版签名 cookie 在自身到期前继续有效，并在打开「远程访问」面板或 WebSocket 重连时自动升级为受管会话（延迟会话会先出现在设备列表；若浏览器尚未换发新 cookie 就被撤销，旧 cookie 重连会再次纳管，直到换发/到期）。未开启「本机登录校验」时，本机免登录浏览器也会被纳入列表并标为「本机免登录」，不能在设备列表中退出，需先开启「本机登录校验」。修改密码、修改用户名或执行 `auth-reset` 会轮换密钥并清空账本，一次性使所有旧会话失效（设置页改密/改用户名会同时关闭活动连接；命令行 `auth-reset` 只轮换密钥，已建立的 WebSocket 会在下一次账本同步前保持连接）。
- **一次性登录邀请**：由已登录所有者在「远程访问」生成，默认 2 分钟、单次有效；token 放在 URL fragment 中，服务端只保存摘要，不写入日志或磁盘。生成/取消接口要求已认证的同源 JSON，兑换接口匿名但必须持有有效 token。
- **首次注册窗口**：凭据未设置前任何访问者都可注册管理员，请先完成注册再暴露到不可信网络。
- **登录限流与密码要求**：注册密码至少 8 位；登录、改密与改用户名共用每 IP 限流（10 分钟内 5 次失败锁 30 秒）与全局指数退避（封顶 5 分钟，本机豁免全局退避）。
- **双层 API 保护**：受保护路由在注册层默认拒绝，并叠加官方 `connection/request` 闸门；仅宿主显式声明 `auth: 'anonymous'` 的 handler/upgrade 路由由其自身校验。
- **反向代理与 `--trusted-host`**：反代必须转发真实 `Host`（若写死 `127.0.0.1` 会导致所有请求被当作本机免登录放行），`X-Forwarded-For` 不被采信；`--trusted-host` 仅透传给上游围栏，不跳过认证。
- **文件权限与散列**：密码采用 Node 内置 `scryptSync` 加盐散列；凭据、会话账本与日志文件均以 `0600` 权限保存，目录为 `0700`。更多机制见 [认证机制](docs/agent/auth-mechanics.md)、[远程访问](docs/agent/remote-access.md) 与 [原生认证桥接](docs/agent/native-auth-bridge.md)。

---

## 开发

```sh
npm install
npm run typecheck   # tsc --noEmit
npm test            # vitest run tests
npm run build       # 清空 lib/ 并执行 tsc + tsdown
```

---

<div align="center">
  <p>
    <a href="./docs/agent/architecture.md">架构文档</a> ·
    <a href="./docs/agent/auth-mechanics.md">认证机制</a> ·
    <a href="./docs/agent/ipv6-bind.md">IPv6 绑定</a> ·
    <a href="./docs/agent/settings-section.md">设置面板</a> ·
    <a href="./docs/agent/remote-access.md">远程访问</a> ·
    <a href="./docs/agent/dsh-upgrade.md">DSH 升级</a> ·
    <a href="./docs/agent/human-verification.md">滑块与限流</a> ·
    <a href="./AGENTS.md">AGENTS.md</a> ·
    <a href="./LICENSE">MIT License</a>
  </p>
  <sub>Built for <a href="https://github.com/deepseek-ai/deepseek-harness">DeepSeek Harness</a> · 另推荐专为 Agent 时代研发的 IDE <a href="https://github.com/GDWhisper/OmniTerm">Omniterm</a></sub>
</div>
