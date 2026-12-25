import { NextRequest, NextResponse } from 'next/server'
import { hashPassword, setSessionCookie, verifyPassword } from '@/lib/auth'
import { appendAudit } from '@/lib/engine/audit'
import { getApp } from '@/lib/engine/instance'
import { actors } from '@/lib/engine/permissions'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/**
 * First-run password setup. Only available when no DASHBOARD_PASSWORD env slot is set, no local
 * password exists yet, and the app is not in live mode. The password is stored only as a scrypt hash.
 */
export async function POST(req: NextRequest) {
  const app = await getApp()
  const body = (await req.json().catch(() => ({}))) as { password?: string }
  const password = typeof body.password === 'string' ? body.password : ''

  if (app.cfg.mode === 'live') {
    return NextResponse.json(
      { error: 'Live mode requires DASHBOARD_PASSWORD in the environment. Local setup is disabled in live mode.' },
      { status: 403 },
    )
  }
  if (app.cfg.dashboardPasswordPresent) {
    return NextResponse.json({ error: 'DASHBOARD_PASSWORD is set in the environment; it takes precedence.' }, { status: 409 })
  }
  if (password.length < 8 || password.length > 200) {
    return NextResponse.json({ error: 'Password must be at least 8 characters.' }, { status: 400 })
  }

  const created = await app.store.mutate((db) => {
    if (db.auth.passwordHash) return false
    db.auth.passwordHash = hashPassword(password)
    db.auth.passwordSetAt = new Date().toISOString()
    appendAudit(db, {
      actor: actors.owner,
      action: 'auth.password_set',
      detail: 'Local dashboard password set (stored as scrypt hash)',
    })
    return true
  })
  if (!created) {
    return NextResponse.json({ error: 'A dashboard password is already set. Sign in instead.' }, { status: 409 })
  }
  await setSessionCookie(app)
  return NextResponse.json({ ok: true })
}

export async function GET() {
  const app = await getApp()
  const db = await app.store.read()
  return NextResponse.json({
    mode: app.cfg.mode,
    envPasswordPresent: app.cfg.dashboardPasswordPresent,
    localPasswordSet: Boolean(db.auth.passwordHash),
    verifyHelper: typeof verifyPassword === 'function',
  })
}
