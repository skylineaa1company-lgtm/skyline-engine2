'use client'

import * as React from 'react'
import Link from 'next/link'
import { useParams } from 'next/navigation'
import { ArrowLeft, Hand, History, RotateCcw } from 'lucide-react'
import { useConsole } from '@/components/console/provider'
import { ApprovalCard, DeliverableLinks, MessageThread, RecordLink } from '@/components/console/pieces'
import { Badge, Btn, CopyBlock, Empty, KV, Panel, Pre, StatusBadge, inputCls, monoLabel } from '@/components/console/ui'
import { APPROVAL_KIND_LABELS, ROLE_SHORT, STATUS_LABELS, fmtDateTime, fmtRelative, money } from '@/components/console/format'

export default function DealCardPage() {
  const params = useParams<{ id: string }>()
  const { data, act } = useConsole()
  const [busy, setBusy] = React.useState<string | null>(null)
  const [sideStatus, setSideStatus] = React.useState('cancelled')
  const [sideReason, setSideReason] = React.useState('')
  const [error, setError] = React.useState<string | null>(null)

  if (!data) return null
  const record = data.records.find((r) => r.id === params.id)

  if (!record) {
    return (
      <Panel>
        <Empty title="Deal Card not found">
          No central record with ID {params.id}. <Link href="/deal-cards" className="text-primary hover:underline">Back to Deal Cards</Link>
        </Empty>
      </Panel>
    )
  }

  const messages = data.messages.filter((m) => m.recordId === record.id)
  const approvals = data.approvals.filter((a) => a.recordId === record.id)
  const escalations = data.escalations.filter((e) => e.recordId === record.id)
  const pending = approvals.filter((a) => a.status === 'pending')
  const takeover = Boolean(record.takeover?.active)
  const card = record.orderCard
  const res = record.research

  async function run(action: string, payload: Record<string, unknown>, key: string) {
    setBusy(key)
    setError(null)
    try {
      await act(action, payload)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(null)
    }
  }

  return (
    <div className="space-y-5">
      <Link href="/deal-cards" className="inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground hover:text-foreground">
        <ArrowLeft className="h-3.5 w-3.5" /> All Deal Cards
      </Link>

      <div className="overflow-hidden rounded-lg border border-border bg-card">
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-border px-5 py-4">
          <div className="min-w-0">
            <p className="eyebrow">Deal Card · {record.id}</p>
            <h1 className="mt-1 text-[26px] leading-tight font-semibold tracking-tight text-foreground text-balance">{record.company.name}</h1>
            <p className="mt-1 text-sm text-muted-foreground">{record.company.industry} · {record.company.country} · {record.company.contactEmail}</p>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <StatusBadge status={record.status} label={STATUS_LABELS[record.status]} />
              {takeover && <Badge tone="signal" dot>HUMAN TAKE OVER</Badge>}
              {record.escalated && <Badge tone="danger">ESCALATED</Badge>}
              {record.consent?.optedOutAt && <Badge tone="danger">OPTED OUT · SUPPRESSED</Badge>}
              {record.deal && <Badge tone="signal">{record.deal.id}</Badge>}
              {record.payment?.status === 'Verified' && <Badge tone="ok">PAID {money(record.payment.verifiedAmountUsd ?? 0)}</Badge>}
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {takeover ? (
              <Btn variant="signal" onClick={() => run('control.releaseTakeover', { recordId: record.id }, 'takeover')} disabled={busy !== null}>
                <RotateCcw className="h-4 w-4" /> {busy === 'takeover' ? 'Working…' : 'Release Take Over'}
              </Btn>
            ) : (
              <Btn variant="ink" onClick={() => run('control.takeover', { recordId: record.id }, 'takeover')} disabled={busy !== null}>
                <Hand className="h-4 w-4" /> {busy === 'takeover' ? 'Working…' : 'Take Over'}
              </Btn>
            )}
          </div>
        </div>
        <div className="grid gap-0 border-b border-border bg-background/50 px-5 py-3 text-xs sm:grid-cols-4">
          <div><span className={monoLabel}>Discovered</span><p className="mt-0.5 font-mono">{fmtDateTime(record.createdAt)}</p></div>
          <div><span className={monoLabel}>Source</span><p className="mt-0.5 font-mono">{record.source}</p></div>
          <div><span className={monoLabel}>Updated</span><p className="mt-0.5 font-mono">{fmtRelative(record.updatedAt, data.now)}</p></div>
          <div><span className={monoLabel}>AI on this thread</span><p className="mt-0.5 font-mono">{takeover ? 'SILENCED (human)' : ['closed', 'opted_out', 'declined', 'cancelled', 'disputed'].includes(record.status) ? 'INACTIVE (record closed)' : 'ACTIVE inside rules'}</p></div>
        </div>
      </div>

      {error && <p role="alert" className="rounded-md border border-destructive/30 bg-danger-soft px-3 py-2 text-xs text-destructive">{error}</p>}

      <div className="grid gap-5 xl:grid-cols-[1.15fr_1fr]">
        <div className="space-y-5">
          <Panel eyebrow="Identity" title="Company & public contact">
            <dl>
              <KV k="Website" mono>{record.company.website}</KV>
              <KV k="Industry / country">{record.company.industry} · {record.company.country}</KV>
              <KV k="Public business contact" mono>{record.company.contactEmail}{record.company.contactRole ? ` · ${record.company.contactRole}` : ''}</KV>
              <KV k="Description">{record.company.description}</KV>
              <KV k="Research need">{record.company.researchNeed ?? '—'}</KV>
              <KV k="Source URLs">
                <ul className="space-y-0.5">{record.company.sourceUrls.map((u) => <li key={u} className="font-mono text-[12px] break-all text-primary">{u}</li>)}</ul>
              </KV>
              <KV k="Date verified" mono>{record.company.dateVerified}</KV>
              <KV k="Assumptions">
                <ul className="space-y-1">
                  {record.company.assumptions.map((a, i) => (
                    <li key={i} className="flex gap-1.5 text-xs text-muted-foreground"><Badge tone="signal" className="h-fit shrink-0">ASSUMPTION</Badge><span>{a}</span></li>
                  ))}
                </ul>
              </KV>
            </dl>
          </Panel>

          <Panel eyebrow="Requirement" title="What the customer asked for">
            {record.requirement ? (
              <dl>
                <KV k="Quantity">{record.requirement.quantity ?? 'Not stated'}</KV>
                <KV k="Industries">{record.requirement.industries?.join(', ') ?? 'Not stated'}</KV>
                <KV k="Locations">{record.requirement.locations?.join(', ') ?? 'Not stated'}</KV>
                <KV k="Fields">{record.requirement.fields?.length ? record.requirement.fields.map((f) => data.fieldLabels[f] ?? f).join(', ') : 'Not stated'}</KV>
                {record.qualification && <KV k="Qualified">{fmtDateTime(record.qualification.qualifiedAt)} — {record.qualification.summary}</KV>}
                <KV k="Raw excerpt"><Pre className="max-h-40">{record.requirement.raw}</Pre></KV>
              </dl>
            ) : (
              <p className="text-xs text-muted-foreground">No requirement recorded yet. It is captured from the customer's reply when interest is qualified.</p>
            )}
          </Panel>

          {record.deal && (
            <Panel eyebrow="Deal" title={`${record.deal.id} · ${record.deal.sku} ${record.deal.packageName}`}>
              <dl>
                <KV k="Locked price" mono>{money(record.deal.priceUsd)} <span className="text-muted-foreground">· quantity {record.deal.quantity}</span></KV>
                <KV k="Scope">{record.deal.scopeSummary}</KV>
                <KV k="Delivery">{record.deal.deadlineLabel}{record.deal.deadlineDate ? ` · by ${record.deal.deadlineDate.slice(0, 10)}` : ''}</KV>
                <KV k="Terms">{record.deal.terms.join(' ')}</KV>
                <KV k="Recorded agreement">
                  <span className="block font-mono text-[12px]">“{record.deal.acceptanceText}”</span>
                  <span className="mt-1 block text-[11px] text-muted-foreground">accepted {fmtDateTime(record.deal.acceptedAt)} · message {record.deal.acceptanceMessageId} · recorded by {record.deal.recordedBy}</span>
                </KV>
              </dl>
            </Panel>
          )}

          {card && (
            <Panel eyebrow={`Order card ${card.id}`} title="Prepared for humans">
              <dl>
                <KV k="Customer">{card.customer.company} · {card.customer.contactEmail}</KV>
                <KV k="Target">{card.target}</KV>
                <KV k="Required fields">{card.requiredFields.map((f) => data.fieldLabels[f] ?? f).join(', ')}</KV>
                <KV k="Catalogue deadline">{card.catalogueDeadline}{card.deadlineDate ? ` · by ${card.deadlineDate.slice(0, 10)}` : ''}</KV>
                <KV k="Payment status"><Badge tone={card.paymentStatus === 'Verified' ? 'ok' : 'signal'} dot>{card.paymentStatus}</Badge></KV>
                <KV k="Engine 1 validation">{card.engine1Validation.supported ? <span className="text-ok">Supported</span> : <span className="text-destructive">Flagged: {card.engine1Validation.issues.join(' ')}</span>}</KV>
              </dl>
              <div className="mt-3">
                <div className="mb-1.5 flex items-center justify-between gap-2">
                  <p className={monoLabel}>Grey instructions draft (human sends personally)</p>
                  <CopyBlock text={`From: ${card.greyInstructions.from}\nTo: ${card.greyInstructions.to}\nSubject: ${card.greyInstructions.subject}\n\n${card.greyInstructions.body}`} />
                </div>
                <Pre className="max-h-72">{`From: ${card.greyInstructions.from}\nTo: ${card.greyInstructions.to}\nSubject: ${card.greyInstructions.subject}\n\n${card.greyInstructions.body}`}</Pre>
              </div>
            </Panel>
          )}

          {record.payment && (
            <Panel eyebrow="Payment" title={record.payment.status === 'Verified' ? 'Verified by human' : 'Awaiting human verification'}>
              <dl>
                <KV k="Method">Grey · human checked</KV>
                <KV k="Expected" mono>{money(record.payment.expectedAmountUsd)}</KV>
                {record.payment.status === 'Verified' && (
                  <>
                    <KV k="Verified amount" mono>{money(record.payment.verifiedAmountUsd ?? 0)}</KV>
                    <KV k="Reference" mono>{record.payment.reference}</KV>
                    <KV k="Paid date / verified">{record.payment.paidDate} · {fmtDateTime(record.payment.verifiedAt)} ({record.payment.verifiedBy})</KV>
                    {record.payment.note && <KV k="Note">{record.payment.note}</KV>}
                  </>
                )}
              </dl>
              {record.payment.status !== 'Verified' && <Link href="/payments" className="mt-3 inline-flex text-xs font-medium text-primary hover:underline">Go to Payments →</Link>}
            </Panel>
          )}

          {res && (
            <Panel eyebrow="Research" title={`${res.jobId} · ${res.bridge === 'mock' ? 'Mock bridge' : 'Engine 1 bridge'}`}>
              <dl>
                <KV k="Status"><Badge tone={res.status === 'completed' ? 'ok' : res.status === 'failed' ? 'danger' : 'primary'}>{res.status}</Badge></KV>
                <KV k="Submitted">{fmtDateTime(res.submittedAt)} · {res.submittedBy}</KV>
                {res.summary && <KV k="Summary">{res.summary.companies} rows · {res.summary.unavailableFields} unavailable · {res.summary.rejectedCompanies} rejected{res.summary.mock ? ' · MOCK' : ''}</KV>}
                {res.error && <KV k="Error"><span className="text-destructive">{res.error}</span></KV>}
              </dl>
              <div className="mt-3"><DeliverableLinks recordId={record.id} files={res.files} /></div>
            </Panel>
          )}

          {record.quality && (
            <Panel eyebrow="Quality review" title={record.quality.approvedAt ? 'Approved by human' : 'In review'}>
              <ul className="space-y-1.5">
                {data.qualityItems.map((item) => {
                  const c = record.quality?.checklist[item.id as keyof typeof record.quality.checklist]
                  return (
                    <li key={item.id} className="flex items-start gap-2 text-xs">
                      <span className={`mt-0.5 inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-sm border font-mono text-[9px] ${c?.checked ? (c.verdict === 'flag' ? 'border-signal bg-signal text-white' : 'border-ok bg-ok text-white') : 'border-border bg-card text-transparent'}`}>
                        {c?.checked ? (c.verdict === 'flag' ? '!' : '✓') : '·'}
                      </span>
                      <span className="flex-1 text-foreground/85">{item.label}{c?.note ? <span className="text-muted-foreground"> — {c.note}</span> : ''}</span>
                    </li>
                  )
                })}
              </ul>
              {record.quality.notes && <p className="mt-2 rounded-md bg-background/60 p-2 text-xs text-muted-foreground">Notes: {record.quality.notes}</p>}
              {record.quality.approvedAt && <p className="mt-2 text-xs text-ok">Approved {fmtDateTime(record.quality.approvedAt)} · {record.quality.approvedBy}</p>}
            </Panel>
          )}

          {record.delivery && (
            <Panel eyebrow="Delivery" title={record.delivery.status === 'delivered' ? 'Delivered by human' : 'Ready — awaiting human delivery'}>
              <dl>
                <KV k="Files">{(record.delivery.files ?? []).join(', ') || '—'}</KV>
                <KV k="Recipient" mono>{record.delivery.recipientEmail ?? '—'}</KV>
                <KV k="Method">{record.delivery.method ?? '—'}</KV>
                {record.delivery.deliveredAt && <KV k="Delivered">{fmtDateTime(record.delivery.deliveredAt)} · {record.delivery.deliveredBy}</KV>}
                {record.delivery.followUpSentAt && <KV k="Follow-up sent">{fmtDateTime(record.delivery.followUpSentAt)}</KV>}
                {record.delivery.closedAt && <KV k="Closed">{fmtDateTime(record.delivery.closedAt)}</KV>}
              </dl>
              {record.delivery.notificationDraft && (
                <details className="mt-3">
                  <summary className="cursor-pointer text-xs font-medium text-primary">Delivery notification draft</summary>
                  <Pre className="mt-2">{`Subject: ${record.delivery.notificationDraft.subject}\n\n${record.delivery.notificationDraft.body}`}</Pre>
                </details>
              )}
            </Panel>
          )}
        </div>

        <div className="space-y-5">
          <Panel eyebrow="Controls" title="Human controls for this record">
            <p className="text-xs leading-relaxed text-muted-foreground">
              Take Over silences the AI on this conversation: replies are recorded and alerted to you, but no classification, draft or send happens until you release it. Pending drafts are superseded.
            </p>
            <div className="mt-3 space-y-3 border-t border-border pt-3">
              <p className={monoLabel}>Set a side status</p>
              <div className="flex flex-col gap-2 sm:flex-row">
                <select className={`${inputCls} sm:w-40`} value={sideStatus} onChange={(e) => setSideStatus(e.target.value)} aria-label="Side status">
                  <option value="cancelled">Cancelled</option>
                  <option value="declined">Declined</option>
                  <option value="disputed">Disputed</option>
                  <option value="opted_out">Opted Out</option>
                </select>
                <input className={inputCls} placeholder="Reason (required)" value={sideReason} onChange={(e) => setSideReason(e.target.value)} />
                <Btn
                  variant="danger"
                  disabled={busy !== null || !sideReason.trim()}
                  onClick={() => run('record.sideStatus', { recordId: record.id, status: sideStatus, reason: sideReason }, 'side')}
                >
                  {busy === 'side' ? 'Applying…' : 'Apply'}
                </Btn>
              </div>
              <p className="text-[11px] text-muted-foreground">Opted Out adds a permanent suppression. Cancelled and Disputed cancel pending AI drafts.</p>
              {escalations.filter((e) => e.status === 'open').length > 0 && (
                <p className="rounded-md border border-signal/30 bg-signal-soft px-3 py-2 text-xs text-signal">
                  {escalations.filter((e) => e.status === 'open').length} open escalation(s) on this record — resolve them on <Link href="/approvals#escalations" className="underline">Approvals</Link>.
                </p>
              )}
            </div>
          </Panel>

          {pending.length > 0 && (
            <div className="space-y-3">
              <p className={monoLabel}>Waiting for your approval ({pending.length})</p>
              {pending.map((a) => (
                <ApprovalCard key={a.id} approval={a} record={record} />
              ))}
            </div>
          )}

          <Panel eyebrow="Conversation" title={`Messages & history (${messages.length})`}>
            <MessageThread messages={messages} />
          </Panel>

          <Panel eyebrow="Approvals" title="Everything prepared for this record" bodyClassName="p-0">
            {approvals.length === 0 ? (
              <div className="p-4"><p className="text-xs text-muted-foreground">No drafts prepared yet.</p></div>
            ) : (
              <ul className="divide-y divide-border">
                {approvals.map((a) => (
                  <li key={a.id} className="flex flex-wrap items-center gap-x-2 gap-y-1 px-4 py-2 text-xs">
                    <span className="font-mono text-[10px] text-muted-foreground">{a.id}</span>
                    <span className="font-medium">{APPROVAL_KIND_LABELS[a.kind] ?? a.kind}</span>
                    <Badge tone={a.status === 'pending' ? 'signal' : a.status === 'sent' ? 'ok' : a.status === 'rejected' ? 'danger' : 'neutral'}>{a.status.replace('_', ' ')}</Badge>
                    <span className="ml-auto font-mono text-[10px] text-muted-foreground">{fmtDateTime(a.sentAt ?? a.decidedAt ?? a.createdAt)}</span>
                  </li>
                ))}
              </ul>
            )}
          </Panel>

          <Panel eyebrow="Timeline" title={<span className="flex items-center gap-2"><History className="h-4 w-4" /> Full record history</span>} bodyClassName="p-0">
            <ol className="max-h-[560px] divide-y divide-border overflow-y-auto thin-scroll">
              {[...record.timeline].reverse().map((t) => (
                <li key={t.id} className="px-4 py-2.5">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <span className="font-mono text-[10px] text-muted-foreground">{fmtDateTime(t.at)}</span>
                    <span className="rounded border border-border bg-background px-1.5 py-0.5 font-mono text-[9px] tracking-wide text-muted-foreground uppercase">{ROLE_SHORT[t.actor] ?? t.actor}</span>
                    <span className="text-xs font-medium text-foreground">{t.title}</span>
                  </div>
                  {t.detail && <p className="mt-1 text-[11px] leading-snug text-muted-foreground">{t.detail}</p>}
                </li>
              ))}
            </ol>
          </Panel>
        </div>
      </div>
    </div>
  )
}
