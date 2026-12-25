'use client'

import * as React from 'react'
import { FlaskConical, RefreshCw } from 'lucide-react'
import { useConsole } from '@/components/console/provider'
import { DeliverableLinks, RecordLink } from '@/components/console/pieces'
import { Badge, Btn, Empty, KV, PageHeader, Panel, StatusBadge, monoLabel } from '@/components/console/ui'
import { STATUS_LABELS, fmtDateTime, money } from '@/components/console/format'

export default function ResearchPage() {
  const { data, act } = useConsole()
  const [busyId, setBusyId] = React.useState<string | null>(null)
  if (!data) return null
  const relevant = data.records.filter((r) => r.research || r.payment?.status === 'Verified')
  const bridgeSlot = data.plugs.find((p) => p.key === 'engine1_output_dir')

  async function complete(recordId: string) {
    setBusyId(recordId)
    try {
      await act('mock.completeResearch', { recordId })
    } catch {
      // shown
    } finally {
      setBusyId(null)
    }
  }

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="Records"
        title="Research orders"
        sub="Engine 1 starts only after a human marks payment verified. The bridge writes the approved order to ENGINE1_OUTPUT_DIR/inbox and reads out/<jobId>/result.json — it never runs a second research engine."
        actions={<Badge tone={bridgeSlot?.status === 'PRESENT' ? 'primary' : 'signal'}>{bridgeSlot?.status === 'PRESENT' ? 'Engine 1 file bridge' : 'Mock bridge'} · {data.modeLabel}</Badge>}
      />

      <Panel eyebrow="Bridge" title="Engine 1 hand-off contract" bodyClassName="grid gap-3 text-xs leading-relaxed text-muted-foreground sm:grid-cols-3">
        <div>
          <p className={monoLabel}>Input</p>
          <p className="mt-1"><code className="font-mono text-foreground">ENGINE1_OUTPUT_DIR/inbox/&lt;jobId&gt;.json</code> — approved order (customer, quantity, fields, SKU, deadline, order + deal IDs).</p>
        </div>
        <div>
          <p className={monoLabel}>Output</p>
          <p className="mt-1"><code className="font-mono text-foreground">out/&lt;jobId&gt;/</code> — report.pdf, research.csv, rejections.csv and result.json manifest.</p>
        </div>
        <div>
          <p className={monoLabel}>Current slot</p>
          <p className="mt-1">{bridgeSlot?.status === 'PRESENT' ? 'ENGINE1_OUTPUT_DIR is set — jobs are handed to the real Engine 1 folder and polled by the orchestration pass.' : 'ENGINE1_OUTPUT_DIR is blank — the local mock bridge generates clearly-marked MOCK deliverables so you can test the whole flow.'}</p>
        </div>
      </Panel>

      {relevant.length === 0 ? (
        <Panel>
          <Empty title="No research orders yet">
            Research is released only from Payment Verified. Verify a payment on the Payments page and the order appears here.
          </Empty>
        </Panel>
      ) : (
        <div className="space-y-4">
          {relevant.map((r) => {
            const res = r.research
            const isMock = res?.bridge === 'mock'
            return (
              <Panel
                key={r.id}
                eyebrow={`${r.orderCard?.id ?? 'ORDER'} · ${r.deal?.id ?? ''}`}
                title={
                  <span className="flex flex-wrap items-center gap-2">
                    <FlaskConical className="h-4 w-4 text-muted-foreground" />
                    {r.company.name}
                    <StatusBadge status={r.status} label={STATUS_LABELS[r.status]} />
                  </span>
                }
                action={<RecordLink id={r.id}>Deal Card</RecordLink>}
              >
                <div className="grid gap-5 lg:grid-cols-[1.1fr_1fr]">
                  <dl>
                    <KV k="Job">{res?.jobId ?? 'Not submitted yet'}{res && <Badge className="ml-2" tone={isMock ? 'signal' : 'primary'}>{isMock ? 'MOCK BRIDGE' : 'ENGINE 1 BRIDGE'}</Badge>}</KV>
                    <KV k="Order">{r.orderCard?.sku} · {r.orderCard?.quantity} profiles · {money(r.orderCard?.lockedPriceUsd ?? 0)} · {r.orderCard?.industry} / {r.orderCard?.location}</KV>
                    <KV k="Payment">{r.payment?.status === 'Verified' ? `Verified ${money(r.payment.verifiedAmountUsd ?? 0)} · ref ${r.payment.reference} · ${r.payment.paidDate}` : 'Awaiting human verification — Engine 1 is locked'}</KV>
                    <KV k="Submitted">{res ? `${fmtDateTime(res.submittedAt)} by ${res.submittedBy}` : '—'}</KV>
                    <KV k="Research status">{res ? <Badge tone={res.status === 'completed' ? 'ok' : res.status === 'failed' ? 'danger' : 'primary'} dot>{res.status}</Badge> : <Badge tone="neutral">not started</Badge>}</KV>
                    {res?.outDir && <KV k="Output dir" mono><span className="break-all">{res.outDir}</span></KV>}
                    {res?.summary && (
                      <KV k="Summary">{res.summary.companies} rows · {res.summary.unavailableFields} unavailable field value(s) marked UNAVAILABLE · {res.summary.rejectedCompanies} rejected record(s){res.summary.mock ? ' · MOCK DATA' : ''}</KV>
                    )}
                    {res?.error && <KV k="Error"><span className="text-destructive">{res.error}</span></KV>}
                    <KV k="Engine 1 check">
                      {r.orderCard?.engine1Validation.supported ? <span className="text-ok">Supported</span> : <span className="text-destructive">Flagged: {r.orderCard?.engine1Validation.issues.join(' ')}</span>}
                    </KV>
                  </dl>
                  <div className="space-y-3">
                    <div>
                      <p className={`${monoLabel} mb-2`}>Deliverables</p>
                      <DeliverableLinks recordId={r.id} files={res?.files ?? []} />
                    </div>
                    {res?.status === 'processing' && isMock && data.mode === 'mock' && r.status === 'research_processing' && (
                      <Btn variant="primary" onClick={() => complete(r.id)} disabled={busyId === r.id}>
                        <RefreshCw className={busyId === r.id ? 'h-3.5 w-3.5 animate-spin' : 'h-3.5 w-3.5'} />
                        {busyId === r.id ? 'Generating mock deliverables…' : 'Complete mock Engine 1 job'}
                      </Btn>
                    )}
                    {res?.status === 'processing' && !isMock && (
                      <p className="rounded-md border border-border bg-background/60 px-3 py-2 text-xs leading-relaxed text-muted-foreground">
                        Waiting for Engine 1 to write <code className="font-mono">out/{res.jobId}/result.json</code>. The orchestration pass polls this folder automatically in dry-run/live; press “Run orchestration pass” on Overview or use the worker.
                      </p>
                    )}
                    {res?.status === 'completed' && r.status === 'quality_review' && (
                      <p className="rounded-md border border-ok/25 bg-ok-soft/50 px-3 py-2 text-xs text-ok">
                        Complete — next human gate: quality review. {r.quality?.approvedAt ? 'Quality approved; awaiting delivery.' : 'Not yet reviewed.'}
                      </p>
                    )}
                  </div>
                </div>
              </Panel>
            )
          })}
        </div>
      )}
    </div>
  )
}
