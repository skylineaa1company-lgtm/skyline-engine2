import { sourceStatus } from './agents/prospecting'
import { verifyAuditChain } from './audit'
import { getUsage, inboxSendCount } from './budget'
import { MODE_LABEL, plugStatuses, type AppMode, type PlugStatus, type ResolvedConfig } from './config'
import type { AppContext } from './context'
import { FIELD_LABELS } from './engine1Capabilities'
import { KB_ENTRIES } from './kb'
import { FUNNEL_STAGES, dailyReport, overviewMetrics, type DailyReportDay, type OverviewMetrics } from './report'
import { catalogueForDisplay } from './pricing'
import { STAGE_LABELS } from './lifecycle'
import type {
  AgentKey,
  Alert,
  Approval,
  AuditEntry,
  Database,
  Escalation,
  Message,
  ProspectRecord,
  Settings,
  SuppressionEntry,
  UsageDay,
} from './types'
import { dayKey } from './util'

export const QUALITY_ITEM_LABELS: { id: string; label: string }[] = [
  { id: 'identity', label: 'Identity — company is a real business matching the agreement' },
  { id: 'official_website', label: 'Official website verified' },
  { id: 'industry', label: 'Industry matches the agreement' },
  { id: 'location', label: 'Location matches the agreement' },
  { id: 'requested_fields', label: 'All requested fields present, or marked unavailable' },
  { id: 'evidence_sources', label: 'Evidence / source URLs present on every row' },
  { id: 'missing_or_uncertain', label: 'Missing or uncertain fields marked unavailable — nothing fabricated' },
  { id: 'quantity_vs_agreement', label: 'Delivered quantity matches the agreed quantity' },
]

export const AGENT_LABELS: Record<AgentKey, string> = {
  prospecting: 'Prospecting',
  conversation: 'Conversation',
  sales: 'Sales',
  order_prep: 'Order Prep',
}

export interface PublicSettings {
  pausedAll: boolean
  pausedAllAt?: string
  pausedAllReason?: string
  agents: Settings['agents']
  autoSendEnabled: boolean
  autoReplyEnabled: boolean
  approvalMode: Settings['approvalMode']
  modeB: Settings['modeB']
  caps: Settings['caps']
  autoPause: Settings['autoPause']
}

export interface Snapshot {
  now: string
  today: string
  mode: AppMode
  modeLabel: string
  transport: string
  inboxMode: string
  dbAdapter: 'json' | 'mongodb'
  storeFallbackNote?: string
  llm: {
    provider: string | null
    active: boolean
    modelFast: string
    modelSales: string
    paid: boolean
    reason: string
  }
  plugs: PlugStatus[]
  settings: PublicSettings
  counters: {
    reviewedApprovedCount: number
    modeBThreshold: number | null
    modeBReady: boolean
    mockApproveCount: number
  }
  metrics: OverviewMetrics
  report: { today: DailyReportDay; history: DailyReportDay[]; todayKey: string }
  pricing: ReturnType<typeof catalogueForDisplay>
  pipeline: { stage: string; label: string; count: number }[]
  records: ProspectRecord[]
  approvals: Approval[]
  escalations: Escalation[]
  messages: Message[]
  alerts: Alert[]
  suppression: SuppressionEntry[]
  audit: AuditEntry[]
  auditChainOk: boolean
  usage: { today: UsageDay; inboxKey: string; inboxSentToday: number; inboxCap: number }
  mock: { available: boolean; sourceCount: number; sourceFileExists: boolean; seeded: boolean }
  kbTopics: { id: string; topic: string }[]
  fieldLabels: Record<string, string>
  qualityItems: { id: string; label: string }[]
  agentLabels: Record<AgentKey, string>
  dashboardPort: number
  engine1OutputDirPresent: boolean
  worker: { mode: AppMode; inboxMode: string; transport: string }
  canUseMockLab: boolean
  activeAgentRole: string | null
}

