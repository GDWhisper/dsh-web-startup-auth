# 发布指导（Release Guide）

本文件规范 dsh-web-startup-auth 的发版流程。**全程不涉及网络/代理排障**——推送遇阻时按 memory 中的 GitHub 连通性经验处理，不属于本流程。

## 版本规则

- 版本号递增**修订号**（`0.1.x` 的第三位），feat/fix/refactor 都不加副版本。
- tag 与版本号严格一致：`v<版本号>`（如 `v0.1.7`），tag 推送触发 Actions「Publish to npm」。

## 发版触发时机（策略，2026-10-12 记）

**平时只推 `main`，不打 tag**：适配、修复、文档照常提交并推送（`publish.yml` 只在 tag push 时触发，普通推送不发布）。**打 tag 发版的触发时机 = dsh 的 alpha 线转为 `next`/`latest` 正式通道**——即本插件的目标基线真正前移时，才按下方流程发版。0.2.1 线前瞻适配（v0.1.12 之后，2026-10-12 落地）即按此策略执行：成果先推 `main` 不打 tag，等 0.2.1 从 `alpha` 进入 `next` 时与其依赖 bump（Phase 2，见 `docs/upgrade-dsh-0.2.0-playbook.md`）一起发版。

**例外（2026-12-10 记，优先级高于上条）：只要「旧版产物在某个已被用户下载到的 dsh 版本上会失效」，就必须立即发版，不等通道切换。** 判据不是「有没有新功能」，而是「不发会不会把人挡在门外」。本插件的职责是远程接入的**唯一入口**，它一失效就不是降级而是彻底失联——用户往往人在异地，无法到机器前恢复。

- 触发条件：任一 dsh dist-tag（`next`/`latest`/`alpha`）上的 dsh 版本能让本插件**激活但不可用**（登录页打不开、`--host` 被拒导致起不来等）。
- 反面例子（不触发）：只是源码 diff 为零、只是 lockfile/文档变动——那类只推 `main`。
- 依据：v0.1.16 即按此例外发布。当时 `0.2.3` 仍在 `alpha`，但已可被用户安装；旧版插件在其上 `--host 0.0.0.0` 直接启动失败、具体 IP 时登录页 401/12 B，远程接入被完全锁死。
- 操作差异：允许**不 bump `@deepseek-ai/dsh-*` 依赖**发版（把兼容做成运行期按域解析，一份产物两代通用），release notes 必须写明支持区间与「升级 dsh 前后都不需换插件版本」。


## 发版流程

按顺序执行，任何一步失败先解决再继续：

### 1. 检查待发内容

```sh
git status                 # 工作区必须干净；有未提交改动先提交
git log v<上一版本>..HEAD   # release notes 的素材 = 自上个 tag 以来的全部提交
```

⚠️ **素材区间是「上个 tag」而不是 `origin/main..HEAD`**：后者只列本次未推送的提交，会漏掉「早已合进 main、但没随上一版发布」的提交（v0.1.12 就这么漏了 IPv6 #35，发布后补修 notes）。用 `git log v<x.y.z-1>..HEAD --oneline` 逐条过，每条用户可见的改动都要在 notes 里有对应行；纯 devDeps/内部重构/文档可不写。

### 2. 全链路验证

```sh
npm run typecheck && npm test && npm run build
```

全绿才继续（与 `prepack` 同款，测试不过 npm publish 也会失败）。

### 3. 升版本号并提交

```sh
npm version <x.y.z> --no-git-tag-version   # 同时改 package.json 与 package-lock.json
git add package.json package-lock.json
git commit -m "v<x.y.z>"
```

### 4. 推送 main 并打 tag

```sh
git push origin main
git tag v<x.y.z>
git push origin v<x.y.z>   # 这一步触发 Actions
```

### 5. 撰写 Release Notes

参照**上一版 release notes** 的结构与语言（中文 + 英文各一段，英文是中文的对译）。

**写法要求（重要）：**

