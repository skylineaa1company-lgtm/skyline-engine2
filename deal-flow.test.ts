import test from 'node:test'
import assert from 'node:assert/strict'
import { approve } from '../lib/engine/approvals'
import { handleInbound } from '../lib/engine/agents/conversation'
import { tick } from '../lib/engine/orchestrator'
import { verifyAuditChain } from '../lib/engine/audit'
import { submitOrder } from '../lib/engine/engine1'
import {
  approveQuality,
  closeRecord,
  markDelivered,
  markPaidVerified,
  saveQualityChecklist,
} from '../lib/engine/humanOps'
import { actors, assertPermission } from '../lib/engine/permissions'
import { AGENT_ROLES } from '../lib/engine/types'
import { requireRecord } from '../lib/engine/records'
import { buildSnapshot } from '../lib/engine/snapshot'
import { QUALITY_ITEM_IDS } from '../lib/engine/types'
import { ACCEPT_PILOT_50, db, makeApp, pendingApprovals, qualifiedAndQuoted } from './helpers'

test('full deal flow: human gates at payment, research, quality and delivery; agents never gain those powers', async () => {
  const app = await makeApp()
  const { record, quote } = await qualifiedAndQuoted(app)
  const recordId = record.id

  // 1. Quote approved by the human → simulated send.
  await approve(app, actors.owner, quote.id)
  let d = await db(app)
  assert.equal(requireRecord(d, recordId).status, 'negotiating')

  // 2. Customer explicitly accepts scope + quantity + price + timeframe + terms.
  const accepted = await handleInbound(app, {
    recordId,
    body: ACCEPT_PILOT_50,
    subject: 'Re: Your Skyline quote — PILOT-50',
  })
  assert.equal(accepted.action, 'sales:deal_agreed')
  assert.ok(accepted.dealId)

  d = await db(app)
  let rec = requireRecord(d, recordId)
  assert.equal(rec.status, 'awaiting_payment')
  assert.equal(rec.deal?.id, accepted.dealId)
  assert.equal(rec.deal?.sku, 'PILOT-50')
  assert.equal(rec.deal?.priceUsd, 299)
  assert.equal(rec.deal?.quantity, 50)
  assert.equal(rec.orderCard?.paymentStatus, 'Awaiting Payment')
  assert.equal(rec.orderCard?.engine1Validation.supported, true)
  assert.equal(rec.payment?.status, 'Awaiting Payment')
  assert.equal(rec.research, undefined, 'Engine 1 has not started')
  assert.equal(rec.takeover, undefined)
  // AI stops at Deal Agreed: no draft left pending, later replies go to a human.
  assert.equal((await pendingApprovals(app, recordId)).length, 0)
  const later = await handleInbound(app, { recordId, body: 'How do we pay you?' })
  assert.equal(later.action, 'routed_to_human')
  assert.equal((await pendingApprovals(app, recordId)).length, 0)
  assert.ok(d.alerts.some((a) => a.type === 'deal_agreed' && a.recordId === recordId))

  // Order card carries everything humans need.
  const card = rec.orderCard!
  assert.equal(card.dealId, rec.deal!.id)
  assert.equal(card.customer.contactEmail, rec.company.contactEmail)
  assert.equal(card.lockedPriceUsd, 299)
  assert.equal(card.catalogueDeadline, '3–5 business days')
  assert.deepEqual(card.requiredFields, rec.deal!.fields)
  assert.ok(card.greyInstructions.from.endsWith('@skylinehq.app'))
  assert.equal(card.greyInstructions.to, rec.company.contactEmail)
  assert.equal(card.agreement.acceptanceMessageId, accepted.messageId)
  assert.ok(card.greyInstructions.body.includes('DEAL-'))
  assert.equal(rec.payment?.method, 'Grey')

  // 3. No agent role can mark paid, mark delivered, or release research.
  for (const role of AGENT_ROLES) {
    const actor = { role }
    await assert.rejects(
      () => markPaidVerified(app, actor, recordId, { amountUsd: 299, reference: 'ref', paidDate: '2026-01-01' }),
      /permitted|human/i,
    )
    await assert.rejects(
      () => markDelivered(app, actor, recordId, { method: 'email', recipientEmail: rec.company.contactEmail, files: ['research.csv'] }),
      /permitted|human/i,
    )
    assert.throws(() => assertPermission(actor, 'payment.mark_paid'))
  }
  // The human owner is not the Payment Coordinator; the Payment Coordinator cannot mark delivered.
  await assert.rejects(() => markPaidVerified(app, actors.owner, recordId, { amountUsd: 299, reference: 'ref', paidDate: '2026-01-01' }), /not permitted|Payment Coordinator/)
  await assert.rejects(() => submitOrder(app, actors.orderPrep, recordId), /permitted/)
  // Engine 1 itself cannot start an unpaid order.
  await assert.rejects(() => submitOrder(app, actors.engine1, recordId), /unpaid/i)
  await assert.rejects(() => submitOrder(app, actors.sales, recordId), /permitted/)

  // 4. Human Payment Coordinator: wrong amounts are blocked; correct verification unlocks research.
  await assert.rejects(
    () => markPaidVerified(app, actors.paymentCoordinator, recordId, { amountUsd: 200, reference: 'GR-1', paidDate: new Date().toISOString().slice(0, 10) }),
    /Wrong amount/,
  )
  d = await db(app)
  assert.equal(requireRecord(d, recordId).status, 'awaiting_payment', 'failed verification does not advance')

  const today = new Date().toISOString().slice(0, 10)
  const paid = await markPaidVerified(app, actors.paymentCoordinator, recordId, {
    amountUsd: 299,
    reference: 'GREY-REF-001',
    paidDate: today,
    note: 'Checked directly in Grey account',
  })
  assert.equal(paid.researchError, undefined)
  d = await db(app)
  rec = requireRecord(d, recordId)
  assert.equal(rec.status, 'research_processing')
  assert.equal(rec.payment?.status, 'Verified')
  assert.equal(rec.payment?.verifiedAmountUsd, 299)
  assert.equal(rec.payment?.reference, 'GREY-REF-001')
  assert.equal(rec.orderCard?.paymentStatus, 'Verified')
  assert.equal(rec.research?.bridge, 'mock')
  assert.equal(rec.research?.status, 'processing')

  // Duplicate paid-marking is blocked.
  await assert.rejects(
    () => markPaidVerified(app, actors.paymentCoordinator, recordId, { amountUsd: 299, reference: 'GREY-REF-001', paidDate: today }),
    /Duplicate|already/i,
  )

  // 5. Engine 1 (mock bridge) completes → human quality review.
  await tick(app)
  d = await db(app)
  rec = requireRecord(d, recordId)
  assert.equal(rec.status, 'quality_review')
  assert.equal(rec.research?.status, 'completed')
  const fileNames = rec.research!.files.map((f) => f.name).sort()
  assert.deepEqual(fileNames, ['rejections.csv', 'report.pdf', 'research.csv'])

  // 6. Human quality review: incomplete checklist is blocked; full checklist approves.
  await assert.rejects(() => approveQuality(app, actors.owner, recordId), /incomplete/i)
  await assert.rejects(() => approveQuality(app, { role: 'agent:conversation' }, recordId), /permitted/)
  const checklist = Object.fromEntries(QUALITY_ITEM_IDS.map((id) => [id, { checked: true, verdict: 'pass' as const }]))
  await saveQualityChecklist(app, actors.owner, recordId, { checklist, notes: 'Checked against agreement' })
  await approveQuality(app, actors.owner, recordId)
  d = await db(app)
  rec = requireRecord(d, recordId)
  assert.ok(rec.quality?.approvedAt)
  assert.equal(rec.delivery?.status, 'ready')
  assert.ok(rec.delivery?.notificationDraft?.body.includes('quality review'))

  // 7. Human Delivery Coordinator only: wrong recipient blocked, correct delivery succeeds.
  await assert.rejects(
    () => markDelivered(app, actors.owner, recordId, { method: 'Secure email', recipientEmail: rec.company.contactEmail, files: ['report.pdf'] }),
    /not permitted|Delivery Coordinator/,
  )
  await assert.rejects(
    () => markDelivered(app, actors.paymentCoordinator, recordId, { method: 'Secure email', recipientEmail: rec.company.contactEmail, files: ['report.pdf'] }),
    /not permitted|Delivery Coordinator/,
  )
  await assert.rejects(
    () => markDelivered(app, actors.deliveryCoordinator, recordId, { method: 'Secure email', recipientEmail: 'someone-else@example.com', files: ['report.pdf'] }),
    /does not match/,
  )
  await assert.rejects(
    () => markDelivered(app, actors.deliveryCoordinator, recordId, { method: 'Secure email', recipientEmail: rec.company.contactEmail, files: ['not-a-real-file.csv'] }),
    /not produced/,
  )
  await markDelivered(app, actors.deliveryCoordinator, recordId, {
    method: 'Secure transfer link sent by email',
    recipientEmail: rec.company.contactEmail,
    files: ['report.pdf', 'research.csv', 'rejections.csv'],
    note: 'Sent securely to the customer contact on record',
  })
  d = await db(app)
  rec = requireRecord(d, recordId)
  assert.equal(rec.status, 'delivered')
  assert.equal(rec.delivery?.status, 'delivered')
  assert.ok(rec.delivery?.deliveredAt)

  // 8. Thank-you only after delivery — queued for approval, never auto-sent.
  const followUp = d.approvals.find((a) => a.id === rec.delivery?.followUpApprovalId)
  assert.ok(followUp)
  assert.equal(followUp?.status, 'pending')
  assert.equal(followUp?.kind, 'followup')
  const messagesAfterDelivery = d.messages.filter((m) => m.direction === 'outbound').length
  assert.equal(d.messages.filter((m) => m.approvalId === followUp!.id).length, 0)
  await approve(app, actors.owner, followUp!.id)
  d = await db(app)
  assert.equal(d.messages.filter((m) => m.direction === 'outbound').length, messagesAfterDelivery + 1)
  assert.ok(requireRecord(d, recordId).delivery?.followUpSentAt)

  // 9. Human closes the record.
  await closeRecord(app, actors.owner, recordId)
  d = await db(app)
  rec = requireRecord(d, recordId)
  assert.equal(rec.status, 'closed')
  await assert.rejects(() => closeRecord(app, actors.owner, recordId), /only Delivered/i)

  // 10. Ledger and metrics.
  assert.equal(verifyAuditChain(d).ok, true)
  const snap = await buildSnapshot(app, d)
  assert.equal(snap.metrics.dealsAgreed, 1)
  assert.equal(snap.metrics.paymentsVerified, 1)
  assert.equal(snap.metrics.revenueUsd, 299)
  assert.equal(snap.metrics.delivered, 1)
  assert.equal(snap.metrics.closed, 1)
  assert.equal(snap.auditChainOk, true)

  // Lifecycle evidence on the one central record.
  const types = rec.timeline.map((t) => t.type)
  for (const expected of ['discovered', 'outreach_sent', 'inbound_reply', 'qualified', 'deal_agreed', 'order_prepared', 'payment_verified', 'research_submitted', 'research_completed', 'quality_approved', 'delivered', 'closed']) {
    assert.ok(types.includes(expected), `timeline missing ${expected}`)
  }
})

