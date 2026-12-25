import { addAlert } from '../alerts'
import { cancelPendingApprovals, requestApproval } from '../approvals'
import { appendAudit } from '../audit'
import { composeMessage } from '../brain'
import type { AppContext } from '../context'
import { extractRequirement, requirementSummary } from '../requirement'
import { CapError, ValidationError } from '../errors'
import { findFaqAnswer, findKbEntry } from '../kb'
import { isSideStatus } from '../lifecycle'
import { replySubject } from '../messaging'
import { actors } from '../permissions'
import {
  addTimeline,
  createEscalation,
  findRecordByEmail,
  requireRecord,
  transitionRecord,
} from '../records'
import { addSuppression } from '../suppression'
import { faqReplyTemplate, identityReplyTemplate } from '../templates'
import type {
  Message,
  MessageClassification,
  ProspectRecord,
  Database,
} from '../types'
import { nextId, normalizeEmail } from '../util'
import * as sales from './sales'

// --- Classification, in the required priority order -------------------------------
export const HOSTILE_LEGAL_PATTERN =
  /\b(gdpr|data protection|legal action|legal team|lawyer|attorney|solicitor|lawsuit|sue you|sue us|cease and desist|regulator|data commissioner|ico\b|harass(ment|ing)?|police|report you|unauthori[sz]ed|compliance team|privacy officer)\b/i

