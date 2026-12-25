import { NextRequest, NextResponse } from 'next/server'
import { isAuthenticated } from '@/lib/auth'
import { dispatchAction } from '@/lib/engine/actions'
import { EngineError } from '@/lib/engine/errors'
import { getApp } from '@/lib/engine/instance'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function POST(req: NextRequest) {
  const app = await getApp()
  if (!(await isAuthenticated(app))) {
    return NextResponse.json({ error: { code: 'UNAUTHORIZED', message: 'Unauthorized' } }, { status: 401 })
  }
  const body = (await req.json().catch(() => null)) as { action?: string; payload?: Record<string, unknown> } | null
  if (!body || typeof body.action !== 'string') {
    return NextResponse.json({ error: { code: 'BAD_REQUEST', message: 'Missing action.' } }, { status: 400 })
  }
  try {
    const data = await dispatchAction(app, body.action, body.payload ?? {})
    return NextResponse.json({ ok: true, data })
  } catch (err) {
    if (err instanceof EngineError) {
      return NextResponse.json({ error: { code: err.code, message: err.message } }, { status: err.status })
    }
    console.error('[v0] action error:', body.action, (err as Error).message)
    return NextResponse.json(
      { error: { code: 'INTERNAL', message: (err as Error).message || 'Action failed' } },
      { status: 500 },
    )
  }
}
