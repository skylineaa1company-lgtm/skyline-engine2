import { requestApproval, cancelPendingApprovals } from './approvals'
import { addAlert } from './alerts'
import { appendAudit } from './audit'
import type { AppContext } from './context'
import { submitOrder } from './engine1'
import { PermissionError, StateError, ValidationError } from './errors'
import { QUALITY_ITEM_IDS, type QualityItemId } from './types'
import { assertPermission, actors } from './permissions'
import { assertLockedQuote, formatUsd } from './pricing'
import {
  addTimeline,
  createEscalation,
  requireRecord,
  transitionRecord,
} from './records'
import { addSuppression } from './suppression'
import { followUpTemplate, deliveryNotificationDraft } from './templates'
import type {
  Actor,
  Delivery,
  ProspectRecord,
  QualityReview,
  RecordStatus,
} from './types'
import { isValidIsoDate, normalizeEmail } from './util'

function assertHuman(actor: Actor, message: string): void {
  if (!actor.role.startsWith('human:')) throw new PermissionError(message)
}

function todayDate(ctx: AppContext): string {
  return ctx.now().toISOString().slice(0, 10)
}

// --- Human payment operations (Grey, manual) ---------------------------------------

export async function markGreyInstructionsSent(
  ctx: AppContext,
  actor: Actor,
  recordId: string,
): Promise<ProspectRecord> {
  assertHuman(actor, 'Only a human can record that Grey payment instructions were sent.')
  return ctx.store.mutate((db) => {
    if (actor.role !== 'human:owner' && actor.role !== 'human:payment_coordinator') {
      throw new PermissionError('Only the owner or the human Payment Coordinator can record this.')
    }
    const record = requireRecord(db, recordId)
    const card = record.orderCard
    if (!card) throw new StateError('No order card exists for this record.')
    if (!card.greyInstructions) throw new StateError('No Grey instructions draft exists.')
    if (card.greyInstructions.sentAt) throw new StateError('Grey instructions were already marked sent.')
    card.greyInstructions.sentAt = new Date().toISOString()
    addTimeline(db, record, {
      type: 'grey_instructions_sent',
      title: 'Grey payment instructions sent by human',
      detail: `Human sent the prepared draft from ${card.greyInstructions.from}.`,
      actor,
      meta: { orderId: card.id },
    })
    appendAudit(db, {
      actor,
      action: 'payment.instructions_sent',
      target: record.id,
      detail: `Human sent Grey instructions for ${card.dealId}`,
      meta: { orderId: card.id, dealId: card.dealId },
    })
    return record
  })
}

export interface MarkPaidInput {
  amountUsd: number | string
  reference?: string
  paidDate?: string
  note?: string
}

export interface MarkPaidResult {
  record: ProspectRecord
  researchError?: string
}

/**
 * ONLY the human Payment Coordinator can mark paid.
 * Payment is verified by the human directly in the Grey account. No screenshots, customer claims
 * or AI interpretation are accepted here — only the verified amount, reference and date the human
 * enters. Wrong amounts and duplicate marking are blocked.
 */