export const OPT_OUT_PATTERN =
  /\b(stop|unsubscribe[ds]?|opt[\s-]?out|remove me|take me off|no thanks|no thank you|not interested|don'?t (contact|email|message|write)|do not (contact|email|message|write)|never (contact|email) me|leave me alone|no further (contact|emails))\b/i

export const OPT_OUT_SHORT = /^\s*(no|nope|stop|unsubscribe)[.!\s]*$/i

export const AI_IDENTITY_PATTERN =
  /\b((are|is) (you|this|these|it) (a |an |written by |run by |operated by )?(ai|bot|robot|chatbot|human|real person|automated|machine|actual human))\b|\b(am i (talking|speaking) (to|with) (a |an )?(robot|bot|ai|human|real person))\b|\b(do you use|are you using) (ai|chatgpt|gpt|bots?)\b|\b(is (an )?ai (writing|sending|responding))\b|\b(human or (a )?(bot|ai))\b|\b(real person|actual human|human being)\b[^.?]*\?/i

export const QUALIFIED_PATTERN =
  /\b(i'?m interested|we'?re interested|interested|tell me more|more info|more information|more details|send (me |us |over )?(the )?(details|info|information|pricing|prices|package|packages|quote|sample|proposal)|sounds good|keen|happy to hear|yes please|let'?s (talk|chat|proceed|go ahead)|book (a call|it)|free sample|sample|pilot|quote|proposal|what would it cost for|how much for|can you send|count us in)\b/i

export const QUALIFIED_SHORT = /^\s*(yes|yeah|yep|sure|ok|okay|yes please)[.!\s]*$/i

export interface ClassificationResult {
  classification: MessageClassification
  faqEntryId?: string
  reason: string
}

/** Priority: hostile/legal → opt-out → AI identity → qualified interest → FAQ → unsure. */
export function classifyReply(body: string): ClassificationResult {
  const text = body ?? ''
  if (HOSTILE_LEGAL_PATTERN.test(text)) {
    return { classification: 'hostile_legal', reason: 'Hostile / legal / GDPR language detected' }
  }
  if (OPT_OUT_PATTERN.test(text) || OPT_OUT_SHORT.test(text.trim())) {
    return { classification: 'opt_out', reason: 'Opt-out / not-interested request' }
  }
  if (AI_IDENTITY_PATTERN.test(text)) {
    return { classification: 'ai_identity', reason: 'Sender asked whether this is AI or a human' }
  }
  if (QUALIFIED_PATTERN.test(text) || QUALIFIED_SHORT.test(text.trim())) {
    return { classification: 'qualified_interest', reason: 'Qualified interest signal' }
  }
  const faq = findFaqAnswer(text)
  if (faq && faq.score >= 2) {
    return { classification: 'faq', faqEntryId: faq.entry.id, reason: `Knowledge Base match: ${faq.entry.topic}` }
  }
  return { classification: 'unsure', reason: 'No rule matched — escalating to a human' }
}

export interface InboundInput {
  from?: string
  subject?: string
  body: string
  /** Used for manually logged replies where the sender is known from the record. */
  recordId?: string
  at?: string
  transport?: string
  messageId?: string
}

export interface InboundResult {
  recordId?: string
  messageId: string
  classification?: MessageClassification
  action: string
  approvalId?: string
  autoSent?: boolean
  escalationId?: string
  suppressed?: boolean
  dealId?: string
  orderCardId?: string
  detail?: string
}

const HUMAN_OWNED_STAGES = new Set([
  'deal_agreed',
  'awaiting_payment',
  'payment_verified',
  'research_processing',
  'quality_review',
  'delivered',
  'closed',
])

async function draftConversationReply(
  ctx: AppContext,
  db: Database,
  record: ProspectRecord,
  input: {
    kind: 'faq_reply' | 'identity_reply'
    autoEligible: 'simple_faq' | 'identity'
    template: { subject: string; body: string }
    inboundSubject?: string
    task: string
    system: string
    prompt: string
    classification: MessageClassification
  },
): Promise<{ approvalId?: string; autoSent: boolean; capBlocked?: boolean }> {
  let composed
  try {
    composed = await composeMessage(ctx, db, {
      agent: 'conversation',
      tier: 'fast',
      task: input.task,
      system: input.system,
      prompt: input.prompt,
      mockResult: input.template,
    })
  } catch (err) {
    if (err instanceof CapError) {
      appendAudit(db, {
        actor: actors.conversation,
        action: 'conversation.cap_blocked',
        target: record.id,
        detail: err.message,
      })
      return { autoSent: false, capBlocked: true }
    }
    throw err
  }
  const res = await requestApproval(ctx, db, {
    record,
    agent: 'conversation',
    kind: input.kind,
    autoEligible: input.autoEligible,
    subject: replySubject(input.inboundSubject, composed.subject),
    body: composed.body,
    classification: input.classification,
  })
  return { approvalId: res.approval.id, autoSent: res.autoSent }
}

/**
 * Agent 2 — Conversation. Receives a normalised inbound reply and acts in the required order:
 * hostile/legal → suppress + escalate, send nothing · opt-out → suppress permanently, record, send nothing ·
 * AI/human question → honest answer · qualified interest → record requirement, hand to Sales ·
 * FAQ → KB-only draft · unsure → escalate.
 */
export async function handleInbound(ctx: AppContext, input: InboundInput): Promise<InboundResult> {
  return ctx.store.mutate(async (db) => {
    return processInbound(ctx, db, input)
  })
}

async function processInbound(ctx: AppContext, db: Database, input: InboundInput): Promise<InboundResult> {
  const body = (input.body ?? '').trim()
  if (!body) throw new ValidationError('Reply body is empty')
  const at = input.at ?? new Date().toISOString()

  let record: ProspectRecord | undefined
  if (input.recordId) {
    record = requireRecord(db, input.recordId)
  } else if (input.from) {
    record = findRecordByEmail(db, input.from)
  }

  const from = record ? record.company.contactEmail : normalizeEmail(input.from ?? 'unknown@unknown.invalid')
  const subject = input.subject?.trim() || '(no subject)'
  const pre = classifyReply(body)

  const msg: Message = {
    id: nextId(db, 'MSG'),
    recordId: record?.id,
    direction: 'inbound',
    from,
    to: '',
    subject,
    body,
    at,
    status: 'received',
    transport: input.transport ?? 'inbox',
    classification: pre.classification,
    messageId: input.messageId,
  }
  db.messages.push(msg)

  // Unknown sender: never guess a record. Escalate to the human.
  if (!record) {
    const esc = createEscalation(db, {
      reason: 'unknown_sender',
      detail: `Reply from ${from} does not match any central record. Subject: ${subject}`,
      sourceMessageId: msg.id,
      actor: actors.conversation,
    })
    addAlert(db, {
      type: 'reply_received',
      title: 'Reply from an unknown sender',
      detail: `${from}: ${subject}`,
    })
    msg.classification = pre.classification
    appendAudit(db, {
      actor: actors.conversation,
      action: 'reply.unknown_sender',
      target: msg.id,
      detail: `From ${from} — escalated, no reply drafted`,
    })
    return { messageId: msg.id, classification: pre.classification, action: 'escalated_unknown_sender', escalationId: esc.id }
  }

  record.messageIds.push(msg.id)
  record.lastInboundAt = at
  addAlert(db, {
    type: 'reply_received',
    title: `Reply from ${record.company.name}`,
    detail: `${pre.classification.replace(/_/g, ' ')} — ${subject}`,
    recordId: record.id,
  })
  appendAudit(db, {
    actor: actors.conversation,
    action: 'reply.received',
    target: record.id,
    detail: `${pre.classification}: ${pre.reason}`,
    meta: { messageId: msg.id, classification: pre.classification },
  })

  // Side statuses: opted-out contacts stay suppressed; other closed states go to a human.
  if (isSideStatus(record.status)) {
    addSuppression(db, actors.conversation, {
      type: 'email',
      value: record.company.contactEmail,
      reason: pre.classification === 'hostile_legal' ? 'hostile_legal' : 'opt_out',
      permanent: true,
      recordId: record.id,
      note: 'Reply received after record was closed',
    })
    addTimeline(db, record, {
      type: 'inbound_after_close',
      title: 'Reply received on a closed record',
      detail: `Status ${record.status}. No AI action taken.`,
      actor: actors.conversation,
    })
    return { recordId: record.id, messageId: msg.id, classification: pre.classification, action: 'ignored_closed_record' }
  }

  // Reply before any outreach was sent, or after the deal was agreed: humans own it now.
  if (record.status === 'new' || record.status === 'contact_approved' || HUMAN_OWNED_STAGES.has(record.status)) {
    addTimeline(db, record, {
      type: 'inbound_human_owned',
      title: 'Reply routed to human — AI does not act at this stage',
      detail: `Record status is ${record.status}.`,
      actor: actors.conversation,
    })
    if (record.status === 'new' || record.status === 'contact_approved') {
      const esc = createEscalation(db, {
        reason: 'other',
        detail: `Reply received before outreach was marked sent (status ${record.status}): "${body.slice(0, 200)}"`,
        sourceMessageId: msg.id,
        actor: actors.conversation,
      })
      return { recordId: record.id, messageId: msg.id, classification: pre.classification, action: 'escalated_early_reply', escalationId: esc.id }
    }
    return { recordId: record.id, messageId: msg.id, classification: pre.classification, action: 'routed_to_human' }
  }

  // Take Over silences the AI on this conversation.
  if (record.takeover?.active) {
    addTimeline(db, record, {
      type: 'inbound_takeover',
      title: 'Reply received during human Take Over',
      detail: 'AI is silenced for this conversation. No classification action, no draft, no send.',
      actor: actors.conversation,
    })
    return { recordId: record.id, messageId: msg.id, classification: pre.classification, action: 'takeover_silent' }
  }

  // Pause All, Mode C or Conversation pause: record the reply and hold it for the human.
  if (db.settings.pausedAll || db.settings.approvalMode === 'C' || db.settings.agents.conversation.paused) {
    addTimeline(db, record, {
      type: 'inbound_held_paused',
      title: 'Reply recorded — AI held because automation is paused',
      detail: 'No classification action, no draft, no send.',
      actor: actors.conversation,
    })
    appendAudit(db, {
      actor: actors.conversation,
      action: 'reply.held_paused',
      target: record.id,
      detail: 'Paused — reply stored for human handling',
    })
    return { recordId: record.id, messageId: msg.id, classification: pre.classification, action: 'held_paused' }
  }

  // Active conversation: a reply moves Contacted → Responded.
  if (record.status === 'contacted') {
    transitionRecord(db, actors.conversation, record, 'responded', {
      title: 'Reply received',
      detail: pre.reason,
      type: 'inbound_reply',
      meta: { messageId: msg.id },
    })
  }

  // 1) Hostile / legal / GDPR → suppress pathway + escalate, send nothing.
  if (pre.classification === 'hostile_legal') {
    addSuppression(db, actors.conversation, {
      type: 'email',
      value: record.company.contactEmail,
      reason: 'hostile_legal',
      permanent: true,
      recordId: record.id,
      note: body.slice(0, 200),
    })
    record.consent = { ...(record.consent ?? {}), escalationAt: at, suppressionReason: 'hostile_legal' }
    cancelPendingApprovals(db, record.id, 'Hostile/legal reply — all AI drafts cancelled', actors.conversation)
    addTimeline(db, record, {
      type: 'hostile_legal',
      title: 'Hostile / legal reply — suppressed and escalated',
      detail: 'No reply sent. Suppressed permanently and escalated to the human team.',
      actor: actors.conversation,
    })
    const esc = createEscalation(db, {
      record,
      reason: 'hostile_legal',
      detail: `Hostile/legal/GDPR reply: "${body.slice(0, 300)}". Contact suppressed; no reply was sent.`,
      sourceMessageId: msg.id,
      actor: actors.conversation,
    })
    appendAudit(db, {
      actor: actors.conversation,
      action: 'consent.hostile_legal',
      target: record.id,
      detail: 'Suppressed permanently; escalated; zero sends',
      meta: { messageId: msg.id, escalationId: esc.id },
    })
    return { recordId: record.id, messageId: msg.id, classification: 'hostile_legal', action: 'suppressed_escalated', suppressed: true, escalationId: esc.id }
  }

  // 2) Opt-out → suppress permanently, record it, send nothing.
  if (pre.classification === 'opt_out') {
    addSuppression(db, actors.conversation, {
      type: 'email',
      value: record.company.contactEmail,
      reason: 'opt_out',
      permanent: true,
      recordId: record.id,
      note: body.slice(0, 200),
    })
    cancelPendingApprovals(db, record.id, 'Opt-out received — all AI drafts cancelled', actors.conversation)
    record.consent = { ...(record.consent ?? {}), optedOutAt: at, optedOutMessageId: msg.id, suppressionReason: 'opt_out' }
    if (record.status !== 'opted_out') {
      transitionRecord(db, actors.conversation, record, 'opted_out', {
        title: 'Opted out — suppressed permanently',
        detail: 'Customer asked not to be contacted. No reply was sent.',
        type: 'opted_out',
      })
    }
    addTimeline(db, record, {
      type: 'opt_out_recorded',
      title: 'Consent record updated',
      detail: 'Opt-out stored with message reference. Suppression is permanent.',
      actor: actors.conversation,
      meta: { messageId: msg.id },
    })
    appendAudit(db, {
      actor: actors.conversation,
      action: 'consent.opt_out',
      target: record.id,
      detail: 'Permanent opt-out recorded; zero sends',
      meta: { messageId: msg.id },
    })
    return { recordId: record.id, messageId: msg.id, classification: 'opt_out', action: 'opted_out_suppressed', suppressed: true }
  }

  // 3) "Are you AI/human?" → honest answer at once.
  if (pre.classification === 'ai_identity') {
    const template = identityReplyTemplate(record.company.name)
    const drafted = await draftConversationReply(ctx, db, record, {
      kind: 'identity_reply',
      autoEligible: 'identity',
      template: { subject: replySubject(subject, template.subject), body: template.body },
      inboundSubject: subject,
      task: 'identity_reply',
      system:
        'Answer honestly and immediately that this outreach is AI-operated on behalf of Skyline HQ and supervised by humans, signed Skyline HQ Team. Offer a human takeover if preferred. Never claim to be a person.',
      prompt: `Customer asked: "${body.slice(0, 500)}"\nWrite the reply body only.`,
      classification: 'ai_identity',
    })
    if (drafted.capBlocked) return { recordId: record.id, messageId: msg.id, classification: 'ai_identity', action: 'cap_blocked' }
    return { recordId: record.id, messageId: msg.id, classification: 'ai_identity', action: drafted.autoSent ? 'identity_auto_sent' : 'identity_drafted', approvalId: drafted.approvalId, autoSent: drafted.autoSent }
  }

  // Already with Sales: route the message to Sales (acceptance, negotiation, refusal).
  if (record.status === 'qualified' || record.status === 'negotiating') {
    msg.classification = 'sales_message'
    const res = await sales.handleMessage(ctx, db, record, { id: msg.id, subject, body })
    appendAudit(db, {
      actor: actors.conversation,
      action: 'reply.routed_to_sales',
      target: record.id,
      detail: `Sales action: ${res.action}`,
      meta: { messageId: msg.id },
    })
    return {
      recordId: record.id,
      messageId: msg.id,
      classification: 'sales_message',
      action: `sales:${res.action}`,
      approvalId: res.approvalId,
      escalationId: res.escalationId,
      dealId: res.dealId,
      orderCardId: res.orderCardId,
      autoSent: res.autoSent,
    }
  }

  // 4) Qualified interest → record requirement, set Qualified, hand to Sales.
  if (pre.classification === 'qualified_interest') {
    record.requirement = extractRequirement(body, record.requirement)
    record.qualification = {
      qualifiedAt: at,
      summary: requirementSummary(record.requirement),
      sourceMessageId: msg.id,
    }
    transitionRecord(db, actors.conversation, record, 'qualified', {
      title: 'Qualified — handed to Sales',
      detail: record.qualification.summary,
      type: 'qualified',
      meta: { messageId: msg.id },
    })
    appendAudit(db, {
      actor: actors.conversation,
      action: 'conversation.qualified',
      target: record.id,
      detail: record.qualification.summary,
      meta: { messageId: msg.id },
    })
    const res = await sales.begin(ctx, db, record, { id: msg.id, subject, body })
    return {
      recordId: record.id,
      messageId: msg.id,
      classification: 'qualified_interest',
      action: `sales:${res.action}`,
      approvalId: res.approvalId,
      escalationId: res.escalationId,
      dealId: res.dealId,
      orderCardId: res.orderCardId,
      autoSent: res.autoSent,
    }
  }

  // 5) FAQ → Knowledge-Base-only draft.
  if (pre.classification === 'faq' && pre.faqEntryId) {
    const entry = findKbEntry(pre.faqEntryId)
    if (entry) {
      const template = faqReplyTemplate(record.company.name, entry.answer)
      const drafted = await draftConversationReply(ctx, db, record, {
        kind: 'faq_reply',
        autoEligible: 'simple_faq',
        template: { subject: replySubject(subject, template.subject), body: template.body },
        inboundSubject: subject,
        task: 'faq_reply',
        system: 'Answer ONLY with the provided Knowledge Base answer. Do not add facts, prices, clients, results, guarantees or features. If the question is not fully covered, say the human Skyline HQ team will follow up.',
        prompt: `Customer question: "${body.slice(0, 600)}"\nKnowledge Base answer to use: ${entry.answer}\nWrite the reply body only.`,
        classification: 'faq',
      })
      if (drafted.capBlocked) return { recordId: record.id, messageId: msg.id, classification: 'faq', action: 'cap_blocked' }
      return { recordId: record.id, messageId: msg.id, classification: 'faq', action: drafted.autoSent ? 'faq_auto_sent' : 'faq_drafted', approvalId: drafted.approvalId, autoSent: drafted.autoSent }
    }
  }

  // 6) Anything unsure → escalate to a human, draft nothing.
  const esc = createEscalation(db, {
    record,
    reason: 'unknown_intent',
    detail: `Could not classify reply with confidence: "${body.slice(0, 300)}"`,
    sourceMessageId: msg.id,
    actor: actors.conversation,
  })
  appendAudit(db, {
    actor: actors.conversation,
    action: 'conversation.escalated_unsure',
    target: record.id,
    detail: 'No draft created; human review required',
    meta: { messageId: msg.id, escalationId: esc.id },
  })
  return { recordId: record.id, messageId: msg.id, classification: 'unsure', action: 'escalated_unsure', escalationId: esc.id }
}

export function inboundSummary(res: InboundResult): string {
  return `${res.classification ?? 'unknown'} → ${res.action}`
}