test('free sample flow: $0 requires human confirmation, then unlocks research', async () => {
  const app = await makeApp()
  const { record, quote } = await qualifiedAndQuoted(app)
  await approve(app, actors.owner, quote.id)
  const res = await handleInbound(app, {
    recordId: record.id,
    body: 'We accept the SAMPLE-10 quote: 10 profiles, $0, under 4 hours, no payment required. Please proceed.',
  })
  // The presented quote was PILOT-50, so accepting a different package produces a new SAMPLE-10 quote, not a deal.
  assert.ok(res.action)
  let pending = await pendingApprovals(app, record.id)
  assert.equal(pending.length, 1)
  assert.equal(pending[0].kind, 'quote')
  assert.match(pending[0].body, /SAMPLE-10/)
  await approve(app, actors.owner, pending[0].id)
  const accepted = await handleInbound(app, {
    recordId: record.id,
    body: 'We accept the SAMPLE-10 quote: 10 profiles, $0, under 4 hours, no payment required. Please proceed.',
  })
  assert.equal(accepted.action, 'sales:deal_agreed')
  let d = await db(app)
  const rec = requireRecord(d, record.id)
  assert.equal(rec.status, 'awaiting_payment')
  assert.equal(rec.orderCard?.lockedPriceUsd, 0)

  await assert.rejects(
    () => markPaidVerified(app, actors.paymentCoordinator, record.id, { amountUsd: 10, reference: 'x', paidDate: new Date().toISOString().slice(0, 10) }),
    /expected amount is \$0/i,
  )
  const paid = await markPaidVerified(app, actors.paymentCoordinator, record.id, { amountUsd: 0 })
  assert.equal(paid.record.status, 'research_processing')
  d = await db(app)
  assert.equal(requireRecord(d, record.id).payment?.reference, `FREE-SAMPLE-${rec.deal?.id}`)
})
