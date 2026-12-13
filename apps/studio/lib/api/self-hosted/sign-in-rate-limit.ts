import type { NextApiRequest } from 'next'

/**
 * Backoff on failed self-hosted sign-ins (POST /api/self-hosted/login).
 *
 * Failures are counted per client IP and per account (the dashboard username, or the
 * email of an Auth user). The first few failures are free; after that each further
 * failure locks the IP or account out for a delay that doubles, up to a cap:
 *
 * - account: 5 free failures, then 30 s, 1 min, 2 min, … up to 15 min
 * - IP:      20 free failures (it may be shared, e.g. an office NAT), same delays
 *
 * While locked out the route answers 429 with `Retry-After`, without checking the
 * password, so guessing during a lockout costs nothing but time. A lockout always ends;
 * failures are forgotten 15 min after the last one, and a successful sign-in clears
 * the account's and the IP's counters. Nothing is ever locked for good.
 *
 * State is in memory, per Studio process: a restart forgets it, and with several
 * replicas each keeps its own counts (Studio runs as one replica on StackBlaze).
 * The client IP is the first address in X-Forwarded-For, as set by the gateway.
 */
export const ACCOUNT_FREE_FAILURES = 5
export const IP_FREE_FAILURES = 20
export const BASE_DELAY_MS = 30_000
export const MAX_DELAY_MS = 15 * 60_000
/** Failures are forgotten this long after the last one. */
export const FORGET_AFTER_MS = 15 * 60_000
const MAX_ENTRIES = 10_000

type Entry = { failures: number; lockedUntil: number; lastFailure: number }

const entries = new Map<string, Entry>()

function prune(now: number) {
  for (const [key, entry] of entries) {
    if (now - entry.lastFailure > FORGET_AFTER_MS && entry.lockedUntil <= now) entries.delete(key)
  }
}

function current(key: string, now: number): Entry | undefined {
  const entry = entries.get(key)
  if (!entry) return undefined
  if (now - entry.lastFailure > FORGET_AFTER_MS && entry.lockedUntil <= now) {
    entries.delete(key)
    return undefined
  }
  return entry
}

export const accountKey = (account: string) => `account:${account.trim().toLowerCase()}`
export const ipKey = (ip: string) => `ip:${ip}`

/** The client's address as the gateway saw it. */
export function clientIp(req: Pick<NextApiRequest, 'headers'>): string {
  const forwarded = String(req.headers['x-forwarded-for'] ?? '')
    .split(',')[0]
    .trim()
  return forwarded || String(req.headers['x-real-ip'] ?? '').trim() || 'unknown'
}

/** Seconds until every given key may try again; 0 when none is locked. */
export function retryAfterSeconds(keys: string[], now = Date.now()): number {
  let until = 0
  for (const key of keys) until = Math.max(until, current(key, now)?.lockedUntil ?? 0)
  return until > now ? Math.ceil((until - now) / 1000) : 0
}

/** Counts a failed sign-in against each key, locking any that ran out of free failures. */
export function recordFailure(keys: { key: string; freeFailures: number }[], now = Date.now()) {
  if (entries.size > MAX_ENTRIES) prune(now)
  for (const { key, freeFailures } of keys) {
    const entry = current(key, now) ?? { failures: 0, lockedUntil: 0, lastFailure: now }
    entry.failures += 1
    entry.lastFailure = now
    const over = entry.failures - freeFailures
    if (over > 0) {
      const delay = Math.min(BASE_DELAY_MS * 2 ** Math.min(over - 1, 20), MAX_DELAY_MS)
      entry.lockedUntil = now + delay
    }
    entries.set(key, entry)
  }
}

export function recordSuccess(keys: string[]) {
  for (const key of keys) entries.delete(key)
}

/** For tests. */
export function resetSignInRateLimit() {
  entries.clear()
}
