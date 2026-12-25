'use client'

import * as React from 'react'
import { useConsole } from '@/components/console/provider'
import { Badge, PageHeader, Panel, Progress, Stat, inputCls, monoLabel } from '@/components/console/ui'
import { ROLE_SHORT, fmtAge, fmtDateTime, money } from '@/components/console/format'

export default function AuditPage() {
  const { data } = useConsole()
  const [q, setQ] = React.useState('')
  const [actor, setActor] = React.useState('all')
  if (!data) return null
  const m = data.metrics
  const query = q.trim().toLowerCase()
  const actors = Array.from(new Set(data.audit.map((a) => a.actor)))
  const rows = data.audit.filter(
    (a) =>
      (actor === 'all' || a.actor === actor) &&
      (!query || [a.action, a.detail ?? '', a.target ?? '', a.id, a.actor].some((v) => v.toLowerCase().includes(query))),
  )
  const llmCalls = data.audit.filter((a) => a.action === 'llm.call' && a.at.slice(0, 10) === data.today)
  const byProvider = llmCalls.reduce<Record<string, number>>((acc, a) => {
    const p = String(a.meta?.provider ?? 'unknown')
    acc[p] = (acc[p] ?? 0) + 1
    return acc
  }, {})

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="Records"
        title="AI activity, audit & costs"
        sub="Immutable, hash-chained audit of every LLM call (provider, model, cost or request count), send, approval, pause, takeover and override. Secrets are redacted and never logged."
        actions={
          <Badge tone={data.auditChainOk ? 'ok' : 'danger'} dot>
            {data.auditChainOk ? 'Hash chain verified' : 'CHAIN BROKEN'}
          </Badge>
        }
      />

      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <div className="rounded-lg border border-border bg-card"><Stat label="LLM requests today" value={m.llmRequestsToday} hint={`mock calls logged too · ${Object.entries(byProvider).map(([k, v]) => `${k} ${v}`).join(', ') || 'none'}`} /></div>
        <div className="rounded-lg border border-border bg-card"><Stat label="Paid spend today" value={money(m.paidSpendTodayUsd)} hint={`cap ${money(m.paidCapUsd)} / day`} tone={m.paidSpendTodayUsd >= m.paidCapUsd ? 'danger' : undefined} /></div>
        <div className="rounded-lg border border-border bg-card"><Stat label="Free requests today" value={`${m.freeRequestsToday}/${m.freeCap}`} hint="free-provider daily cap" tone={m.freeRequestsToday >= m.freeCap ? 'danger' : undefined} /></div>
        <div className="rounded-lg border border-border bg-card"><Stat label="Sends today" value={`${m.sendsToday}/${m.sendsCap}`} hint={`inbox ${data.usage.inboxKey}`} tone={m.sendsToday >= m.sendsCap ? 'danger' : undefined} /></div>
        <div className="rounded-lg border border-border bg-card"><Stat label="Bounce rate today" value={`${(m.bounceRateToday * 100).toFixed(1)}%`} hint={`auto-pause ${(data.settings.caps.bounceRateAutoPause * 100).toFixed(1)}%`} tone={m.bounceRateToday > data.settings.caps.bounceRateAutoPause ? 'danger' : undefined} /></div>
        <div className="rounded-lg border border-border bg-card"><Stat label="Approval queue age" value={fmtAge(m.oldestApprovalAgeMinutes)} hint={`${m.pendingApprovals} pending`} tone={m.pendingApprovals ? 'signal' : undefined} /></div>
      </div>

      <Panel eyebrow="Budgets enforced before calls" title="Spend vs cap" bodyClassName="grid gap-4 sm:grid-cols-3">
        <div>
          <div className="mb-1 flex justify-between text-xs"><span className="text-muted-foreground">Paid LLM / day</span><span className="font-mono">{money(m.paidSpendTodayUsd)} / {money(m.paidCapUsd)}</span></div>
          <Progress value={m.paidSpendTodayUsd} max={m.paidCapUsd} />
        </div>
        <div>
          <div className="mb-1 flex justify-between text-xs"><span className="text-muted-foreground">Free-provider requests / day</span><span className="font-mono">{m.freeRequestsToday} / {m.freeCap}</span></div>
          <Progress value={m.freeRequestsToday} max={m.freeCap} />
        </div>
        <div>
          <div className="mb-1 flex justify-between text-xs"><span className="text-muted-foreground">Per-inbox sends / day</span><span className="font-mono">{data.usage.inboxSentToday} / {data.usage.inboxCap}</span></div>
          <Progress value={data.usage.inboxSentToday} max={data.usage.inboxCap} />
        </div>
      </Panel>

      <Panel
        eyebrow="Audit log"
        title={`${rows.length} entries (latest first)`}
        action={
          <div className="flex flex-wrap items-center gap-2">
            <select className={`${inputCls} h-8 w-44 py-1 text-xs`} value={actor} onChange={(e) => setActor(e.target.value)} aria-label="Filter by actor">
              <option value="all">All actors</option>
              {actors.map((a) => <option key={a} value={a}>{ROLE_SHORT[a] ?? a}</option>)}
            </select>
            <input className={`${inputCls} h-8 w-52 py-1 text-xs`} placeholder="Filter action, detail, record…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Filter audit log" />
          </div>
        }
        bodyClassName="p-0"
      >
        <div className="thin-scroll max-h-[640px] overflow-auto">
          <table className="w-full min-w-[980px] border-collapse text-left">
            <thead className="sticky top-0 z-10 bg-background">
              <tr className="border-b border-border">
                {['Seq', 'Time', 'Actor', 'Action', 'Target', 'Detail', 'Hash'].map((h) => (
                  <th key={h} className="px-3 py-2 font-mono text-[10px] font-medium tracking-[0.12em] text-muted-foreground uppercase">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {rows.map((a) => (
                <tr key={a.id} className="align-top hover:bg-muted/30">
                  <td className="px-3 py-2 font-mono text-[11px] text-muted-foreground tabular-nums">{a.seq}</td>
                  <td className="px-3 py-2 font-mono text-[11px] whitespace-nowrap">{fmtDateTime(a.at)}</td>
                  <td className="px-3 py-2">
                    <span className="rounded border border-border bg-background px-1.5 py-0.5 font-mono text-[9px] tracking-wide text-muted-foreground uppercase">{ROLE_SHORT[a.actor] ?? a.actor}</span>
                  </td>
                  <td className="px-3 py-2 font-mono text-[11px] font-medium">{a.action}</td>
                  <td className="px-3 py-2 font-mono text-[11px] text-primary">{a.target ?? '—'}</td>
                  <td className="max-w-[420px] px-3 py-2 text-[11px] leading-snug text-muted-foreground">{a.detail ?? '—'}</td>
                  <td className="px-3 py-2 font-mono text-[10px] text-muted-foreground/70" title={a.hash}>{a.hash.slice(0, 10)}…</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>
      <p className={monoLabel}>LLM audit meta: provider · model · costUsd or requestCount · task — no prompt content, no secrets</p>
    </div>
  )
}
