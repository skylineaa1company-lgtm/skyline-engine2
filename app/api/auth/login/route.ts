import { NextRequest, NextResponse } from 'next/server'
import {
  clearSessionCookie,
  getAuthStatus,
  safeEqual,
  setSessionCookie,
  verifyPassword,
} from '@/lib/auth'
import { getApp } from '@/lib/engine/instance'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const attempts = new Map<string, { count: number; resetAt: number }>()
const WINDOW_MS = 10 * 60 * 1000
const MAX_ATTEMPTS = 10

function clientKey(req: NextRequest): string {
  return req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || req.headers.get('x-real-ip') || 'local'
}

function rateLimited(key: string): boolean {
  const now = Date.now()
  const entry = attempts.get(key)
  if (!entry || entry.resetAt < now) {
    attempts.set(key, { count: 0, resetAt: now + WINDOW_MS })
    return false
  }
  return entry.count >= MAX_ATTEMPTS
}

function recordFailure(key: string): void {
  const entry = attempts.get(key)
  if (entry) entry.count += 1
}

export async function POST(req: NextRequest) {
  const app = await getApp()
  const key = clientKey(req)
  if (rateLimited(key)) {
    return NextResponse.json({ error: 'Too many attempts. Try again later.' }, { status: 429 })
  }
  const body = (await req.json().catch(() => ({}))) as { password?: string }
  const password = typeof body.password === 'string' ? body.password : ''
  if (!password) return NextResponse.json({ error: 'Password is required.' }, { status: 400 })

  const status = await getAuthStatus(app)
  if (!status.passwordConfigured) {
    recordFailure(key)
    return NextResponse.json(
      {
        error: status.loginBlocked
          ? 'DASHBOARD_PASSWORD is not set. Add it to your environment (plug slot) before signing in to live mode.'
          : 'No dashboard password is set yet. Create one first.',
        code: 'NO_PASSWORD',
      },
      { status: 409 },
    )
  }

  const db = await app.store.read()
  const ok = app.cfg.dashboardPasswordPresent
    ? safeEqual(password, (process.env.DASHBOARD_PASSWORD ?? '').trim())
    : verifyPassword(password, db.auth.passwordHash)

  if (!ok) {
    recordFailure(key)
    return NextResponse.json({ error: 'Incorrect password.' }, { status: 401 })
  }
  attempts.delete(key)
  await setSessionCookie(app)
  return NextResponse.json({ ok: true })
}

export async function DELETE() {
  await clearSessionCookie()
  return NextResponse.json({ ok: true })
}
