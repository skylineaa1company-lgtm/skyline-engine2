'use client'

import * as React from 'react'
import Link from 'next/link'
import { ArrowUpRight, Download, FileText, MessageSquareReply, ShieldAlert } from 'lucide-react'
import type { Approval, Escalation, Message, ProspectRecord, ResearchFile } from '@/lib/engine/types'
import { useConsole } from './provider'
import { AgentBadge, Badge, Btn, Empty, Panel, Pre, inputCls, monoLabel } from './ui'
import { APPROVAL_KIND_LABELS, CLASSIFICATION_LABELS, ROLE_SHORT, fmtDateTime, fmtRelative } from './format'

export function RecordLink({ id, children, className }: { id: string; children?: React.ReactNode; className?: string }) {
  return (
    <Link
      href={`/deal-cards/${id}`}
      className={`inline-flex items-center gap-1 font-mono text-xs font-medium text-primary underline-offset-2 hover:underline ${className ?? ''}`}
    >
      {children ?? id}
      <ArrowUpRight className="h-3 w-3" />
    </Link>
  )
}

export function CompanyCell({ record }: { record: ProspectRecord }) {
  return (
    <div className="min-w-0">
      <Link href={`/deal-cards/${record.id}`} className="block truncate text-sm font-medium text-foreground hover:text-primary hover:underline">
        {record.company.name}
      </Link>
      <p className="mt-0.5 truncate font-mono text-[11px] text-muted-foreground">
        {record.id} · {record.company.country} · {record.company.industry}
      </p>
    </div>
  )
}

export function DeliverableLinks({
  recordId,
  files,
}: {
  recordId: string
  files: ResearchFile[]
}) {
  if (!files.length) return <p className="text-xs text-muted-foreground">No deliverable files yet.</p>
  const iconFor = (kind: string) => (kind === 'pdf' ? 'PDF' : kind === 'csv' ? 'CSV' : kind === 'rejections' ? 'LEDGER' : 'FILE')
  return (
    <ul className="space-y-1.5">
      {files.map((f) => (
        <li key={f.name}>
          <a
            href={`/api/files/${recordId}/${encodeURIComponent(f.name)}`}
            className="inline-flex items-center gap-2 rounded-md border border-border bg-card px-2.5 py-1.5 text-xs font-medium text-foreground transition-colors hover:bg-muted"
          >
            <FileText className="h-3.5 w-3.5 text-muted-foreground" />
            <span className="font-mono">{f.name}</span>
            <Badge tone="neutral">{iconFor(f.kind)}</Badge>
            {f.bytes ? <span className="font-mono text-[10px] text-muted-foreground">{Math.max(1, Math.round(f.bytes / 1024))} KB</span> : null}
            <Download className="h-3.5 w-3.5 text-muted-foreground" />
          </a>
        </li>
      ))}
    </ul>
  )
}

export function MessageThread({ messages }: { messages: Message[] }) {
  const ordered = [...messages].sort((a, b) => (a.at < b.at ? -1 : 1))
  if (!ordered.length) return <p className="text-xs text-muted-foreground">No messages yet.</p>
  return (
    <ol className="space-y-3">
      {ordered.map((m) => {
        const outbound = m.direction === 'outbound'
        return (
          <li key={m.id} className={outbound ? 'ml-0 sm:ml-6' : 'mr-0 sm:mr-6'}>
            <div className={`rounded-lg border p-3 ${outbound ? 'border-primary/20 bg-primary-soft/35' : 'border-border bg-card'}`}>
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <Badge tone={outbound ? 'primary' : 'neutral'}>{outbound ? 'OUTBOUND' : 'INBOUND'}</Badge>
                <span className={monoLabel}>{m.id}</span>
                <span className="font-mono text-[10px] text-muted-foreground">{fmtDateTime(m.at)}</span>
                <span className="ml-auto inline-flex items-center gap-1.5">
                  {m.classification && (
                    <Badge tone={m.classification === 'opt_out' || m.classification === 'hostile_legal' ? 'danger' : 'neutral'}>
                      {CLASSIFICATION_LABELS[m.classification] ?? m.classification}
                    </Badge>
                  )}
                  <Badge tone={m.status === 'simulated' ? 'signal' : m.status === 'sent' ? 'ok' : 'neutral'}>{m.status}</Badge>
                </span>
              </div>
              <p className="mt-2 text-[13px] font-medium text-foreground">{m.subject}</p>
              <p className="mt-0.5 font-mono text-[10px] text-muted-foreground">
                {outbound ? `to ${m.to}` : `from ${m.from}`} · {m.transport}
              </p>
              <Pre className="mt-2 max-h-64">{m.body}</Pre>
            </div>
          </li>
        )
      })}
    </ol>
  )
}

