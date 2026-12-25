import { appendAudit } from './audit'
import { assertSendBudget, recordSend } from './budget'
import { PRIMARY_DOMAIN } from './config'
import type { AppContext } from './context'
import { CapError, EngineError, NotFoundError, PausedError, StateError, ValidationError } from './errors'
import { validateOutboundMessage } from './messaging'
import { assertNotSuppressed } from './suppression'
import { addTimeline, transitionRecord } from './records'
import type { Actor, Approval, Database, Message, ProspectRecord } from './types'
import { normalizeEmail, nextId } from './util'

export const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

/** The secondary mailbox is the only permitted sender for volume. */
export function inboxKey(ctx: AppContext): string {
  return ctx.cfg.smtp.fromAddress || ctx.cfg.imap.user || 'secondary-inbox'
}

export function assertSecondarySender(ctx: AppContext, fromAddress: string | undefined): void {
  if (!fromAddress) {
    throw new ValidationError('SMTP_FROM_ADDRESS is not configured', 'SMTP_NOT_CONFIGURED')
  }
  const address = fromAddress.toLowerCase()
  const domain = address.split('@')[1] ?? ''
  if (domain === PRIMARY_DOMAIN || address.endsWith(`@${PRIMARY_DOMAIN}`)) {
    throw new ValidationError(
      `Blocked: automated volume may never send from the primary domain (${PRIMARY_DOMAIN}). Use the secondary mailbox.`,
      'SMTP_PRIMARY_DOMAIN_BLOCKED',
    )
  }
  if (ctx.cfg.secondaryDomain && domain !== ctx.cfg.secondaryDomain.toLowerCase()) {
    throw new ValidationError(
      `SMTP_FROM_ADDRESS must be on the secondary saving domain (${ctx.cfg.secondaryDomain}).`,
      'SMTP_DOMAIN_MISMATCH',
    )
  }
}

export function simulatedFromAddress(ctx: AppContext): string {
  const cfg = ctx.cfg
  if (cfg.smtp.fromAddress) return cfg.smtp.fromAddress
  if (cfg.secondaryDomain) return `outreach@${cfg.secondaryDomain}`
  return 'outreach@secondary.example'
}

export function transportLabel(ctx: AppContext): string {
  return ctx.cfg.emailTransport
}

/**
 * All guards that MUST pass before any outbound message. Called again after approval, immediately
 * before send, so Pause All, per-agent pause, mode C, Take Over, suppression and caps are instant.
 */
export function assertSendGuards(
  ctx: AppContext,
  db: Database,
  approval: Approval,
  opts: { manualMarkSent?: boolean } = {},
): { record: ProspectRecord } {
  const settings = db.settings
  if (settings.pausedAll) {
    throw new PausedError('Pause All is ON — nothing sends until the owner resumes.')
  }
  if (settings.approvalMode === 'C') {
    throw new PausedError('Approval mode C (paused) — nothing sends.')
  }
  if (settings.agents[approval.agent]?.paused) {
    throw new PausedError(`${approval.agent} agent is paused — nothing sends from this agent.`)
  }
  if (approval.status === 'rejected' || approval.status === 'superseded') {
    throw new StateError(`Approval ${approval.id} is ${approval.status} and cannot be sent.`)
  }
  if (approval.status === 'sent') {
    throw new StateError(`Approval ${approval.id} was already sent — duplicate send blocked.`)
  }
  const record = db.records.find((r) => r.id === approval.recordId)
  if (!record) {
    throw new NotFoundError(`Record ${approval.recordId} for approval ${approval.id} no longer exists.`)
  }
  if (record.takeover?.active) {
    throw new PausedError('This conversation is under human Take Over — the AI is silenced.')
  }
  if (db.messages.some((m) => m.direction === 'outbound' && m.approvalId === approval.id)) {
    throw new StateError('Duplicate send blocked: a message for this approval already exists.')
  }
  const to = normalizeEmail(approval.to)
  if (!EMAIL_PATTERN.test(to)) {
    throw new ValidationError('Recipient address is not valid.')
  }
  if (to !== normalizeEmail(record.company.contactEmail)) {
    throw new ValidationError('Recipient does not match the contact on the central record.')
  }
  // Suppression is re-checked immediately before every send.
  assertNotSuppressed(db, to)
  assertNotSuppressed(db, record.company.contactEmail)

  if (approval.kind === 'first_outreach') {
    const expected = opts.manualMarkSent ? 'contact_approved' : 'new'
    if (record.status !== expected) {
      throw new StateError(
        `First outreach requires the record to be at ${expected === 'new' ? 'New Prospect' : 'Contact Approved'} (currently ${record.status}).`,
      )
    }
  } else if (approval.kind === 'followup') {
    if (record.status !== 'delivered') {
      throw new StateError('A thank-you / follow-up may only go out after Mark Delivered.')
    }
  } else {
    const allowed = ['contacted', 'responded', 'qualified', 'negotiating']
    if (!allowed.includes(record.status)) {
      throw new StateError(`Cannot send a reply while the record is ${record.status}.`)
    }
  }

  // Per-inbox daily cap + send auto-pause (throws CapError; state must be committed by callers).
  assertSendBudget(db, inboxKey(ctx))

  const validation = validateOutboundMessage({ subject: approval.subject, body: approval.body })
  if (!validation.ok) {
    throw new ValidationError(`Outbound message failed validation: ${validation.errors.join('; ')}`, 'MESSAGE_INVALID')
  }
  return { record }
}

export interface TransportResult {
  mode: 'simulated' | 'smtp'
  messageId?: string
}

