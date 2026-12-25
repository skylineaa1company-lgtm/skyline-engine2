'use client'

import * as React from 'react'
import { CheckCircle2, PackageCheck, Send } from 'lucide-react'
import { useConsole } from '@/components/console/provider'
import { RecordLink } from '@/components/console/pieces'
import { Badge, Btn, Empty, Field, PageHeader, Panel, Pre, inputCls, monoLabel , CopyBlock } from '@/components/console/ui'
import { fmtDateTime } from '@/components/console/format'
import type { ProspectRecord } from '@/lib/engine/types'

export default function DeliveriesPage() {
  const { data } = useConsole()
  if (!data) return null
  const ready = data.records.filter((r) => r.status === 'quality_review' && r.quality?.approvedAt && r.delivery?.status !== 'delivered')
  const delivered = data.records.filter((r) => r.delivery?.deliveredAt)

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="Human gate · Delivery Coordinator"
        title="Deliveries"
        sub="Send the correct files securely to the correct customer with the delivery notice and a clear problem-reporting path, then press Mark Delivered. Only then may an approved thank-you follow-up go out."
        actions={<Badge tone="signal" dot>{ready.length} ready to deliver</Badge>}
      />

      {ready.length === 0 && (
        <Panel>
          <Empty title="No deliveries waiting">
            A delivery becomes available after human quality approval. Approve a review on <a href="/quality" className="font-medium text-primary hover:underline">Quality Review</a> first.
          </Empty>
        </Panel>
      )}

      {ready.map((r) => (
        <ReadyDelivery key={r.id} record={r} />
      ))}

      <Panel eyebrow="Ledger" title={`Delivered (${delivered.length})`} bodyClassName="p-0">
        {delivered.length === 0 ? (
          <div className="p-4"><p className="text-xs text-muted-foreground">No deliveries yet.</p></div>
        ) : (
          <ul className="divide-y divide-border">
            {delivered.map((r) => (
              <DeliveredRow key={r.id} record={r} />
            ))}
          </ul>
        )}
      </Panel>
    </div>
  )
}