export function EscalationPanel({ escalations, records }: { escalations: Escalation[]; records: ProspectRecord[] }) {
  const { act } = useConsole()
  const [notes, setNotes] = React.useState<Record<string, string>>({})
  const [busyId, setBusyId] = React.useState<string | null>(null)
  const open = escalations.filter((e) => e.status === 'open')
  const resolved = escalations.filter((e) => e.status === 'resolved').slice(0, 8)
  const company = (id?: string) => records.find((r) => r.id === id)?.company.name

  async function resolve(id: string) {
    const resolution = (notes[id] ?? '').trim()
    if (!resolution) return
    setBusyId(id)
    try {
      await act('escalation.resolve', { id, resolution })
    } catch {
      // toast shown
    } finally {
      setBusyId(null)
    }
  }

  return (
    <Panel eyebrow="Human queue" title={`Escalations (${open.length} open)`} bodyClassName="space-y-3">
      {open.length === 0 && <Empty title="No open escalations">Discount requests, hostile replies, price mismatches and unsure replies land here for a human decision.</Empty>}
      {open.map((e) => (
        <div key={e.id} className="rounded-lg border border-signal/30 bg-signal-soft/40 p-3">
          <div className="flex flex-wrap items-center gap-2">
            <ShieldAlert className="h-4 w-4 text-signal" />
            <span className="font-mono text-[11px] font-semibold tracking-wide text-signal uppercase">{e.reason.replace(/_/g, ' ')}</span>
            <span className={monoLabel}>{e.id}</span>
            <span className="ml-auto font-mono text-[10px] text-muted-foreground">{fmtDateTime(e.createdAt)}</span>
          </div>
          <p className="mt-2 text-sm leading-relaxed text-foreground">{e.detail}</p>
          {e.recordId && (
            <p className="mt-1 text-xs text-muted-foreground">
              {company(e.recordId) ?? 'Unknown record'} · <RecordLink id={e.recordId} />
            </p>
          )}
          <div className="mt-3 flex flex-col gap-2 sm:flex-row">
            <input
              className={inputCls}
              placeholder="Resolution note (what the human decided / did)…"
              value={notes[e.id] ?? ''}
              onChange={(ev) => setNotes((n) => ({ ...n, [e.id]: ev.target.value }))}
            />
            <Btn variant="signal" onClick={() => resolve(e.id)} disabled={busyId === e.id || !(notes[e.id] ?? '').trim()}>
              {busyId === e.id ? 'Resolving…' : 'Resolve'}
            </Btn>
          </div>
        </div>
      ))}
      {resolved.length > 0 && (
        <div>
          <p className={`${monoLabel} mb-1.5`}>Recently resolved</p>
          <ul className="space-y-1.5">
            {resolved.map((e) => (
              <li key={e.id} className="rounded-md border border-border bg-background/60 px-3 py-2 text-xs">
                <span className="font-mono text-[10px] text-muted-foreground">{e.id}</span> · {e.reason.replace(/_/g, ' ')} — {e.resolution}
                <span className="ml-1 font-mono text-[10px] text-muted-foreground">({ROLE_SHORT[e.resolvedBy ?? ''] ?? e.resolvedBy})</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </Panel>
  )
}

export function ApprovalCard({ approval, record }: { approval: Approval; record?: ProspectRecord }) {
  const { data, act } = useConsole()
  const [editing, setEditing] = React.useState(false)
  const [body, setBody] = React.useState(approval.body)
  const [reason, setReason] = React.useState('')
  const [busy, setBusy] = React.useState<string | null>(null)

  React.useEffect(() => {
    setBody(approval.body)
  }, [approval.body])

  const paused = data?.settings.pausedAll || data?.settings.approvalMode === 'C' || (data?.settings.agents[approval.agent]?.paused ?? false)
  const takeover = record?.takeover?.active
  const edited = body !== approval.body

  async function run(kind: 'approve' | 'reject') {
    setBusy(kind)
    try {
      if (kind === 'approve') {
        const res = await act<{ queuedManual?: boolean; sent?: boolean }>('approval.approve', {
          id: approval.id,
          body: edited ? body : undefined,
        })
        if (res?.queuedManual) {
          // manual transport: approval is queued for the human to send
        }
      } else {
        await act('approval.reject', { id: approval.id, reason: reason.trim() || undefined })
      }
    } catch {
      // toast already shown
    } finally {
      setBusy(null)
    }
  }

  const hasFooter = body.trimEnd().endsWith('If this isn\'t relevant, reply "No thanks" and we won\'t contact you again.')
  const hasLink = /https?:\/\/|www\.|mailto:/i.test(body)

  return (
    <article className="rounded-lg border border-border bg-card">
      <header className="flex flex-wrap items-center gap-x-2 gap-y-1.5 border-b border-border px-4 py-3">
        <AgentBadge agent={approval.agent} />
        <Badge tone={approval.kind === 'quote' ? 'signal' : approval.kind === 'first_outreach' ? 'primary' : 'neutral'}>
          {APPROVAL_KIND_LABELS[approval.kind] ?? approval.kind}
        </Badge>
        <span className={monoLabel}>{approval.id}</span>
        <span className="ml-auto font-mono text-[10px] text-muted-foreground">{fmtDateTime(approval.createdAt)}</span>
      </header>
      <div className="space-y-3 p-4">
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 text-sm">
          <span className="font-medium text-foreground">{record?.company.name ?? 'Unknown company'}</span>
          {record && <span className="text-xs text-muted-foreground">{record.company.country} · {record.company.industry}</span>}
          {record && <RecordLink id={record.id} />}
        </div>
        <dl className="grid gap-1 text-xs sm:grid-cols-[64px_1fr]">
          <dt className={monoLabel}>To</dt>
          <dd className="font-mono text-foreground break-all">{approval.to}</dd>
          <dt className={monoLabel}>Subject</dt>
          <dd className="font-medium text-foreground">{approval.subject}</dd>
        </dl>

        {editing ? (
          <textarea
            className={`${inputCls} min-h-[280px] font-mono text-[12px] leading-relaxed`}
            value={body}
            onChange={(e) => setBody(e.target.value)}
            spellCheck={false}
            aria-label="Edit message body"
          />
        ) : (
          <Pre className="max-h-[360px]">{body}</Pre>
        )}

        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px]">
          <span className={hasFooter ? 'text-ok' : 'text-destructive'}>{hasFooter ? '✓ opt-out footer at end' : '✗ missing opt-out footer'}</span>
          <span className={!hasLink ? 'text-ok' : 'text-destructive'}>{!hasLink ? '✓ no links' : '✗ contains a link'}</span>
          <span className="text-muted-foreground">plain text only · signed Skyline HQ Team</span>
          {approval.edited && <Badge tone="neutral">edited</Badge>}
        </div>

        {(paused || takeover) && (
          <p className="rounded-md border border-signal/30 bg-signal-soft px-3 py-2 text-xs text-signal">
            {data?.settings.pausedAll
              ? 'Pause All is ON — nothing can send until you resume.'
              : data?.settings.approvalMode === 'C'
                ? 'Approval mode C is paused — nothing sends.'
                : data?.settings.agents[approval.agent]?.paused
                  ? `${approval.agent} agent is paused — resume it in Settings to send.`
                  : 'This conversation is under human Take Over — release it on the Deal Card to let the AI act.'}
          </p>
        )}

        <div className="flex flex-wrap items-center gap-2">
          <Btn variant="primary" onClick={() => run('approve')} disabled={busy !== null || paused || Boolean(takeover)}>
            {busy === 'approve' ? 'Sending…' : data?.transport === 'manual' ? 'Approve — hold for manual send' : data?.mode === 'live' && data?.transport === 'smtp' ? 'Approve & send (SMTP)' : 'Approve & send (simulated)'}
          </Btn>
          <Btn variant="outline" onClick={() => setEditing((v) => !v)} disabled={busy !== null}>
            {editing ? 'Done editing' : 'Edit'}
          </Btn>
          {editing && edited && (
            <Btn variant="ghost" onClick={() => setBody(approval.body)} disabled={busy !== null}>
              Reset text
            </Btn>
          )}
          <div className="ml-auto flex items-center gap-2">
            <input
              className={`${inputCls} h-8 w-40 py-1 text-xs`}
              placeholder="Reject reason (optional)"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              aria-label="Reject reason"
            />
            <Btn variant="outline" className="text-destructive hover:bg-danger-soft" onClick={() => run('reject')} disabled={busy !== null}>
              {busy === 'reject' ? 'Rejecting…' : 'Reject'}
            </Btn>
          </div>
        </div>
      </div>
    </article>
  )
}

export function QueuedManualCard({ approval, record }: { approval: Approval; record?: ProspectRecord }) {
  const { act } = useConsole()
  const [busy, setBusy] = React.useState(false)
  return (
    <article className="rounded-lg border border-border bg-card p-4">
      <div className="flex flex-wrap items-center gap-2">
        <AgentBadge agent={approval.agent} />
        <Badge tone="signal">Queued — manual send</Badge>
        <span className={monoLabel}>{approval.id}</span>
        {record && <RecordLink id={record.id} className="ml-auto" />}
      </div>
      <p className="mt-2 text-sm font-medium text-foreground">{approval.subject}</p>
      <p className="font-mono text-[10px] text-muted-foreground">to {approval.to}</p>
      <Pre className="mt-2 max-h-72">{approval.body}</Pre>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Btn
          variant="ink"
          disabled={busy}
          onClick={async () => {
            setBusy(true)
            try {
              await act('approval.markManualSent', { id: approval.id })
            } catch {
              // shown
            } finally {
              setBusy(false)
            }
          }}
        >
          <MessageSquareReply className="h-3.5 w-3.5" />
          {busy ? 'Recording…' : 'Mark as sent manually'}
        </Btn>
        <span className="text-xs text-muted-foreground">
          Copy the approved text above, send it from your mailbox, then record it here so the record can advance.
        </span>
      </div>
    </article>
  )
}

export function FollowUpStatus({ approval }: { approval: Approval }) {
  return (
    <Badge tone={approval.status === 'sent' ? 'ok' : approval.status === 'pending' ? 'signal' : 'neutral'}>
      follow-up {approval.status}
    </Badge>
  )
}
