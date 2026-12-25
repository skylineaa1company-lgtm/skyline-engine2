'use client'

import * as React from 'react'
import Link from 'next/link'
import { Beaker, FlaskConical, MessageSquareReply, Play, RotateCcw, Sparkles, TriangleAlert } from 'lucide-react'
import { useConsole } from '@/components/console/provider'
import { Badge, Btn, Empty, Field, PageHeader, Panel, StatusBadge, inputCls, monoLabel } from '@/components/console/ui'
import { STATUS_LABELS } from '@/components/console/format'
import type { InboundResult } from '@/lib/engine/agents/conversation'

const REPLIES: { key: string; label: string; text: string; hint: string }[] = [
  {
    key: 'qualified',
    label: 'Qualified interest',
    text: "We're interested. We need 50 profiles of UK fintech companies. Fields: company name, website, public business contact, source URLs and date verified.",
    hint: 'Sets Qualified, records the requirement and hands to Sales for a quote.',
  },
  { key: 'faq', label: 'FAQ question', text: 'How long does delivery take?', hint: 'KB-only draft; never invents facts.' },
  { key: 'identity', label: 'AI or human?', text: 'Are you a human or a bot?', hint: 'Honest answer — AI-operated, supervised by humans.' },
  { key: 'optout', label: 'Opt-out', text: 'No thanks — please stop emailing me.', hint: 'Permanent suppression, zero sends, drafts cancelled.' },
  {
    key: 'hostile',
    label: 'Hostile / legal',
    text: 'Stop emailing us. Our lawyer will contact you about GDPR compliance if this continues.',
    hint: 'Suppressed + escalated to you, nothing sent.',
  },
  { key: 'discount', label: 'Discount demand', text: 'Can you do a discount to $200 on the PILOT-50?', hint: 'Sales refuses, quotes $299, escalates to you.' },
  { key: 'unsure', label: 'Something unclear', text: 'Interesting. Let me think about it and maybe circle back next quarter with our board.', hint: 'Escalated to you — no draft.' },
]

