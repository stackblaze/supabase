import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { OnUrlUpdateFunction } from 'nuqs/adapters/testing'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { PlatformPitr } from './PlatformPitr'
import { customRender } from '@/tests/lib/custom-render'

// Noon UTC, so the window and the chosen time fall on one calendar day in any time zone.
const NOW = new Date('2026-12-14T12:00:00Z')

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

function mockPitrApi() {
  const posted: unknown[] = []
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    if (!String(input).endsWith('/api/self-hosted/backups/pitr')) return json({}, 404)
    if (init?.method === 'POST') {
      posted.push(JSON.parse(String(init.body)))
      return json({ ok: true, message: 'Restoring' }, 202)
    }
    return json({
      instance: 'supabase-api-supabase-postgresql-z1ub',
      displayName: 'supabase-api-supabase-postgresql',
      available: true,
      unavailableReason: null,
      enabled: true,
      retentionDays: 7,
      retentionChoices: [7, 14, 28],
      maxRetentionDays: 30,
      walArchiving: { healthy: true, lastArchivedTime: null, lastFailedTime: null },
      firstRecoverableTime: '2026-12-14T09:00:00Z',
      lastRecoverableTime: '2026-12-14T11:59:00Z',
      lastBaseBackupTime: '2026-12-14T09:00:00Z',
      archiveKeptUntil: null,
      restores: [],
      restoredFrom: null,
    })
  })
  return { posted }
}

const restoredTo = () => screen.getByText('Database will be restored to:').nextElementSibling

describe('PlatformPitr restore time', () => {
  beforeEach(() => {
    window.localStorage.clear()
    vi.useFakeTimers({ toFake: ['Date'], now: NOW })
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('keeps the time the user entered when the page remounts', async () => {
    const user = userEvent.setup()
    const { posted } = mockPitrApi()
    let searchParams = new URLSearchParams()
    const onUrlUpdate: OnUrlUpdateFunction = (e) => {
      searchParams = e.searchParams
    }
    const first = customRender(<PlatformPitr />, { nuqs: { onUrlUpdate } })

    await user.click(await screen.findByRole('button', { name: 'Start a restore' }))
    // 30 minutes before "now", in the browser's time zone.
    const target = new Date(NOW.getTime() - 30 * 60 * 1000)
    for (const [name, value] of [
      ['Hours', target.getHours()],
      ['Minutes', target.getMinutes()],
    ] as const) {
      const box = screen.getByRole('textbox', { name })
      await user.clear(box)
      await user.type(box, String(value).padStart(2, '0'))
      await user.tab()
    }
    const chosen = restoredTo()?.textContent
    const hhmm = [target.getHours(), target.getMinutes()].map((n) => String(n).padStart(2, '0'))
    expect(chosen).toContain(`${hhmm.join(':')}:00`)
    expect(searchParams.get('restoreTo')).toBe(String(target.getTime() / 1000))

    // The layout re-renders once branches and lints load, remounting the page.
    first.unmount()
    vi.setSystemTime(new Date(NOW.getTime() + 60 * 1000))
    customRender(<PlatformPitr />, { nuqs: { searchParams, onUrlUpdate } })

    await waitFor(() => expect(restoredTo()?.textContent).toBe(chosen))
    await user.click(screen.getByRole('button', { name: 'Continue' }))
    await user.click(screen.getByRole('button', { name: 'I understand, begin restore' }))
    await waitFor(() => expect(posted).toEqual([{ targetTime: target.toISOString() }]))
    expect(searchParams.get('restoreTo')).toBeNull()
  })
})