export async function markPaidVerified(
  ctx: AppContext,
  actor: Actor,
  recordId: string,
  input: MarkPaidInput,
): Promise<MarkPaidResult> {
  assertPermission(actor, 'payment.mark_paid')
  assertHuman(actor, 'Only the human Payment Coordinator can mark paid.')
  if (actor.role !== 'human:payment_coordinator') {
    throw new PermissionError('Only the human Payment Coordinator can mark paid.')
  }

  let lockedPrice = 0
  await ctx.store.mutate((db) => {
    const record = requireRecord(db, recordId)
    const card = record.orderCard
    const payment = record.payment
    const deal = record.deal
    if (!card || !payment || !deal) throw new StateError('Order card, deal and payment record are required.')
    if (payment.status === 'Verified' || record.status === 'payment_verified') {
      throw new StateError('Duplicate payment verification blocked — this order is already marked paid.')
    }
    if (record.status !== 'awaiting_payment') {
      throw new StateError(`Record is ${record.status}; only Awaiting Payment orders can be marked paid.`)
    }
    if ((db.records.filter((r) => r.deal?.id === deal.id && r.payment?.status === 'Verified').length ?? 0) > 0) {
      throw new StateError('Duplicate order payment blocked.')
    }
    // Locked price integrity: the expected amount must equal the locked catalogue price.
    const pkg = assertLockedQuote(deal.sku, card.lockedPriceUsd)
    if (payment.expectedAmountUsd !== pkg.priceUsd || deal.priceUsd !== pkg.priceUsd) {
      throw new StateError('Order amounts do not match the locked catalogue price — escalated for review.')
    }
    lockedPrice = pkg.priceUsd

    const amount = typeof input.amountUsd === 'string' ? Number(input.amountUsd.replace(/[$,\s]/g, '')) : Number(input.amountUsd)
    if (!Number.isFinite(amount) || amount < 0) {
      throw new ValidationError('Verified amount must be a valid non-negative number.', 'WRONG_AMOUNT')
    }
    let reference = (input.reference ?? '').trim()
    let paidDate = (input.paidDate ?? '').trim()
    if (pkg.priceUsd > 0) {
      if (amount !== pkg.priceUsd) {
        throw new ValidationError(
          `Wrong amount: expected ${formatUsd(pkg.priceUsd)} for ${pkg.sku}, got ${formatUsd(amount)}. Not verified.`,
          'WRONG_AMOUNT',
        )
      }
      if (!reference) throw new ValidationError('A payment reference from the Grey account is required.', 'MISSING_REFERENCE')
      if (!isValidIsoDate(paidDate)) throw new ValidationError('A valid payment date (YYYY-MM-DD) is required.', 'BAD_DATE')
      if (paidDate.slice(0, 10) > todayDate(ctx)) {
        throw new ValidationError('Payment date cannot be in the future.', 'BAD_DATE')
      }
    } else {
      if (amount !== 0) {
        throw new ValidationError('Free sample: the expected amount is $0.', 'WRONG_AMOUNT')
      }
      reference = reference || `FREE-SAMPLE-${deal.id}`
      paidDate = isValidIsoDate(paidDate) ? paidDate : todayDate(ctx)
    }
    const now = new Date().toISOString()
    payment.status = 'Verified'
    payment.verifiedAmountUsd = amount
    payment.reference = reference
    payment.paidDate = paidDate.slice(0, 10)
    payment.verifiedAt = now
    payment.verifiedBy = actor.role
    payment.note = input.note?.slice(0, 500)
    card.paymentStatus = 'Verified'

    transitionRecord(db, actor, record, 'payment_verified', {
      title: `Payment verified by human — ${formatUsd(amount)}`,
      detail: `Grey · reference ${reference} · paid ${paidDate.slice(0, 10)}. Research unlocked.`,
      type: 'payment_verified',
      meta: { amountUsd: amount, reference, paidDate: paidDate.slice(0, 10), dealId: deal.id },
    })
    addAlert(db, {
      type: 'payment_verified',
      title: `Payment verified — ${record.company.name}`,
      detail: `${deal.id}: ${formatUsd(amount)} verified by the human Payment Coordinator. Reference ${reference}. Research is unlocked.`,
      recordId: record.id,
    })
    appendAudit(db, {
      actor,
      action: 'payment.verified',
      target: record.id,
      detail: `${deal.id}: ${formatUsd(amount)} verified (ref ${reference}, paid ${paidDate.slice(0, 10)})`,
      meta: { dealId: deal.id, amountUsd: amount, reference, paidDate: paidDate.slice(0, 10), lockedPriceUsd: lockedPrice },
    })
  })

  // Research unlocks only after the human verification committed. Engine 1 is called as system:engine1.
  let researchError: string | undefined
  try {
    await submitOrder(ctx, actors.engine1, recordId)
  } catch (err) {
    researchError = (err as Error).message
    await ctx.store.mutate((db) => {
      addAlert(db, {
        type: 'system',
        title: 'Engine 1 submission failed after payment verification',
        detail: researchError as string,
        recordId,
      })
      appendAudit(db, {
        actor: actors.engine1,
        action: 'research.submit_failed',
        target: recordId,
        detail: researchError as string,
      })
    })
  }
  const record = await ctx.store.read().then((db) => requireRecord(db, recordId))
  return { record, researchError }
}

