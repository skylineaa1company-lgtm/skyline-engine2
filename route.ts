import { NextResponse } from 'next/server'
import { getApp } from '@/lib/engine/instance'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/**
 * Phase 2 slot — Smartlead reply webhook. Disabled by default.
 * Enables only with SMARTLEAD_WEBHOOK_ENABLED=true AND a Smartlead key present; still inert until
 * the Phase 2 work is approved and built.
 */
export async function POST() {
  const app = await getApp()
  if (!app.cfg.phase2.smartleadWebhookEnabled) {
    return NextResponse.json(
      { error: 'Smartlead webhook slot is disabled (Phase 2). No reply was processed.' },
      { status: 501 },
    )
  }
  return NextResponse.json(
    { error: 'Smartlead webhook is enabled but Phase 2 unified reply ingestion has not been built yet.' },
    { status: 501 },
  )
}

export async function GET() {
  return NextResponse.json({ enabled: false, phase: 2 }, { status: 200 })
}
