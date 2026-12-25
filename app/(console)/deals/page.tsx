'use client'

import Link from 'next/link'
import { useConsole } from '@/components/console/provider'
import { CompanyCell, RecordLink } from '@/components/console/pieces'
import { Empty, PageHeader, Panel, StatusBadge, monoLabel } from '@/components/console/ui'
import { STATUS_LABELS, fmtDateTime, money } from '@/components/console/format'

export default function DealsPage() {
  const { data } = useConsole()
  if (!data) return null
  const deals = data.records.filter((r) => r.deal)

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="Operate"
        title="Agreed deals"
        sub="A deal exists only where the customer explicitly accepted scope, quantity, price, delivery timeframe and payment terms from the presented quote. Sales records the deal — only the human Payment Coordinator can mark it paid."
        actions={<span className={monoLabel}>{deals.length} agreed · {money(deals.reduce((a, r) => a + (r.deal?.priceUsd ?? 0), 0))} contracted</span>}
      />
      <Panel bodyClassName="p-0">
        {deals.length === 0 ? (
          <div className="p-4">
            <Empty title="No agreed deals yet">
              Deals appear after a quote is approved, sent, and the customer explicitly accepts it. Use <Link href="/mock-lab" className="font-medium text-primary hover:underline">Mock Lab</Link> to run that path.
            </Empty>
          </div>
        ) : (
          <div className="thin-scroll overflow-x-auto">
            <table className="w-full min-w-[1100px] border-collapse text-left">
              <thead>
                <tr className="border-b border-border bg-background/60">
                  {['Deal', 'Customer', 'Package', 'Qty', 'Price', 'Delivery', 'Payment terms', 'Accepted', 'Order', 'Status'].map((h) => (
                    <th key={h} className="px-4 py-2.5 font-mono text-[10px] font-medium tracking-[0.12em] text-muted-foreground uppercase">{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {deals.map((r) => (
                  <tr key={r.id} className="align-top hover:bg-muted/35">
                    <td className="px-4 py-3 font-mono text-xs font-semibold">{r.deal!.id}</td>
                    <td className="px-4 py-3"><CompanyCell record={r} /></td>
                    <td className="px-4 py-3 text-xs">
                      <p className="font-medium text-foreground">{r.deal!.sku}</p>
                      <p className="text-muted-foreground">{r.deal!.packageName}</p>
                    </td>
                    <td className="px-4 py-3 font-mono text-xs tabular-nums">{r.deal!.quantity}</td>
                    <td className="px-4 py-3 font-mono text-xs font-semibold tabular-nums">{money(r.deal!.priceUsd)}</td>
                    <td className="px-4 py-3 text-xs">{r.deal!.deadlineLabel}</td>
                    <td className="max-w-[220px] px-4 py-3 text-[11px] leading-snug text-muted-foreground">{r.deal!.terms[0]}</td>
                    <td className="px-4 py-3 font-mono text-[11px] text-muted-foreground">{fmtDateTime(r.deal!.acceptedAt)}</td>
                    <td className="px-4 py-3 text-xs">
                      {r.orderCard ? <RecordLink id={r.id}>{r.orderCard.id}</RecordLink> : '—'}
                    </td>
                    <td className="px-4 py-3"><StatusBadge status={r.status} label={STATUS_LABELS[r.status]} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
    </div>
  )
}
