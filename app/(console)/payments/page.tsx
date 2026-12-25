'use client'

import * as React from 'react'
import { BadgeCheck, Landmark, Lock, Mail } from 'lucide-react'
import { useConsole } from '@/components/console/provider'
import { RecordLink } from '@/components/console/pieces'
import { Badge, Btn, Empty, Field, KV, PageHeader, Panel, Pre, inputCls, monoLabel , CopyBlock } from '@/components/console/ui'
import { fmtDateTime, money } from '@/components/console/format'
import type { ProspectRecord } from '@/lib/engine/types'

export default function PaymentsPage() {
  const { data } = useConsole()
  if (!data) return null
  const awaiting = data.records.filter((r) => r.status === 'awaiting_payment' && r.orderCard && r.payment?.status !== 'Verified')
  const verified = data.records.filter((r) => r.payment?.status === 'Verified')
  const verifiedTotal = verified.reduce((a, r) => a + (r.payment?.verifiedAmountUsd ?? 0), 0)

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="Human gate · Payment Coordinator"
        title="Payments"
        sub="Phase 1 is manual Grey. You check the Grey account directly, then record the verified amount, reference and date. Customer screenshots, payment claims and AI interpretation are never proof. AI agents cannot mark paid."
        actions={<Badge tone="signal" dot>{awaiting.length} awaiting verification</Badge>}
      />

      <div className="flex items-start gap-2.5 rounded-lg border border-border bg-card px-4 py-3 text-xs leading-relaxed text-muted-foreground">
        <Lock className="mt-0.5 h-4 w-4 shrink-0 text-foreground" />
        <p>
          <span className="font-medium text-foreground">Human-only control.</span> Mark Paid Verified runs as the human Payment Coordinator role. Wrong amounts, missing references, future dates and duplicate marking are blocked in code. Only after verification does Engine 1 receive the order.
        </p>
      </div>

      {awaiting.length === 0 && (
        <Panel>
          <Empty title="No orders awaiting payment">
            When a customer explicitly accepts a quote, Order Prep builds the order card here with the Grey instructions draft and the exact locked amount.
          </Empty>
        </Panel>
      )}

      {awaiting.map((r) => (
        <PaymentCard key={r.id} record={r} greyFrom={r.orderCard?.greyInstructions.from ?? data.usage.inboxKey} />
      ))}

      <Panel eyebrow="Ledger" title={`Verified payments (${verified.length}) · ${money(verifiedTotal)}`} bodyClassName="p-0">
        {verified.length === 0 ? (
          <div className="p-4"><p className="text-xs text-muted-foreground">No verified payments yet.</p></div>
        ) : (
          <ul className="divide-y divide-border">
            {verified.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3 text-xs">
                <BadgeCheck className="h-4 w-4 text-ok" />
                <span className="font-mono font-semibold">{r.deal?.id}</span>
                <span className="font-medium text-foreground">{r.company.name}</span>
                <span className="font-mono tabular-nums">{money(r.payment?.verifiedAmountUsd ?? 0)}</span>
                <span className="font-mono text-[11px] text-muted-foreground">ref {r.payment?.reference}</span>
                <span className="font-mono text-[11px] text-muted-foreground">paid {r.payment?.paidDate}</span>
                <span className="ml-auto font-mono text-[10px] text-muted-foreground">verified {fmtDateTime(r.payment?.verifiedAt)}</span>
                <RecordLink id={r.id} />
              </li>
            ))}
          </ul>
        )}
      </Panel>
    </div>
  )
}

