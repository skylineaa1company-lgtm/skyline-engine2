'use client'

import type { ReactNode } from 'react'
import { useConsole } from '@/components/console/provider'
import { PageHeader, Panel, Progress, Stat } from '@/components/console/ui'
import { fmtAge, money } from '@/components/console/format'

export default function ReportPage() {
  const { data } = useConsole()
  if (!data) return null
  const t = data.report.today

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="Records"
        title="Daily report"
        sub="Today's operating numbers — pipeline movement, safety signals, queue age and spend vs cap. Owner alerts (reply, deal agreed, bounce/complaint, escalation, cap reached) are emailed when SMTP is live."
      />

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-6">
        <Card label="Discovered" value={t.discovered} />
        <Card label="Contacted" value={t.contacted} />
        <Card label="Replied" value={t.replied} />
        <Card label="Qualified" value={t.qualified} />
        <Card label="Deals agreed" value={t.dealsAgreed} tone="signal" />
        <Card label="Payments verified" value={t.paymentsVerified} />
        <Card label="Revenue" value={money(t.revenueUsd)} tone="ok" />
        <Card label="Delivered" value={t.delivered} />
        <Card label="Bounces" value={t.bounces} tone={t.bounces ? 'danger' : undefined} />
        <Card label="Complaints" value={t.complaints} tone={t.complaints ? 'danger' : undefined} />
        <Card label="Suppression added" value={t.suppressionAdded} />
        <Card label="Oldest queue age" value={fmtAge(t.oldestQueueAgeMinutes)} tone={t.pendingApprovals ? 'signal' : undefined} />
      </div>

      <Panel eyebrow="Today" title="Budgets & queues" bodyClassName="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Meter label={`Sends (${data.usage.inboxKey})`} value={`${t.sends} / ${t.sendsCap}`} a={t.sends} b={t.sendsCap} />
        <Meter label="Paid LLM spend" value={`${money(t.paidSpendUsd)} / ${money(t.paidCapUsd)}`} a={t.paidSpendUsd} b={t.paidCapUsd} />
        <Meter label="Free-provider requests" value={`${t.freeRequests} / ${t.freeCap}`} a={t.freeRequests} b={t.freeCap} />
        <div>
          <p className="text-xs text-muted-foreground">Approval queue</p>
          <p className="mt-1 font-mono text-lg font-semibold">{t.pendingApprovals} pending</p>
          <p className="text-[11px] text-muted-foreground">oldest {fmtAge(t.oldestQueueAgeMinutes)}</p>
        </div>
      </Panel>

      <Panel eyebrow="Last 7 days" title="Daily history" bodyClassName="p-0">
        <div className="thin-scroll overflow-x-auto">
          <table className="w-full min-w-[980px] border-collapse text-left">
            <thead>
              <tr className="border-b border-border bg-background/60">
                {['Day', 'Discovered', 'Contacted', 'Replied', 'Qualified', 'Deals', 'Paid', 'Revenue', 'Delivered', 'Bounces', 'Complaints', 'Sends', 'Paid spend', 'Free req'].map((h) => (
                  <th key={h} className="px-3 py-2 font-mono text-[10px] font-medium tracking-[0.1em] text-muted-foreground uppercase">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {[...data.report.history].reverse().map((d) => (
                <tr key={d.day} className={d.day === data.today ? 'bg-primary-soft/30' : ''}>
                  <td className="px-3 py-2 font-mono text-xs">{d.day}{d.day === data.today ? ' · today' : ''}</td>
                  <td className="px-3 py-2 font-mono text-xs tabular-nums">{d.discovered}</td>
                  <td className="px-3 py-2 font-mono text-xs tabular-nums">{d.contacted}</td>
                  <td className="px-3 py-2 font-mono text-xs tabular-nums">{d.replied}</td>
                  <td className="px-3 py-2 font-mono text-xs tabular-nums">{d.qualified}</td>
                  <td className="px-3 py-2 font-mono text-xs tabular-nums">{d.dealsAgreed}</td>
                  <td className="px-3 py-2 font-mono text-xs tabular-nums">{d.paymentsVerified}</td>
                  <td className="px-3 py-2 font-mono text-xs tabular-nums">{money(d.revenueUsd)}</td>
                  <td className="px-3 py-2 font-mono text-xs tabular-nums">{d.delivered}</td>
                  <td className="px-3 py-2 font-mono text-xs tabular-nums">{d.bounces}</td>
                  <td className="px-3 py-2 font-mono text-xs tabular-nums">{d.complaints}</td>
                  <td className="px-3 py-2 font-mono text-xs tabular-nums">{d.sends}/{d.sendsCap}</td>
                  <td className="px-3 py-2 font-mono text-xs tabular-nums">{money(d.paidSpendUsd)}/{money(d.paidCapUsd)}</td>
                  <td className="px-3 py-2 font-mono text-xs tabular-nums">{d.freeRequests}/{d.freeCap}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>
    </div>
  )
}

function Card({ label, value, tone }: { label: string; value: ReactNode; tone?: 'signal' | 'danger' | 'ok' }) {
  return (
    <div className="rounded-lg border border-border bg-card">
      <Stat label={label} value={value} tone={tone} />
    </div>
  )
}

function Meter({ label, value, a, b }: { label: string; value: string; a: number; b: number }) {
  return (
    <div>
      <div className="mb-1 flex items-baseline justify-between gap-2">
        <span className="text-xs text-muted-foreground">{label}</span>
        <span className="font-mono text-[11px] tabular-nums">{value}</span>
      </div>
      <Progress value={a} max={b} />
    </div>
  )
}
