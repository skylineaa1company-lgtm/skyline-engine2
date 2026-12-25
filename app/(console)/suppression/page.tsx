'use client'

import * as React from 'react'
import { Ban, Plus } from 'lucide-react'
import { useConsole } from '@/components/console/provider'
import { RecordLink } from '@/components/console/pieces'
import { Badge, Btn, Empty, Field, PageHeader, Panel, inputCls } from '@/components/console/ui'
import { fmtDateTime } from '@/components/console/format'

export default function SuppressionPage() {
  const { data, act } = useConsole()
  const [type, setType] = React.useState<'email' | 'domain'>('email')
  const [value, setValue] = React.useState('')
  const [note, setNote] = React.useState('')
  const [busy, setBusy] = React.useState<string | null>(null)
  if (!data) return null

  async function add(e: React.FormEvent) {
    e.preventDefault()
    if (!value.trim()) return
    setBusy('add')
    try {
      await act('suppression.add', { type, value, note })
      setValue('')
      setNote('')
    } catch {
      // shown
    } finally {
      setBusy(null)
    }
  }

  async function remove(id: string) {
    setBusy(id)
    try {
      await act('suppression.remove', { id })
    } catch {
      // shown
    } finally {
      setBusy(null)
    }
  }

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="Records"
        title="Suppression list"
        sub="Checked before a record is created AND again immediately before every send. Opt-outs, hostile/legal replies, complaints and bounces are permanent — even the owner cannot remove them."
        actions={<Badge tone="danger" dot>{data.suppression.length} suppressed</Badge>}
      />

      <div className="grid gap-5 xl:grid-cols-[340px_1fr]">
        <Panel eyebrow="Add manually" title="Suppress an email or domain">
          <form onSubmit={add} className="space-y-3">
            <Field label="Type">
              <select className={inputCls} value={type} onChange={(e) => setType(e.target.value as 'email' | 'domain')}>
                <option value="email">Email address</option>
                <option value="domain">Whole domain</option>
              </select>
            </Field>
            <Field label={type === 'email' ? 'Email address' : 'Domain'} hint="Manual suppressions are not permanent and can be removed by you.">
              <input className={inputCls} value={value} onChange={(e) => setValue(e.target.value)} placeholder={type === 'email' ? 'name@company.com' : 'company.com'} required />
            </Field>
            <Field label="Note (optional)">
              <input className={inputCls} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Why this was added…" />
            </Field>
            <Btn type="submit" variant="ink" disabled={busy === 'add' || !value.trim()}>
              <Plus className="h-3.5 w-3.5" /> {busy === 'add' ? 'Adding…' : 'Add suppression'}
            </Btn>
          </form>
        </Panel>

        <Panel eyebrow="List" title="All suppressions" bodyClassName="p-0">
          {data.suppression.length === 0 ? (
            <div className="p-4"><Empty title="Nothing suppressed yet">When a prospect replies “No thanks”, every pending draft is cancelled, the contact is suppressed permanently, and nothing is sent.</Empty></div>
          ) : (
            <div className="thin-scroll overflow-x-auto">
              <table className="w-full min-w-[760px] border-collapse text-left">
                <thead>
                  <tr className="border-b border-border bg-background/60">
                    {['Value', 'Type', 'Reason', 'Permanent', 'Added', 'Record', ''].map((h) => (
                      <th key={h} className="px-4 py-2.5 font-mono text-[10px] font-medium tracking-[0.12em] text-muted-foreground uppercase">{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {data.suppression.map((s) => (
                    <tr key={s.id} className="hover:bg-muted/30">
                      <td className="px-4 py-3 font-mono text-xs break-all">{s.normalized}</td>
                      <td className="px-4 py-3 text-xs">{s.type}</td>
                      <td className="px-4 py-3">
                        <Badge tone={s.reason === 'manual' ? 'neutral' : 'danger'}>{s.reason.replace('_', ' ')}</Badge>
                      </td>
                      <td className="px-4 py-3 text-xs">{s.permanent ? <Badge tone="danger">PERMANENT</Badge> : <span className="text-muted-foreground">no</span>}</td>
                      <td className="px-4 py-3 font-mono text-[11px] text-muted-foreground">{fmtDateTime(s.at)}</td>
                      <td className="px-4 py-3 text-xs">{s.recordId ? <RecordLink id={s.recordId} /> : '—'}</td>
                      <td className="px-4 py-3 text-right">
                        {s.permanent && s.reason !== 'manual' ? (
                          <span className="inline-flex items-center gap-1 text-[11px] text-muted-foreground"><Ban className="h-3 w-3" /> locked</span>
                        ) : (
                          <Btn variant="ghost" size="xs" onClick={() => remove(s.id)} disabled={busy === s.id}>
                            {busy === s.id ? 'Removing…' : 'Remove'}
                          </Btn>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Panel>
      </div>
    </div>
  )
}
