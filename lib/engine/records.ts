import { addAlert } from './alerts'
import { appendAudit } from './audit'
import { NotFoundError, PermissionError, ValidationError } from './errors'
import { STAGE_LABELS, assertTransition } from './lifecycle'
import { assertPermission } from './permissions'
import { addSuppression, assertNotSuppressed, findSuppression } from './suppression'
import type {
  Actor,
  Database,
  Escalation,
  EscalationReason,
  ProspectRecord,
  RecordStatus,
  SourceCompany,
  TimelineEntry,
} from './types'
import { domainFromWebsite, nextId, normalizeEmail } from './util'

export function addTimeline(
  db: Database,
  record: ProspectRecord,
  entry: { type: string; title: string; detail?: string; actor: Actor; meta?: Record<string, unknown> },
): TimelineEntry {
  const item: TimelineEntry = {
    id: nextId(db, 'TL'),
    at: new Date().toISOString(),
    type: entry.type,
    title: entry.title,
    detail: entry.detail,
    actor: entry.actor.role,
    meta: entry.meta,
  }
  record.timeline.push(item)
  record.updatedAt = item.at
  return item
}

export function requireRecord(db: Database, id: string): ProspectRecord {
  const record = db.records.find((r) => r.id === id)
  if (!record) throw new NotFoundError(`Record ${id} not found`)
  return record
}

export function findRecordByEmail(db: Database, email: string): ProspectRecord | undefined {
  const n = normalizeEmail(email)
  return db.records.find((r) => normalizeEmail(r.company.contactEmail) === n)
}

export interface CreateRecordInput {
  company: SourceCompany
  source: ProspectRecord['source']
}

/** Suppression is checked BEFORE a record can be created, and duplicate businesses are refused. */
export function createRecord(db: Database, actor: Actor, input: CreateRecordInput): ProspectRecord {
  assertPermission(actor, 'prospect.create')
  const email = normalizeEmail(input.company.contactEmail)
  assertNotSuppressed(db, email)

  const domain = domainFromWebsite(input.company.website)
  const duplicate = db.records.find((r) => {
    const sameEmail = normalizeEmail(r.company.contactEmail) === email
    const sameDomain = domain && domainFromWebsite(r.company.website) === domain
    return sameEmail || sameDomain
  })
  if (duplicate) {
    throw new ValidationError(`Duplicate prospect: ${input.company.name} already exists as ${duplicate.id}`, 'DUPLICATE_PROSPECT')
  }

  const now = new Date().toISOString()
  const id = nextId(db, 'PR')
  const record: ProspectRecord = {
    id,
    createdAt: now,
    updatedAt: now,
    company: {
      name: input.company.name,
      website: input.company.website,
      industry: input.company.industry,
      country: input.company.country,
      contactName: input.company.contactName,
      contactRole: input.company.contactRole,
      contactEmail: input.company.contactEmail,
      description: input.company.description,
      researchNeed: input.company.researchNeed,
      sourceUrls: input.company.sourceUrls,
      dateVerified: input.company.dateVerified ?? now.slice(0, 10),
      assumptions: input.company.assumptions ?? [],
    },
    status: 'new',
    source: input.source,
    messageIds: [],
    approvalIds: [],
    timeline: [],
  }
  db.records.push(record)
  addTimeline(db, record, {
    type: 'discovered',
    title: 'Prospect discovered',
    detail: `${input.company.name} (${input.company.country}) — public business contact recorded with source URLs.`,
    actor,
  })
  appendAudit(db, {
    actor,
    action: 'prospect.created',
    target: record.id,
    detail: input.company.name,
    meta: { country: input.company.country, source: input.source, contactDomain: email.split('@')[1] },
  })
  return record
}

export interface TransitionOptions {
  title?: string
  detail?: string
  type?: string
  reason?: string
  meta?: Record<string, unknown>
  skipAudit?: boolean
}

export function transitionRecord(
  db: Database,
  actor: Actor,
  record: ProspectRecord,
  to: RecordStatus,
  opts: TransitionOptions = {},
): ProspectRecord {
  const from = record.status
  assertTransition(record, to, actor)
  record.status = to
  record.statusReason = opts.reason
  record.updatedAt = new Date().toISOString()
  addTimeline(db, record, {
    type: opts.type ?? 'status_changed',
    title: opts.title ?? `Status: ${STAGE_LABELS[from]} → ${STAGE_LABELS[to]}`,
    detail: opts.detail ?? opts.reason,
    actor,
    meta: { from, to, ...(opts.meta ?? {}) },
  })
  if (!opts.skipAudit) {
    appendAudit(db, {
      actor,
      action: 'record.status_changed',
      target: record.id,
      detail: `${from} → ${to}`,
      meta: opts.reason ? { reason: opts.reason } : undefined,
    })
  }
  return record
}

export function createEscalation(
  db: Database,
  input: {
    record?: ProspectRecord
    recordId?: string
    reason: EscalationReason
    detail: string
    sourceMessageId?: string
    actor?: Actor
  },
): Escalation {
  const recordId = input.record?.id ?? input.recordId
  if (input.record && input.record.status !== 'opted_out' && input.record.status !== 'cancelled') {
    input.record.escalated = true
    addTimeline(db, input.record, {
      type: 'escalated',
      title: 'Escalated to human',
      detail: input.detail,
      actor: input.actor ?? { role: 'system' },
      meta: { reason: input.reason },
    })
  }
  const escalation: Escalation = {
    id: nextId(db, 'ESC'),
    recordId,
    reason: input.reason,
    detail: input.detail,
    sourceMessageId: input.sourceMessageId,
    createdAt: new Date().toISOString(),
    status: 'open',
  }
  db.escalations.push(escalation)
  addAlert(db, {
    type: 'escalation',
    title: `Escalation ${escalation.id}: ${input.reason.replace(/_/g, ' ')}`,
    detail: input.detail,
    recordId,
  })
  appendAudit(db, {
    actor: input.actor ?? { role: 'system' },
    action: 'escalation.created',
    target: recordId ?? escalation.id,
    detail: `${input.reason}: ${input.detail}`.slice(0, 400),
    meta: { escalationId: escalation.id, reason: input.reason },
  })
  return escalation
}

/** Suppresses a contact and opens a human escalation without sending anything. */
export function escalateAndSuppress(
  db: Database,
  actor: Actor,
  record: ProspectRecord | undefined,
  input: {
    reason: EscalationReason
    suppressionReason?: 'hostile_legal' | 'opt_out'
    detail: string
    sourceMessageId?: string
  },
): Escalation {
  if (record && input.suppressionReason) {
    addSuppression(db, actor, {
      type: 'email',
      value: record.company.contactEmail,
      reason: input.suppressionReason,
      permanent: true,
      recordId: record.id,
      note: input.detail.slice(0, 200),
    })
  }
  return createEscalation(db, {
    record,
    recordId: record?.id,
    reason: input.reason,
    detail: input.detail,
    sourceMessageId: input.sourceMessageId,
    actor,
  })
}

export function assertHumanRole(actor: Actor, allowed: Actor['role'][]): void {
  if (!allowed.includes(actor.role)) {
    throw new PermissionError(`${actor.role} cannot perform this human-only action`)
  }
}

export function markSuppressedNotice(record: ProspectRecord, db: Database): void {
  record.escalated = true
  void findSuppression(db, record.company.contactEmail)
}
