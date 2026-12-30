import { describe, expect, it } from 'vitest'
import { deviceMeta } from '../src/client/remote-access-panel.tsx'

const format = (ms: number): string => `t${ms}`

describe('remote access device row', () => {
  const base = { current: false, createdAt: 1_000, expiresAt: 86_401_000 }

  it('shows the login time and cookie expiry for a normal session', () => {
    expect(deviceMeta({ ...base }, format)).toBe('其他设备 · 最近登录 t1000 · 到期 t86401000')
    expect(deviceMeta({ ...base, current: true }, format)).toBe('当前浏览器 · 最近登录 t1000 · 到期 t86401000')
    expect(deviceMeta({ ...base, origin: 'legacy' }, format)).toBe('其他设备 · 最近登录 t1000 · 到期 t86401000')
  })

  it('never shows a cookie expiry or login time for a loopback row', () => {
    const text = deviceMeta({ ...base, origin: 'loopback' }, format)
    expect(text).toBe('本机浏览器 · 记录于 t1000 · 免登录不设到期时间')
    expect(text).not.toContain('到期 t')
    expect(text).not.toContain('最近登录')
    expect(deviceMeta({ ...base, current: true, origin: 'loopback' }, format))
      .toBe('当前浏览器 · 记录于 t1000 · 免登录不设到期时间')
  })
})
