import { addAlert } from './alerts'
import { appendAudit } from './audit'
import {
  assertSendGuards,
  deliverApproval,
  markSendQueuedManual,
} from './comms'
import type { AppContext } from './context'
import { CapError, EngineError, NotFoundError, PausedError, StateError, ValidationError } from './errors'
import { assertPermission, actors } from './permissions'
import { addTimeline, transitionRecord } from './records'
import { AGENT_ROLE_BY_KEY, type Actor, type AgentKey, type Approval, type ApprovalKind, type Database, type ProspectRecord } from './types'
import { nextId } from './util'
import { validateOutboundMessage } from './messaging'

export function requireApproval(db: Database, id: string): Approval {
  const a = db.approvals.find((x) => x.id === id)
  if (!a) throw new NotFoundError(`Approval ${id} not found`)
  return a
}

/** Kills any queued AI drafts for a record so stale drafts can never be sent. */
export function cancelPendingApprovals(db: Database, recordId: string, reason: string, actor?: Actor): number {
  let count = 0
  const at = new Date().toISOString()
  for (const a of db.approvals) {
    if (a.recordId === recordId && a.status === 'pending') {
      a.status = 'superseded'
      a.reason = reason
      a.decidedAt = at
      count += 1
    }
  }
  if (count > 0) {
    const record = db.records.find((r) => r.id === recordId)
    if (record?.quote && db.approvals.find((a) => a.id === record.quote?.approvalId && a.status === 'superseded')) {
      delete record.quote
    }
    appendAudit(db, {
      actor: actor ?? { role: 'system' },
      action: 'approval.superseded',
      target: recordId,
      detail: `${count} pending draft(s) superseded: ${reason}`,
    })
  }
  return count
}

export interface ApprovalInput {
  record: ProspectRecord
  agent: AgentKey
  kind: ApprovalKind
  autoEligible: Approval['autoEligible']
  subject: string
  body: string
  classification?: string
}

export interface RequestApprovalResult {
  approval: Approval
  autoSent: boolean
  autoBlockedReason?: string
}

/**
 * Queues a draft for human approval (Mode A) and — only in Mode B, above the owner's reviewed-count
 * threshold, inside caps — attempts a low-risk auto-send.
 */
export async function requestApproval(
  ctx: AppContext,
  db: Database,
  input: ApprovalInput,
): Promise<RequestApprovalResult> {
  const validation = validateOutboundMessage({ subject: input.subject, body: input.body })
  if (!validation.ok) {
    throw new ValidationError(
      `Refusing to queue a non-compliant draft: ${validation.errors.join('; ')}`,
      'DRAFT_INVALID',
    )
  }
  const dup = db.approvals.find(
    (a) =>
      a.recordId === input.record.id &&
      a.status === 'pending' &&
      a.subject === input.subject &&
      a.body === input.body,
  )
  if (dup) return { approval: dup, autoSent: false, autoBlockedReason: 'Duplicate draft already pending' }

  const approval: Approval = {
    id: nextId(db, 'APR'),
    recordId: input.record.id,
    agent: input.agent,
    kind: input.kind,
    autoEligible: input.autoEligible,
    to: input.record.company.contactEmail,
    subject: input.subject,
    body: input.body,
    status: 'pending',
    createdAt: new Date().toISOString(),
    classification: input.classification,
  }
  db.approvals.push(approval)
  input.record.approvalIds.push(approval.id)
  addTimeline(db, input.record, {
    type: 'draft_prepared',
    title: 'Draft prepared for approval',
    detail: `${AGENT_ROLE_BY_KEY[input.agent]} prepared a ${input.kind.replace(/_/g, ' ')} draft.`,
    actor: { role: AGENT_ROLE_BY_KEY[input.agent] },
    meta: { approvalId: approval.id, kind: input.kind },
  })
  appendAudit(db, {
    actor: { role: AGENT_ROLE_BY_KEY[input.agent] },
    action: 'approval.created',
    target: input.record.id,
    detail: `${input.kind} draft ${approval.id} queued (Mode ${db.settings.approvalMode})`,
    meta: { approvalId: approval.id, kind: input.kind, autoEligible: input.autoEligible },
  })

  const auto = await attemptAutoSend(ctx, db, approval)
  return { approval, autoSent: auto.sent, autoBlockedReason: auto.reason }
}

