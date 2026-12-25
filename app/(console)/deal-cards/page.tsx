'use client'

import * as React from 'react'
import Link from 'next/link'
import { useConsole } from '@/components/console/provider'
import { Badge, Empty, PageHeader, Panel, StatusBadge, monoLabel } from '@/components/console/ui'
import { STATUS_LABELS, fmtRelative, money } from '@/components/console/format'

export default function DealCardsPage() {
  const { data } = useConsole()
  const [q, setQ] = React.useState('')
  if (!data) return null
  const query = q.trim().toLowerCase()
  const records = data.records.filter((r) =>
    !query ? true : [r.company.name, r.id, r.status, r.deal?.id ?? ''].some((v) => v.toLowerCase().includes(query)),
  )

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="Records"
        title="Deal Cards"
        sub="The full dossier for one person: identity, requirement, every message, the deal, order card, payment, research, quality, delivery and the complete timeline."
        actions={
          <input
            className="h-9 w-56 rounded-md border border-input bg-card px-3 text-sm outline-none focus:border-ring focus:ring-2 focus:ring-ring/25"
            placeholder="Filter company, ID, status…"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            aria-label="Filter deal cards"
          />
        }
      />
      <Panel bodyClassName="p-0">
        {records.length === 0 ? (
          <div className="p-4">
            <Empty title="No deal cards yet">
              Every prospect gets one record for life. Seed mock prospects in <Link href="/mock-lab" className="font-medium text-primary hover:underline">Mock Lab</Link>.
            </Empty>
          </div>
        ) : (
          <div className="thin-scroll overflow-x-auto">
            <table className="w-full min-w-[900px] border-collapse text-left">
              <thead>
                <tr className="border-b border-border bg-background/60">
                  {['Card', 'Company', 'Country', 'Status', 'Deal', 'Value', 'Take Over', 'Updated'].map((h) => (
                    <th key={h} className="px-4 py-2.5 font-mono text-[10px] font-medium tracking-[0.12em] text-muted-foreground uppercase">{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {records.map((r) => (
                  <tr key={r.id} className="hover:bg-muted/35">
                    <td className="px-4 py-3">
                      <Link href={`/deal-cards/${r.id}`} className="font-mono text-xs font-semibold text-primary hover:underline">{r.id}</Link>
                    </td>
                    <td className="px-4 py-3">
                      <Link href={`/deal-cards/${r.id}`} className="text-sm font-medium text-foreground hover:text-primary hover:underline">{r.company.name}</Link>
                      <p className="font-mono text-[10px] text-muted-foreground">{r.company.contactEmail}</p>
                    </td>
                    <td className="px-4 py-3 font-mono text-xs">{r.company.country}</td>
                    <td className="px-4 py-3"><StatusBadge status={r.status} label={STATUS_LABELS[r.status]} /></td>
                    <td className="px-4 py-3 font-mono text-xs">{r.deal?.id ?? '—'}</td>
                    <td className="px-4 py-3 font-mono text-xs tabular-nums">{r.deal ? money(r.deal.priceUsd) : '—'}</td>
                    <td className="px-4 py-3">{r.takeover?.active ? <Badge tone="signal" dot>HUMAN</Badge> : <span className="text-xs text-muted-foreground">AI</span>}</td>
                    <td className="px-4 py-3 font-mono text-[10px] text-muted-foreground">{fmtRelative(r.updatedAt, data.now)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
      <p className={monoLabel}>{records.length} of {data.records.length} cards</p>
    </div>
  )
}
