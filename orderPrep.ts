import { addAlert } from '../alerts'
import { appendAudit } from '../audit'
import type { AppContext } from '../context'
import { validateOrderAgainstEngine1 } from '../engine1Capabilities'
import { assertPermission, actors } from '../permissions'
import { assertLockedQuote, computeDeadlineDate, getPackage } from '../pricing'
import { addTimeline, createEscalation, transitionRecord } from '../records'
import { greyInstructionsDraft } from '../templates'
import type { Database, Deal, OrderCard, ProspectRecord } from '../types'
import { nextId } from '../util'

/**
 * Agent 4 — Order Preparation.
 * Turns an agreed deal into a complete order card for humans and moves the record to
 * Awaiting Payment. It cannot collect payment and cannot release research.
 */
export async function prepareOrderCard(
  ctx: AppContext,
  db: Database,
  record: ProspectRecord,
  deal: Deal,
): Promise<OrderCard> {
  assertPermission(actors.orderPrep, 'order.prepare')
  const pkg = assertLockedQuote(deal.sku, deal.priceUsd)

  const validation = validateOrderAgainstEngine1({
    sku: deal.sku,
    quantity: deal.quantity,
    fields: deal.fields,
    industry: deal.industry,
    location: deal.location,
  })

  const now = ctx.now()
  const grey = greyInstructionsDraft({
    company: record.company.name,
    dealId: deal.id,
    pkg,
    quantity: deal.quantity,
    greyAccountDetails: ctx.cfg.greyAccountDetails,
    fromAddress: ctx.cfg.supportFromAddress,
  })

  const card: OrderCard = {
    id: nextId(db, 'ORD'),
    dealId: deal.id,
    createdAt: now.toISOString(),
    customer: {
      company: record.company.name,
      contactEmail: record.company.contactEmail,
      country: record.company.country,
      website: record.company.website,
    },
    industry: deal.industry,
    target: deal.target,
    location: deal.location,
    quantity: deal.quantity,
    requiredFields: deal.fields,
    sku: deal.sku,
    lockedPriceUsd: pkg.priceUsd,
    catalogueDeadline: pkg.deadlineLabel,
    deadlineDate: computeDeadlineDate(deal.sku, now),
    agreement: {
      acceptanceMessageId: deal.acceptanceMessageId,
      acceptedAt: deal.acceptedAt,
      text: deal.acceptanceText,
      terms: deal.terms,
    },
    paymentStatus: 'Awaiting Payment',
    engine1Validation: validation,
    greyInstructions: {
      from: grey.from,
      to: record.company.contactEmail,
      subject: grey.subject,
      body: grey.body,
      preparedAt: now.toISOString(),
    },
  }

  record.orderCard = card
  record.payment = {
    status: 'Awaiting Payment',
    method: 'Grey',
    expectedAmountUsd: pkg.priceUsd,
  }

  transitionRecord(db, actors.orderPrep, record, 'awaiting_payment', {
    title: 'Order card prepared — Awaiting Payment',
    detail: `${card.id} for ${deal.id}: ${pkg.sku}, ${deal.quantity} profiles, ${pkg.priceLabel}. No payment collected and no research released.`,
    type: 'order_prepared',
    meta: { orderId: card.id, dealId: deal.id },
  })

  if (!validation.supported) {
    createEscalation(db, {
      record,
      reason: 'engine1_unsupported',
      detail: `Engine 1 cannot confirm support for ${card.id}: ${validation.issues.join(' ')}`,
      actor: actors.orderPrep,
    })
  }

  addAlert(db, {
    type: 'deal_agreed',
    title: `Deal ${deal.id} agreed — human payment required`,
    detail: `${record.company.name} agreed ${pkg.sku} (${deal.quantity} profiles, ${pkg.priceLabel}). Order card ${card.id} is Awaiting Payment${validation.supported ? '' : ' — ENGINE 1 FLAGS: ' + validation.issues.join(' ')}.`,
    recordId: record.id,
  })

  appendAudit(db, {
    actor: actors.orderPrep,
    action: 'order.prepared',
    target: record.id,
    detail: `${card.id} for ${deal.id}: ${pkg.sku} × ${deal.quantity} at ${pkg.priceLabel}, payment status Awaiting Payment`,
    meta: {
      orderId: card.id,
      dealId: deal.id,
      sku: pkg.sku,
      lockedPriceUsd: pkg.priceUsd,
      engine1Supported: validation.supported,
      issues: validation.issues,
    },
  })

  addTimeline(db, record, {
    type: 'human_notified',
    title: 'Human team notified with the full order card',
    detail: 'Payment instructions draft prepared for the human Payment Coordinator. Nothing has been sent and no research has been released.',
    actor: actors.orderPrep,
    meta: { orderId: card.id },
  })

  return card
}