export interface AutoEligibility {
  eligible: boolean
  reason?: string
}

/** Mode B rules: only low-risk first outreach and simple FAQ/identity replies, inside caps. */
export function modeBAutoEligibility(ctx: AppContext, db: Database, approval: Approval): AutoEligibility {
  const s = db.settings
  if (s.approvalMode !== 'B') return { eligible: false, reason: 'Approval mode is not B' }
  if (s.pausedAll) return { eligible: false, reason: 'Pause All is ON' }
  if (s.agents[approval.agent]?.paused) return { eligible: false, reason: 'Agent is paused' }
  if (s.autoPause.sends) return { eligible: false, reason: 'Sending is auto-paused' }
  if (ctx.cfg.emailTransport === 'manual') return { eligible: false, reason: 'Manual transport holds for human' }
  const threshold = s.modeB.reviewedThreshold
  if (threshold === null || threshold < 1) {
    return { eligible: false, reason: 'Mode B reviewed-count threshold is not set by the owner' }
  }
  if (db.stats.reviewedApprovedCount < threshold) {
    return {
      eligible: false,
      reason: `Only ${db.stats.reviewedApprovedCount} of ${threshold} required human-reviewed sends`,
    }
  }
  if (approval.kind === 'quote' || approval.kind === 'sales_reply' || approval.kind === 'followup' || approval.kind === 'delivery_notice') {
    return { eligible: false, reason: 'Quotes, sales replies and follow-ups always stay human' }
  }
  if (approval.autoEligible === 'low_risk_outreach') {
    if (approval.kind !== 'first_outreach') return { eligible: false, reason: 'Not a first outreach' }
    if (!s.autoSendEnabled) return { eligible: false, reason: 'AUTO_SEND_ENABLED is OFF' }
    return { eligible: true }
  }
  if (approval.autoEligible === 'simple_faq' || approval.autoEligible === 'identity') {
    if (!s.autoReplyEnabled) return { eligible: false, reason: 'AUTO_REPLY_ENABLED is OFF' }
    return { eligible: true }
  }
  return { eligible: false, reason: 'Draft is not auto-eligible' }
}

async function attemptAutoSend(
  ctx: AppContext,
  db: Database,
  approval: Approval,
): Promise<{ sent: boolean; reason?: string }> {
  const elig = modeBAutoEligibility(ctx, db, approval)
  if (!elig.eligible) return { sent: false, reason: elig.reason }
  try {
    const result = await executeApprovedSend(ctx, db, approval, {
      via: 'auto_mode_b',
      actor: { role: 'system' },
    })
    return { sent: result.sent, reason: result.sent ? undefined : result.reason }
  } catch (err) {
    // Committed inside the mutation: caps/auto-pause alerts stay recorded; the draft remains pending.
    return { sent: false, reason: (err as Error).message }
  }
}

interface ExecuteResult {
  sent: boolean
  queuedManual: boolean
  reason?: string
}

