'use client'

import * as React from 'react'
import { Hand, Send } from 'lucide-react'
import { useConsole } from '@/components/console/provider'
import { MessageThread, RecordLink } from '@/components/console/pieces'
import { Badge, Btn, Empty, Field, PageHeader, Panel, StatusBadge, inputCls, monoLabel } from '@/components/console/ui'
import { APPROVAL_KIND_LABELS, CLASSIFICATION_LABELS, STATUS_LABELS, fmtDateTime } from '@/components/console/format'

export default function ConversationsPage() {
  const { data, act } = useConsole()
  const [selectedId, setSelectedId] = React.useState<string>('')
  const [replyBody, setReplyBody] = React.useState('')
  const [subject, setSubject] = React.useState('Re: Skyline research')
  const [busy, setBusy] = React.useState(false)

  if (!data) return null
  const withMessages = data.records.filter((r) => data.messages.some((m) => m.recordId === r.id))
  const active = data.records.filter((r) => ['contacted', 'responded', 'qualified', 'negotiating'].includes(r.status))
  const current = data.records.find((r) => r.id === selectedId) ?? withMessages[0]

  async function logReply(e: React.FormEvent) {
    e.preventDefault()
    if (!selectedId || !replyBody.trim()) return
    setBusy(true)
    try {
      await act('inbox.logReply', { recordId: selectedId, subject, body: replyBody })
      setReplyBody('')
    } catch {
      // shown
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="Operate"
        title="Conversations & replies"
        sub="Replies are classified in strict order: hostile/legal → opt-out → AI identity → qualified interest → FAQ → unsure. Opt-outs send nothing; unsure replies escalate to you."
      />

      <div className="grid gap-5 xl:grid-cols-[320px_1fr]">
        <div className="space-y-5">
          <Panel eyebrow="Threads" title={`${withMessages.length} with messages`} bodyClassName="p-0">
            {withMessages.length === 0 ? (
              <div className="p-4"><p className="text-xs text-muted-foreground">No conversations yet.</p></div>
            ) : (
              <ul className="max-h-[420px] divide-y divide-border overflow-y-auto thin-scroll">
                {withMessages.map((r) => {
                  const last = data.messages.find((m) => m.recordId === r.id)
                  return (
                    <li key={r.id}>
                      <button
                        type="button"
                        onClick={() => setSelectedId(r.id)}
                        className={`w-full px-4 py-3 text-left transition-colors hover:bg-muted/50 ${current?.id === r.id ? 'bg-primary-soft/40' : ''}`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="truncate text-sm font-medium text-foreground">{r.company.name}</span>
                          {r.takeover?.active && <Hand className="h-3.5 w-3.5 shrink-0 text-signal" />}
                        </div>
                        <p className="mt-0.5 line-clamp-1 text-[11px] text-muted-foreground">{last?.subject ?? '—'}</p>
                        <div className="mt-1.5 flex items-center gap-2">
                          <StatusBadge status={r.status} label={STATUS_LABELS[r.status]} />
                          {r.escalated && <Badge tone="signal">escalated</Badge>}
                          <span className="ml-auto font-mono text-[10px] text-muted-foreground">{fmtDateTime(r.lastInboundAt)}</span>
                        </div>
                      </button>
                    </li>
                  )
                })}
              </ul>
            )}
          </Panel>

          <Panel eyebrow="Manual inbox" title="Log a reply you received">
            <form onSubmit={logReply} className="space-y-3">
              <Field label="Record">
                <select className={inputCls} value={selectedId} onChange={(e) => setSelectedId(e.target.value)} required>
                  <option value="">Select a record…</option>
                  {active.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.company.name} — {STATUS_LABELS[r.status]}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Subject">
                <input className={inputCls} value={subject} onChange={(e) => setSubject(e.target.value)} />
              </Field>
              <Field label="Reply body" hint="Feeds the Conversation agent exactly like an IMAP or file reply.">
                <textarea className={`${inputCls} min-h-[96px]`} value={replyBody} onChange={(e) => setReplyBody(e.target.value)} required placeholder="Paste the customer's reply…" />
              </Field>
              <Btn type="submit" variant="ink" disabled={busy || !selectedId || !replyBody.trim()}>
                <Send className="h-3.5 w-3.5" /> {busy ? 'Processing…' : 'Record reply'}
              </Btn>
            </form>
          </Panel>
        </div>

        <div className="space-y-5">
          {!current ? (
            <Panel>
              <Empty title="Select a thread">
                Once a prospect replies, the full inbound/outbound history, classification and consent record appear here.
              </Empty>
            </Panel>
          ) : (
            <>
              <Panel
                eyebrow="Conversation"
                title={
                  <span className="flex flex-wrap items-center gap-2">
                    {current.company.name}
                    <span className="font-mono text-[11px] font-normal text-muted-foreground">{current.company.contactEmail}</span>
                  </span>
                }
                action={
                  <>
                    {current.takeover?.active && <Badge tone="signal" dot>HUMAN TAKE OVER</Badge>}
                    <RecordLink id={current.id}>Deal Card</RecordLink>
                  </>
                }
              >
                <div className="mb-4 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                  <StatusBadge status={current.status} label={STATUS_LABELS[current.status]} />
                  {current.consent?.optedOutAt && <Badge tone="danger">opted out {fmtDateTime(current.consent.optedOutAt)}</Badge>}
                  {current.qualification && <Badge tone="primary">qualified {fmtDateTime(current.qualification.qualifiedAt)}</Badge>}
                  {current.requirement?.quantity && <Badge tone="neutral">requirement: {current.requirement.quantity} profiles</Badge>}
                </div>
                <MessageThread messages={data.messages.filter((m) => m.recordId === current.id)} />
              </Panel>

              <Panel eyebrow="Drafts & consent" title="Approval history for this conversation" bodyClassName="p-0">
                {current.approvalIds.length === 0 ? (
                  <div className="p-4"><p className="text-xs text-muted-foreground">No drafts have been prepared for this record.</p></div>
                ) : (
                  <ul className="divide-y divide-border">
                    {data.approvals
                      .filter((a) => a.recordId === current.id)
                      .map((a) => (
                        <li key={a.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2.5 text-xs">
                          <span className="font-mono text-[10px] text-muted-foreground">{a.id}</span>
                          <span className="font-medium text-foreground">{APPROVAL_KIND_LABELS[a.kind] ?? a.kind}</span>
                          <Badge tone={a.status === 'pending' ? 'signal' : a.status === 'sent' ? 'ok' : 'neutral'}>{a.status.replace('_', ' ')}</Badge>
                          {a.classification && <span className="text-muted-foreground">{CLASSIFICATION_LABELS[a.classification] ?? a.classification}</span>}
                          <span className="ml-auto font-mono text-[10px] text-muted-foreground">{fmtDateTime(a.decidedAt ?? a.createdAt)}</span>
                        </li>
                      ))}
                  </ul>
                )}
              </Panel>
            </>
          )}
        </div>
      </div>
    </div>
  )
}