- **面向用户，不写实现细节**：用户要知道的是「多了什么功能、修了什么问题、对我的部署有什么影响」。内部机制（文件名、数据流、为什么这么实现、踩了什么坑）一律不写——那些在 AGENTS.md 和提交信息里。
- **每条一行，带提交编号**：`- 功能一句话（用户视角的效果）(#<短提交号>)`。
- 按「新增 / 修复」分组，没有的组写「无 / Nothing」，不要硬凑。
- 结尾保留「验证」段：测试数量与 typecheck/build 状态。
- 标题：只写版本号 `v<x.y.z>`，**不加破折号小标题**；那一句话主题挪到 notes 正文的**首行**（独立成行，不带版本号前缀）。

**模板：**

```markdown
<一句话主题>

## 变更内容

dsh-web-startup-auth `v<x.y.z>`，以 dsh `next` 通道为基线（<当前基线版本>）。

### 新增
- <功能一句话>（#<短提交号>）。

### 修复
- <修复一句话>（#<短提交号>）。/ 无。

### 验证
- <N> 个 vitest 测试全绿；typecheck / build 干净。

---

## What's changed

<英文对译，结构同上>
```

### 6. 创建 Release 并确认发布

```sh
gh release create v<x.y.z> --title "v<x.y.z>" --notes-file <notes 文件>
```

gh 不可用时兜底：curl 调 REST API（`POST /repos/<owner>/<repo>/releases`，body 用 `jq -n --rawfile` 构造）。

最后确认 Actions「Publish to npm」跑完且 success，npm registry 上出现新版。

### 6.1 发布凭证：npm trusted publishing（OIDC，2026-12-10 起）

发布**不再使用仓库密钥 `NPM_TOKEN`**，改用 npm 的 trusted publishing：workflow 声明 `permissions: id-token: write`，npm 在 `npm publish` 的瞬间用 GitHub 的短时身份换取发布凭证，凭证只在内存里存在、不落 `.npmrc`、不进仓库。

改用这个机制的直接原因：v0.1.16 发布时 `NPM_TOKEN`（2026-08-18 设置）已失效，`npm publish` 报 `E404 Not Found - PUT`——这个错误**与令牌失效、权限不足、包名写错三种情况完全同形**，排查成本高，而那次发布正是为了修「用户升级 dsh 后远程接入被锁死」，卡在这里等于用户继续被挡在门外。

**一次性配置（在 npmjs.com 网页完成，仓库里改不了）**：

| 项目 | 值 |
|---|---|
| 位置 | 包页面 → Settings → Trusted publishing |
| Provider | GitHub Actions |
| Organization or user | `GDWhisper` |
| Repository | `dsh-web-startup-auth` |
| Workflow filename | `publish.yml`（**只写文件名**，不是路径） |
| Environment | 留空（workflow 未声明 environment） |

前置条件（均已满足）：仓库必须**公开**（当前 PUBLIC）；npm CLI **≥ 11.5.1**；发布账号需开启 2FA。

**`publish.yml` 的两处配套设计，改 workflow 时别拆掉**：

- **不写 `registry-url`**：`actions/setup-node` 带 `registry-url` 会往 `.npmrc` 写 `//registry.npmjs.org/:_authToken=${NODE_AUTH_TOKEN}`。已经没有该密钥了，占位符会解析成空——正好把刚去掉的凭证歧义又引回来。改为用 `NPM_CONFIG_REGISTRY` 环境变量固定官方源（本地 `~/.npmrc` 指向的是国内镜像，不能靠"默认值"）。
- **发布前跑「Check trusted publishing prerequisites」**：先断言 npm 版本 ≥ 11.5.1、且 `ACTIONS_ID_TOKEN_REQUEST_URL` 存在（即 `id-token: write` 真的生效）。把「npm 太老」和「权限没给」这两种配置错误直接打成可读的 `::error::`，而不是让它们退化成发布时的 404。

**provenance 不需要 `--provenance`**：npm 检测到 trusted-publishing 声明且包为公开时自动附上。

