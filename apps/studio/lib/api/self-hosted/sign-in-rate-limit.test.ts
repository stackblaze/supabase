import { beforeEach, describe, expect, it } from 'vitest'

import {
  ACCOUNT_FREE_FAILURES,
  accountKey,
  BASE_DELAY_MS,
  clientIp,
  FORGET_AFTER_MS,
  IP_FREE_FAILURES,
  ipKey,
  MAX_DELAY_MS,
  recordFailure,
  recordSuccess,
  resetSignInRateLimit,
  retryAfterSeconds,
} from './sign-in-rate-limit'

const T0 = 1_800_000_000_000
const account = { key: accountKey('Supabase'), freeFailures: ACCOUNT_FREE_FAILURES }
const ip = { key: ipKey('203.0.113.7'), freeFailures: IP_FREE_FAILURES }

const fail = (times: number, now = T0, keys = [account, ip]) => {
  for (let i = 0; i < times; i++) recordFailure(keys, now)
}

describe('self-hosted sign-in rate limit', () => {
  beforeEach(() => resetSignInRateLimit())

  it('lets the first failures through, then locks the account for 30 s', () => {
    fail(ACCOUNT_FREE_FAILURES)
    expect(retryAfterSeconds([account.key, ip.key], T0)).toBe(0)
    fail(1)
    expect(retryAfterSeconds([account.key, ip.key], T0)).toBe(BASE_DELAY_MS / 1000)
    expect(retryAfterSeconds([ip.key], T0)).toBe(0)
  })

  it('doubles the delay with each further failure, up to the cap', () => {
    fail(ACCOUNT_FREE_FAILURES + 2)
    expect(retryAfterSeconds([account.key], T0)).toBe((2 * BASE_DELAY_MS) / 1000)
    fail(20)
    expect(retryAfterSeconds([account.key], T0)).toBe(MAX_DELAY_MS / 1000)
  })

  it('ends every lockout, and forgets failures after a quiet period', () => {
    fail(ACCOUNT_FREE_FAILURES + 30)
    expect(retryAfterSeconds([account.key], T0 + MAX_DELAY_MS + 1)).toBe(0)
    // Long after the last failure, the account starts over with free attempts.
    const later = T0 + FORGET_AFTER_MS + MAX_DELAY_MS + 1
    fail(1, later)
    expect(retryAfterSeconds([account.key], later)).toBe(0)
  })

  it('matches accounts case-insensitively and ignores surrounding spaces', () => {
    expect(accountKey(' Admin@Example.com ')).toBe(accountKey('admin@example.com'))
  })

  it('locks an IP that fails across many accounts', () => {
    for (let i = 0; i < IP_FREE_FAILURES; i++) {
      recordFailure([ip, { key: accountKey(`user${i}`), freeFailures: ACCOUNT_FREE_FAILURES }], T0)
    }
    expect(retryAfterSeconds([ip.key], T0)).toBe(0)
    recordFailure([ip], T0)
    expect(retryAfterSeconds([ip.key, accountKey('someone-else')], T0)).toBe(30)
  })

  it('clears the counters on success', () => {
    fail(ACCOUNT_FREE_FAILURES)
    recordSuccess([account.key, ip.key])
    fail(ACCOUNT_FREE_FAILURES)
    expect(retryAfterSeconds([account.key, ip.key], T0)).toBe(0)
  })

  it('reads the client address from the gateway headers', () => {
    expect(clientIp({ headers: { 'x-forwarded-for': '203.0.113.7, 10.0.0.2' } })).toBe(
      '203.0.113.7'
    )
    expect(clientIp({ headers: { 'x-real-ip': '198.51.100.1' } })).toBe('198.51.100.1')
    expect(clientIp({ headers: {} })).toBe('unknown')
  })
})
