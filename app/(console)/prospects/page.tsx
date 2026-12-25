'use client'

import * as React from 'react'
import Link from 'next/link'
import { useConsole } from '@/components/console/provider'
import { CompanyCell } from '@/components/console/pieces'
import { Badge, Empty, PageHeader, Panel, StatusBadge, monoLabel } from '@/components/console/ui'
import { fmtDate } from '@/components/console/format'
import { STATUS_LABELS } from '@/components/console/format'

export default function ProspectsPage() {
  const { data } = useConsole()
  const [q, setQ] = React.useState('')
  if (!data) return null
  const query = q.trim().toLowerCase()
  const records = data.records.filter((r) =>
    !query ? true : [r.company.name, r.company.country, r.company.industry, r.company.contactEmail, r.id].some((v) => v.toLowerCase().includes(query)),
  )

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="Records"
        title="Prospects"
        sub="Public business contacts + source URLs only. Assumptions are labelled as assumptions — no invented size, contacts, interest, clients or results."
        actions={
          <input
            className="h-9 w-56 rounded-md border border-input bg-card px-3 text-sm outline-none focus:border-ring focus:ring-2 focus:ring-ring/25"
            placeholder="Filter company, country, ID…"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            aria-label="Filter prospects"
          />
        }
      />

      <Panel bodyClassName="p-0">
        {records.length === 0 ? (
          <div className="p-4">
            <Empty title="No prospects yet">
              {data.canUseMockLab ? (
                <>Go to <Link href="/mock-lab" className="font-medium text-primary hover:underline">Mock Lab</Link> and seed the 8 fictional agencies to see the pipeline run.</>
              ) : (
                <>Prospecting reads <code className="font-mono">data/prospect-sources.json</code> in dry-run/live. Add a source list there (name, website, industry, country, public business contact, source URLs).</>
              )}
            </Empty>
          </div>
        ) : (
          <div className="thin-scroll overflow-x-auto">
            <table className="w-full min-w-[1080px] border-collapse text-left">
              <thead>
                <tr className="border-b border-border bg-background/60">
                  {['Company', 'Country', 'Industry', 'Public business contact', 'Sources & verification', 'Assumptions', 'Status', 'Deal'].map((h) => (
                    <th key={h} className="px-4 py-2.5 font-mono text-[10px] font-medium tracking-[0.12em] text-muted-foreground uppercase">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {records.map((r) => (
                  <tr key={r.id} className="align-top hover:bg-muted/35">
                    <td className="px-4 py-3"><CompanyCell record={r} /></td>
                    <td className="px-4 py-3 font-mono text-xs">{r.company.country}</td>
                    <td className="px-4 py-3 text-xs text-foreground/85">{r.company.industry}</td>
                    <td className="px-4 py-3">
                      <p className="font-mono text-xs text-foreground break-all">{r.company.contactEmail}</p>
                      <p className="mt-0.5 text-[11px] text-muted-foreground">{r.company.contactRole ?? 'Public business contact'}</p>
                    </td>
                    <td className="px-4 py-3">
                      <ul className="space-y-0.5">
                        {r.company.sourceUrls.map((u) => (
                          <li key={u} className="font-mono text-[11px] break-all text-primary">{u}</li>
                        ))}
                      </ul>
                      <p className="mt-1 text-[11px] text-muted-foreground">Verified {fmtDate(r.company.dateVerified)}</p>
                    </td>
                    <td className="max-w-[260px] px-4 py-3">
                      <ul className="space-y-1">
                        {r.company.assumptions.map((a, i) => (
                          <li key={i} className="flex gap-1.5 text-[11px] leading-snug text-muted-foreground">
                            <Badge tone="signal" className="h-fit shrink-0">ASSUMPTION</Badge>
                            <span>{a}</span>
                          </li>
                        ))}
                      </ul>
                    </td>
                    <td className="px-4 py-3"><StatusBadge status={r.status} label={STATUS_LABELS[r.status]} /></td>
                    <td className="px-4 py-3">
                      {r.deal ? (
                        <span className="font-mono text-[11px] text-foreground">{r.deal.id}</span>
                      ) : (
                        <span className="text-[11px] text-muted-foreground">—</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
      <p className={monoLabel}>
        {records.length} of {data.records.length} records · suppression is checked before every create and again before every send
      </p>
    </div>
  )
}