// --- Human quality review -----------------------------------------------------------

export interface QualityInput {
  checklist: Partial<Record<QualityItemId, { checked: boolean; verdict?: 'pass' | 'flag'; note?: string }>>
  notes?: string
}

export async function saveQualityChecklist(
  ctx: AppContext,
  actor: Actor,
  recordId: string,
  input: QualityInput,
): Promise<QualityReview> {
  assertPermission(actor, 'quality.review')
  return ctx.store.mutate((db) => {
    const record = requireRecord(db, recordId)
    if (record.status !== 'quality_review') {
      throw new StateError(`Record is ${record.status}; quality review is only available in Quality Review.`)
    }
    const existing: QualityReview = record.quality ?? { checklist: {} }
    for (const id of QUALITY_ITEM_IDS) {
      const item = input.checklist[id]
      if (!item) continue
      existing.checklist[id] = {
        checked: Boolean(item.checked),
        verdict: item.verdict === 'flag' ? 'flag' : 'pass',
        note: item.note?.slice(0, 500),
      }
    }
    if (input.notes !== undefined) existing.notes = input.notes.slice(0, 2000)
    record.quality = existing
    return existing
  })
}

export async function approveQuality(
  ctx: AppContext,
  actor: Actor,
  recordId: string,
  notes?: string,
): Promise<ProspectRecord> {
  assertPermission(actor, 'quality.approve')
  return ctx.store.mutate((db) => {
    const record = requireRecord(db, recordId)
    if (record.status !== 'quality_review') {
      throw new StateError(`Record is ${record.status}; quality approval is only available in Quality Review.`)
    }
    if (!record.research || record.research.status !== 'completed') {
      throw new StateError('Research deliverables are not complete yet.')
    }
    const quality: QualityReview = record.quality ?? { checklist: {} }
    const missing = QUALITY_ITEM_IDS.filter((id) => !quality.checklist[id]?.checked)
    if (missing.length > 0) {
      throw new ValidationError(
        `Quality checklist incomplete — check every item before approving. Missing: ${missing.join(', ')}`,
        'QUALITY_CHECKLIST_INCOMPLETE',
      )
    }
    if (notes !== undefined) quality.notes = notes.slice(0, 2000)
    const now = new Date().toISOString()
    quality.approvedAt = now
    quality.approvedBy = actor.role
    record.quality = quality

    const deal = record.deal!
    const draft = deliveryNotificationDraft({
      company: record.company.name,
      dealId: deal.id,
      sku: deal.sku,
      quantity: deal.quantity,
    })
    const delivery: Delivery = record.delivery ?? { status: 'ready', files: [] }
    delivery.status = 'ready'
    delivery.files = record.research.files.map((f) => f.name)
    delivery.notificationDraft = draft
    record.delivery = delivery

    addTimeline(db, record, {
      type: 'quality_approved',
      title: 'Human quality review passed',
      detail: 'Delivery notification draft prepared. Awaiting human delivery.',
      actor,
      meta: { files: delivery.files },
    })
    appendAudit(db, {
      actor,
      action: 'quality.approved',
      target: record.id,
      detail: `Checklist complete (${QUALITY_ITEM_IDS.length} items); delivery notification draft prepared`,
      meta: { files: delivery.files },
    })
    return record
  })
}

export async function sendBackQuality(
  ctx: AppContext,
  actor: Actor,
  recordId: string,
  note: string,
): Promise<ProspectRecord> {
  assertPermission(actor, 'quality.approve')
  if (!note || !note.trim()) throw new ValidationError('A rework note is required to send back to Engine 1.')
  const record = await ctx.store.read().then((db) => requireRecord(db, recordId))
  if (record.status !== 'quality_review') {
    throw new StateError(`Record is ${record.status}; only Quality Review can send work back.`)
  }
  await submitOrder(ctx, actors.engine1, recordId, { reworkNote: note.trim() })
  return ctx.store.read().then((db) => requireRecord(db, recordId))
}