export default function MockLabPage() {
  const { data, act } = useConsole()
  const [recordId, setRecordId] = React.useState('')
  const [text, setText] = React.useState(REPLIES[0].text)
  const [last, setLast] = React.useState<string | null>(null)
  const [busy, setBusy] = React.useState<string | null>(null)
  const [confirmReset, setConfirmReset] = React.useState(false)

  if (!data) return null
  if (!data.canUseMockLab) {
    return (
      <Panel>
        <Empty title="Mock Lab is available in mock mode only">
          This project is running in {data.modeLabel} mode. Mock Lab simulates the customer and human side on fake data; switch APP_MODE=mock to use it.
        </Empty>
      </Panel>
    )
  }

  const records = data.records
  const activeRecords = records.filter((r) => !['closed', 'opted_out', 'cancelled'].includes(r.status))
  const selected = records.find((r) => r.id === recordId)
  const quoted = records.filter((r) => r.quote && r.status === 'negotiating')
  const researchJobs = records.filter((r) => r.status === 'research_processing' && r.research?.bridge === 'mock')
  const contacted = records.filter((r) => ['contacted', 'responded', 'negotiating'].includes(r.status))

  async function run(action: string, payload: Record<string, unknown>, key: string, describe?: (res: unknown) => string) {
    setBusy(key)
    try {
      const res = await act(action, payload)
      setLast(describe ? describe(res) : 'Done.')
    } catch (e) {
      setLast(`Blocked: ${(e as Error).message}`)
    } finally {
      setBusy(null)
    }
  }

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="Mock mode · $0 · deterministic"
        title="Mock Lab"
        sub="Mock Lab plays the customer and the outside world on fake data. Every agent rule, guard, human gate and audit entry still runs exactly as in live mode. Nothing here touches the network."
        actions={<Badge tone="signal" dot>MOCK</Badge>}
      />

      <Panel eyebrow="Walk the whole lifecycle" title="Reviewer path — 7 steps on one record" bodyClassName="grid gap-2 text-xs sm:grid-cols-2 xl:grid-cols-4">
        {[
          ['1', 'Seed fictional agencies', 'Below — creates 8 records + 8 first-outreach drafts.'],
          ['2', 'Approve the first outreach', 'Approvals — nothing sends without it in Mode A.'],
          ['3', 'Simulate a reply', 'Below — qualified interest hands to Sales.'],
          ['4', 'Approve quote, accept it', 'Approvals → below (Customer accepts quote).'],
          ['5', 'Mark Paid Verified', 'Payments — human Payment Coordinator only.'],
          ['6', 'Complete Engine 1 + quality', 'Research Orders → Quality Review.'],
          ['7', 'Mark Delivered, follow-up, close', 'Deliveries — human Delivery Coordinator only.'],
        ].map(([n, title, desc]) => (
          <div key={n} className="rounded-md border border-border bg-background/50 p-3">
            <span className="font-mono text-[10px] font-semibold text-primary">{n.padStart(2, '0')}</span>
            <p className="mt-1 text-[13px] font-medium text-foreground">{title}</p>
            <p className="mt-0.5 text-[11px] leading-snug text-muted-foreground">{desc}</p>
          </div>
        ))}
      </Panel>

      {last && (
        <div className="flex items-start gap-2.5 rounded-lg border border-primary/25 bg-primary-soft/50 px-4 py-3 text-xs text-foreground">
          <Sparkles className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
          <span className="min-w-0 break-words">{last}</span>
        </div>
      )}

      <div className="grid gap-5 xl:grid-cols-2">
        <Panel eyebrow="Step 1" title="Seed the 8 fictional agencies">
          <p className="text-xs leading-relaxed text-muted-foreground">
            Runs the Prospecting agent over the built-in mock source list (US, UK, CA, AU) — suppression check before create, duplicates skipped, assumptions labelled, one first-outreach draft per record. It cannot contact anyone.
          </p>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <Btn
              variant="primary"
              disabled={busy !== null}
              onClick={() =>
                run('mock.seed', {}, 'seed', (res) => {
                  const r = res as { created: number; skippedDuplicate: number; skippedSuppressed: number; drafts: { autoSent: boolean }[]; skipped?: string }
                  return r.skipped
                    ? `Skipped: ${r.skipped}`
                    : `Created ${r.created} prospects · ${r.drafts.length} first-outreach drafts queued for approval · ${r.skippedDuplicate} duplicates skipped · ${r.skippedSuppressed} suppressed skipped.`
                })
              }
            >
              <Beaker className="h-4 w-4" /> {busy === 'seed' ? 'Seeding…' : 'Seed mock prospects'}
            </Btn>
            <Link href="/approvals" className="text-xs font-medium text-primary hover:underline">Go to Approvals →</Link>
          </div>
          {data.mock.seeded && <p className="mt-2 font-mono text-[10px] text-muted-foreground">Mock sources seeded: {data.records.length} records present.</p>}
        </Panel>

        <Panel eyebrow="Housekeeping" title="Orchestration pass & reset">
          <p className="text-xs leading-relaxed text-muted-foreground">
            A pass polls file/IMAP inboxes, polls Engine 1 outputs and completes mock research jobs, and simulates owner alert emails. Pause All stops agent work but never paid research polling.
          </p>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <Btn variant="ink" disabled={busy !== null} onClick={() => run('mock.tick', {}, 'tick', () => 'Orchestration pass complete.')}>
              <Play className="h-3.5 w-3.5" /> {busy === 'tick' ? 'Running…' : 'Run tick'}
            </Btn>
            <label className="ml-auto flex items-center gap-2 text-[11px] text-muted-foreground">
              <input type="checkbox" className="h-3.5 w-3.5 accent-[#b3261e]" checked={confirmReset} onChange={(e) => setConfirmReset(e.target.checked)} />
              I want to wipe mock data
            </label>
            <Btn
              variant="outline"
              className="text-destructive hover:bg-danger-soft"
              disabled={busy !== null || !confirmReset}
              onClick={() => run('mock.reset', {}, 'reset', () => 'Mock data reset. Settings and dashboard password kept.')}
            >
              <RotateCcw className="h-3.5 w-3.5" /> Reset mock data
            </Btn>
          </div>
        </Panel>

        <Panel eyebrow="Step 3" title="Simulate a customer reply" className="xl:col-span-2">
          <div className="grid gap-4 lg:grid-cols-[1fr_1.2fr]">
            <div className="space-y-3">
              <Field label="Record" hint={selected ? `Status: ${STATUS_LABELS[selected.status]} · ${selected.company.name}` : 'Pick the record whose contact is replying.'}>
                <select className={inputCls} value={recordId} onChange={(e) => setRecordId(e.target.value)}>
                  <option value="">Select a record…</option>
                  {activeRecords.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.id} · {r.company.name} · {STATUS_LABELS[r.status]}
                    </option>
                  ))}
                </select>
              </Field>
              <div>
                <p className={`${monoLabel} mb-1.5`}>Quick replies</p>
                <div className="flex flex-wrap gap-1.5">
                  {REPLIES.map((r) => (
                    <button
                      key={r.key}
                      type="button"
                      onClick={() => setText(r.text)}
                      className={`rounded-md border px-2.5 py-1.5 text-xs transition-colors ${
                        text === r.text ? 'border-ink bg-ink text-ink-foreground' : 'border-border bg-background/50 hover:bg-muted'
                      }`}
                    >
                      {r.label}
                    </button>
                  ))}
                </div>
                <p className="mt-2 text-[11px] leading-snug text-muted-foreground">
                  {REPLIES.find((r) => r.text === text)?.hint ?? 'Custom reply text.'}
                </p>
              </div>
            </div>
            <div className="space-y-3">
              <Field label="Inbound reply body">
                <textarea className={`${inputCls} min-h-[132px] text-[13px]`} value={text} onChange={(e) => setText(e.target.value)} />
              </Field>
              <Btn
                variant="primary"
                disabled={busy !== null || !recordId || !text.trim()}
                onClick={() =>
                  run(
                    'mock.simulateReply',
                    { recordId, text },
                    'reply',
                    (res) => {
                      const r = res as InboundResult
                      const extra = r.approvalId ? ` · draft ${r.approvalId} queued for your approval` : r.escalationId ? ` · escalation ${r.escalationId} opened for you` : ''
                      return `Classified as “${r.classification ?? 'unknown'}” → ${r.action}${extra}. ${r.suppressed ? 'Contact suppressed — zero sends.' : ''}`
                    },
                  )
                }
              >
                <MessageSquareReply className="h-4 w-4" /> {busy === 'reply' ? 'Classifying…' : 'Deliver reply to Conversation agent'}
              </Btn>
              <p className="text-[11px] leading-relaxed text-muted-foreground">
                The reply enters the same pipeline as an IMAP/file reply: hostile/legal → opt-out → AI identity → qualified → FAQ → unsure. Opt-outs and hostile replies never produce a send.
              </p>
            </div>
          </div>
        </Panel>

        <Panel eyebrow="Step 4" title="Customer accepts the presented quote">
          {quoted.length === 0 ? (
            <p className="text-xs leading-relaxed text-muted-foreground">
              No quote is awaiting acceptance. After a qualified reply, approve the Sales quote in <Link href="/approvals" className="font-medium text-primary hover:underline">Approvals</Link>, then the record appears here.
            </p>
          ) : (
            <div className="space-y-2">
              {quoted.map((r) => (
                <div key={r.id} className="flex flex-wrap items-center gap-2 rounded-md border border-border bg-background/50 px-3 py-2 text-xs">
                  <span className="font-medium">{r.company.name}</span>
                  <Badge tone="signal">{r.quote!.sku} · ${r.quote!.priceUsd}</Badge>
                  <StatusBadge status={r.status} label={STATUS_LABELS[r.status]} />
                  <Btn
                    variant="primary"
                    size="xs"
                    className="ml-auto"
                    disabled={busy !== null}
                    onClick={() =>
                      run('mock.acceptQuote', { recordId: r.id }, `accept-${r.id}`, (res) => {
                        const out = res as InboundResult
                        return out.action === 'sales:deal_agreed'
                          ? `Customer explicitly accepted scope + quantity + price + timeframe + terms → ${out.dealId} agreed → order card ${out.orderCardId} built → Awaiting Payment. AI has stopped.`
                          : `Sales action: ${out.action}`
                      })
                    }
                  >
                    {busy === `accept-${r.id}` ? 'Accepting…' : 'Customer accepts quote'}
                  </Btn>
                </div>
              ))}
            </div>
          )}
          <p className="mt-2 text-[11px] text-muted-foreground">
            Acceptance message: “We accept the {`{SKU}`} quote: {`{qty}`} profiles, ${`{price}`}, {`{deadline}`}, 100% upfront payment verified before research begins. Please proceed.”
          </p>
        </Panel>

        <Panel eyebrow="Step 6" title="Complete the mock Engine 1 job">
          {researchJobs.length === 0 ? (
            <p className="text-xs leading-relaxed text-muted-foreground">
              No mock research job is processing. Verify a payment on <Link href="/payments" className="font-medium text-primary hover:underline">Payments</Link> — that unlocks Engine 1 and starts the mock bridge job.
            </p>
          ) : (
            <div className="space-y-2">
              {researchJobs.map((r) => (
                <div key={r.id} className="flex flex-wrap items-center gap-2 rounded-md border border-border bg-background/50 px-3 py-2 text-xs">
                  <span className="font-medium">{r.company.name}</span>
                  <span className="font-mono text-[11px] text-muted-foreground">{r.research?.jobId} · {r.orderCard?.sku} × {r.orderCard?.quantity}</span>
                  <Btn
                    variant="primary"
                    size="xs"
                    className="ml-auto"
                    disabled={busy !== null}
                    onClick={() =>
                      run(
                        'mock.completeResearch',
                        { recordId: r.id },
                        `research-${r.id}`,
                        () => `Mock deliverables generated (report.pdf, research.csv, rejections.csv) → Quality Review.`,
                      )
                    }
                  >
                    <FlaskConical className="h-3.5 w-3.5" /> {busy === `research-${r.id}` ? 'Generating…' : 'Complete mock Engine 1 job'}
                  </Btn>
                </div>
              ))}
            </div>
          )}
          <p className="mt-2 text-[11px] leading-relaxed text-muted-foreground">
            Generates clearly-marked MOCK deliveries (PDF, CSV, rejection ledger) so quality review and delivery can be exercised. With ENGINE1_OUTPUT_DIR set, the real bridge writes jobs to that folder instead.
          </p>
        </Panel>

        <Panel eyebrow="Safety signals" title="Simulate bounce or complaint">
          <div className="space-y-3">
            <Field label="Contacted record">
              <select className={inputCls} value={recordId} onChange={(e) => setRecordId(e.target.value)}>
                <option value="">Select a record…</option>
                {contacted.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.id} · {r.company.name} · {STATUS_LABELS[r.status]}
                  </option>
                ))}
              </select>
            </Field>
            <div className="flex flex-wrap gap-2">
              <Btn
                variant="outline"
                disabled={busy !== null || !contacted.some((r) => r.id === recordId)}
                onClick={() => run('mock.bounce', { recordId }, 'bounce', () => 'Hard bounce recorded → contact suppressed. Auto-pause sending only if the bounce-rate threshold is breached.')}
              >
                <TriangleAlert className="h-3.5 w-3.5" /> {busy === 'bounce' ? 'Recording…' : 'Simulate bounce'}
              </Btn>
              <Btn
                variant="outline"
                className="text-destructive hover:bg-danger-soft"
                disabled={busy !== null || !contacted.some((r) => r.id === recordId)}
                onClick={() => run('mock.complaint', { recordId }, 'complaint', () => 'Complaint recorded → contact suppressed, drafts cancelled, sending auto-paused for your review.')}
              >
                <TriangleAlert className="h-3.5 w-3.5" /> {busy === 'complaint' ? 'Recording…' : 'Simulate complaint'}
              </Btn>
            </div>
            <p className="text-[11px] leading-relaxed text-muted-foreground">
              Bounce-rate breach, complaint, daily send cap and spend/request cap each auto-pause the right layer and raise an owner alert. Clear auto-pauses in Settings.
            </p>
          </div>
        </Panel>
      </div>
    </div>
  )
}
