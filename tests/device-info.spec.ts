import { describe, expect, it } from 'vitest'
import {
  deriveDeviceId,
  mergeDeviceInfo,
  parseDeviceHeaders,
  shortVersion,
} from '../src/device-info.ts'

describe('device-info', () => {
  it('prefers Chromium high-entropy Client Hints and maps Windows 11 version', () => {
    const info = parseDeviceHeaders({
      'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36',
      'sec-ch-ua-full-version-list': '"Not(A:Brand";v="99.0.0.0", "Google Chrome";v="131.0.6778.85"',
      'sec-ch-ua-platform': '"Windows"',
      'sec-ch-ua-platform-version': '"15.0.0"',
      'sec-ch-ua-mobile': '?0',
    })
    expect(info).toEqual({
      browser: 'Chrome',
      browserVersion: '131.0.6778.85',
      platform: 'Windows',
      platformVersion: '11',
      kind: 'desktop',
    })
  })

  it('extracts Android model from Client Hints and marks phone kind', () => {
    const info = parseDeviceHeaders({
      'user-agent': 'Mozilla/5.0 (Linux; Android 14; K) AppleWebKit/537.36 Chrome/130.0.0.0 Mobile Safari/537.36',
      'sec-ch-ua-platform': '"Android"',
      'sec-ch-ua-platform-version': '"14.0.0"',
      'sec-ch-ua-model': '"Pixel 9"',
      'sec-ch-ua-mobile': '?1',
    })
    expect(info.model).toBe('Pixel 9')
    expect(info.platform).toBe('Android')
    expect(info.platformVersion).toBe('14.0.0')
    expect(info.kind).toBe('phone')
  })

  it('falls back cleanly to User-Agent for Safari on iPhone and iPad', () => {
    const iphone = parseDeviceHeaders({
      'user-agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 Version/18.2 Mobile/15E148 Safari/604.1',
    })
    expect(iphone).toEqual({
      browser: 'Safari',
      browserVersion: '18.2',
      platform: 'iOS',
      platformVersion: '18.2',
      model: 'iPhone',
      kind: 'phone',
    })

    const ipad = parseDeviceHeaders({
      'user-agent': 'Mozilla/5.0 (iPad; CPU OS 17_5 like Mac OS X) AppleWebKit/605.1.15 Version/17.5 Safari/604.1',
    })
    expect(ipad.kind).toBe('tablet')
    expect(ipad.model).toBe('iPad')
  })

  it('ignores placeholder 0.0.0 versions and grease brands', () => {
    const info = parseDeviceHeaders({
      'user-agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/129.0.0.0 Safari/537.36',
      'sec-ch-ua': '"Not A;Brand";v="24", "Chromium";v="129"',
      'sec-ch-ua-platform-version': '"0.0.0"',
      'sec-ch-ua-model': '""',
    })
    expect(info.browser).toBe('Chromium')
    expect(info.platformVersion).toBeUndefined()
    expect(info.model).toBeUndefined()
  })

  it('merges richer fields without discarding existing matching metadata', () => {
    expect(mergeDeviceInfo(
      { browser: 'Chrome', platform: 'Android', platformVersion: '14.0.0', model: 'Pixel 9', kind: 'phone' },
      { browser: 'Chrome', browserVersion: '131.0.6778.85', platform: 'Android' },
    )).toEqual({
      browser: 'Chrome',
      browserVersion: '131.0.6778.85',
      platform: 'Android',
      platformVersion: '14.0.0',
      model: 'Pixel 9',
      kind: 'phone',
    })
  })

  it('derives deterministic UUIDv8 device ids and formats short versions', () => {
    const id1 = deriveDeviceId('session', 'abc')
    const id2 = deriveDeviceId('session', 'abc')
    const id3 = deriveDeviceId('pairing', 'abc')
    expect(id1).toBe(id2)
    expect(id1).not.toBe(id3)
    expect(id1).toMatch(/^[a-f0-9]{8}-[a-f0-9]{4}-8[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/)
    expect(shortVersion('131.0.6778.85')).toBe('131')
    expect(shortVersion('18.2.1')).toBe('18.2')
    expect(shortVersion('11')).toBe('11')
  })

  it('does not mix Brave Client-Hint brand with Chrome UA version, and maps Windows 10', () => {
    const brave = parseDeviceHeaders({
      'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36',
      'sec-ch-ua': '"Not(A:Brand";v="99", "Brave";v="130", "Chromium";v="131"',
      'sec-ch-ua-platform': '"Windows"',
      'sec-ch-ua-platform-version': '"10.0.0"',
    })
    expect(brave.browser).toBe('Brave')
    expect(brave.browserVersion).toBe('130')
    expect(brave.platformVersion).toBe('10')
  })

  it('does not let generic browser kind downgrade a concrete device kind', () => {
    expect(mergeDeviceInfo(
      { browser: 'Safari', platform: 'iOS', model: 'iPhone', kind: 'phone' },
      { kind: 'browser' },
    )).toEqual({
      browser: 'Safari',
      platform: 'iOS',
      model: 'iPhone',
      kind: 'phone',
    })
    // Switching browser drops the previous browser's version.
    expect(mergeDeviceInfo(
      { browser: 'Chrome', browserVersion: '131.0', platform: 'Windows', platformVersion: '11', kind: 'desktop' },
      { browser: 'Microsoft Edge', platform: 'Windows' },
    )).toEqual({
      browser: 'Microsoft Edge',
      platform: 'Windows',
      platformVersion: '11',
      kind: 'desktop',
    })
  })
})