// --- Human delivery -----------------------------------------------------------------

export interface MarkDeliveredInput {
  method: string
  recipientEmail: string
  files: string[]
  note?: string
}

/**
 * ONLY the human Delivery Coordinator can mark delivered.
 * Files must come from the Engine 1 deliverables, go to the customer email on record, and the
 * quality review must already be approved.
 */
export async function markDelivered(
  ctx: AppContext,
  actor: Actor,
  recordId: string,
  input: MarkDeliveredInput,
): Promise<ProspectRecord> {
  assertPermission(actor, 'delivery.mark_delivered')
  assertHuman(actor, 'Only the human Delivery Coordinator can mark delivered.')
  if (actor.role !== 'human:delivery_coordinator') {
    throw new PermissionError('Only the human Delivery Coordinator can mark delivered.')
  }

  return ctx.store.mutate(async (db) => {
    const record = requireRecord(db, recordId)
    if (record.status !== 'quality_review') {
      throw new StateError(`Record is ${record.status}; Mark Delivered requires Quality Review.`)
    }
    if (!record.quality?.approvedAt) {
      throw new StateError('Quality review must be approved before delivery.')
    }
    if (!record.research?.files?.length) throw new StateError('No research deliverables exist.')
    if (record.delivery?.status === 'delivered') {
      throw new StateError('Duplicate delivery blocked — this order is already marked delivered.')
    }
    const method = (input.method ?? '').trim()
    if (!method) throw new ValidationError('Delivery method is required.')
    const recipient = normalizeEmail(input.recipientEmail ?? '')
    if (recipient !== normalizeEmail(record.company.contactEmail)) {
      throw new ValidationError(
        `Recipient ${recipient || '(blank)'} does not match the customer contact on record (${record.company.contactEmail}).`,
        'WRONG_RECIPIENT',
      )
    }
    const allowed = new Set(record.research.files.map((f) => f.name))
    const files = Array.from(new Set(input.files ?? []))
    if (!files.length) throw new ValidationError('Select the deliverable files being sent.')
    const bad = files.filter((f) => !allowed.has(f))
    if (bad.length) {
      throw new ValidationError(`Files not produced by Engine 1 for this order: ${bad.join(', ')}`)
    }

    const deal = record.deal!
    const now = new Date().toISOString()
    const delivery: Delivery = record.delivery ?? { status: 'ready', files: [] }
    delivery.status = 'delivered'
    delivery.deliveredAt = now
    delivery.deliveredBy = actor.role
    delivery.method = method.slice(0, 200)
    delivery.recipientEmail = recipient
    delivery.files = files
    delivery.note = input.note?.slice(0, 1000)
    record.delivery = delivery

    transitionRecord(db, actor, record, 'delivered', {
      title: 'Delivered by human',
      detail: `${files.join(', ')} sent to ${recipient} via ${method}.`,
      type: 'delivered',
      meta: { files },
    })

    appendAudit(db, {
      actor,
      action: 'delivery.marked_delivered',
      target: record.id,
      detail: `${deal.id}: ${files.join(', ')} → ${recipient} (${method})`,
      meta: { dealId: deal.id, files, recipient, method },
    })

    // Only now may an approved thank-you / follow-up go out — it is queued for human approval.
    const template = followUpTemplate({ company: record.company.name, sku: deal.sku, dealId: deal.id })
    const approval = await requestApproval(ctx, db, {
      record,
      agent: 'sales',
      kind: 'followup',
      autoEligible: null,
      subject: template.subject,
      body: template.body,
      classification: 'followup',
    })
    record.delivery.followUpApprovalId = approval.approval.id

    return record
  })
}

