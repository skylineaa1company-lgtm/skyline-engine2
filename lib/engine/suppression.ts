import { SuppressedError } from './errors'
import { assertPermission } from './permissions'
import type { Actor, Database, SuppressionEntry, SuppressionReason } from './types'
import { emailDomain, nextId, normalizeDomain, normalizeEmail } from './util'

export function normalizeSuppressionValue(type: 'email' | 'domain', value: string): string {
  return type === 'email' ? normalizeEmail(value) : normalizeDomain(value)
}

/** Finds an email-level or domain-level suppression match. */
export function findSuppression(db: Database, email: string): SuppressionEntry | undefined {
  const n = normalizeEmail(email)
  const domain = emailDomain(n)
  return db.suppression.find(
    (s) => (s.type === 'email' && s.normalized === n) || (s.type === 'domain' && s.normalized === domain),
  )
}

export function isSuppressed(db: Database, email: string): boolean {
  return Boolean(findSuppression(db, email))
}

export function assertNotSuppressed(db: Database, email: string): void {
  const hit = findSuppression(db, email)
  if (hit) {
    throw new SuppressedError(
      `${normalizeEmail(email)} is suppressed (${hit.reason}, ${hit.type}: ${hit.normalized}). No contact is allowed.`,
    )
  }
}

export interface AddSuppressionInput {
  type: 'email' | 'domain'
  value: string
  reason: SuppressionReason
  permanent?: boolean
  recordId?: string
  note?: string
}

export function addSuppression(db: Database, actor: Actor, input: AddSuppressionInput): SuppressionEntry {
  assertPermission(actor, 'suppress.add')
  const normalized = normalizeSuppressionValue(input.type, input.value)
  if (!normalized) throw new Error('Suppression value is empty')
  const existing = db.suppression.find((s) => s.type === input.type && s.normalized === normalized)
  if (existing) {
    // Never weaken an existing permanent suppression.
    if (input.permanent && !existing.permanent) existing.permanent = true
    if (input.recordId && !existing.recordId) existing.recordId = input.recordId
    return existing
  }
  const entry: SuppressionEntry = {
    id: nextId(db, 'SUP'),
    at: new Date().toISOString(),
    type: input.type,
    value: input.value.trim(),
    normalized,
    reason: input.reason,
    permanent: input.permanent ?? input.reason !== 'manual',
    recordId: input.recordId,
    note: input.note,
    createdBy: actor.role,
  }
  db.suppression.push(entry)
  return entry
}

/** Only the human owner may remove a suppression, and never a permanent opt-out. */
export function removeSuppression(db: Database, actor: Actor, id: string): void {
  if (actor.role !== 'human:owner') {
    throw new SuppressedError('Only the human owner can remove a suppression.')
  }
  const index = db.suppression.findIndex((s) => s.id === id)
  if (index < 0) throw new Error('Suppression not found')
  const entry = db.suppression[index]
  if (entry.permanent && entry.reason !== 'manual') {
    throw new SuppressedError(
      'Permanent opt-out / hostile / bounce suppressions cannot be removed. Respect the request.',
    )
  }
  db.suppression.splice(index, 1)
}
