'use client'

import * as React from 'react'
import Link from 'next/link'
import { CheckCircle2, ClipboardCheck, Undo2 } from 'lucide-react'
import { useConsole } from '@/components/console/provider'
import { DeliverableLinks, RecordLink } from '@/components/console/pieces'
import { Badge, Btn, CopyBlock, Empty, KV, PageHeader, Panel, Pre, inputCls, monoLabel } from '@/components/console/ui'
import { fmtDateTime, money } from '@/components/console/format'
import type { ProspectRecord, QualityItemId } from '@/lib/engine/types'

type ItemState = { checked: boolean; verdict: 'pass' | 'flag'; note: string }

export default function QualityPage() {
  const { data } = useConsole()
  if (!data) return null
  const queue = data.records.filter((r) => r.status === 'quality_review')
  const pending = queue.filter((r) => !r.quality?.approvedAt)
  const approved = queue.filter((r) => r.quality?.approvedAt)

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="Human gate · Quality control"
        title="Quality review"
        sub="Check every deliverable against the agreement before anything reaches the customer. Unavailable fields must be marked unavailable — never fabricated. Approval prepares the delivery notice; delivery itself is a separate human step."
        actions={<Badge tone="signal" dot>{pending.length} waiting review</Badge>}
      />

      {pending.length === 0 && (
        <Panel>
          <Empty title="Nothing waiting for quality review">
            Completed Engine 1 jobs land here. In mock mode, complete a research job from <Link href="/research" className="font-medium text-primary hover:underline">Research Orders</Link>.
          </Empty>
        </Panel>
      )}

      {pending.map((r) => (
        <QualityCard key={r.id} record={r} />
      ))}

      {approved.length > 0 && (
        <Panel eyebrow="Approved" title="Quality approved — waiting for human delivery" bodyClassName="p-0">
          <ul className="divide-y divide-border">
            {approved.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-3 text-xs">
                <CheckCircle2 className="h-4 w-4 text-ok" />
                <span className="font-medium text-foreground">{r.company.name}</span>
                <span className="font-mono text-[11px] text-muted-foreground">{r.orderCard?.id} · {r.deal?.sku}</span>
                <span className="font-mono text-[10px] text-muted-foreground">approved {fmtDateTime(r.quality?.approvedAt)}</span>
                <RecordLink id={r.id} className="ml-auto" />
                <Link href="/deliveries" className="text-xs font-medium text-primary hover:underline">Go to Deliveries →</Link>
              </li>
            ))}
          </ul>
        </Panel>
      )}
    </div>
  )
}

