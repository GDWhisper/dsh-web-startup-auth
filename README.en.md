<div align="center">

<img src="https://raw.githubusercontent.com/GDWhisper/dsh-web-startup-auth/main/icon.svg" alt="dsh-web-startup-auth" width="84" height="84" />

<h1>dsh-web-startup-auth</h1>

<p><b>Add login authentication to dsh web for safe remote access</b></p>

<p>
  <a href="https://www.npmjs.com/package/dsh-web-startup-auth"><img alt="npm" src="https://img.shields.io/npm/v/dsh-web-startup-auth?style=flat-square&color=4d6bfe" /></a>
  <a href="https://www.npmjs.com/package/dsh-web-startup-auth"><img alt="npm monthly downloads" src="https://img.shields.io/npm/dm/dsh-web-startup-auth?style=flat-square&color=10b981" /></a>
  <a href="https://www.npmjs.com/package/dsh-web-startup-auth"><img alt="npm total downloads" src="https://img.shields.io/npm/dt/dsh-web-startup-auth?style=flat-square&color=0ea5e9" /></a>
  <a href="./LICENSE"><img alt="License: MIT" src="https://img.shields.io/badge/license-MIT-blue?style=flat-square" /></a>
  <img alt="dsh peer range" src="https://img.shields.io/badge/dsh-%E2%89%A50.1.7--rc.1%20%3C0.5.0-64748b?style=flat-square" />
</p>

<p>
  <a href="./README.md">简体中文</a> · <b>English</b>
</p>

<p>
  <a href="#features">Features</a> ·
  <a href="#install">Install</a> ·
  <a href="#quick-start">Quick Start</a> ·
  <a href="#faq">FAQ</a> ·
  <a href="#security-notes">Security</a> ·
  <a href="./docs/agent/architecture.md">Docs</a>
</p>

</div>

```sh
dsh plugin --profile web add dsh-web-startup-auth@latest
```

![Login page](docs/login-page.png)

> Tracks only the official dsh `next` channel (not `alpha`). Current baseline: **0.4.0-rc.1** (smoke-tested compatible with **0.4.0-rc.2**), peer range `>=0.1.7-rc.1 <0.5.0-0`; one artifact supports both dsh 0.2.2 and 0.2.3+. See [docs/upgrade-dsh-0.2.0-playbook.md](docs/upgrade-dsh-0.2.0-playbook.md).

---

## Features

