import { PermissionError, StateError } from './errors'
import type { Actor, PipelineStage, ProspectRecord, RecordStatus, Role } from './types'

export const STAGE_LABELS: Record<RecordStatus, string> = {
  new: 'New Prospect',
  contact_approved: 'Contact Approved',
  contacted: 'Contacted',
  responded: 'Responded',
  qualified: 'Qualified',
  negotiating: 'Negotiating',
  deal_agreed: 'Deal Agreed',
  awaiting_payment: 'Awaiting Payment',
  payment_verified: 'Payment Verified',
  research_processing: 'Research Processing',
  quality_review: 'Quality Review',
  delivered: 'Delivered',
  closed: 'Closed',
  declined: 'Declined',
  opted_out: 'Opted Out',
  disputed: 'Disputed',
  cancelled: 'Cancelled',
}

export const STAGE_SHORT: Record<RecordStatus, string> = {
  new: 'NEW',
  contact_approved: 'APPROVED',
  contacted: 'CONTACTED',
  responded: 'RESPONDED',
  qualified: 'QUALIFIED',
  negotiating: 'NEGOTIATING',
  deal_agreed: 'DEAL AGREED',
  awaiting_payment: 'AWAITING PAYMENT',
  payment_verified: 'PAYMENT VERIFIED',
  research_processing: 'RESEARCH',
  quality_review: 'QUALITY REVIEW',
  delivered: 'DELIVERED',
  closed: 'CLOSED',
  declined: 'DECLINED',
  opted_out: 'OPTED OUT',
  disputed: 'DISPUTED',
  cancelled: 'CANCELLED',
}

const SIDE: RecordStatus[] = ['declined', 'opted_out', 'disputed', 'cancelled']

export function isSideStatus(status: RecordStatus): boolean {
  return SIDE.includes(status)
}

/** Allowed forward transitions. Side statuses are reachable from active states where listed. */
export const TRANSITIONS: Record<RecordStatus, RecordStatus[]> = {
  new: ['contact_approved', 'declined', 'cancelled', 'opted_out'],
  contact_approved: ['contacted', 'declined', 'cancelled', 'opted_out'],
  contacted: ['responded', 'declined', 'opted_out', 'cancelled'],
  responded: ['qualified', 'declined', 'opted_out', 'cancelled'],
  qualified: ['negotiating', 'declined', 'opted_out', 'cancelled'],
  negotiating: ['deal_agreed', 'declined', 'opted_out', 'cancelled', 'disputed'],
  deal_agreed: ['awaiting_payment', 'cancelled', 'disputed'],
  awaiting_payment: ['payment_verified', 'cancelled', 'disputed'],
  payment_verified: ['research_processing', 'disputed', 'cancelled'],
  research_processing: ['quality_review', 'cancelled'],
  quality_review: ['delivered', 'research_processing', 'disputed', 'cancelled'],
  delivered: ['closed', 'disputed'],
  closed: ['disputed'],
  declined: [],
  opted_out: [],
  disputed: [],
  cancelled: [],
}

/**
 * The ONLY roles allowed to cause each critical transition.
 * Payment Verified is human Payment Coordinator only.
 * Delivered is human Delivery Coordinator only.
 */
export const TRANSITION_ROLES: Partial<Record<RecordStatus, Role[]>> = {
  // Human approval in Mode A; Mode B auto-send is gated separately in approvals.ts.
  contact_approved: ['human:owner', 'system'],
  contacted: ['system', 'agent:conversation'],
  responded: ['system', 'agent:conversation'],
  qualified: ['agent:conversation', 'human:owner'],
  negotiating: ['agent:sales', 'human:owner'],
  deal_agreed: ['agent:sales'],
  awaiting_payment: ['agent:order_prep'],
  payment_verified: ['human:payment_coordinator'],
  research_processing: ['system:engine1', 'system'],
  quality_review: ['system:engine1', 'system'],
  delivered: ['human:delivery_coordinator'],
  closed: ['human:owner', 'human:delivery_coordinator'],
  declined: ['agent:conversation', 'agent:sales', 'human:owner'],
  opted_out: ['system', 'agent:conversation', 'human:owner'],
  disputed: ['human:owner', 'human:payment_coordinator', 'human:delivery_coordinator'],
  cancelled: ['human:owner'],
}

export function canTransition(from: RecordStatus, to: RecordStatus): boolean {
  return TRANSITIONS[from]?.includes(to) ?? false
}

export function assertTransition(record: ProspectRecord, to: RecordStatus, actor: Actor): void {
  if (record.status === to) {
    throw new StateError(`Record ${record.id} is already ${to}`)
  }
  if (!canTransition(record.status, to)) {
    throw new StateError(
      `Illegal transition ${record.status} → ${to} for record ${record.id}`,
    )
  }
  const allowedRoles = TRANSITION_ROLES[to]
  if (allowedRoles && !allowedRoles.includes(actor.role)) {
    throw new PermissionError(
      `${actor.role} is not permitted to move a record to ${STAGE_LABELS[to]}`,
    )
  }
}

/** Stages after which the AI must never act on its own (human gates and closed states). */
export const AI_LOCKED_STAGES: PipelineStage[] = [
  'deal_agreed',
  'awaiting_payment',
  'payment_verified',
  'research_processing',
  'quality_review',
  'delivered',
  'closed',
]

export function stageIndex(status: RecordStatus): number {
  const order: RecordStatus[] = [
    'new',
    'contact_approved',
    'contacted',
    'responded',
    'qualified',
    'negotiating',
    'deal_agreed',
    'awaiting_payment',
    'payment_verified',
    'research_processing',
    'quality_review',
    'delivered',
    'closed',
  ]
  return order.indexOf(status)
}