**发布前必须确认 `package.json` 有 `repository.url`，且指向本仓库**：provenance 会用 OIDC 声明里的仓库去比对 `repository.url`，不一致就拒绝发布——`E422 Unprocessable Entity … Failed to validate repository information: package.json: "repository.url" is "", expected to match "https://github.com/<owner>/<repo>" from provenance`。这个校验**只在 `npm publish` 那一刻由服务端执行**，npm 本身不会在打包/测试阶段提示——**在加入断言之前**，`npm pack`、typecheck、全部单测都不受影响，缺字段要浪费一整个发版周期才发现（v0.1.16 中过一次）。现已由 `tests/package-manifest.spec.ts`「package manifest repository metadata」钉死（删掉 `repository.url` 或指向别的仓库都会失败）；因为 `npm pack` 会先跑 `prepack`（typecheck + test + build），**现在反而会在 `npm pack` 阶段就拦下**——所以那句「本地全绿就能发」只在该断言存在时才成立。

**「发布成功」与「registry 可见」之间有两层延迟，别当成失败**：本流程里 tarball 直链 `/-/<name>-<version>.tgz` 先返回 200，packument（`/<name>?t=…`）几分钟后才出现该版本、`dist-tags.latest` 也随之更新。以 packument 为准。

**发布失败的重试路径**：`publish.yml` 同时支持 `workflow_dispatch`，可直接 `gh workflow run publish.yml --ref main`——它发布 `package.json` 里的版本，不创建 tag。这个入口是必需的：Actions 用的是**触发它那一刻 ref 上的 workflow 定义**，所以"重新打标签"并不总能救回一次失败发布（v0.1.16 就是标签指向的定义还是旧 token 版，重跑等于再失败一次）。前提是 tag 已存在且指向被发布的那个 commit——**这一条已由 workflow 的前置检查强制**（`Check publish prerequisites` 第 3 项，不满足直接 fail）。注意别被 `files` 字段误导：`files` 只含 `lib`/`src`/`cordis.patch.yml`，但 **`package.json` 永远会进 tarball**（版本号、依赖、`dsh` 字段都在里面），`docs`/`AGENTS.md`/`tests` 才是不进产物的。因此 tag 与发布 commit 不一致时，产物与标签是对不上的（v0.1.16 就出现过：tag 在 `e25a57f`、实际发布源 `7d6f75f`，两者打出的 tarball 是 `b81e2b0` vs `9527057`）。

**排查口径**：若发布仍失败，`gh run view <id> --log-failed` 看 `npm error code`——`ENEEDAUTH`/`E401` 多为 npmjs 上 trusted publisher 没配或 repo/workflow 名对不上；`E404` 且本包已存在，基本就是 trusted publisher 未配置成功。

**注意 npm 的处理延迟（很容易误判成发布失败）**：`npm publish` 被接受后，npm 要几分钟才把版本写进 registry 元数据。期间 `npm view dsh-web-startup-auth@<版本>` 报 404、`dist-tags.latest` 仍指向旧版，看上去像"没发上去"。实测 v0.1.10：17:20:23 发布成功，**17:24:31** 才出现在 packument。核对时：

- 等几分钟再看，别在发布后几十秒就下结论——日志里 npm 的原话就是 `Your package is being processed and may take a few minutes to become available.`。
- 以官方 packument 为准（加 cache-buster 绕开 CDN 缓存）：`curl -H 'Cache-Control: no-cache' "https://registry.npmjs.org/dsh-web-startup-auth?t=$(date +%s)"`，核对 `versions`、`time`、`dist-tags` 三处。
- **tarball 直链返回 200、而 packument 里没有该版本 = 仍在处理**，不是故障。此时不要改版本号重发，也不要去找 npm 人工批准。
- 同一次 tag push 偶发触发两条 workflow run 属正常：后一条会因为版本正在处理而报 `E409 Cannot publish over previously staged version`，可忽略，无需清理，也无需改 workflow。

## 检查清单

- [ ] 工作区干净，待发提交明确
- [ ] typecheck / test / build 全绿
- [ ] 版本号已 bump 并提交
- [ ] npmjs.com 上的 trusted publisher 已指向本仓库 + `publish.yml`（换仓库名/改 workflow 文件名后必须同步）
- [ ] main 与 tag 均已推送
- [ ] release notes：带提交编号、无实现细节、双语、参照上一版格式
- [ ] release 已创建，Actions success
