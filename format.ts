export function money(usd: number): string {
  if (!usd) return '$0'
  return `$${usd.toLocaleString('en-US', { maximumFractionDigits: usd % 1 === 0 ? 0 : 2 })}`
}

export function fmtDateTime(iso: string | undefined): string {
  if (!iso) return '—'
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return '—'
  return d.toLocaleString('en-US', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false })
}

export function fmtDate(iso: string | undefined): string {
  if (!iso) return '—'
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return '—'
  return d.toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' })
}

export function fmtTime(iso: string | undefined): string {
  if (!iso) return '—'
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return '—'
  return d.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false })
}

export function fmtRelative(iso: string | undefined, nowIso: string): string {
  if (!iso) return '—'
  const ms = new Date(nowIso).getTime() - new Date(iso).getTime()
  if (!Number.isFinite(ms) || ms < 0) return fmtDateTime(iso)
  const mins = Math.floor(ms / 60000)
  if (mins < 1) return 'just now'
  if (mins < 60) return `${mins}m ago`
  const hrs = Math.floor(mins / 60)
  if (hrs < 24) return `${hrs}h ago`
  return `${Math.floor(hrs / 24)}d ago`
}

export function fmtAge(mins: number): string {
  if (mins < 1) return '<1m'
  if (mins < 60) return `${Math.round(mins)}m`
  const h = Math.floor(mins / 60)
  const m = Math.round(mins % 60)
  return m ? `${h}h ${m}m` : `${h}h`
}

export const STATUS_LABELS: Record<string, string> = {
  new: 'New Prospect',
  contact_approved: 'Contact Approved',
  contacted: 'Contacted',
  responded: 'Responded',
  qualified: 'Qualified',
  negotiating: 'Negotiating',
  deal_agreed: 'Deal Agreed',
  awaiting_payment: 'Awaiting Payment',
  payment_verified: 'Payment Verified',
  research_processing: 'Research Processing',
  quality_review: 'Quality Review',
  delivered: 'Delivered',
  closed: 'Closed',
  declined: 'Declined',
  opted_out: 'Opted Out',
  disputed: 'Disputed',
  cancelled: 'Cancelled',
}

export const PIPELINE_STAGE_KEYS = [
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

export const SIDE_STATUS_KEYS = ['declined', 'opted_out', 'disputed', 'cancelled']

export const ROLE_SHORT: Record<string, string> = {
  'agent:prospecting': 'PROSPECTING',
  'agent:conversation': 'CONVERSATION',
  'agent:sales': 'SALES',
  'agent:order_prep': 'ORDER PREP',
  'system:engine1': 'ENGINE 1',
  system: 'SYSTEM',
  'human:owner': 'OWNER',
  'human:payment_coordinator': 'PAYMENT COORD',
  'human:delivery_coordinator': 'DELIVERY COORD',
}

export const APPROVAL_KIND_LABELS: Record<string, string> = {
  first_outreach: 'First outreach',
  faq_reply: 'FAQ reply',
  identity_reply: 'AI identity reply',
  sales_reply: 'Sales reply',
  quote: 'Quote',
  followup: 'Follow-up',
  delivery_notice: 'Delivery notice',
  other_reply: 'Reply',
}

export const CLASSIFICATION_LABELS: Record<string, string> = {
  first_outreach: 'First outreach',
  hostile_legal: 'Hostile / legal',
  opt_out: 'Opt-out',
  ai_identity: 'AI identity question',
  qualified_interest: 'Qualified interest',
  sales_message: 'Sales message',
  faq: 'FAQ',
  deal_acceptance: 'Deal acceptance',
  unsure: 'Unsure',
  quote: 'Quote',
  refusal: 'Refusal',
  sales_presentation: 'Sales presentation',
  confirmation_request: 'Confirmation request',
  price_mismatch: 'Price mismatch',
  followup: 'Follow-up',
}

export function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() ?? '')
    .join('')
}