function PaymentCard({ record, greyFrom }: { record: ProspectRecord; greyFrom: string }) {
  const { data, act } = useConsole()
  const card = record.orderCard!
  const expected = card.lockedPriceUsd
  const today = new Date().toISOString().slice(0, 10)
  const [amount, setAmount] = React.useState(String(expected))
  const [reference, setReference] = React.useState('')
  const [paidDate, setPaidDate] = React.useState(today)
  const [note, setNote] = React.useState('')
  const [confirmed, setConfirmed] = React.useState(false)
  const [busy, setBusy] = React.useState<string | null>(null)
  const [error, setError] = React.useState<string | null>(null)
  const grey = card.greyInstructions
  const greySent = Boolean(grey.sentAt)

  async function markGreySent() {
    setBusy('grey')
    setError(null)
    try {
      await act('payment.markGreySent', { recordId: record.id })
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(null)
    }
  }

  async function markPaid(e: React.FormEvent) {
    e.preventDefault()
    if (!confirmed) return
    setBusy('paid')
    setError(null)
    try {
      await act('payment.markPaid', {
        recordId: record.id,
        amountUsd: expected === 0 ? 0 : amount,
        reference,
        paidDate,
        note,
      })
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(null)
    }
  }

  const instructionsText = `From: ${grey.from}\nTo: ${grey.to}\nSubject: ${grey.subject}\n\n${grey.body}`

  return (
    <div className="grid gap-5 xl:grid-cols-[1.05fr_1fr]">
      <Panel
        eyebrow={`Order card ${card.id}`}
        title={<span className="flex flex-wrap items-center gap-2">{record.company.name} <span className={`${monoLabel} font-normal`}>{card.dealId}</span></span>}
        action={<RecordLink id={record.id}>Deal Card</RecordLink>}
      >
        <dl>
          <KV k="Package">{card.sku} · {card.lockedPriceUsd === 0 ? 'Free Sample' : card.sku === 'PILOT-50' ? 'Guided Pilot' : card.sku === 'PILOT-100' ? 'Guided Pilot Plus' : 'DFY Research Sprint'}</KV>
          <KV k="Locked price" mono>{money(expected)} <span className="text-muted-foreground">(read-only catalogue)</span></KV>
          <KV k="Quantity">{card.quantity} researched company profiles</KV>
          <KV k="Industry / location">{card.industry} · {card.location}</KV>
          <KV k="Required fields">{card.requiredFields.map((f) => data?.fieldLabels[f] ?? f).join(', ')}</KV>
          <KV k="Delivery deadline">{card.catalogueDeadline}{card.deadlineDate ? ` · by ${card.deadlineDate.slice(0, 10)}` : ''}</KV>
          <KV k="Customer contact" mono>{card.customer.contactEmail}</KV>
          <KV k="Terms">{card.agreement.terms.join(' ')}</KV>
          <KV k="Recorded agreement">
            <span className="block font-mono text-[12px]">“{card.agreement.text}”</span>
            <span className="mt-1 block text-[11px] text-muted-foreground">accepted {fmtDateTime(card.agreement.acceptedAt)} · {card.agreement.acceptanceMessageId}</span>
          </KV>
          <KV k="Payment status">
            <Badge tone="signal" dot>Awaiting Payment</Badge>
          </KV>
          <KV k="Engine 1 check">
            {card.engine1Validation.supported ? (
              <span className="text-ok">Supported — {card.engine1Validation.checkedFields.join(', ')}</span>
            ) : (
              <span className="text-destructive">FLAGGED — {card.engine1Validation.issues.join(' ')}</span>
            )}
          </KV>
        </dl>
      </Panel>

      <div className="space-y-5">
        <Panel
          eyebrow="Step 1 — human sends"
          title={<span className="flex items-center gap-2"><Mail className="h-4 w-4" /> Grey payment instructions draft</span>}
          action={
            <>
              <CopyBlock text={instructionsText} label="Copy draft" />
              {!greySent && (
                <Btn variant="outline" onClick={markGreySent} disabled={busy !== null}>
                  {busy === 'grey' ? 'Recording…' : 'Mark instructions sent'}
                </Btn>
              )}
            </>
          }
        >
          <p className="text-xs leading-relaxed text-muted-foreground">
            Prepared for you to send <span className="font-medium text-foreground">personally</span> from{' '}
            <span className="font-mono text-foreground">{greyFrom}</span>. The system never sends payment instructions.
            {greySent && <Badge tone="ok" className="ml-2">sent {fmtDateTime(grey.sentAt)}</Badge>}
          </p>
          {data?.plugs.find((p) => p.key === 'grey_account')?.status !== 'PRESENT' && (
            <p className="mt-2 rounded-md border border-signal/30 bg-signal-soft px-3 py-2 text-xs text-signal">
              Grey account details slot is MISSING — the draft shows a clear placeholder. Add GREY_ACCOUNT_DETAILS in your environment before sending.
            </p>
          )}
          <Pre className="mt-3">{instructionsText}</Pre>
        </Panel>

        <Panel eyebrow="Step 2 — human verifies" title={<span className="flex items-center gap-2"><Landmark className="h-4 w-4" /> Mark Paid Verified</span>}>
          <form onSubmit={markPaid} className="space-y-3">
            <p className="text-xs leading-relaxed text-muted-foreground">
              Check the Grey account directly. Enter what you actually see there. A wrong amount is rejected; screenshots or customer claims are not accepted.
            </p>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Verified amount (USD)" hint={expected === 0 ? 'Free sample — expected $0.' : `Must equal the locked price ${money(expected)}.`}>
                <input
                  className={`${inputCls} font-mono`}
                  type="number"
                  step="0.01"
                  min="0"
                  value={expected === 0 ? '0' : amount}
                  onChange={(e) => setAmount(e.target.value)}
                  disabled={expected === 0}
                  required
                />
              </Field>
              <Field label="Paid date" hint="Date shown in the Grey account.">
                <input className={inputCls} type="date" value={paidDate} max={today} onChange={(e) => setPaidDate(e.target.value)} disabled={expected === 0} required={expected > 0} />
              </Field>
              <Field label="Payment reference" hint={expected === 0 ? 'Optional for the free sample.' : 'Reference from the Grey account (use the Deal ID).'}>
                <input className={inputCls} value={reference} onChange={(e) => setReference(e.target.value)} placeholder={expected === 0 ? `FREE-SAMPLE-${card.dealId}` : card.dealId} required={expected > 0} />
              </Field>
              <Field label="Note (optional)">
                <input className={inputCls} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Who checked, anything notable…" />
              </Field>
            </div>
            <label className="flex items-start gap-2.5 rounded-md border border-border bg-background/60 px-3 py-2.5 text-xs leading-relaxed text-foreground">
              <input type="checkbox" className="mt-0.5 h-4 w-4 accent-[#1e45c7]" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} />
              <span>
                {expected === 0
                  ? 'I confirm this is the $0 Free Sample — no payment is due — and I am unlocking research as the human Payment Coordinator.'
                  : `I verified ${money(expected)} for ${card.dealId} directly in the Grey account (reference and date above are accurate).`}
              </span>
            </label>
            {error && <p role="alert" className="rounded-md border border-destructive/30 bg-danger-soft px-3 py-2 text-xs text-destructive">{error}</p>}
            <Btn type="submit" variant="primary" size="md" disabled={busy !== null || !confirmed}>
              <BadgeCheck className="h-4 w-4" />
              {busy === 'paid' ? 'Verifying…' : expected === 0 ? 'Confirm free sample — unlock research' : `Mark Paid Verified — ${money(expected)}`}
            </Btn>
          </form>
        </Panel>
      </div>
    </div>
  )
}