function QualityCard({ record }: { record: ProspectRecord }) {
  const { data, act } = useConsole()
  const items = data?.qualityItems ?? []
  const [states, setStates] = React.useState<Record<string, ItemState>>(() => {
    const init: Record<string, ItemState> = {}
    for (const item of items) {
      const saved = record.quality?.checklist[item.id as QualityItemId]
      init[item.id] = { checked: saved?.checked ?? false, verdict: saved?.verdict ?? 'pass', note: saved?.note ?? '' }
    }
    return init
  })
  const [notes, setNotes] = React.useState(record.quality?.notes ?? '')
  const [sendBackNote, setSendBackNote] = React.useState('')
  const [busy, setBusy] = React.useState<string | null>(null)
  const [error, setError] = React.useState<string | null>(null)

  if (!data) return null
  const card = record.orderCard!
  const res = record.research!
  const allChecked = items.every((i) => states[i.id]?.checked)
  const flagged = items.filter((i) => states[i.id]?.checked && states[i.id]?.verdict === 'flag')

  function checklistPayload() {
    const checklist: Record<string, { checked: boolean; verdict: 'pass' | 'flag'; note: string }> = {}
    for (const item of data!.qualityItems) {
      const s = states[item.id]
      checklist[item.id] = { checked: s.checked, verdict: s.verdict, note: s.note }
    }
    return checklist
  }

  async function save() {
    setBusy('save')
    setError(null)
    try {
      await act('quality.save', { recordId: record.id, checklist: checklistPayload(), notes })
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(null)
    }
  }

  async function approve() {
    setBusy('approve')
    setError(null)
    try {
      await act('quality.save', { recordId: record.id, checklist: checklistPayload(), notes })
      await act('quality.approve', { recordId: record.id, notes })
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(null)
    }
  }

  async function sendBack() {
    if (!sendBackNote.trim()) return
    setBusy('sendback')
    setError(null)
    try {
      await act('quality.sendBack', { recordId: record.id, note: sendBackNote })
      setSendBackNote('')
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(null)
    }
  }

  return (
    <Panel
      eyebrow={`Quality review · ${card.id} · ${record.deal?.id}`}
      title={
        <span className="flex flex-wrap items-center gap-2">
          <ClipboardCheck className="h-4 w-4 text-muted-foreground" />
          {record.company.name}
        </span>
      }
      action={<RecordLink id={record.id}>Deal Card</RecordLink>}
    >
      <div className="grid gap-5 xl:grid-cols-[1fr_1.15fr]">
        <div className="space-y-4">
          <dl>
            <KV k="Agreement">{card.sku} · {card.quantity} profiles · {money(card.lockedPriceUsd)} · {card.industry} / {card.location}</KV>
            <KV k="Requested fields">{card.requiredFields.map((f) => data.fieldLabels[f] ?? f).join(', ')}</KV>
            <KV k="Delivered">{res.files.length} files · {res.summary?.companies ?? 0} rows · {res.summary?.rejectedCompanies ?? 0} rejected · {res.summary?.unavailableFields ?? 0} unavailable field value(s)</KV>
            <KV k="Research job" mono>{res.jobId} · {res.bridge === 'mock' ? 'MOCK DATA' : 'Engine 1'}</KV>
          </dl>
          <div>
            <p className={`${monoLabel} mb-2`}>Deliverables</p>
            <DeliverableLinks recordId={record.id} files={res.files} />
          </div>
          {res.summary?.mock && (
            <p className="rounded-md border border-signal/30 bg-signal-soft px-3 py-2 text-xs text-signal">
              These are MOCK deliverables generated locally by the mock bridge. They exist to exercise quality review and delivery — never send them to a customer.
            </p>
          )}
          <p className="text-xs leading-relaxed text-muted-foreground">
            Open each file and verify: identity, official website, industry, location, requested fields, evidence sources, missing/uncertain fields, and quantity vs agreement.
          </p>
        </div>

        <div className="space-y-3">
          <ul className="space-y-2">
            {items.map((item) => {
              const s = states[item.id]
              return (
                <li key={item.id} className={`rounded-md border p-3 ${s.verdict === 'flag' && s.checked ? 'border-signal/40 bg-signal-soft/40' : 'border-border bg-background/40'}`}>
                  <label className="flex items-start gap-2.5">
                    <input
                      type="checkbox"
                      className="mt-0.5 h-4 w-4 accent-[#1e45c7]"
                      checked={s.checked}
                      onChange={(e) => setStates((prev) => ({ ...prev, [item.id]: { ...prev[item.id], checked: e.target.checked } }))}
                    />
                    <span className="text-[13px] leading-snug font-medium text-foreground">{item.label}</span>
                  </label>
                  <div className="mt-2 flex flex-col gap-2 pl-6 sm:flex-row sm:items-center">
                    <div className="inline-flex shrink-0 overflow-hidden rounded-md border border-border" role="group" aria-label={`Verdict for ${item.label}`}>
                      {(['pass', 'flag'] as const).map((v) => (
                        <button
                          key={v}
                          type="button"
                          onClick={() => setStates((prev) => ({ ...prev, [item.id]: { ...prev[item.id], verdict: v } }))}
                          className={`px-2.5 py-1 font-mono text-[10px] tracking-wide uppercase transition-colors ${
                            s.verdict === v ? (v === 'flag' ? 'bg-signal text-white' : 'bg-ok text-white') : 'bg-card text-muted-foreground hover:bg-muted'
                          }`}
                          aria-pressed={s.verdict === v}
                        >
                          {v}
                        </button>
                      ))}
                    </div>
                    <input
                      className={`${inputCls} h-8 min-w-0 flex-1 py-1 text-xs`}
                      placeholder="Note (optional)"
                      value={s.note}
                      onChange={(e) => setStates((prev) => ({ ...prev, [item.id]: { ...prev[item.id], note: e.target.value } }))}
                      aria-label={`Note for ${item.label}`}
                    />
                  </div>
                </li>
              )
            })}
          </ul>

          <label className="block space-y-1.5">
            <span className="text-xs font-medium">Review notes</span>
            <textarea className={`${inputCls} min-h-[64px] text-xs`} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Anything the delivery coordinator should know…" />
          </label>

          {flagged.length > 0 && (
            <p className="rounded-md border border-signal/30 bg-signal-soft px-3 py-2 text-xs text-signal">
              {flagged.length} item(s) flagged. Flagged reviews can still be approved for delivery if the flag is documented, or sent back to Engine 1 for rework.
            </p>
          )}
          {error && <p role="alert" className="rounded-md border border-destructive/30 bg-danger-soft px-3 py-2 text-xs text-destructive">{error}</p>}

          <div className="flex flex-wrap items-center gap-2">
            <Btn variant="outline" onClick={save} disabled={busy !== null}>
              {busy === 'save' ? 'Saving…' : 'Save checklist'}
            </Btn>
            <Btn variant="primary" onClick={approve} disabled={busy !== null || !allChecked}>
              <CheckCircle2 className="h-4 w-4" />
              {busy === 'approve' ? 'Approving…' : 'Approve quality & prepare delivery notice'}
            </Btn>
            {!allChecked && <span className="text-xs text-muted-foreground">Check all {items.length} items to enable approval.</span>}
          </div>

          <div className="rounded-md border border-border bg-background/50 p-3">
            <p className={monoLabel}>Not right? Send back to Engine 1</p>
            <div className="mt-2 flex flex-col gap-2 sm:flex-row">
              <input className={inputCls} placeholder="Rework note for Engine 1…" value={sendBackNote} onChange={(e) => setSendBackNote(e.target.value)} />
              <Btn variant="outline" onClick={sendBack} disabled={busy !== null || !sendBackNote.trim()}>
                <Undo2 className="h-3.5 w-3.5" /> {busy === 'sendback' ? 'Sending…' : 'Send back'}
              </Btn>
            </div>
            {record.quality?.sentBackAt && (
              <p className="mt-2 text-[11px] text-muted-foreground">Last sent back {fmtDateTime(record.quality.sentBackAt)} — “{record.quality.sentBackNote}”</p>
            )}
          </div>
        </div>
      </div>

      {record.quality?.approvedAt && record.delivery?.notificationDraft && (
        <div className="mt-5 border-t border-border pt-4">
          <div className="mb-2 flex items-center justify-between gap-2">
            <p className={monoLabel}>Delivery notification draft (human sends files with this)</p>
            <CopyBlock text={`Subject: ${record.delivery.notificationDraft.subject}\n\n${record.delivery.notificationDraft.body}`} />
          </div>
          <Pre>{`Subject: ${record.delivery.notificationDraft.subject}\n\n${record.delivery.notificationDraft.body}`}</Pre>
        </div>
      )}
    </Panel>
  )
}