export async function closeRecord(ctx: AppContext, actor: Actor, recordId: string): Promise<ProspectRecord> {
  assertPermission(actor, 'record.close')
  return ctx.store.mutate((db) => {
    const record = requireRecord(db, recordId)
    if (record.status !== 'delivered') {
      throw new StateError(`Record is ${record.status}; only Delivered records can be closed.`)
    }
    transitionRecord(db, actor, record, 'closed', {
      title: 'Record closed',
      detail: 'Delivery complete and thank-you follow-up handled.',
      type: 'closed',
    })
    if (record.delivery) record.delivery.closedAt = new Date().toISOString()
    appendAudit(db, {
      actor,
      action: 'record.closed',
      target: record.id,
      detail: `Order ${record.deal?.id ?? ''} closed`,
    })
    return record
  })
}

export async function setSideStatus(
  ctx: AppContext,
  actor: Actor,
  recordId: string,
  status: Extract<RecordStatus, 'declined' | 'opted_out' | 'disputed' | 'cancelled'>,
  reason: string,
): Promise<ProspectRecord> {
  assertPermission(actor, 'record.side_status')
  return ctx.store.mutate((db) => {
    const record = requireRecord(db, recordId)
    if (status === 'opted_out') {
      addSuppression(db, actor, {
        type: 'email',
        value: record.company.contactEmail,
        reason: 'opt_out',
        permanent: true,
        recordId: record.id,
        note: reason,
      })
      record.consent = { ...(record.consent ?? {}), optedOutAt: new Date().toISOString(), suppressionReason: 'opt_out' }
    }
    if (status === 'cancelled' || status === 'disputed') {
      cancelPendingApprovals(db, record.id, `Record ${status}`, actor)
    }
    transitionRecord(db, actor, record, status, {
      title: `Status: ${status.replace('_', ' ')}`,
      detail: reason,
      type: `side_status_${status}`,
      reason,
    })
    appendAudit(db, {
      actor,
      action: `record.${status}`,
      target: record.id,
      detail: reason.slice(0, 300),
    })
    return record
  })
}

export async function resolveEscalation(
  ctx: AppContext,
  actor: Actor,
  escalationId: string,
  resolution: string,
): Promise<void> {
  if (actor.role !== 'human:owner') throw new PermissionError('Only the human owner can resolve escalations.')
  if (!resolution?.trim()) throw new ValidationError('A resolution note is required.')
  await ctx.store.mutate((db) => {
    const esc = db.escalations.find((e) => e.id === escalationId)
    if (!esc) throw new ValidationError('Escalation not found.')
    if (esc.status === 'resolved') throw new StateError('Escalation already resolved.')
    esc.status = 'resolved'
    esc.resolvedAt = new Date().toISOString()
    esc.resolvedBy = actor.role
    esc.resolution = resolution.slice(0, 1000)
    const record = esc.recordId ? db.records.find((r) => r.id === esc.recordId) : undefined
    if (record) {
      const stillOpen = db.escalations.some((e) => e.recordId === record.id && e.status === 'open')
      if (!stillOpen) record.escalated = false
      addTimeline(db, record, {
        type: 'escalation_resolved',
        title: `Escalation ${esc.id} resolved`,
        detail: resolution.slice(0, 300),
        actor,
      })
    }
    appendAudit(db, {
      actor,
      action: 'escalation.resolved',
      target: esc.recordId ?? esc.id,
      detail: `${esc.id}: ${resolution.slice(0, 200)}`,
      meta: { escalationId: esc.id },
    })
  })
}

/** Used by Mock Lab / tests to simulate a human logging a disputed payment or delivery problem. */
export async function flagProblem(
  ctx: AppContext,
  actor: Actor,
  recordId: string,
  detail: string,
): Promise<void> {
  assertHuman(actor, 'Only a human can flag a problem on an order.')
  await ctx.store.mutate((db) => {
    const record = requireRecord(db, recordId)
    createEscalation(db, {
      record,
      reason: 'delivery_blocked',
      detail: detail.slice(0, 500),
      actor,
    })
  })
}

export { QUALITY_ITEM_IDS }
