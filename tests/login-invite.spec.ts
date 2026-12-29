import { describe, expect, it } from 'vitest'
import { LOGIN_INVITE_TTL_MS, LoginInviteStore } from '../src/login-invite.ts'

describe('LoginInviteStore', () => {
  it('issues one invitation and consumes it exactly once', () => {
    let now = 1_000
    const store = new LoginInviteStore(() => now)
    const invite = store.create()
    expect(invite.expiresAt).toBe(now + LOGIN_INVITE_TTL_MS)
    expect(invite.token).toMatch(/^[A-Za-z0-9_-]{40,}$/)
    expect(store.redeem(invite.token)).toBe('ok')
    expect(store.redeem(invite.token)).toBe('invalid')
  })

  it('replaces the previous invitation instead of keeping both alive', () => {
    const store = new LoginInviteStore()
    const first = store.create()
    const second = store.create()
    expect(store.redeem(first.token)).toBe('invalid')
    expect(store.redeem(second.token)).toBe('ok')
  })

  it('expires an invitation and reports expiry', () => {
    let now = 1_000
    const store = new LoginInviteStore(() => now)
    const invite = store.create(500)
    now += 500
    expect(store.redeem(invite.token)).toBe('expired')
    expect(store.redeem(invite.token)).toBe('invalid')
  })

  it('does not consume the live invitation on a wrong token', () => {
    const store = new LoginInviteStore()
    const invite = store.create()
    expect(store.redeem('wrong-token')).toBe('invalid')
    expect(store.redeem(invite.token)).toBe('ok')
  })

  it('supports explicit cancellation', () => {
    const store = new LoginInviteStore()
    const invite = store.create()
    store.cancel()
    expect(store.redeem(invite.token)).toBe('invalid')
  })
})
