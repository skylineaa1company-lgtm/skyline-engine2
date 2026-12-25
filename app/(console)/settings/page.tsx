'use client'

import * as React from 'react'
import { Lock, Power, RotateCcw } from 'lucide-react'
import { useConsole } from '@/components/console/provider'
import { Badge, Btn, Field, KV, PageHeader, Panel, Toggle, inputCls, monoLabel } from '@/components/console/ui'
import { fmtDateTime, money } from '@/components/console/format'
import type { Snapshot } from '@/lib/engine/snapshot'
import type { AgentKey } from '@/lib/engine/types'

const AGENTS: AgentKey[] = ['prospecting', 'conversation', 'sales', 'order_prep']
const GROUP_LABELS: Record<string, string> = {
  core: 'Access',
  brain: 'Brain adapter (OpenAI-compatible)',
  email: 'Email & domains',
  engine: 'Engine 1 & storage',
  phase2: 'Phase 2 slots — blank & disabled',
}

export default function SettingsPage() {
  const { data } = useConsole()
  if (!data) return null
  return <SettingsView data={data} />
}

function SettingsView({ data }: { data: Snapshot }) {
  const { act } = useConsole()
  const s = data.settings
  const [threshold, setThreshold] = React.useState(s.modeB.reviewedThreshold !== null ? String(s.modeB.reviewedThreshold) : '')
  const [quoteThreshold, setQuoteThreshold] = React.useState(String(s.modeB.quoteHumanThresholdUsd ?? 0))
  const [caps, setCaps] = React.useState({
    paid: String(s.caps.paidDailyUsd),
    free: String(s.caps.freeDailyRequests),
    sends: String(s.caps.perInboxDailySends),
    bouncePct: String(Number((s.caps.bounceRateAutoPause * 100).toFixed(2))),
  })
  const [busy, setBusy] = React.useState<string | null>(null)

  async function call(action: string, payload: Record<string, unknown> = {}, key = action) {
    setBusy(key)
    try {
      await act(action, payload)
    } catch {
      // toast already shown
    } finally {
      setBusy(null)
    }
  }

  const groups = Array.from(new Set(data.plugs.map((p) => p.group)))

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="System"
        title="Settings"
        sub="Automation controls, plug slot status (PRESENT / MISSING only — never values), and the locked pricing catalogue. Every change is written to the audit log."
        actions={<Badge tone={data.mode === 'live' ? 'danger' : 'signal'}>{data.modeLabel} mode</Badge>}
      />

      <div className="grid gap-5 xl:grid-cols-[1.1fr_1fr]">
        <div className="space-y-5">
          <Panel eyebrow="Automation" title="Emergency stop & switches">
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-4 rounded-md border border-destructive/25 bg-danger-soft/40 px-3 py-3">
                <div>
                  <p className="text-sm font-medium text-foreground">Pause All</p>
                  <p className="text-xs text-muted-foreground">Instant whole-team stop: no drafts, no sends, no replies, no releases. Honoured by every guard at send time.</p>
                </div>
                <Toggle checked={s.pausedAll} label="Pause All" danger onChange={(v) => call('control.pauseAll', { value: v }, 'pauseAll')} disabled={busy !== null} />
              </div>

              <div className="grid gap-2 sm:grid-cols-2">
                <SwitchRow
                  title="Auto-send (Mode B only)"
                  desc="First cold outreach may auto-send — only in Mode B, above your threshold, inside caps."
                  checked={s.autoSendEnabled}
                  onChange={(v) => call('control.setAutomation', { autoSendEnabled: v }, 'autoSend')}
                  disabled={busy !== null}
                />
                <SwitchRow
                  title="Auto-reply (Mode B only)"
                  desc="Simple FAQ and AI-identity replies may auto-send — only in Mode B, above threshold, inside caps."
                  checked={s.autoReplyEnabled}
                  onChange={(v) => call('control.setAutomation', { autoReplyEnabled: v }, 'autoReply')}
                  disabled={busy !== null}
                />
              </div>

              <div>
                <p className={`${monoLabel} mb-2`}>Per-agent pause</p>
                <div className="grid gap-2 sm:grid-cols-2">
                  {AGENTS.map((agent) => (
                    <div key={agent} className="flex items-center justify-between gap-3 rounded-md border border-border bg-background/50 px-3 py-2">
                      <span className="text-sm font-medium capitalize">{data.agentLabels[agent]} agent</span>
                      <Toggle
                        checked={s.agents[agent].paused}
                        label={`Pause ${agent} agent`}
                        danger
                        onChange={(v) => call('control.pauseAgent', { agent, paused: v }, `agent-${agent}`)}
                        disabled={busy !== null}
                      />
                    </div>
                  ))}
                </div>
              </div>

              <div>
                <p className={`${monoLabel} mb-2`}>Approval mode</p>
                <div className="grid gap-2 sm:grid-cols-3">
                  {(
                    [
                      { m: 'A', title: 'Mode A — supervised', desc: 'Team prepares everything; you approve every message before it sends. Start live here.' },
                      { m: 'B', title: 'Mode B — low-risk auto', desc: 'After your reviewed-count threshold: low-risk outreach + simple FAQ inside caps. Quotes, escalations, hostile/opt-out stay human.' },
                      { m: 'C', title: 'Mode C — paused', desc: 'Nothing sends and agents do not run.' },
                    ] as const
                  ).map(({ m, title, desc }) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => call('control.setApprovalMode', { mode: m }, `mode-${m}`)}
                      disabled={busy !== null}
                      aria-pressed={s.approvalMode === m}
                      className={`rounded-md border p-3 text-left transition-colors disabled:opacity-60 ${
                        s.approvalMode === m ? 'border-ink bg-ink text-ink-foreground' : 'border-border bg-background/50 hover:bg-muted'
                      }`}
                    >
                      <p className="text-xs font-semibold">{title}</p>
                      <p className={`mt-1 text-[11px] leading-snug ${s.approvalMode === m ? 'text-white/65' : 'text-muted-foreground'}`}>{desc}</p>
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </Panel>

          <Panel eyebrow="Mode B gate" title="Reviewed-count threshold">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <Badge tone={data.counters.modeBReady ? 'ok' : 'signal'} dot>
                {data.counters.reviewedApprovedCount} human-reviewed sends
              </Badge>
              <span className="text-muted-foreground">
                {s.modeB.reviewedThreshold ? `threshold ${s.modeB.reviewedThreshold}` : 'no threshold set'} · Mode B {data.counters.modeBReady ? 'eligible' : 'not eligible'}
              </span>
            </div>
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              <Field label="Reviewed-count threshold" hint="Minimum human-approved sends before Mode B auto-send is allowed.">
                <input className={`${inputCls} font-mono`} type="number" min="1" step="1" value={threshold} onChange={(e) => setThreshold(e.target.value)} placeholder="e.g. 25" />
              </Field>
              <Field label="Quote threshold (USD)" hint="Quotes at or above this always stay human. Default 0 = every quote human.">
                <input className={`${inputCls} font-mono`} type="number" min="0" step="1" value={quoteThreshold} onChange={(e) => setQuoteThreshold(e.target.value)} />
              </Field>
            </div>
            <Btn
              variant="ink"
              className="mt-3"
              disabled={busy !== null}
              onClick={() =>
                call(
                  'control.setModeB',
                  {
                    reviewedThreshold: threshold.trim() === '' ? null : Number(threshold),
                    quoteHumanThresholdUsd: Number(quoteThreshold),
                  },
                  'modeb',
                )
              }
            >
              {busy === 'modeb' ? 'Saving…' : 'Save Mode B gate'}
            </Btn>
            <p className="mt-2 text-[11px] leading-relaxed text-muted-foreground">
              Mode B cannot be selected until a threshold of at least 1 is saved. Even then, auto-send also needs its toggle ON, Pause All OFF and daily caps unbreached.
            </p>
          </Panel>

          <Panel eyebrow="Guards" title="Daily caps & auto-pause">
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Paid LLM cap (USD / day)">
                <input className={`${inputCls} font-mono`} type="number" min="0.01" max="100" step="0.01" value={caps.paid} onChange={(e) => setCaps((c) => ({ ...c, paid: e.target.value }))} />
              </Field>
              <Field label="Free-provider requests / day">
                <input className={`${inputCls} font-mono`} type="number" min="1" step="1" value={caps.free} onChange={(e) => setCaps((c) => ({ ...c, free: e.target.value }))} />
              </Field>
              <Field label="Per-inbox sends / day" hint="Starts at 5/day for warmup.">
                <input className={`${inputCls} font-mono`} type="number" min="1" max="200" step="1" value={caps.sends} onChange={(e) => setCaps((c) => ({ ...c, sends: e.target.value }))} />
              </Field>
              <Field label="Bounce-rate auto-pause (%)">
                <input className={`${inputCls} font-mono`} type="number" min="0.5" max="100" step="0.5" value={caps.bouncePct} onChange={(e) => setCaps((c) => ({ ...c, bouncePct: e.target.value }))} />
              </Field>
            </div>
            <Btn
              variant="ink"
              className="mt-3"
              disabled={busy !== null}
              onClick={() =>
                call(
                  'control.setCaps',
                  {
                    paidDailyUsd: Number(caps.paid),
                    freeDailyRequests: Number(caps.free),
                    perInboxDailySends: Number(caps.sends),
                    bounceRateAutoPause: Number(caps.bouncePct) / 100,
                  },
                  'caps',
                )
              }
            >
              {busy === 'caps' ? 'Saving…' : 'Save caps'}
            </Btn>

            <div className="mt-4 space-y-2 border-t border-border pt-4">
              <p className={monoLabel}>Auto-pause status</p>
              {!s.autoPause.sends && !s.autoPause.llm && <p className="text-xs text-muted-foreground">Nothing auto-paused.</p>}
              {s.autoPause.sends && (
                <div className="flex flex-wrap items-center gap-2 rounded-md border border-signal/30 bg-signal-soft px-3 py-2 text-xs">
                  <span className="flex-1 text-signal">Sending: {s.autoPause.sends.reason} ({fmtDateTime(s.autoPause.sends.at)})</span>
                  <Btn variant="outline" size="xs" onClick={() => call('control.resetAutoPause', { target: 'sends' }, 'reset-sends')} disabled={busy !== null}>
                    <RotateCcw className="h-3 w-3" /> Clear
                  </Btn>
                </div>
              )}
              {s.autoPause.llm && (
                <div className="flex flex-wrap items-center gap-2 rounded-md border border-signal/30 bg-signal-soft px-3 py-2 text-xs">
                  <span className="flex-1 text-signal">LLM calls: {s.autoPause.llm.reason} ({fmtDateTime(s.autoPause.llm.at)})</span>
                  <Btn variant="outline" size="xs" onClick={() => call('control.resetAutoPause', { target: 'llm' }, 'reset-llm')} disabled={busy !== null}>
                    <RotateCcw className="h-3 w-3" /> Clear
                  </Btn>
                </div>
              )}
              <p className="text-[11px] text-muted-foreground">Auto-pauses from a previous UTC day clear automatically; today's cap still blocks at the limit.</p>
            </div>
          </Panel>
        </div>

        <div className="space-y-5">
          <Panel eyebrow="Plug slots" title="PRESENT / MISSING — values are never shown">
            <div className="space-y-4">
              {groups.map((group) => (
                <div key={group}>
                  <p className={`${monoLabel} mb-1.5`}>{GROUP_LABELS[group] ?? group}</p>
                  <ul className="divide-y divide-border rounded-md border border-border">
                    {data.plugs
                      .filter((p) => p.group === group)
                      .map((p) => (
                        <li key={p.key} className="flex flex-wrap items-start gap-x-3 gap-y-1 px-3 py-2 text-xs">
                          <span className="min-w-0 flex-1">
                            <span className="block font-medium text-foreground">{p.label}</span>
                            <span className="block text-[11px] leading-snug text-muted-foreground">{p.detail}</span>
                          </span>
                          {p.phase2 && <Badge tone="neutral">PHASE 2</Badge>}
                          <Badge tone={p.status === 'PRESENT' ? 'ok' : 'signal'} dot>{p.status}</Badge>
                        </li>
                      ))}
                  </ul>
                </div>
              ))}
            </div>
            <p className="mt-3 text-[11px] leading-relaxed text-muted-foreground">
              Keys live in <code className="font-mono">.env</code> only and are never committed, logged or sent to the frontend. Mock and dry-run work with every slot blank.
            </p>
          </Panel>

          <Panel eyebrow="Read-only" title="Locked pricing catalogue" action={<Badge tone="ink"><Lock className="h-3 w-3" /> LOCKED</Badge>}>
            <div className="grid gap-2 sm:grid-cols-2">
              {data.pricing.packages.map((p) => (
                <div key={p.sku} className="rounded-md border border-border bg-background/40 p-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-[11px] font-semibold text-primary">{p.sku}</span>
                    <span className="font-mono text-lg font-semibold tabular-nums">{money(p.priceUsd)}</span>
                  </div>
                  <p className="mt-1 text-[13px] font-medium">{p.name}</p>
                  <p className="mt-0.5 text-[11px] text-muted-foreground">{p.profilesLabel} · {p.deadlineLabel}</p>
                  <p className="mt-1.5 text-[11px] leading-snug text-muted-foreground">{p.paymentTerms}</p>
                </div>
              ))}
            </div>
            <ul className="mt-3 space-y-1 text-[11px] leading-relaxed text-muted-foreground">
              <li>· {data.pricing.rules.discountPolicy}</li>
              <li>· {data.pricing.rules.customPolicy}</li>
              <li>· {data.pricing.rules.paymentRule}</li>
              <li>· {data.pricing.rules.priceChangePolicy}</li>
            </ul>
          </Panel>

          <Panel eyebrow="Runtime" title="System & engine bridge">
            <dl>
              <KV k="Mode" mono>{data.modeLabel} · {data.worker.inboxMode} inbox · {data.worker.transport} transport</KV>
              <KV k="Brain" mono>{data.llm.provider ? `${data.llm.provider}${data.llm.active ? ' · active' : ' · inactive'}` : 'mock'} — {data.llm.reason}</KV>
              <KV k="Models" mono>{data.llm.provider ? `${data.llm.modelFast || '—'} / ${data.llm.modelSales || '—'}` : 'deterministic (no model)'}</KV>
              <KV k="DB adapter" mono>{data.dbAdapter}{data.storeFallbackNote ? ` — ${data.storeFallbackNote}` : ''}</KV>
              <KV k="Engine 1 bridge" mono>{data.engine1OutputDirPresent ? 'ENGINE1_OUTPUT_DIR set (file bridge)' : 'blank → local mock bridge'}</KV>
              <KV k="Inbox" mono>{data.usage.inboxKey} · {data.usage.inboxSentToday}/{data.usage.inboxCap} sends today</KV>
              <KV k="Dashboard port" mono>{data.dashboardPort}</KV>
              <KV k="Heartbeat" mono>{data.mode === 'mock' ? 'mock mode — you drive steps from Mock Lab' : 'Control Center calls /api/tick every 9s while open; worker script available for 24/7'}</KV>
              <KV k="Audit chain" mono>{data.auditChainOk ? 'verified' : 'BROKEN'}</KV>
            </dl>
            <div className="mt-3 flex items-center gap-2 text-[11px] text-muted-foreground">
              <Power className="h-3.5 w-3.5" />
              Activation stages: mock → dry-run → supervised live (Mode A, 5/day) → low-risk auto (Mode B) → Phase 2.
            </div>
          </Panel>
        </div>
      </div>
    </div>
  )
}

function SwitchRow({
  title,
  desc,
  checked,
  onChange,
  disabled,
}: {
  title: string
  desc: string
  checked: boolean
  onChange: (v: boolean) => void
  disabled?: boolean
}) {
  return (
    <div className="flex items-start justify-between gap-3 rounded-md border border-border bg-background/50 px-3 py-2.5">
      <div>
        <p className="text-sm font-medium text-foreground">{title}</p>
        <p className="mt-0.5 text-[11px] leading-snug text-muted-foreground">{desc}</p>
      </div>
      <Toggle checked={checked} label={title} onChange={onChange} disabled={disabled} />
    </div>
  )
}