/** Shared by human approval and Mode B auto-send. Assumes guards have been asserted. */
async function executeApprovedSend(
  ctx: AppContext,
  db: Database,
  approval: Approval,
  opts: { via: 'human' | 'auto_mode_b'; actor: Actor },
  guardOpts: { manualMarkSent?: boolean } = {},
): Promise<ExecuteResult & { record: ProspectRecord }> {
  const { record } = assertSendGuards(ctx, db, approval, guardOpts)

  const now = new Date().toISOString()
  if (opts.via === 'human') {
    approval.status = 'approved'
    approval.decidedAt = now
    approval.decidedBy = opts.actor.role
    approval.decidedVia = 'human'
  } else {
    approval.status = 'approved'
    approval.decidedAt = now
    approval.decidedBy = 'system'
    approval.decidedVia = 'auto_mode_b'
  }

  if (opts.via === 'human' && ctx.cfg.emailTransport === 'manual') {
    // Approving a first outreach still records the Contact Approved gate before the human sends.
    if (approval.kind === 'first_outreach') {
      transitionRecord(db, opts.actor, record, 'contact_approved', {
        title: 'Contact approved by owner',
        detail: 'First outreach approved — held for manual send.',
      })
      record.contactApprovedAt = new Date().toISOString()
    }
    db.stats.reviewedApprovedCount += 1
    markSendQueuedManual(db, approval, record, opts.actor)
    appendAudit(db, {
      actor: opts.actor,
      action: 'approval.approved',
      target: record.id,
      detail: `${approval.id} approved (${approval.kind}) — manual transport`,
      meta: { approvalId: approval.id, kind: approval.kind, via: opts.via },
    })
    return { sent: false, queuedManual: true, record }
  }

  if (approval.kind === 'first_outreach') {
    transitionRecord(db, opts.via === 'human' ? opts.actor : { role: 'system' }, record, 'contact_approved', {
      title: opts.via === 'human' ? 'Contact approved by owner' : 'Contact approved (Mode B auto-send)',
      detail: `Approval ${approval.id} granted.`,
    })
    record.contactApprovedAt = new Date().toISOString()
  }

  if (opts.via === 'human') db.stats.reviewedApprovedCount += 1

  appendAudit(db, {
    actor: opts.actor,
    action: 'approval.approved',
    target: record.id,
    detail: `${approval.id} approved (${approval.kind}) via ${opts.via}`,
    meta: { approvalId: approval.id, kind: approval.kind, via: opts.via },
  })

  try {
    await deliverApproval(ctx, db, approval, record, {
      transport: ctx.cfg.emailTransport === 'dryrun' ? 'simulated' : 'smtp',
      actor: opts.via === 'human' ? opts.actor : { role: 'system' },
      via: opts.via,
    })
  } catch (err) {
    if ((err as { commit?: boolean }).commit) {
      // Commit the failure audit/alert, keep the draft pending.
      approval.status = 'pending'
      approval.decidedAt = undefined
      approval.decidedBy = undefined
      approval.decidedVia = undefined
      if (opts.via === 'human') db.stats.reviewedApprovedCount = Math.max(0, db.stats.reviewedApprovedCount - 1)
      addAlert(db, {
        type: 'system',
        title: 'Send failed',
        detail: `${approval.id}: ${(err as Error).message}`.slice(0, 300),
        recordId: record.id,
      })
      appendAudit(db, {
        actor: opts.actor,
        action: 'message.failed',
        target: record.id,
        detail: `${approval.id}: ${(err as Error).message}`.slice(0, 300),
        meta: { approvalId: approval.id },
      })
      addTimeline(db, record, {
        type: 'send_failed',
        title: 'Send failed — draft returned to queue',
        detail: (err as Error).message.slice(0, 300),
        actor: opts.actor,
      })
      throw err
    }
    throw err
  }
  return { sent: true, queuedManual: false, record }
}

/**
 * Human approval (Mode A / B). Re-checks every guard at the moment of send.
 * If a cap blocks the send, the cap auto-pause and alert are still committed.
 */
export async function approve(
  ctx: AppContext,
  actor: Actor,
  approvalId: string,
  opts: { body?: string } = {},
): Promise<{ approval: Approval; queuedManual: boolean; sent: boolean }> {
  let deferredError: unknown = null
  let result: { approval: Approval; queuedManual: boolean; sent: boolean } | null = null

  await ctx.store.mutate(async (db) => {
    assertPermission(actor, 'approval.decide')
    const approval = requireApproval(db, approvalId)
    if (approval.status !== 'pending') {
      throw new StateError(`Approval ${approvalId} is ${approval.status}; only pending drafts can be approved.`)
    }
    if (opts.body !== undefined && opts.body.trim() && opts.body !== approval.body) {
      if (approval.kind !== 'first_outreach' && approval.kind !== 'faq_reply' && approval.kind !== 'identity_reply' && approval.kind !== 'quote' && approval.kind !== 'sales_reply' && approval.kind !== 'followup' && approval.kind !== 'other_reply') {
        throw new ValidationError('This draft cannot be edited')
      }
      const check = validateOutboundMessage({ subject: approval.subject, body: opts.body })
      if (!check.ok) {
        throw new ValidationError(`Edited message failed validation: ${check.errors.join('; ')}`, 'MESSAGE_INVALID')
      }
      approval.body = opts.body
      approval.edited = true
    }
    const record = db.records.find((r) => r.id === approval.recordId)
    if (!record) throw new NotFoundError('Record for approval not found')

    try {
      const exec = await executeApprovedSend(ctx, db, approval, { via: 'human', actor })
      result = { approval, queuedManual: exec.queuedManual, sent: exec.sent }
    } catch (err) {
      if (err instanceof CapError || (err as { commit?: boolean }).commit) {
        deferredError = err
        return
      }
      throw err
    }
  })

  if (deferredError) throw deferredError
  if (!result) throw new EngineError('APPROVAL_FAILED', 'Approval did not complete', 500)
  return result
}

