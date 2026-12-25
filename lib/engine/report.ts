import { bounceRate, getUsage, inboxSendCount, totalSends } from './budget'
import type { Database, PipelineStage, RecordStatus } from './types'
import { dayKey, sum } from './util'

export interface OverviewMetrics {
  discovered: number
  contacted: number
  replied: number
  qualified: number
  dealsAgreed: number
  paymentsVerified: number
  revenueUsd: number
  delivered: number
  closed: number
  bouncesToday: number
  complaintsToday: number
  bounceRateToday: number
  suppressionCount: number
  pendingApprovals: number
  oldestApprovalAgeMinutes: number
  openEscalations: number
  sendsToday: number
  sendsCap: number
  paidSpendTodayUsd: number
  paidCapUsd: number
  freeRequestsToday: number
  freeCap: number
  llmRequestsToday: number
  byStage: Record<RecordStatus, number>
}

function emptyStageCounts(): Record<RecordStatus, number> {
  return {
    new: 0,
    contact_approved: 0,
    contacted: 0,
    responded: 0,
    qualified: 0,
    negotiating: 0,
    deal_agreed: 0,
    awaiting_payment: 0,
    payment_verified: 0,
    research_processing: 0,
    quality_review: 0,
    delivered: 0,
    closed: 0,
    declined: 0,
    opted_out: 0,
    disputed: 0,
    cancelled: 0,
  }
}

export function overviewMetrics(db: Database, now: Date = new Date()): OverviewMetrics {
  const day = dayKey(now)
  const usage = getUsage(db, day)
  const pending = db.approvals.filter((a) => a.status === 'pending')
  let oldest = 0
  for (const a of pending) {
    const age = (now.getTime() - new Date(a.createdAt).getTime()) / 60000
    if (age > oldest) oldest = age
  }
  const byStage = emptyStageCounts()
  for (const r of db.records) byStage[r.status] += 1

  let contacted = 0
  let replied = 0
  let qualified = 0
  let dealsAgreed = 0
  let paymentsVerified = 0
  let revenueUsd = 0
  let delivered = 0
  let closed = 0
  for (const r of db.records) {
    if (r.firstContactedAt) contacted += 1
    if (r.lastInboundAt) replied += 1
    if (r.qualification) qualified += 1
    if (r.deal) dealsAgreed += 1
    if (r.payment?.status === 'Verified') {
      paymentsVerified += 1
      revenueUsd += r.payment.verifiedAmountUsd ?? 0
    }
    if (r.delivery?.deliveredAt) delivered += 1
    if (r.status === 'closed') closed += 1
  }

  return {
    discovered: db.records.length,
    contacted,
    replied,
    qualified,
    dealsAgreed,
    paymentsVerified,
    revenueUsd,
    delivered,
    closed,
    bouncesToday: usage.bounces,
    complaintsToday: usage.complaints,
    bounceRateToday: bounceRate(db, day),
    suppressionCount: db.suppression.length,
    pendingApprovals: pending.length,
    oldestApprovalAgeMinutes: Math.round(oldest),
    openEscalations: db.escalations.filter((e) => e.status === 'open').length,
    sendsToday: totalSends(db, day),
    sendsCap: db.settings.caps.perInboxDailySends,
    paidSpendTodayUsd: usage.llmPaidSpendUsd,
    paidCapUsd: db.settings.caps.paidDailyUsd,
    freeRequestsToday: usage.llmFreeRequests,
    freeCap: db.settings.caps.freeDailyRequests,
    llmRequestsToday: usage.llmRequests,
    byStage,
  }
}

export interface DailyReportDay {
  day: string
  discovered: number
  contacted: number
  replied: number
  qualified: number
  dealsAgreed: number
  paymentsVerified: number
  revenueUsd: number
  delivered: number
  bounces: number
  complaints: number
  suppressionAdded: number
  sends: number
  sendsCap: number
  paidSpendUsd: number
  paidCapUsd: number
  freeRequests: number
  freeCap: number
  pendingApprovals: number
  oldestQueueAgeMinutes: number
}

function inDay(iso: string | undefined, day: string): boolean {
  return Boolean(iso && iso.slice(0, 10) === day)
}

export function dailyReportDay(db: Database, day: string, now: Date = new Date()): DailyReportDay {
  const usage = getUsage(db, day)
  const pending = db.approvals.filter((a) => a.status === 'pending')
  let oldest = 0
  for (const a of pending) {
    const age = (now.getTime() - new Date(a.createdAt).getTime()) / 60000
    if (age > oldest) oldest = age
  }
  return {
    day,
    discovered: db.records.filter((r) => inDay(r.createdAt, day)).length,
    contacted: db.records.filter((r) => inDay(r.firstContactedAt, day)).length,
    replied: db.messages.filter((m) => m.direction === 'inbound' && inDay(m.at, day)).length,
    qualified: db.records.filter((r) => inDay(r.qualification?.qualifiedAt, day)).length,
    dealsAgreed: db.records.filter((r) => inDay(r.deal?.acceptedAt, day)).length,
    paymentsVerified: db.records.filter((r) => inDay(r.payment?.verifiedAt, day)).length,
    revenueUsd: sum(
      db.records
        .filter((r) => inDay(r.payment?.verifiedAt, day) && r.payment?.status === 'Verified')
        .map((r) => r.payment?.verifiedAmountUsd ?? 0),
    ),
    delivered: db.records.filter((r) => inDay(r.delivery?.deliveredAt, day)).length,
    bounces: usage.bounces,
    complaints: usage.complaints,
    suppressionAdded: db.suppression.filter((s) => inDay(s.at, day)).length,
    sends: totalSends(db, day),
    sendsCap: db.settings.caps.perInboxDailySends,
    paidSpendUsd: usage.llmPaidSpendUsd,
    paidCapUsd: db.settings.caps.paidDailyUsd,
    freeRequests: usage.llmFreeRequests,
    freeCap: db.settings.caps.freeDailyRequests,
    pendingApprovals: pending.length,
    oldestQueueAgeMinutes: Math.round(oldest),
  }
}

export function dailyReport(db: Database, now: Date = new Date(), days = 7) {
  const today = dayKey(now)
  const history: DailyReportDay[] = []
  for (let i = days - 1; i >= 0; i -= 1) {
    const d = new Date(now.getTime() - i * 86400000)
    history.push(dailyReportDay(db, dayKey(d), now))
  }
  return {
    today: dailyReportDay(db, today, now),
    history,
    todayKey: today,
  }
}

export interface InboxUsage {
  inbox: string
  sentToday: number
  cap: number
}

export function inboxUsage(db: Database, inbox: string, now: Date = new Date()): InboxUsage {
  return {
    inbox,
    sentToday: inboxSendCount(db, inbox, dayKey(now)),
    cap: db.settings.caps.perInboxDailySends,
  }
}

export const FUNNEL_STAGES: PipelineStage[] = [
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