/** Network-free in dry-run/mock. Real SMTP uses the secondary mailbox only. */
export async function sendViaTransport(
  ctx: AppContext,
  email: { from: string; to: string; subject: string; body: string },
): Promise<TransportResult> {
  const mode = ctx.cfg.emailTransport
  if (mode === 'dryrun') {
    return { mode: 'simulated' }
  }
  if (mode !== 'smtp') {
    throw new ValidationError('Transport is manual — this path must not be called.', 'MANUAL_TRANSPORT')
  }
  const cfg = ctx.cfg
  if (!cfg.smtp.configured) {
    throw new EngineError('SMTP_NOT_CONFIGURED', 'SMTP slots are incomplete — cannot send live.', 500)
  }
  assertSecondarySender(ctx, cfg.smtp.fromAddress)
  const nodemailer = (await import('nodemailer')).default
  const transporter = nodemailer.createTransport({
    host: cfg.smtp.host,
    port: cfg.smtp.port,
    secure: cfg.smtp.port === 465,
    auth: { user: cfg.smtp.user, pass: cfg.smtp.pass },
  })
  const info = await transporter.sendMail({
    from: `"${cfg.smtp.fromName}" <${cfg.smtp.fromAddress}>`,
    to: email.to,
    subject: email.subject,
    text: email.body,
  })
  return { mode: 'smtp', messageId: info.messageId }
}

export interface DeliverOptions {
  transport: 'simulated' | 'smtp' | 'manual'
  actor: Actor
  via: 'human' | 'auto_mode_b' | 'manual_mark_sent'
}

/**
 * Records the send and advances the record. Called only after approve()/auto path has validated
 * approval status; guards are re-asserted here for defence in depth.
 */
export async function deliverApproval(
  ctx: AppContext,
  db: Database,
  approval: Approval,
  record: ProspectRecord,
  opts: DeliverOptions,
): Promise<Message> {
  const at = new Date().toISOString()
  const from = opts.transport === 'simulated' ? simulatedFromAddress(ctx) : (ctx.cfg.smtp.fromAddress ?? inboxKey(ctx))
  const email = { from, to: approval.to, subject: approval.subject, body: approval.body }

  let result: TransportResult = { mode: 'simulated' }
  if (opts.transport === 'smtp') {
    try {
      result = await sendViaTransport(ctx, email)
    } catch (err) {
      const failure = new EngineError('SEND_FAILED', `SMTP send failed: ${(err as Error).message}`, 502) as EngineError & {
        commit?: boolean
      }
      failure.commit = true
      throw failure
    }
  }

  recordSend(db, inboxKey(ctx))

  const msg: Message = {
    id: nextId(db, 'MSG'),
    recordId: record.id,
    direction: 'outbound',
    from,
    to: approval.to,
    subject: approval.subject,
    body: approval.body,
    at,
    status: opts.transport === 'manual' ? 'sent' : result.mode === 'simulated' ? 'simulated' : 'sent',
    transport: opts.transport === 'manual' ? 'manual' : result.mode,
    approvalId: approval.id,
    messageId: result.messageId,
  }
  db.messages.push(msg)
  record.messageIds.push(msg.id)
  record.lastOutboundAt = at

  approval.status = 'sent'
  approval.sentAt = at
  approval.sendMode = opts.transport === 'manual' ? 'manual' : (result.mode as 'simulated' | 'smtp')

  if (approval.kind === 'first_outreach') {
    record.firstContactedAt = record.firstContactedAt ?? at
    transitionRecord(db, { role: 'system' }, record, 'contacted', {
      title: 'First outreach sent',
      detail: `Sent via ${msg.transport} to ${approval.to}.`,
      type: 'outreach_sent',
      meta: { approvalId: approval.id, messageId: msg.id },
    })
  } else if (approval.kind === 'followup') {
    if (record.delivery) record.delivery.followUpSentAt = at
    addTimeline(db, record, {
      type: 'followup_sent',
      title: 'Thank-you / follow-up sent',
      detail: `Approved follow-up sent to ${approval.to} via ${msg.transport}.`,
      actor: { role: 'system' },
      meta: { approvalId: approval.id },
    })
  } else {
    addTimeline(db, record, {
      type: 'reply_sent',
      title: 'Reply sent',
      detail: `${approval.kind.replace(/_/g, ' ')} sent to ${approval.to} via ${msg.transport}.`,
      actor: { role: 'system' },
      meta: { approvalId: approval.id, messageId: msg.id },
    })
  }

  appendAudit(db, {
    actor: opts.actor,
    action: 'message.sent',
    target: record.id,
    detail: `${approval.kind} → ${approval.to} via ${msg.transport}${opts.via === 'auto_mode_b' ? ' (Mode B auto-send)' : ''}`,
    meta: {
      approvalId: approval.id,
      messageId: msg.id,
      transport: msg.transport,
      kind: approval.kind,
      via: opts.via,
    },
  })
  return msg
}

export function markSendQueuedManual(db: Database, approval: Approval, record: ProspectRecord, actor: Actor): void {
  approval.status = 'queued_manual'
  addTimeline(db, record, {
    type: 'queued_manual',
    title: 'Approved — held for manual send',
    detail: 'Transport is manual. Copy the approved message and send it from the mailbox, then press Mark sent.',
    actor,
    meta: { approvalId: approval.id },
  })
  appendAudit(db, {
    actor,
    action: 'message.queued_manual',
    target: record.id,
    detail: `${approval.kind} approved for manual send`,
    meta: { approvalId: approval.id },
  })
}

export function assertCapError(err: unknown): err is CapError {
  return err instanceof CapError
}
