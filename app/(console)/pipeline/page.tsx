'use client'

import Link from 'next/link'
import { useConsole } from '@/components/console/provider'
import { Badge, PageHeader, StatusBadge, monoLabel } from '@/components/console/ui'
import { PIPELINE_STAGE_KEYS, SIDE_STATUS_KEYS, STATUS_LABELS, fmtDate, fmtRelative, money } from '@/components/console/format'

export default function PipelinePage() {
  const { data } = useConsole()
  if (!data) return null
  const keys = [...PIPELINE_STAGE_KEYS, ...SIDE_STATUS_KEYS]

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="Operate"
        title="Sales pipeline"
        sub="Every card below is the same central record that agents, humans and Engine 1 act on. Cards advance only through permitted transitions."
        actions={<span className={monoLabel}>{data.records.length} records</span>}
      />

      {data.records.length === 0 ? (
        <div className="rounded-lg border border-dashed border-border bg-card px-4 py-10 text-center">
          <p className="text-sm font-medium">No records in the pipeline yet.</p>
          <p className="mt-1 text-xs text-muted-foreground">
            {data.canUseMockLab ? (
              <>Open <Link href="/mock-lab" className="text-primary hover:underline">Mock Lab</Link> to seed mock prospects.</>
            ) : (
              'Add data/prospect-sources.json for dry-run prospecting.'
            )}
          </p>
        </div>
      ) : (
        <div className="thin-scroll -mx-1 overflow-x-auto pb-3">
          <div className="flex min-w-max gap-3 px-1">
            {keys.map((key) => {
              const recs = data.records.filter((r) => r.status === key)
              return (
                <section key={key} className="flex w-[218px] shrink-0 flex-col rounded-lg border border-border bg-card/70">
                  <header className="flex items-center justify-between gap-2 border-b border-border px-3 py-2.5">
                    <span className="text-xs font-semibold text-foreground">{STATUS_LABELS[key]}</span>
                    <span className={`font-mono text-xs tabular-nums ${recs.length ? 'text-foreground' : 'text-muted-foreground/50'}`}>{recs.length}</span>
                  </header>
                  <div className="flex-1 space-y-2 p-2">
                    {recs.length === 0 && <div className="rounded border border-dashed border-border/80 px-2 py-4 text-center font-mono text-[10px] text-muted-foreground/50">EMPTY</div>}
                    {recs.map((r) => (
                      <Link
                        key={r.id}
                        href={`/deal-cards/${r.id}`}
                        className="block rounded-md border border-border bg-card p-2.5 shadow-[0_1px_0_rgba(15,26,34,0.04)] transition-colors hover:border-primary/40 hover:bg-primary-soft/25"
                      >
                        <p className="truncate text-[13px] leading-tight font-medium text-foreground">{r.company.name}</p>
                        <p className="mt-1 font-mono text-[10px] text-muted-foreground">{r.id} · {r.company.country}</p>
                        {r.deal && (
                          <p className="mt-1.5 font-mono text-[11px] font-semibold text-signal">{r.deal.sku} · {money(r.deal.priceUsd)}</p>
                        )}
                        {(r.status === 'delivered' || r.status === 'closed') && r.delivery?.deliveredAt && (
                          <p className="mt-1 font-mono text-[10px] text-muted-foreground">delivered {fmtDate(r.delivery.deliveredAt)}</p>
                        )}
                        <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                          {r.takeover?.active && <Badge tone="signal">takeover</Badge>}
                          {r.escalated && <Badge tone="danger">escalated</Badge>}
                          {r.quality?.approvedAt && r.status === 'quality_review' && <Badge tone="ok">quality ok</Badge>}
                          <span className="ml-auto font-mono text-[9px] text-muted-foreground">{fmtRelative(r.updatedAt, data.now)}</span>
                        </div>
                      </Link>
                    ))}
                  </div>
                </section>
              )
            })}
          </div>
        </div>
      )}
    </div>
  )
}