Replaces the stock [DSH (DeepSeek Harness)](https://github.com/deepseek-ai/deepseek-harness) web launcher's hard rejection of non-loopback binds and adds login/registration, session auth, and remote operations.

<table>
  <tr>
    <td width="50%" valign="top">
      <b>Remote &amp; IPv6 Binding</b><br />
      Allows <code>--host 0.0.0.0</code>, <code>::</code>, and concrete IP literals with automatic LAN trusted-host derivation. Passes through <code>--public-url</code> and <code>--tls-cert</code> / <code>--tls-key</code> on dsh &ge; 0.2.1 (<a href="./docs/agent/ipv6-bind.md">docs</a>).
    </td>
    <td width="50%" valign="top">
      <b>Login &amp; Sessions</b><br />
      First remote visit guides admin registration; genuine loopback is password-free by default with an optional local-login switch. Issues signed <code>dsh_sid</code> cookies carrying a session id, backed by a server-side session ledger for per-device sign-out and secret-rotation invalidation; 3–180 days with light/dark theme support (<a href="./docs/agent/auth-mechanics.md">docs</a> · <a href="./docs/agent/remote-access.md">session ledger</a>).
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <b>Two-Layer API Protection</b><br />
      Default-deny route wrapping plus the upstream <code>connection/request</code> gate. Exempts host <code>auth: 'anonymous'</code> handler/upgrade routes, and bridges native <code>dsh-auth-*</code> cookies and <code>crypto.randomUUID</code>.
    </td>
    <td width="50%" valign="top">
      <b>Settings "Remote &amp; Auth" Tab</b><br />
      Provides four sub-tabs — Account &amp; Security, Remote Access, Updates &amp; Service, and Logs — for credentials, session lifetime, remote onboarding, updates, restart/stop, structured event logs, and version info. On dsh 0.3.0+, the official Settings &rarr; Remote connection entry stays visible with a takeover notice from Remote &amp; Auth and a temporary Unlock button to view the official panel (restored on leaving settings or reload) (<a href="./docs/agent/settings-section.md">docs</a>).
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <b>Remote Access &amp; Device Management</b><br />
      Offers access URLs, one-time QR codes / login links (valid for 2 minutes, single use), device pairing requests with admin approval, and a device list with per-device sign-out (legacy sessions and loopback browsers are adopted automatically). When official Device Hub is available on dsh 0.4.0+, managed non-loopback sessions and pending pairings are synced with Client Hints device metadata and linked sign-out (<a href="./docs/agent/remote-access.md">remote access</a>).
    </td>
    <td width="50%" valign="top">
      <b>Bilingual UI (EN / ZH)</b><br />
      The login page, all four settings sub-tabs, the takeover notice, and server API errors support both English and Chinese, automatically following the DSH locale setting or browser preference with no extra setup.
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <b>Service Control &amp; DSH Upgrade</b><br />
      Supports one-click updates for this plugin and the global <code>@deepseek-ai/dsh</code> CLI (storage backup, background install, health check, rollback attempted on failure; Node range mismatch is a non-blocking warning), plus one-click restart / stop for <code>dsh web</code> in self-respawn or supervisor mode. Ships <code>dsh web status</code>, <code>dsh web stop</code>, duplicate-start detection, and bounded log rotation (<a href="./docs/agent/dsh-upgrade.md">upgrade docs</a>).
    </td>
    <td width="50%" valign="top">
      <b>Rate Limiting &amp; Puzzle Toy</b><br />
      Per-IP throttling plus global exponential backoff. Also ships an optional slider puzzle — <b>purely decorative, not a security boundary</b> (<a href="./docs/agent/human-verification.md">notes</a>).
    </td>
  </tr>
</table>

---

## Install

This plugin is a DSH **bundle**; its patch layer activates automatically after installation with no manual config editing.

<table>
  <tr>
    <td width="50%" valign="top">
      <b>Option 1: official UI (recommended)</b><br /><br />
      Open <b>Plugins → Add plugin</b> in DSH's sidebar, enter <code>dsh-web-startup-auth</code>, install, and restart <code>dsh web</code>.<br /><br />
      <sub>DSH keeps a 24-hour safety window on npm; pass an explicit version to get a just-published release immediately, e.g. <code>dsh-web-startup-auth@0.3.0</code>.</sub>
    </td>
    <td width="50%" valign="top">
      <b>Option 2: npm</b><br /><br />
      <code>dsh plugin --profile web add dsh-web-startup-auth@latest</code><br /><br />
      <sub>Re-run to upgrade (<b>always pass <code>@latest</code></b>, or the package manager pins the initial version).<br />Remove: <code>dsh plugin --profile web remove dsh-web-startup-auth</code></sub>
    </td>
  </tr>
</table>

<details>
<summary><b>Other install options</b> (dsh-market / from source / version range)</summary>

### dsh-market plugin market

```sh
dsh plugin --profile web add dshmarket
```

Restart `dsh web`, open **Plugins → Plugin Market** (**Settings → Plugin Market** on older hosts), search `dsh-web-startup-auth`, install in one click, and restart; DSH Desktop ships with this market built in. Its catalog comes from [awesome-dsh-plugin](https://awesome-dsh-plugin.com) (refreshed daily) — use npm if not listed yet.

### From source

```sh
git clone https://github.com/GDWhisper/dsh-web-startup-auth.git
cd dsh-web-startup-auth
npm install && npm run build
dsh plugin --profile web add .
```

- `dsh plugin` forwards to pnpm and requires `--profile <name>`; `add .` mounts the current directory via `link:`. Rebuild (`npm run build`) and restart `dsh web` after source changes.
- Do **not** stack `--patch` on top of an installed bundle, or the plugin will be inserted twice.
- Supports dsh `>=0.1.7-rc.1 <0.5.0-0`. Outside this range dsh skips the bundle and prints the reason in the startup log.

</details>

---

## Quick Start

```sh
dsh web --host 0.0.0.0                                          # Listen on all IPv4 interfaces
dsh web --host :: --port 8080                                   # Dual-stack IPv6 listener
dsh web --host 192.168.1.5                                      # Specific LAN IP
dsh web --host 0.0.0.0 --trusted-host example.com               # Reverse proxy / custom domain
dsh web --host 0.0.0.0 --tls-cert cert.pem --tls-key key.pem    # Enable HTTPS (dsh 0.2.1+)
```

<table>
  <tr>
    <td width="50%" valign="top">
      <b>1. First Registration &amp; Login</b>
      <ol>
        <li>Open <code>http://&lt;host-ip&gt;:&lt;port&gt;/</code> in a browser (bracket IPv6 addresses, e.g. <code>http://[::1]:&lt;port&gt;/</code>).</li>
        <li>A remote first visit redirects to <code>/login</code> to create the admin account; loopback skips login by default, so open <code>/login</code> manually or use the settings banner.</li>
        <li>Forgot password? Run <code>dsh --profile web auth-reset</code> locally (supports <code>--password</code> / <code>--username</code> and rotates the session secret), or delete <code>$DSH_HOME/web-auth.json</code> and restart (does not affect session history).</li>
      </ol>
    </td>
    <td width="50%" valign="top">
      <b>2. Daily Management &amp; CLI</b>
      <ol>
        <li>Open <b>Settings &rarr; Remote &amp; Auth</b> to manage credentials, session lifetime, remote access (QR / pairing / devices), the puzzle toggle, plugin &amp; DSH upgrades, restart/stop, and event logs.</li>
        <li>Check status: <code>dsh web status</code> (or <code>--json</code>; exits <code>0</code> when running, else <code>1</code>).</li>
        <li>Stop server: <code>dsh web stop</code> (sends <code>SIGTERM</code>, waits 8 s); pass <code>--force</code> to escalate to <code>SIGKILL</code>.</li>
      </ol>
    </td>
  </tr>
</table>

<details>
<summary><b>Environment Variables &amp; Runtime Files</b> (defaults live under <code>$DSH_HOME</code>, falling back to <code>~/.dsh</code>)</summary>

| Variable | Default path / value | Purpose |
| --- | --- | --- |
| `DSH_WEB_AUTH_FILE` | `$DSH_HOME/web-auth.json` | Admin credentials (scrypt), session secret, and policy settings (mode `0600`) |
| `DSH_WEB_RESTART_MODE` | `self-respawn` | Restart mode: `self` / `respawn` / `self-respawn` for self-respawn; `exit` / `supervisor` for exit-code supervision |
| `DSH_WEB_RESTART_EXIT_CODE` | `75` | Exit code for supervisor mode (`0–255`); setting this when mode is unset selects supervisor mode |
| `DSH_WEB_PID_FILE` | `$DSH_HOME/web-server.pid` | Numeric PID of the running server |
| `DSH_WEB_META_FILE` | `$DSH_HOME/web-server.json` | Runtime metadata (PID, host, port, protocol, start time, log path) |
| `DSH_WEB_LOG_FILE` | `$DSH_HOME/web-server.log` | Redirected stdout/stderr only for `self-respawn` background processes (auto-rotated) |
| `DSH_WEB_ACTIVE_LOG_FILE` | Internal runtime marker | Marks the active `web-server.log` path for the running process |
| `DSH_WEB_EVENT_LOG_FILE` | `$DSH_HOME/web-auth-events.jsonl` | Plugin-only structured event log (foreground &amp; background, redacted, auto-rotated) |
| `DSH_WEB_UPGRADE_FILE` | `$DSH_HOME/web-dsh-upgrade.json` | DSH host upgrade journal (atomic write, mode `0600`; phase, versions, worker PID, rollback outcome; pre-upgrade storage backup lives at derived `<path>.storage-backup` and is removed on ack, except after `rollback-failed` where it is kept for manual recovery) |
| `DSH_WEB_UPGRADE_LOG_FILE` | `$DSH_HOME/web-dsh-upgrade.log` | DSH host upgrade worker log (phases, installer output, failure diagnostics) |

The session ledger `web-auth-sessions.json` (mode `0600`, storing only session digests and device metadata) lives alongside `DSH_WEB_AUTH_FILE` and has no separate environment variable.

</details>

---

## FAQ

<details>
<summary><b>How do I set up the admin account locally?</b></summary>

Loopback access skips login by default and does not redirect to `/login`. Open `http://127.0.0.1:<port>/login` manually to register, or click "Go set up an admin account" in **Settings &rarr; Remote &amp; Auth**. `dsh --profile web auth-reset` only updates an existing account and **cannot** create the first one.

</details>

<details>
<summary><b>An endpoint returns 403 — is this plugin blocking it?</b></summary>

Auth failures from this plugin **only return 401 or redirect to `/login`, never 403**. Check the response body:

| Response body | Source | What to do |
| --- | --- | --- |
| 401 or redirect to `/login` | This plugin (invalid session) | Sign in again |
| Plain text `forbidden` | Upstream dsh Host trust fence | Ensure the reverse proxy preserves the real `Host`; add `--trusted-host <domain>` if needed |
| `{"error":"request-not-trusted"}` | Third-party plugin loopback guard | See next item |
| `transport failure ... HTTP 403` | Third-party plugin loopback guard | See next item |

</details>

<details>
<summary><b>Third-party plugins (e.g. dsh-im, dsh-workbuddy-connect) return 403 on the LAN?</b></summary>

Those plugins enforce their own loopback restriction on routes this plugin does not guard. For `dsh-im`, add `rpcAuthority: trusted-host` in your profile `cordis.patch.yml` (newer versions allow it by default); for plugins without a toggle, open an issue upstream. Temporary workaround via SSH port forward:

```sh
ssh -L 3080:127.0.0.1:3080 user@<server-IP>
```

Then browse to `http://127.0.0.1:3080`. Traffic will be treated as local access — **do not use on untrusted networks**.

</details>

<details>
<summary><b>Forgot password or want to change the username?</b></summary>

```sh
dsh --profile web auth-reset                         # interactive password reset
dsh --profile web auth-reset --password <new-pwd>    # non-interactive password reset
dsh --profile web auth-reset --username <new-user>   # change / repair username
```

Each rotates the session secret, signing out all browsers. As a fallback, delete `$DSH_HOME/web-auth.json` and restart to re-register — `~/.dsh/sessions/` history is untouched.

</details>

<details>
<summary><b>Plugin behaves oddly after upgrading dsh?</b></summary>

npm installs can upgrade from **Settings &rarr; Remote &amp; Auth &rarr; Updates &amp; Service** and restart, or re-run `dsh plugin --profile web add dsh-web-startup-auth@latest`. Source installs must run `npm run build` and restart. If the startup log prints `skipped`, the running dsh is outside `>=0.1.7-rc.1 <0.5.0-0`.

</details>

<details>
<summary><b>How do I upgrade DSH itself remotely and restart?</b></summary>

Open **Settings &rarr; Remote &amp; Auth &rarr; Updates &amp; Service &rarr; DSH upgrade**, check for updates, and confirm. The plugin writes a journal and starts a detached background worker: after the old process exits, it **first backs up the storage files in `$DSH_HOME/storages/`** (workspaces, schedules, etc.), installs the target version globally with npm or pnpm, launches the new server with the original arguments and port, and requires two consecutive successful `/api/auth/about` health checks with a matching host version (`hostVersion`). Install, launch, or health-check failures trigger an automatic rollback attempt **including restoring those storage backups**; if rollback or storage restoration fails, the card says terminal recovery is required and shows the backup directory. Acknowledging the result ("Got it") normally removes the retained backup; after a `rollback-failed` outcome it only closes the banner and keeps the backup directory for manual file recovery (as stated in the banner, delete the `.storage-backup` directory yourself once recovery is complete). Keep the browser open during the upgrade; the page reloads itself once the service is back and shows the result.

This requires `self-respawn` mode, a fixed port (`--port 0` on the CLI and `webserver.config.port: 0` in the profile are both refused), a global npm/pnpm install that is not a `link:` install, and a readable current host version (`hostVersion`, verified by health checks). The target must be within this plugin's declared compatibility range and the old version must still be available in the registry for rollback (hard gates). The target's `engines.node` range (officially declared range, e.g. `^24.22.3 || >=26.13.1` for DSH 0.3.0-rc.5 / 0.4.0) is an **advisory warning only, not a gate**: when the running server's Node is outside it, the card shows a brief yellow warning stating the declared range and current version, that the official range is not enforced and upgrade may proceed, and that upgrade reuses the current process's Node binary (switching nvm in a shell has no effect until this service is restarted); confirming proceeds with the upgrade. When a hard gate is not met the card states why and neither modifies packages nor restarts anything: for plugin incompatibility it pre-checks plugin releases in the same registry order as the plugin-update card (and recognizes link/source installs instead of suggesting an online plugin upgrade), suggesting a plugin upgrade only when the release the card would actually install supports the target DSH. See [docs/agent/dsh-upgrade.md](docs/agent/dsh-upgrade.md) for the implementation and state machine.

</details>

<details>
<summary><b>Settings panel unavailable or redirect loop?</b></summary>

Usually caused by an outdated install or stale cookies. Re-run `dsh plugin --profile web add dsh-web-startup-auth@latest` (keep `@latest`), restart `dsh web`, and clear the site's cookies.

</details>

<details>
<summary><b>Can the slider puzzle stop scripts?</b></summary>

No. The answer is drawn directly in the image and can be read in ~30 lines of code. See [docs/agent/human-verification.md](docs/agent/human-verification.md) — treat it as a toy, not a security boundary.

</details>

---

## Security Notes

- **Transport encryption**: This plugin does not encrypt HTTP traffic; place it behind an HTTPS reverse proxy on untrusted networks, or pass `--tls-cert` / `--tls-key` on dsh &ge; 0.2.1 (cookies automatically gain `; Secure` under TLS).
- **Per-session revocation**: New `dsh_sid` cookies carry a session id validated by a server-side ledger; sign-out and per-device sign-out in Remote Access revoke that session immediately and close its active WebSockets. Legacy signed cookies remain accepted until they expire and are adopted into the device list when the Remote Access panel is opened or the browser reconnects its WebSocket (a deferred session appears first; if it is revoked before the browser receives the new cookie, reconnecting with the old cookie adopts it again until the cookie is replaced or expires). While "require login for loopback" is off, loopback browsers are also listed and tagged 本机免登录 (loopback bypass) and cannot be signed out from the device list until that switch is enabled. Changing the password/username or running `auth-reset` rotates the secret and clears the ledger, invalidating all old sessions at once (the settings UI's password/username changes also close active connections; the CLI `auth-reset` only rotates the secret, so already-open WebSockets survive until the next ledger sync or process restart).
- **One-time login invitations**: Owners generate them in Remote Access; they last two minutes by default and can be redeemed once. The token stays in the URL fragment, and the server stores only its digest, never log or persist the token. Creating/cancelling requires an authenticated same-origin JSON request; redemption is anonymous but requires the valid token.
- **First-registration window**: Anyone can register the admin account before credentials exist, so complete setup before exposing the server to untrusted networks.
- **Rate limiting &amp; password rule**: Registration requires at least 8 characters; login, password change, and username change share per-IP throttling (5 failures / 10 min &rarr; 30 s lock) and global exponential backoff (capped at 5 min, loopback exempt).
- **Two-layer API gate**: Protected routes default-deny at registration and behind the upstream `connection/request` gate; only host-declared `auth: 'anonymous'` handler/upgrade routes validate callers themselves.
- **Reverse proxies &amp; `--trusted-host`**: Proxies must forward the real `Host` (hard-coding `127.0.0.1` bypasses login for all traffic), and `X-Forwarded-For` is ignored; `--trusted-host` feeds upstream's Host fence only and never skips auth.
- **Permissions &amp; hashing**: Passwords use Node's built-in `scryptSync`; credential, session-ledger, and log files are stored with mode `0600` inside `0700` directories. See [Auth Mechanics](docs/agent/auth-mechanics.md), [Remote Access](docs/agent/remote-access.md), and [Native Auth Bridge](docs/agent/native-auth-bridge.md) for details.

---

## Development

```sh
npm install
npm run typecheck   # tsc --noEmit
npm test            # vitest run tests
npm run build       # clean lib/ and run tsc + tsdown
```

---

<div align="center">
  <p>
    <a href="./docs/agent/architecture.md">Architecture</a> ·
    <a href="./docs/agent/auth-mechanics.md">Auth Mechanics</a> ·
    <a href="./docs/agent/ipv6-bind.md">IPv6 Bind</a> ·
    <a href="./docs/agent/settings-section.md">Settings Panel</a> ·
    <a href="./docs/agent/remote-access.md">Remote Access</a> ·
    <a href="./docs/agent/dsh-upgrade.md">DSH Upgrade</a> ·
    <a href="./docs/agent/human-verification.md">Slider &amp; Rate Limit</a> ·
    <a href="./AGENTS.md">AGENTS.md</a> ·
    <a href="./LICENSE">MIT License</a>
  </p>
  <sub>Built for <a href="https://github.com/deepseek-ai/deepseek-harness">DeepSeek Harness</a> · Also check out <a href="https://github.com/GDWhisper/OmniTerm">Omniterm</a>, an IDE built for the Agent era</sub>
</div>
