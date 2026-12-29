/**
 * Takeover panel for the official “Remote connection” settings section.
 *
 * Replacing the official content slot keeps the official navigation entry
 * visible while this package owns the remote-access flow. The official
 * Device management extension is shadowed in its list slot by
 * `EmptyRemoteConnectionExtension`; this component stays purely presentational.
 */

import type { ReactElement } from 'react'

/**
 * Render the takeover notice in place of the official Remote connection panel.
 * @returns The visible substitution for the official settings content.
 */
export function RemoteConnectionTakeover(): ReactElement {
  return (
    <section
      className="dsh-wsa-rc-takeover"
      aria-labelledby="dsh-wsa-rc-takeover-title"
    >
      <span className="dsh-wsa-rc-takeover-icon" aria-hidden="true">
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none">
          <rect x="5" y="10" width="14" height="10" rx="2.5" stroke="currentColor" strokeWidth="1.5" />
          <path d="M8.5 10V7.5a3.5 3.5 0 0 1 7 0V10" stroke="currentColor" strokeWidth="1.5" />
          <circle cx="12" cy="15" r="1.2" fill="currentColor" />
        </svg>
      </span>
      <div className="dsh-wsa-rc-takeover-body">
        <h2 id="dsh-wsa-rc-takeover-title" className="dsh-wsa-rc-takeover-title">
          远程功能已被本插件接管
        </h2>
        <p className="dsh-wsa-rc-takeover-copy">
          官方「远程连接」入口已在此实例停用；访问地址、一次性二维码/登录链接与设备管理已由本插件在「远程&amp;认证 → 远程访问」提供。官方配对申请暂未迁移。
        </p>
        <p className="dsh-wsa-rc-takeover-note">
          此入口仅保留说明，不再提供操作。
        </p>
      </div>
    </section>
  )
}