function ReadyDelivery({ record }: { record: ProspectRecord }) {
  const { data, act } = useConsole()
  const res = record.research!
  const draft = record.delivery?.notificationDraft
  const [files, setFiles] = React.useState<string[]>(res.files.map((f) => f.name))
  const [recipient, setRecipient] = React.useState(record.company.contactEmail)
  const [method, setMethod] = React.useState('Secure transfer link sent by email')
  const [note, setNote] = React.useState('')
  const [busy, setBusy] = React.useState(false)
  const [error, setError] = React.useState<string | null>(null)

  function toggle(name: string) {
    setFiles((prev) => (prev.includes(name) ? prev.filter((f) => f !== name) : [...prev, name]))
  }

  async function markDelivered() {
    setBusy(true)
    setError(null)
    try {
      await act('delivery.markDelivered', {
        recordId: record.id,
        method,
        recipientEmail: recipient,
        files,
        note,
      })
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Panel
      eyebrow={`Delivery · ${record.orderCard?.id} · ${record.deal?.id}`}
      title={<span className="flex items-center gap-2"><PackageCheck className="h-4 w-4 text-muted-foreground" />{record.company.name}</span>}
      action={<RecordLink id={record.id}>Deal Card</RecordLink>}
    >
      <div className="grid gap-5 xl:grid-cols-[1fr_1fr]">
        <div className="space-y-4">
          {res.summary?.mock && (
            <p className="rounded-md border border-signal/30 bg-signal-soft px-3 py-2 text-xs text-signal">
              MOCK deliverables — for testing the delivery gate only. Do not send these files to a real customer.
            </p>
          )}
          <div>
            <p className={`${monoLabel} mb-2`}>1 · Select the files you are sending</p>
            <ul className="space-y-1.5">
              {res.files.map((f) => (
                <li key={f.name}>
                  <label className="flex items-center gap-2.5 rounded-md border border-border bg-background/50 px-3 py-2 text-xs">
                    <input type="checkbox" className="h-4 w-4 accent-[#1e45c7]" checked={files.includes(f.name)} onChange={() => toggle(f.name)} />
                    <span className="font-mono font-medium">{f.name}</span>
                    <Badge tone="neutral">{f.kind}</Badge>
                    <a href={`/api/files/${record.id}/${encodeURIComponent(f.name)}`} className="ml-auto text-primary hover:underline">Download to inspect</a>
                  </label>
                </li>
              ))}
            </ul>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Recipient email" hint="Must match the customer contact on record.">
              <input className={inputCls} value={recipient} onChange={(e) => setRecipient(e.target.value)} />
            </Field>
            <Field label="Delivery method" hint="How you sent the files securely.">
              <input className={inputCls} value={method} onChange={(e) => setMethod(e.target.value)} />
            </Field>
          </div>
          <Field label="Note (optional)">
            <input className={inputCls} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Anything to record about the hand-off…" />
          </Field>
          {error && <p role="alert" className="rounded-md border border-destructive/30 bg-danger-soft px-3 py-2 text-xs text-destructive">{error}</p>}
          <Btn variant="primary" size="md" onClick={markDelivered} disabled={busy || !files.length || !recipient.trim() || !method.trim()}>
            <CheckCircle2 className="h-4 w-4" />
            {busy ? 'Recording delivery…' : 'Mark Delivered (Delivery Coordinator)'}
          </Btn>
          <p className="text-[11px] leading-relaxed text-muted-foreground">
            This button runs as the human Delivery Coordinator. It is blocked until quality is approved, the recipient matches the record, and the selected files were actually produced by Engine 1.
          </p>
        </div>

        <div>
          <div className="mb-2 flex items-center justify-between gap-2">
            <p className={monoLabel}>Delivery notification (include with the files)</p>
            {draft && <CopyBlock text={`Subject: ${draft.subject}\n\n${draft.body}`} />}
          </div>
          {draft ? <Pre>{`Subject: ${draft.subject}\n\n${draft.body}`}</Pre> : <p className="text-xs text-muted-foreground">No notification draft.</p>}
          <p className="mt-2 text-[11px] leading-relaxed text-muted-foreground">
            Quality approved {fmtDateTime(record.quality?.approvedAt)}. The notice includes the problem-reporting path (reply to the email or contact support@skylinehq.app).
          </p>
        </div>
      </div>
    </Panel>
  )
}

function DeliveredRow({ record }: { record: ProspectRecord }) {
  const { data, act } = useConsole()
  const [busy, setBusy] = React.useState<string | null>(null)
  const approval = data?.approvals.find((a) => a.id === record.delivery?.followUpApprovalId)

  async function approveFollowUp() {
    if (!approval) return
    setBusy('followup')
    try {
      await act('approval.approve', { id: approval.id })
    } catch {
      // shown
    } finally {
      setBusy(null)
    }
  }

  async function close() {
    setBusy('close')
    try {
      await act('record.close', { recordId: record.id })
    } catch {
      // shown
    } finally {
      setBusy(null)
    }
  }

  return (
    <li className="space-y-2 px-4 py-3 text-xs">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <CheckCircle2 className="h-4 w-4 text-ok" />
        <span className="text-sm font-medium text-foreground">{record.company.name}</span>
        <span className="font-mono text-[11px] text-muted-foreground">{record.deal?.id} · {record.deal?.sku}</span>
        <Badge tone={record.status === 'closed' ? 'ink' : 'ok'}>{record.status}</Badge>
        <span className="font-mono text-[10px] text-muted-foreground">
          delivered {fmtDateTime(record.delivery?.deliveredAt)} · {(record.delivery?.files ?? []).join(', ')} → {record.delivery?.recipientEmail}
        </span>
        <RecordLink id={record.id} className="ml-auto" />
      </div>
      {record.status === 'delivered' && (
        <div className="flex flex-wrap items-center gap-2 pl-7">
          {approval && approval.status === 'pending' && (
            <>
              <span className="text-muted-foreground">Thank-you follow-up is waiting for approval:</span>
              <Btn variant="primary" size="xs" onClick={approveFollowUp} disabled={busy !== null}>
                <Send className="h-3 w-3" /> {busy === 'followup' ? 'Sending…' : 'Approve & send follow-up'}
              </Btn>
              <a href="/approvals" className="text-primary hover:underline">Review text</a>
            </>
          )}
          {approval && approval.status === 'sent' && <Badge tone="ok">follow-up sent {fmtDateTime(approval.sentAt)}</Badge>}
          {approval && approval.status === 'rejected' && <Badge tone="danger">follow-up rejected</Badge>}
          <Btn variant="ink" size="xs" onClick={close} disabled={busy !== null}>
            {busy === 'close' ? 'Closing…' : 'Close record'}
          </Btn>
        </div>
      )}
      {record.status === 'closed' && <p className="pl-7 font-mono text-[10px] text-muted-foreground">closed {fmtDateTime(record.delivery?.closedAt)}</p>}
    </li>
  )
}