export async function buildSnapshot(ctx: AppContext, db: Database): Promise<Snapshot> {
  const now = ctx.now()
  const today = dayKey(now)
  const cfg: ResolvedConfig = ctx.cfg
  const usage = getUsage(db, today)
  const metrics = overviewMetrics(db, now)
  const report = dailyReport(db, now)
  const sources = await sourceStatus(ctx)
  const inboxK = cfg.smtp.fromAddress || cfg.imap.user || 'secondary-inbox'
  const settings = db.settings
  const threshold = settings.modeB.reviewedThreshold
  const modeBReady = threshold !== null && threshold >= 1 && db.stats.reviewedApprovedCount >= threshold

  return {
    now: now.toISOString(),
    today,
    mode: cfg.mode,
    modeLabel: MODE_LABEL[cfg.mode],
    transport: cfg.emailTransport,
    inboxMode: cfg.inboxMode,
    dbAdapter: ctx.store.adapter.kind,
    storeFallbackNote: ctx.storeFallbackNote,
    llm: {
      provider: cfg.llm.provider,
      active: cfg.llm.active,
      modelFast: cfg.llm.modelFast,
      modelSales: cfg.llm.modelSales,
      paid: cfg.llm.paid,
      reason: cfg.llm.reason,
    },
    plugs: plugStatuses(cfg, Boolean(db.auth.passwordHash)),
    settings: {
      pausedAll: settings.pausedAll,
      pausedAllAt: settings.pausedAllAt,
      pausedAllReason: settings.pausedAllReason,
      agents: settings.agents,
      autoSendEnabled: settings.autoSendEnabled,
      autoReplyEnabled: settings.autoReplyEnabled,
      approvalMode: settings.approvalMode,
      modeB: settings.modeB,
      caps: settings.caps,
      autoPause: settings.autoPause,
    },
    counters: {
      reviewedApprovedCount: db.stats.reviewedApprovedCount,
      modeBThreshold: threshold,
      modeBReady,
      mockApproveCount: db.stats.reviewedApprovedCount,
    },
    metrics,
    report,
    pricing: catalogueForDisplay(),
    pipeline: FUNNEL_STAGES.map((stage) => ({
      stage,
      label: STAGE_LABELS[stage],
      count: db.records.filter((r) => r.status === stage).length,
    })),
    records: [...db.records].sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1)),
    approvals: [...db.approvals].sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1)),
    escalations: [...db.escalations].sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1)),
    messages: [...db.messages].sort((a, b) => (a.at < b.at ? 1 : -1)).slice(0, 300),
    alerts: [...db.alerts].sort((a, b) => (a.at < b.at ? 1 : -1)).slice(0, 80),
    suppression: [...db.suppression].sort((a, b) => (a.at < b.at ? 1 : -1)),
    audit: [...db.audit].sort((a, b) => b.seq - a.seq).slice(0, 400),
    auditChainOk: verifyAuditChain(db).ok,
    usage: {
      today: usage,
      inboxKey: inboxK,
      inboxSentToday: inboxSendCount(db, inboxK, today),
      inboxCap: settings.caps.perInboxDailySends,
    },
    mock: {
      available: cfg.mode === 'mock',
      sourceCount: sources.mockCount,
      sourceFileExists: sources.sourceFileExists,
      seeded: db.mock.seeded,
    },
    kbTopics: KB_ENTRIES.map((e) => ({ id: e.id, topic: e.topic })),
    fieldLabels: FIELD_LABELS,
    qualityItems: QUALITY_ITEM_LABELS,
    agentLabels: AGENT_LABELS,
    dashboardPort: cfg.dashboardPort,
    engine1OutputDirPresent: Boolean(cfg.engine1OutputDir),
    worker: { mode: cfg.mode, inboxMode: cfg.inboxMode, transport: cfg.emailTransport },
    canUseMockLab: cfg.mode === 'mock',
    activeAgentRole: null,
  }
}
