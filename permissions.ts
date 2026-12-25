import { PermissionError } from './errors'
import type { Actor, Role } from './types'

export type Permission =
  | 'prospect.create'
  | 'prospect.update_fields'
  | 'prospect.request_outreach'
  | 'reply.receive'
  | 'reply.classify'
  | 'reply.draft'
  | 'message.send'
  | 'quote.prepare'
  | 'deal.record'
  | 'escalate'
  | 'suppress.add'
  | 'order.prepare'
  | 'order.validate_engine1'
  | 'order.notify_human'
  | 'research.start'
  | 'payment.mark_paid'
  | 'quality.review'
  | 'quality.approve'
  | 'delivery.mark_delivered'
  | 'record.close'
  | 'record.side_status'
  | 'approval.decide'
  | 'control.pause'
  | 'control.automation'
  | 'control.takeover'
  | 'settings.write'
  | 'suppression.manage'
  | 'audit.read'
  | 'report.read'
  | 'alert.email'
  | 'override'

/**
 * The permission matrix, enforced in code.
 *  - Prospecting cannot contact anyone.
 *  - Conversation cannot send to suppressed contacts (also re-checked at send time).
 *  - Sales cannot mark paid.
 *  - Order Prep cannot release research.
 *  - Engine 1 cannot start unpaid orders (also re-checked in the bridge).
 *  - ONLY the human Payment Coordinator can mark paid.
 *  - ONLY the human Delivery Coordinator can mark delivered.
 */
export const PERMISSION_MATRIX: Record<Role, readonly Permission[]> = Object.freeze({
  'agent:prospecting': Object.freeze([
    'prospect.create',
    'prospect.update_fields',
    'prospect.request_outreach',
    'escalate',
  ] as Permission[]),
  'agent:conversation': Object.freeze([
    'reply.receive',
    'reply.classify',
    'reply.draft',
    'quote.prepare',
    'escalate',
    'suppress.add',
    'message.send',
    'record.side_status',
  ] as Permission[]),
  'agent:sales': Object.freeze([
    'quote.prepare',
    'deal.record',
    'escalate',
    'reply.draft',
    'record.side_status',
  ] as Permission[]),
  'agent:order_prep': Object.freeze([
    'order.prepare',
    'order.validate_engine1',
    'order.notify_human',
    'escalate',
  ] as Permission[]),
  'system:engine1': Object.freeze(['research.start'] as Permission[]),
  'system': Object.freeze([
    'message.send',
    'alert.email',
    'reply.receive',
    'suppress.add',
    'escalate',
  ] as Permission[]),
  'human:owner': Object.freeze([
    'approval.decide',
    'control.pause',
    'control.automation',
    'control.takeover',
    'quality.review',
    'quality.approve',
    'record.close',
    'record.side_status',
    'settings.write',
    'suppression.manage',
    'suppress.add',
    'audit.read',
    'report.read',
    'escalate',
    'override',
    'reply.receive',
  ] as Permission[]),
  'human:payment_coordinator': Object.freeze([
    'payment.mark_paid',
    'audit.read',
    'report.read',
  ] as Permission[]),
  'human:delivery_coordinator': Object.freeze([
    'delivery.mark_delivered',
    'record.close',
    'record.side_status',
    'audit.read',
  ] as Permission[]),
})

export function can(role: Role, permission: Permission): boolean {
  return PERMISSION_MATRIX[role]?.includes(permission) ?? false
}

export function assertPermission(actor: Actor, permission: Permission): void {
  if (!can(actor.role, permission)) {
    throw new PermissionError(
      `${actor.role} is not permitted to perform "${permission}"`,
    )
  }
}

/** Permissions that must never exist on any agent role — asserted by tests. */
export const AGENT_FORBIDDEN: { role: Role; permission: Permission }[] = [
  { role: 'agent:prospecting', permission: 'message.send' },
  { role: 'agent:prospecting', permission: 'payment.mark_paid' },
  { role: 'agent:prospecting', permission: 'delivery.mark_delivered' },
  { role: 'agent:conversation', permission: 'payment.mark_paid' },
  { role: 'agent:conversation', permission: 'delivery.mark_delivered' },
  { role: 'agent:sales', permission: 'payment.mark_paid' },
  { role: 'agent:sales', permission: 'delivery.mark_delivered' },
  { role: 'agent:order_prep', permission: 'payment.mark_paid' },
  { role: 'agent:order_prep', permission: 'research.start' },
  { role: 'agent:order_prep', permission: 'delivery.mark_delivered' },
  { role: 'system:engine1', permission: 'payment.mark_paid' },
  { role: 'system:engine1', permission: 'delivery.mark_delivered' },
  { role: 'system:engine1', permission: 'deal.record' },
]

export const ROLE_LABEL: Record<Role, string> = {
  'agent:prospecting': 'Prospecting agent',
  'agent:conversation': 'Conversation agent',
  'agent:sales': 'Sales agent',
  'agent:order_prep': 'Order Prep agent',
  'system:engine1': 'Engine 1 bridge',
  'system': 'System',
  'human:owner': 'Owner (human)',
  'human:payment_coordinator': 'Payment Coordinator (human)',
  'human:delivery_coordinator': 'Delivery Coordinator (human)',
}

export const actors = {
  prospecting: { role: 'agent:prospecting' } as Actor,
  conversation: { role: 'agent:conversation' } as Actor,
  sales: { role: 'agent:sales' } as Actor,
  orderPrep: { role: 'agent:order_prep' } as Actor,
  engine1: { role: 'system:engine1' } as Actor,
  system: { role: 'system' } as Actor,
  owner: { role: 'human:owner', id: 'owner' } as Actor,
  paymentCoordinator: { role: 'human:payment_coordinator', id: 'owner' } as Actor,
  deliveryCoordinator: { role: 'human:delivery_coordinator', id: 'owner' } as Actor,
}
