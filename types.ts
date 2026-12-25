export const PIPELINE_STAGES = [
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
] as const

export const SIDE_STATUSES = ['declined', 'opted_out', 'disputed', 'cancelled'] as const

export type PipelineStage = (typeof PIPELINE_STAGES)[number]
export type SideStatus = (typeof SIDE_STATUSES)[number]
export type RecordStatus = PipelineStage | SideStatus

export const AGENT_ROLES = [
  'agent:prospecting',
  'agent:conversation',
  'agent:sales',
  'agent:order_prep',
] as const

export type AgentRole = (typeof AGENT_ROLES)[number]
export type AgentKey = 'prospecting' | 'conversation' | 'sales' | 'order_prep'

export type Role =
  | AgentRole
  | 'system:engine1'
  | 'human:owner'
  | 'human:payment_coordinator'
  | 'human:delivery_coordinator'
  | 'system'

export interface Actor {
  role: Role
  id?: string
}

export const AGENT_ROLE_BY_KEY: Record<AgentKey, AgentRole> = {
  prospecting: 'agent:prospecting',
  conversation: 'agent:conversation',
  sales: 'agent:sales',
  order_prep: 'agent:order_prep',
}

export const SKU_CODES = ['SAMPLE-10', 'PILOT-50', 'PILOT-100', 'SPRINT-150'] as const
export type SkuCode = (typeof SKU_CODES)[number]

export type Country = 'US' | 'UK' | 'CA' | 'AU'

export interface SourceCompany {
  name: string
  website: string
  industry: string
  country: Country
  contactName?: string
  contactRole?: string
  contactEmail: string
  description: string
  researchNeed?: string
  sourceUrls: string[]
  dateVerified?: string
  assumptions?: string[]
}

export interface Requirement {
  quantity?: number
  industries?: string[]
  locations?: string[]
  fields?: string[]
  notes?: string
  raw: string
  updatedAt: string
}

export interface Deal {
  id: string
  sku: SkuCode
  packageName: string
  priceUsd: number
  quantity: number
  industry: string
  target: string
  location: string
  fields: string[]
  deadlineLabel: string
  deadlineDate: string | null
  terms: string[]
  scopeSummary: string
  acceptanceMessageId: string
  acceptanceText: string
  acceptedAt: string
  recordedBy: Role
}

export interface OrderCard {
  id: string
  dealId: string
  createdAt: string
  customer: {
    company: string
    contactEmail: string
    country: string
    website: string
  }
  industry: string
  target: string
  location: string
  quantity: number
  requiredFields: string[]
  sku: SkuCode
  lockedPriceUsd: number
  catalogueDeadline: string
  deadlineDate: string | null
  agreement: {
    acceptanceMessageId: string
    acceptedAt: string
    text: string
    terms: string[]
  }
  paymentStatus: 'Awaiting Payment' | 'Verified'
  engine1Validation: {
    supported: boolean
    issues: string[]
    checkedFields: string[]
  }
  greyInstructions: {
    from: string
    to: string
    subject: string
    body: string
    preparedAt: string
    sentAt?: string
  }
  notifiedAt?: string
}

export interface Payment {
  status: 'Awaiting Payment' | 'Verified'
  method: 'Grey'
  expectedAmountUsd: number
  verifiedAmountUsd?: number
  reference?: string
  paidDate?: string
  verifiedAt?: string
  verifiedBy?: string
  note?: string
}

export interface ResearchFile {
  name: string
  kind: 'pdf' | 'csv' | 'rejections' | 'manifest' | 'other'
  bytes?: number
}

export interface ResearchState {
  jobId: string
  bridge: 'mock' | 'engine1'
  status: 'submitted' | 'processing' | 'completed' | 'failed'
  submittedAt: string
  submittedBy: Role
  completedAt?: string
  outDir?: string
  files: ResearchFile[]
  summary?: {
    companies: number
    unavailableFields: number
    rejectedCompanies: number
    requestedFields: string[]
    quantity: number
    mock?: boolean
  }
  error?: string
}

export const QUALITY_ITEM_IDS = [
  'identity',
  'official_website',
  'industry',
  'location',
  'requested_fields',
  'evidence_sources',
  'missing_or_uncertain',
  'quantity_vs_agreement',
] as const

export type QualityItemId = (typeof QUALITY_ITEM_IDS)[number]

export interface QualityReview {
  checklist: Partial<
    Record<QualityItemId, { checked: boolean; verdict: 'pass' | 'flag'; note?: string }>
  >
  notes?: string
  approvedAt?: string
  approvedBy?: string
  sentBackAt?: string
  sentBackNote?: string
}

export interface Delivery {
  status: 'ready' | 'delivered'
  deliveredAt?: string
  deliveredBy?: string
  method?: string
  recipientEmail?: string
  files: string[]
  note?: string
  notificationDraft?: { subject: string; body: string }
  followUpApprovalId?: string
  followUpSentAt?: string
  closedAt?: string
}

export interface TimelineEntry {
  id: string
  at: string
  type: string
  title: string
  detail?: string
  actor: Role
  meta?: Record<string, unknown>
}

