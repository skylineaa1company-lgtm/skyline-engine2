import { addAlert } from './alerts'
import { CapError } from './errors'
import type { Database, UsageDay } from './types'
import { dayKey } from './util'

export function getUsage(db: Database, day: string = dayKey()): UsageDay {
  if (!db.usage[day]) {
    db.usage[day] = {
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
  return db.usage[day]
}

/** Auto-pauses from a previous UTC day clear automatically; the cap itself never resets. */
export function refreshAutoPauses(db: Database, day: string = dayKey()): void {
  const ap = db.settings.autoPause
  if (ap.sends && ap.sends.day !== day) delete ap.sends
  if (ap.llm && ap.llm.day !== day) delete ap.llm
}

function setLlmAutoPause(db: Database, reason: string, day: string) {
  const already = db.settings.autoPause.llm
  if (!already || already.reason !== reason) {
    db.settings.autoPause.llm = { reason, at: new Date().toISOString(), day }
    addAlert(db, {
      type: 'cap_reached',
      title: 'LLM budget auto-pause',
      detail: reason,
    })
  }
}

function setSendAutoPause(db: Database, reason: string, day: string) {
  const already = db.settings.autoPause.sends
  if (!already || already.reason !== reason) {
    db.settings.autoPause.sends = { reason, at: new Date().toISOString(), day }
    addAlert(db, {
      type: 'cap_reached',
      title: 'Daily send cap auto-pause',
      detail: reason,
    })
  }
}

export interface LlmBudgetRequest {
  paid: boolean
  estimatedCostUsd: number
}

/** MUST be called BEFORE any LLM request. Throws at the limit and auto-pauses LLM calls. */
export function assertLlmBudget(db: Database, req: LlmBudgetRequest, day: string = dayKey()): void {
  refreshAutoPauses(db, day)
  const caps = db.settings.caps
  if (db.settings.autoPause.llm) {
    throw new CapError('auto_paused', `LLM calls auto-paused: ${db.settings.autoPause.llm.reason}`)
  }
  const usage = getUsage(db, day)
  if (req.paid) {
    if (usage.llmPaidSpendUsd + req.estimatedCostUsd > caps.paidDailyUsd + 1e-9) {
      const reason = `Paid LLM daily cap reached ($${usage.llmPaidSpendUsd.toFixed(2)} of $${caps.paidDailyUsd.toFixed(2)})`
      setLlmAutoPause(db, reason, day)
      throw new CapError('paid_daily_usd', reason)
    }
  } else {
    if (usage.llmFreeRequests + 1 > caps.freeDailyRequests) {
      const reason = `Free-provider daily request cap reached (${usage.llmFreeRequests} of ${caps.freeDailyRequests})`
      setLlmAutoPause(db, reason, day)
      throw new CapError('free_daily_requests', reason)
    }
  }
}

export function recordLlmUsage(
  db: Database,
  req: { paid: boolean; costUsd: number },
  day: string = dayKey(),
): UsageDay {
  const usage = getUsage(db, day)
  usage.llmRequests += 1
  if (req.paid) {
    usage.llmPaidRequests += 1
    usage.llmPaidSpendUsd = Number((usage.llmPaidSpendUsd + req.costUsd).toFixed(6))
  } else {
    usage.llmFreeRequests += 1
  }
  return usage
}

export function inboxSendCount(db: Database, inbox: string, day: string = dayKey()): number {
  return getUsage(db, day).sendsByInbox[inbox] ?? 0
}

/** MUST be called BEFORE every outbound email. Throws at the per-inbox daily cap. */
export function assertSendBudget(db: Database, inbox: string, day: string = dayKey()): void {
  refreshAutoPauses(db, day)
  if (db.settings.autoPause.sends) {
    throw new CapError('auto_paused', `Sending auto-paused: ${db.settings.autoPause.sends.reason}`)
  }
  const caps = db.settings.caps
  const used = inboxSendCount(db, inbox, day)
  if (used + 1 > caps.perInboxDailySends) {
    const reason = `Per-inbox daily send cap reached for ${inbox} (${used} of ${caps.perInboxDailySends})`
    setSendAutoPause(db, reason, day)
    throw new CapError('per_inbox_daily_sends', reason)
  }
}

export function recordSend(db: Database, inbox: string, day: string = dayKey()): void {
  const usage = getUsage(db, day)
  usage.sendsByInbox[inbox] = (usage.sendsByInbox[inbox] ?? 0) + 1
}

export function recordBounce(db: Database, day: string = dayKey()): void {
  getUsage(db, day).bounces += 1
}

export function recordComplaint(db: Database, day: string = dayKey()): void {
  getUsage(db, day).complaints += 1
}

export function totalSends(db: Database, day: string = dayKey()): number {
  return Object.values(getUsage(db, day).sendsByInbox).reduce((a, b) => a + b, 0)
}

export function bounceRate(db: Database, day: string = dayKey()): number {
  const sent = totalSends(db, day)
  const bounces = getUsage(db, day).bounces
  return sent > 0 ? bounces / sent : 0
}

/** Auto-pauses sending when a bounce or complaint arrives. Never sends anything itself. */
export function handleBounceOrComplaint(
  db: Database,
  kind: 'bounce' | 'complaint',
  detail: string,
  recordId?: string,
  day: string = dayKey(),
): void {
  if (kind === 'bounce') recordBounce(db, day)
  else recordComplaint(db, day)
  const rate = bounceRate(db, day)
  const threshold = db.settings.caps.bounceRateAutoPause
  addAlert(db, {
    type: 'bounce_complaint',
    title: kind === 'bounce' ? 'Bounce received' : 'Complaint received',
    detail,
    recordId,
  })
  if (kind === 'complaint') {
    setSendAutoPause(db, 'Complaint received — sending auto-paused for human review', day)
  } else if (rate > threshold) {
    setSendAutoPause(
      db,
      `Bounce-rate breach (${(rate * 100).toFixed(1)}% > ${(threshold * 100).toFixed(1)}%) — sending auto-paused`,
      day,
    )
  }
}