export async function rejectApproval(
  ctx: AppContext,
  actor: Actor,
  approvalId: string,
  reason?: string,
): Promise<Approval> {
  return ctx.store.mutate((db) => {
    assertPermission(actor, 'approval.decide')
    const approval = requireApproval(db, approvalId)
    if (approval.status !== 'pending') {
      throw new StateError(`Approval ${approvalId} is ${approval.status}; only pending drafts can be rejected.`)
    }
    approval.status = 'rejected'
    approval.decidedAt = new Date().toISOString()
    approval.decidedBy = actor.role
    approval.decidedVia = 'human'
    approval.reason = reason
    const record = db.records.find((r) => r.id === approval.recordId)
    if (record) {
      if (record.quote?.approvalId === approval.id) delete record.quote
      addTimeline(db, record, {
        type: 'approval_rejected',
        title: 'Draft rejected',
        detail: reason ? `Reason: ${reason}` : 'Rejected without a note.',
        actor,
        meta: { approvalId: approval.id },
      })
    }
    appendAudit(db, {
      actor,
      action: 'approval.rejected',
      target: approval.recordId,
      detail: `${approval.id} rejected${reason ? `: ${reason}` : ''}`,
      meta: { approvalId: approval.id, kind: approval.kind },
    })
    return approval
  })
}

/** Manual transport: the human sent the approved draft from the mailbox and presses Mark sent. */
export async function markManualSent(
  ctx: AppContext,
  actor: Actor,
  approvalId: string,
): Promise<Approval> {
  let deferredError: unknown = null
  let out: Approval | null = null
  await ctx.store.mutate(async (db) => {
    assertPermission(actor, 'approval.decide')
    const approval = requireApproval(db, approvalId)
    if (approval.status !== 'queued_manual') {
      throw new StateError(`Approval ${approvalId} is ${approval.status}; only manually queued drafts can be marked sent.`)
    }
    try {
      const record = db.records.find((r) => r.id === approval.recordId)
      if (!record) throw new NotFoundError('Record not found')
      // Guards (without the first-outreach 'new' check, since it already passed Contact Approved).
      assertSendGuards(ctx, db, approval, { manualMarkSent: true })
      await deliverApproval(ctx, db, approval, record, {
        transport: 'manual',
        actor,
        via: 'human',
      })
      out = approval
    } catch (err) {
      if (err instanceof CapError) {
        deferredError = err
        return
      }
      throw err
    }
  })
  if (deferredError) throw deferredError
  if (!out) throw new EngineError('MANUAL_SEND_FAILED', 'Manual send could not be recorded', 500)
  return out
}

export function isPausedForAgent(db: Database, agent: AgentKey): boolean {
  return Boolean(db.settings.pausedAll || db.settings.agents[agent]?.paused)
}

export function assertNotPaused(ctx: AppContext, db: Database, agent?: AgentKey): void {
  if (db.settings.pausedAll) throw new PausedError('Pause All is ON')
  if (db.settings.approvalMode === 'C') throw new PausedError('Approval mode C (paused)')
  if (agent && db.settings.agents[agent]?.paused) throw new PausedError(`${agent} agent is paused`)
  void ctx
}

export const internalActors = actors
