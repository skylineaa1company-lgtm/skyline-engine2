'use client'

import * as React from 'react'
import Link from 'next/link'
import { useConsole } from '@/components/console/provider'
import { ApprovalCard, EscalationPanel, QueuedManualCard, RecordLink } from '@/components/console/pieces'
import { Badge, Empty, PageHeader, Panel, monoLabel } from '@/components/console/ui'
import { APPROVAL_KIND_LABELS, fmtDateTime } from '@/components/console/format'

export default function ApprovalsPage() {
  const { data } = useConsole()
  if (!data) return null
  const recordById = new Map(data.records.map((r) => [r.id, r]))
  const pending = data.approvals.filter((a) => a.status === 'pending')
  const queued = data.approvals.filter((a) => a.status === 'queued_manual')
  const recent = data.approvals.filter((a) => ['sent', 'rejected', 'superseded'].includes(a.status)).slice(0, 12)

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="Human gate"
        title="Approvals"
        sub={
          data.settings.approvalMode === 'A'
            ? 'Mode A — the team prepares everything automatically and you approve every message before it sends. Approving re-checks suppression, record state, Pause All, agent pause, Take Over and daily caps at the moment of send.'
            : data.settings.approvalMode === 'B'
              ? 'Mode B — low-risk first outreach and simple FAQ replies may auto-send inside caps. Quotes, sales replies, refusals and follow-ups always wait for you here.'
              : 'Mode C — nothing sends. Drafts wait here until you switch back to Mode A or B in Settings.'
        }
        actions={<Badge tone="signal" dot>{pending.length} pending</Badge>}
      />

      <div className="grid gap-5 xl:grid-cols-[1.4fr_1fr]">
        <div className="space-y-4">
          {pending.length === 0 && (
            <Panel>
              <Empty title="Nothing waiting for approval">
                Run Mock Lab (mock mode) or wait for replies. New drafts appear here instantly — nothing is sent without satisfying the approval rules.
              </Empty>
            </Panel>
          )}
          {pending.map((a) => (
            <ApprovalCard key={a.id} approval={a} record={recordById.get(a.recordId)} />
          ))}

          {queued.length > 0 && (
            <div className="space-y-3">
              <p className={monoLabel}>Approved — waiting for manual send</p>
              {queued.map((a) => (
                <QueuedManualCard key={a.id} approval={a} record={recordById.get(a.recordId)} />
              ))}
            </div>
          )}
        </div>

        <div className="space-y-5">
          <div id="escalations">
            <EscalationPanel escalations={data.escalations} records={data.records} />
          </div>

          <Panel eyebrow="History" title="Recently decided" bodyClassName="p-0">
            {recent.length === 0 ? (
              <div className="p-4"><p className="text-xs text-muted-foreground">No decisions yet.</p></div>
            ) : (
              <ul className="divide-y divide-border">
                {recent.map((a) => (
                  <li key={a.id} className="px-4 py-2.5 text-xs">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge tone={a.status === 'sent' ? 'ok' : a.status === 'rejected' ? 'danger' : 'neutral'}>{a.status}</Badge>
                      <span className="font-medium text-foreground">{APPROVAL_KIND_LABELS[a.kind] ?? a.kind}</span>
                      <span className="font-mono text-[10px] text-muted-foreground">{a.id}</span>
                      <span className="ml-auto font-mono text-[10px] text-muted-foreground">{fmtDateTime(a.sentAt ?? a.decidedAt)}</span>
                    </div>
                    <p className="mt-1 text-muted-foreground">
                      {recordById.get(a.recordId)?.company.name ?? 'Unknown'} · {a.decidedVia === 'auto_mode_b' ? 'auto (Mode B)' : a.decidedBy ?? '—'}
                      {a.reason ? ` · ${a.reason}` : ''}
                    </p>
                    {recordById.get(a.recordId) && <RecordLink id={a.recordId} className="mt-1" />}
                  </li>
                ))}
              </ul>
            )}
          </Panel>

          <Panel eyebrow="Rules in force" title="What you are approving against">
            <ul className="space-y-2 text-xs leading-relaxed text-muted-foreground">
              <li>· Sender identity is always <span className="font-medium text-foreground">Skyline HQ Team</span>; the AI never claims to be human.</li>
              <li>· Every message ends with the exact opt-out footer; first cold email is plain text with no links or attachments.</li>
              <li>· Prices come only from the locked catalogue; discounts and custom scopes are refused and escalated.</li>
              <li>· Opt-outs and hostile/legal replies suppress permanently and send nothing — the draft disappears.</li>
              <li>· A deal is recorded only on explicit acceptance of scope, quantity, price, timeframe and terms.</li>
            </ul>
            <Link href="/settings" className="mt-3 inline-flex text-xs font-medium text-primary hover:underline">
              Open automation settings →
            </Link>
          </Panel>
        </div>
      </div>
    </div>
  )
}