export interface ProspectRecord {
  id: string
  createdAt: string
  updatedAt: string
  company: {
    name: string
    website: string
    industry: string
    country: Country
    contactName?: string
    contactRole?: string
    contactEmail: string
    description: string
    researchNeed?: string
    sourceUrls: string[]
    dateVerified: string
    assumptions: string[]
  }
  status: RecordStatus
  statusReason?: string
  source: 'prospecting_mock' | 'prospecting_source_file' | 'manual'
  contactApprovedAt?: string
  firstContactedAt?: string
  lastInboundAt?: string
  lastOutboundAt?: string
  requirement?: Requirement
  qualification?: { qualifiedAt: string; summary: string; sourceMessageId?: string }
  quote?: {
    approvalId: string
    sku: SkuCode
    quantity: number
    priceUsd: number
    industry: string
    location: string
    fields: string[]
    deadlineLabel: string
    terms: string[]
    createdAt: string
  }
  deal?: Deal
  orderCard?: OrderCard
  payment?: Payment
  research?: ResearchState
  quality?: QualityReview
  delivery?: Delivery
  takeover?: { active: boolean; since: string; by: string }
  consent?: {
    optedOutAt?: string
    optedOutMessageId?: string
    suppressionReason?: string
    escalationAt?: string
  }
  escalated?: boolean
  messageIds: string[]
  approvalIds: string[]
  timeline: TimelineEntry[]
}

export type ApprovalKind =
  | 'first_outreach'
  | 'faq_reply'
  | 'identity_reply'
  | 'sales_reply'
  | 'quote'
  | 'followup'
  | 'delivery_notice'
  | 'other_reply'

export type ApprovalStatus = 'pending' | 'approved' | 'queued_manual' | 'sent' | 'rejected' | 'superseded'

export interface Approval {
  id: string
  recordId: string
  agent: AgentKey
  kind: ApprovalKind
  autoEligible: 'low_risk_outreach' | 'simple_faq' | 'identity' | null
  to: string
  subject: string
  body: string
  status: ApprovalStatus
  createdAt: string
  decidedAt?: string
  decidedBy?: Role
  decidedVia?: 'human' | 'auto_mode_b'
  sentAt?: string
  sendMode?: 'simulated' | 'smtp' | 'manual'
  reason?: string
  classification?: string
  edited?: boolean
}

export type EscalationReason =
  | 'hostile_legal'
  | 'discount_or_custom_request'
  | 'unsupported_request'
  | 'unknown_intent'
  | 'unknown_sender'
  | 'price_mismatch'
  | 'engine1_unsupported'
  | 'delivery_blocked'
  | 'other'

export interface Escalation {
  id: string
  recordId?: string
  reason: EscalationReason
  detail: string
  sourceMessageId?: string
  createdAt: string
  status: 'open' | 'resolved'
  resolvedAt?: string
  resolvedBy?: Role
  resolution?: string
}

export type MessageClassification =
  | 'hostile_legal'
  | 'opt_out'
  | 'ai_identity'
  | 'qualified_interest'
  | 'sales_message'
  | 'faq'
  | 'deal_acceptance'
  | 'unsure'

export interface Message {
  id: string
  recordId?: string
  direction: 'inbound' | 'outbound'
  from: string
  to: string
  subject: string
  body: string
  at: string
  status: 'received' | 'simulated' | 'sent' | 'failed'
  transport: string
  approvalId?: string
  classification?: MessageClassification
  messageId?: string
}

export type SuppressionReason = 'opt_out' | 'hostile_legal' | 'complaint' | 'bounce' | 'manual'

export interface SuppressionEntry {
  id: string
  at: string
  type: 'email' | 'domain'
  value: string
  normalized: string
  reason: SuppressionReason
  permanent: boolean
  recordId?: string
  note?: string
  createdBy: Role
}

export interface AuditEntry {
  id: string
  seq: number
  at: string
  actor: Role
  action: string
  target?: string
  detail?: string
  meta?: Record<string, unknown>
  prevHash: string
  hash: string
}

export type AlertType =
  | 'reply_received'
  | 'deal_agreed'
  | 'bounce_complaint'
  | 'escalation'
  | 'cap_reached'
  | 'payment_verified'
  | 'research_ready'
  | 'takeover'
  | 'system'

export interface Alert {
  id: string
  at: string
  type: AlertType
  title: string
  detail: string
  recordId?: string
  read: boolean
  emailStatus?: 'stored' | 'simulated' | 'sent' | 'skipped' | 'failed'
}

export interface UsageDay {
  day: string
  llmRequests: number
  llmPaidRequests: number
  llmPaidSpendUsd: number
  llmFreeRequests: number
  sendsByInbox: Record<string, number>
  bounces: number
  complaints: number
}

export interface Settings {
  pausedAll: boolean
  pausedAllAt?: string
  pausedAllReason?: string
  agents: Record<AgentKey, { paused: boolean }>
  autoSendEnabled: boolean
  autoReplyEnabled: boolean
  approvalMode: 'A' | 'B' | 'C'
  modeB: {
    reviewedThreshold: number | null
    quoteHumanThresholdUsd: number
  }
  caps: {
    paidDailyUsd: number
    freeDailyRequests: number
    perInboxDailySends: number
    bounceRateAutoPause: number
  }
  autoPause: {
    sends?: { reason: string; at: string; day: string }
    llm?: { reason: string; at: string; day: string }
  }
}

export interface Database {
  schemaVersion: 1
  createdAt: string
  updatedAt: string
  seq: Record<string, number>
  settings: Settings
  auth: {
    passwordHash?: string
    passwordSetAt?: string
  }
  stats: {
    reviewedApprovedCount: number
  }
  records: ProspectRecord[]
  approvals: Approval[]
  escalations: Escalation[]
  messages: Message[]
  suppression: SuppressionEntry[]
  audit: AuditEntry[]
  alerts: Alert[]
  usage: Record<string, UsageDay>
  mock: {
    seeded: boolean
    inboxSeen?: string[]
    imapLastUid?: number
  }
}

export interface LlmCallRecord {
  provider: string
  model: string
  paid: boolean
  costUsd: number
  requestCount: number
  estimated?: boolean
}
