import { createHmac, timingSafeEqual } from 'node:crypto'
import { NextRequest, NextResponse } from 'next/server'
import { addAlert } from '@/lib/engine/alerts'
import { appendAudit } from '@/lib/engine/audit'
import { getApp } from '@/lib/engine/instance'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/**
 * Phase 2 slot — Paystack payment webhook. Disabled by default.
 * Even when enabled, it NEVER unlocks research: it only records an alert so the human Payment
 * Coordinator can verify the payment in the account directly and press Mark Paid Verified.
 */
export async function POST(req: NextRequest) {
  const app = await getApp()
  if (!app.cfg.phase2.paystackWebhookEnabled) {
    return NextResponse.json(
      { error: 'Paystack webhook slot is disabled (Phase 2). Human payment verification only.' },
      { status: 501 },
    )
  }
  const secret = app.cfg.env.PAYSTACK_SECRET_KEY ?? ''
  const signature = req.headers.get('x-paystack-signature') ?? ''
  const raw = await req.text()
  const expected = createHmac('sha512', secret).update(raw).digest('hex')
  const sigBuf = Buffer.from(signature, 'utf8')
  const expBuf = Buffer.from(expected, 'utf8')
  if (sigBuf.length !== expBuf.length || !timingSafeEqual(sigBuf, expBuf)) {
    return NextResponse.json({ error: 'Invalid signature' }, { status: 401 })
  }
  let event: { event?: string; data?: { reference?: string; amount?: number } } = {}
  try {
    event = JSON.parse(raw)
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 })
  }
  await app.store.mutate((db) => {
    addAlert(db, {
      type: 'system',
      title: 'Paystack event received — human verification still required',
      detail: `Event ${event.event ?? 'unknown'} ref ${event.data?.reference ?? 'n/a'}. This alert does NOT mark any order paid. Verify in the account and press Mark Paid Verified.`,
    })
    appendAudit(db, {
      actor: { role: 'system' },
      action: 'paystack.webhook_received',
      detail: `Event ${event.event ?? 'unknown'} — no automatic release`,
      meta: { reference: event.data?.reference },
    })
  })
  return NextResponse.json({ received: true })
}
