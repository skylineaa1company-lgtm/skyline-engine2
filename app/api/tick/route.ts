import { NextResponse } from 'next/server'
import { isAuthenticated } from '@/lib/auth'
import { getApp } from '@/lib/engine/instance'
import { tick } from '@/lib/engine/orchestrator'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** Orchestration heartbeat: inbox poll, Engine 1 poll, alert email dispatch. Respects Pause All. */
export async function POST() {
  const app = await getApp()
  if (!(await isAuthenticated(app))) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  const result = await tick(app)
  return NextResponse.json({ ok: true, data: result })
}
