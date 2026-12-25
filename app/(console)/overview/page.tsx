'use client'

import * as React from 'react'
import Link from 'next/link'
import { ArrowRight, BellRing, Beaker, RefreshCw, ShieldCheck } from 'lucide-react'
import { useConsole } from '@/components/console/provider'
import { Badge, Btn, Empty, PageHeader, Panel, Progress, Stat, monoLabel } from '@/components/console/ui'
import { money, fmtRelative, fmtAge, ROLE_SHORT, STATUS_LABELS, PIPELINE_STAGE_KEYS, SIDE_STATUS_KEYS } from '@/components/console/format'
import { RecordLink } from '@/components/console/pieces'

export default function OverviewPage() {
  const { data, act } = useConsole()
  const [ticking, setTicking] = React.useState(false)
  if (!data) return null
  const m = data.metrics
  const s = data.settings
  const recordById = new Map(data.records.map((r) => [r.id, r]))

  const awaitingPayment = data.records.filter((r) => r.status === 'awaiting_payment').length
  const qualityOpen = data.records.filter((r) => r.status === 'quality_review' && !r.quality?.approvedAt).length
  const deliveryReady = data.records.filter((r) => r.status === 'quality_review' && r.quality?.approvedAt).length
  const followUps = data.approvals.filter((a) => a.kind === 'followup' && a.status === 'pending').length

  async function runTick() {
    setTicking(true)
    try {
      await act('tick')
    } catch {
      // shown
    } finally {
      setTicking(false)
    }
  }

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="Operate"
        title="Overview"
        sub="One central record per prospect, moving from New Prospect to Closed. Agents work inside locked rules; four human gates hold payment, research release, quality and delivery."
        actions={
          data.canUseMockLab ? (
            <Link
              href="/mock-lab"
              className="inline-flex h-9 items-center gap-1.5 rounded-md bg-ink px-4 text-sm font-medium text-ink-foreground transition-colors hover:bg-[#1a2a38]"
            >
              <Beaker className="h-4 w-4" /> Mock Lab
            </Link>
          ) : (
            <Btn variant="ink" size="md" onClick={runTick} disabled={ticking}>
              <RefreshCw className={ticking ? 'h-4 w-4 animate-spin' : 'h-4 w-4'} />
              {ticking ? 'Running pass…' : 'Run orchestration pass'}
            </Btn>
          )
        }
      />

      {data.canUseMockLab && data.records.length === 0 && (
        <Panel className="border-primary/25 bg-primary-soft/40">
          <div className="flex flex-wrap items-center gap-4">
            <div className="min-w-0 flex-1">
              <p className="eyebrow">Mock mode · $0 · deterministic</p>
              <h2 className="mt-1 text-base font-semibold text-foreground">The system is empty and ready. Start with 8 fictional agencies.</h2>
              <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
                Mock Lab lets you drive the whole lifecycle on fake data — replies, opt-outs, quotes, acceptance, payment, Engine 1 and delivery — while every agent rule stays switched on.
              </p>
            </div>
            <Link href="/mock-lab" className="inline-flex h-9 items-center gap-1.5 rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground hover:bg-[#1839ab]">
              Open Mock Lab <ArrowRight className="h-4 w-4" />
            </Link>
          </div>
        </Panel>
      )}

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-8">
        <div className="rounded-lg border border-border bg-card"><Stat label="Discovered" value={m.discovered} hint="records created" /></div>
        <div className="rounded-lg border border-border bg-card"><Stat label="Contacted" value={m.contacted} hint="outreach sent" /></div>
        <div className="rounded-lg border border-border bg-card"><Stat label="Replied" value={m.replied} hint="inbound replies" /></div>
        <div className="rounded-lg border border-border bg-card"><Stat label="Qualified" value={m.qualified} hint="handed to Sales" /></div>
        <div className="rounded-lg border border-border bg-card"><Stat label="Deals agreed" value={m.dealsAgreed} hint="explicit acceptance" tone={m.dealsAgreed ? 'signal' : undefined} /></div>
        <div className="rounded-lg border border-border bg-card"><Stat label="Payments verified" value={m.paymentsVerified} hint="human verified" /></div>
        <div className="rounded-lg border border-border bg-card"><Stat label="Revenue" value={money(m.revenueUsd)} hint="verified today/all-time" tone="ok" /></div>
        <div className="rounded-lg border border-border bg-card"><Stat label="Delivered" value={m.delivered} hint={`${m.closed} closed`} /></div>
      </div>

      <Panel eyebrow="Lifecycle" title="The pipeline rail — one record, thirteen stages" bodyClassName="p-0">
        <div className="thin-scroll overflow-x-auto">
          <div className="flex min-w-[1040px]">
            {PIPELINE_STAGE_KEYS.map((key, i) => {
              const count = m.byStage[key as keyof typeof m.byStage] ?? 0
              return (
                <Link
                  key={key}
                  href="/pipeline"
                  className={`group relative flex-1 border-r border-border px-3 py-3 transition-colors last:border-r-0 hover:bg-muted/50 ${count > 0 ? 'bg-primary-soft/30' : ''}`}
                >
                  <div className="flex items-baseline justify-between gap-1">
                    <span className={`font-mono text-[10px] tabular-nums ${monoLabel}`}>{String(i + 1).padStart(2, '0')}</span>
                    {count > 0 && <span className="h-1.5 w-1.5 rounded-full bg-primary" aria-hidden />}
                  </div>
                  <p className={`mt-1.5 font-mono text-[22px] leading-none font-semibold tabular-nums ${count > 0 ? 'text-foreground' : 'text-muted-foreground/50'}`}>{count}</p>
                  <p className="mt-1.5 text-[11px] leading-tight font-medium text-foreground/80">{STATUS_LABELS[key]}</p>
                </Link>
              )
            })}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-border bg-background/60 px-4 py-2 text-xs">
          <span className={monoLabel}>Side statuses</span>
          {SIDE_STATUS_KEYS.map((k) => (
            <span key={k} className="inline-flex items-center gap-1.5 text-muted-foreground">
              {STATUS_LABELS[k]} <span className="font-mono text-foreground tabular-nums">{m.byStage[k as keyof typeof m.byStage] ?? 0}</span>
            </span>
          ))}
          <Link href="/pipeline" className="ml-auto inline-flex items-center gap-1 text-primary hover:underline">
            Open pipeline <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        </div>
      </Panel>

      <div className="grid gap-5 xl:grid-cols-[1.45fr_1fr]">
        <div className="space-y-5">
          <Panel
            eyebrow="Live activity"
            title="Feed"
            action={<span className={`${monoLabel} hidden sm:inline`}>hash-chained · secrets redacted</span>}
            bodyClassName="p-0"
          >
            {data.audit.length === 0 ? (
              <div className="p-4"><Empty title="No activity yet">Every LLM call, send, approval, pause, takeover and override appears here as it happens.</Empty></div>
            ) : (
              <ol className="divide-y divide-border">
                {data.audit.slice(0, 14).map((a) => {
                  const targetRecord = a.target ? recordById.get(a.target) : undefined
                  return (
                    <li key={a.id} className="flex gap-3 px-4 py-2.5">
                      <span className="w-16 shrink-0 pt-0.5 font-mono text-[10px] text-muted-foreground">{fmtRelative(a.at, data.now)}</span>
                      <span className="hidden w-[108px] shrink-0 pt-0.5 sm:block">
                        <span className="rounded border border-border bg-background px-1.5 py-0.5 font-mono text-[9px] tracking-wide text-muted-foreground uppercase">
                          {ROLE_SHORT[a.actor] ?? a.actor}
                        </span>
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="font-mono text-[11px] text-foreground">{a.action}</p>
                        {a.detail && <p className="mt-0.5 line-clamp-2 text-xs leading-snug text-muted-foreground">{a.detail}</p>}
                      </div>
                      {targetRecord && (
                        <span className="shrink-0 pt-0.5">
                          <Link href={`/deal-cards/${targetRecord.id}`} className="font-mono text-[10px] text-primary hover:underline">
                            {targetRecord.company.name}
                          </Link>
                        </span>
                      )}
                    </li>
                  )
                })}
              </ol>
            )}
          </Panel>

          <Panel eyebrow="Owner alerts" title="What needs a human decision">
            <div className="grid gap-2 sm:grid-cols-2">
              <HumanGate href="/approvals" label="Pending approvals" count={m.pendingApprovals} hint={m.pendingApprovals ? `oldest waiting ${fmtAge(m.oldestApprovalAgeMinutes)}` : 'queue empty'} />
              <HumanGate href="/approvals#escalations" label="Open escalations" count={m.openEscalations} hint="discounts, hostile, price mismatch, unsure" />
              <HumanGate href="/payments" label="Awaiting payment" count={awaitingPayment} hint="verify in Grey, then Mark Paid Verified" />
              <HumanGate href="/quality" label="Quality review" count={qualityOpen} hint="check deliverables before delivery" />
              <HumanGate href="/deliveries" label="Ready to deliver" count={deliveryReady} hint="quality approved" />
              <HumanGate href="/approvals" label="Thank-you follow-ups" count={followUps} hint="only after Mark Delivered" />
            </div>
          </Panel>
        </div>

        <div className="space-y-5">
          <Panel eyebrow="Guardrails" title="Automation state">
            <dl className="space-y-2.5 text-sm">
              <GuardRow label="Pause All" value={s.pausedAll ? 'ON — team stopped' : 'off'} tone={s.pausedAll ? 'danger' : 'neutral'} />
              <GuardRow label="Approval mode" value={`Mode ${s.approvalMode}${s.approvalMode === 'A' ? ' · approve every message' : s.approvalMode === 'B' ? ' · low-risk auto inside caps' : ' · paused'}`} />
              <GuardRow label="Auto-send" value={s.autoSendEnabled ? 'ON' : 'OFF'} tone={s.autoSendEnabled ? 'signal' : 'neutral'} />
              <GuardRow label="Auto-reply" value={s.autoReplyEnabled ? 'ON' : 'OFF'} tone={s.autoReplyEnabled ? 'signal' : 'neutral'} />
              <GuardRow label="Per-agent pauses" value={Object.entries(s.agents).filter(([, v]) => v.paused).map(([k]) => k).join(', ') || 'none'} />
              <GuardRow label="Mode B threshold" value={s.modeB.reviewedThreshold ? `${data.counters.reviewedApprovedCount}/${s.modeB.reviewedThreshold} human-reviewed` : 'not set'} />
            </dl>
            <div className="mt-4 space-y-3 border-t border-border pt-4">
              <Meter label="Paid LLM spend today" value={`${money(m.paidSpendTodayUsd)} / ${money(m.paidCapUsd)}`} a={m.paidSpendTodayUsd} b={m.paidCapUsd} />
              <Meter label="Free provider requests today" value={`${m.freeRequestsToday} / ${m.freeCap}`} a={m.freeRequestsToday} b={m.freeCap} />
              <Meter label="Sends today (secondary inbox)" value={`${data.usage.inboxSentToday} / ${data.usage.inboxCap}`} a={data.usage.inboxSentToday} b={data.usage.inboxCap} />
              <Meter label="Bounce rate today" value={`${(m.bounceRateToday * 100).toFixed(1)}% / ${(s.caps.bounceRateAutoPause * 100).toFixed(1)}% auto-pause`} a={m.bounceRateToday} b={s.caps.bounceRateAutoPause} />
            </div>
            <div className="mt-4 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
              <ShieldCheck className="h-3.5 w-3.5 text-ok" />
              Payment verification, research release, quality and delivery stay human, no exceptions.
            </div>
          </Panel>

          <Panel
            eyebrow="Alert log"
            title="Owner alerts"
            action={
              data.alerts.some((a) => !a.read) ? (
                <Btn variant="ghost" size="xs" onClick={() => act('alerts.markAllRead').catch(() => undefined)}>
                  Mark all read
                </Btn>
              ) : undefined
            }
            bodyClassName="p-0"
          >
            <div id="alerts" />
            {data.alerts.length === 0 ? (
              <div className="p-4"><Empty title="No alerts yet">Reply received, deal agreed, bounce/complaint, escalation and cap-reached alerts appear here{data.mode === 'live' ? ' and are emailed to the owner when SMTP is live.' : ' (email simulated until live).'}</Empty></div>
            ) : (
              <ul className="max-h-[360px] divide-y divide-border overflow-y-auto thin-scroll">
                {data.alerts.slice(0, 12).map((a) => (
                  <li key={a.id} className={`flex gap-3 px-4 py-2.5 ${a.read ? 'opacity-60' : ''}`}>
                    <BellRing className={`mt-0.5 h-3.5 w-3.5 shrink-0 ${a.read ? 'text-muted-foreground' : 'text-signal'}`} />
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-medium text-foreground">{a.title}</p>
                      <p className="mt-0.5 line-clamp-2 text-[11px] leading-snug text-muted-foreground">{a.detail}</p>
                      <p className="mt-1 flex items-center gap-2 font-mono text-[10px] text-muted-foreground">
                        {fmtRelative(a.at, data.now)} · email {a.emailStatus ?? 'stored'}
                        {a.recordId && recordById.get(a.recordId) && <RecordLink id={a.recordId}>card</RecordLink>}
                      </p>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </Panel>
        </div>
      </div>
    </div>
  )
}

function HumanGate({ href, label, count, hint }: { href: string; label: string; count: number; hint: string }) {
  return (
    <Link
      href={href}
      className={`rounded-md border p-3 transition-colors hover:bg-muted/60 ${count > 0 ? 'border-signal/35 bg-signal-soft/40' : 'border-border bg-background/50'}`}
    >
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-[13px] font-medium text-foreground">{label}</span>
        <span className={`font-mono text-lg font-semibold tabular-nums ${count > 0 ? 'text-signal' : 'text-muted-foreground/60'}`}>{count}</span>
      </div>
      <p className="mt-0.5 text-[11px] text-muted-foreground">{hint}</p>
    </Link>
  )
}

function GuardRow({ label, value, tone }: { label: string; value: string; tone?: 'danger' | 'signal' | 'neutral' }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className={`text-right font-mono text-[11px] font-medium ${tone === 'danger' ? 'text-destructive' : tone === 'signal' ? 'text-signal' : 'text-foreground'}`}>{value}</dd>
    </div>
  )
}

function Meter({ label, value, a, b }: { label: string; value: string; a: number; b: number }) {
  return (
    <div>
      <div className="mb-1 flex items-baseline justify-between gap-2">
        <span className="text-xs text-muted-foreground">{label}</span>
        <span className="font-mono text-[11px] text-foreground tabular-nums">{value}</span>
      </div>
      <Progress value={a} max={b} />
    </div>
  )
}
