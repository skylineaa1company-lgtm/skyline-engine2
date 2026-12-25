import { handleInbound, type InboundResult } from './agents/conversation'
import { run as runProspecting, type ProspectingResult } from './agents/prospecting'
import { cancelPendingApprovals } from './approvals'
import { addAlert } from './alerts'
import { appendAudit } from './audit'
import { handleBounceOrComplaint } from './budget'
import type { AppContext } from './context'
import { ValidationError } from './errors'
import { addTimeline, requireRecord } from './records'
import { addSuppression } from './suppression'
import { defaultSettings } from './store'
import type { Database } from './types'

function assertMock(ctx: AppContext): void {
  if (ctx.cfg.mode !== 'mock') {
    throw new ValidationError('Mock Lab actions are only available in mock mode.', 'NOT_MOCK_MODE')
  }
}

export async function seedMockProspects(ctx: AppContext): Promise<ProspectingResult> {
  assertMock(ctx)
  return runProspecting(ctx)
}

export async function simulateReply(
  ctx: AppContext,
  input: { recordId: string; text: string; subject?: string },
): Promise<InboundResult> {
  assertMock(ctx)
  return handleInbound(ctx, {
    recordId: input.recordId,
    body: input.text,
    subject: input.subject ?? 'Re: Skyline research',
    transport: 'mock',
  })
}

/** Simulates the customer explicitly accepting the quote that was presented to them. */
export async function simulateQuoteAcceptance(ctx: AppContext, recordId: string): Promise<InboundResult> {
  assertMock(ctx)
  const db = await ctx.store.read()
  const record = requireRecord(db, recordId)
  const quote = record.quote
  if (!quote) throw new ValidationError('No quote has been presented on this record yet.')
  const text = `We accept the ${quote.sku} quote: ${quote.quantity} profiles, $${quote.priceUsd}, ${quote.deadlineLabel}, 100% upfront payment verified before research begins. Please proceed.`
  return handleInbound(ctx, {
    recordId,
    body: text,
    subject: `Re: Your Skyline quote — ${quote.sku}`,
    transport: 'mock',
  })
}

export async function simulateBounce(ctx: AppContext, recordId: string): Promise<void> {
  assertMock(ctx)
  await ctx.store.mutate((db) => {
    const record = requireRecord(db, recordId)
    addSuppression(db, { role: 'system' }, {
      type: 'email',
      value: record.company.contactEmail,
      reason: 'bounce',
      permanent: true,
      recordId: record.id,
      note: 'Simulated hard bounce (mock)',
    })
    handleBounceOrComplaint(db, 'bounce', `Simulated hard bounce for ${record.company.contactEmail}`, record.id)
    addTimeline(db, record, {
      type: 'bounce',
      title: 'Bounce received (mock)',
      detail: 'Contact suppressed after hard bounce. Sending auto-pauses if the bounce-rate threshold is breached.',
      actor: { role: 'system' },
    })
  })
}

export async function simulateComplaint(ctx: AppContext, recordId: string): Promise<void> {
  assertMock(ctx)
  await ctx.store.mutate((db) => {
    const record = requireRecord(db, recordId)
    addSuppression(db, { role: 'system' }, {
      type: 'email',
      value: record.company.contactEmail,
      reason: 'complaint',
      permanent: true,
      recordId: record.id,
      note: 'Simulated complaint (mock)',
    })
    cancelPendingApprovals(db, record.id, 'Complaint received — drafts cancelled', { role: 'system' })
    handleBounceOrComplaint(db, 'complaint', `Simulated complaint from ${record.company.contactEmail}`, record.id)
    addTimeline(db, record, {
      type: 'complaint',
      title: 'Complaint received (mock)',
      detail: 'Contact suppressed permanently. Sending auto-paused for human review.',
      actor: { role: 'system' },
    })
  })
}

/** Mock Lab reset: clears demo data but keeps settings and the dashboard password. */
export async function resetMockData(ctx: AppContext): Promise<void> {
  assertMock(ctx)
  await ctx.store.mutate((db) => {
    const settings = db.settings
    const auth = db.auth
    db.records = []
    db.approvals = []
    db.escalations = []
    db.messages = []
    db.suppression = []
    db.audit = []
    db.alerts = []
    db.usage = {}
    db.mock = { seeded: false }
    db.stats = { reviewedApprovedCount: 0 }
    db.seq = {}
    db.settings = settings ?? defaultSettings({ paidDailyUsd: 2, freeDailyRequests: 100, perInboxDailySends: 5, bounceRateAutoPause: 0.05 })
    db.auth = auth ?? {}
    appendAudit(db, { actor: { role: 'human:owner', id: 'owner' }, action: 'mock.reset', detail: 'Mock data reset from Mock Lab' })
  })
}

export function emptyUsageDay(day: string) {
  return {
    day,
    llmRequests: 0,
    llmPaidRequests: 0,
    llmPaidSpendUsd: 0,
    llmFreeRequests: 0,
    sendsByInbox: {},
    bounces: 0,
    complaints: 0,
  }
}

export function summarizeDb(db: Database) {
  return {
    records: db.records.length,
    pendingApprovals: db.approvals.filter((a) => a.status === 'pending').length,
    alerts: db.alerts.length,
  }
}

export { addAlert }
