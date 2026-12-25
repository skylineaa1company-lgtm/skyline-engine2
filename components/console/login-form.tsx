'use client'

import * as React from 'react'
import { ArrowRight, KeyRound, ShieldAlert } from 'lucide-react'
import { Btn, Field, inputCls } from './ui'

export interface LoginInitial {
  needsSetup: boolean
  loginBlocked: boolean
  mode: string
}

const RULES = [
  'Agents prospect, talk, quote and prepare orders inside locked rules.',
  'Humans do two jobs only: payment verification, and quality control + delivery.',
  'No discounts. No private contacts. Opt-outs are permanent and silent.',
  'Every LLM call, send, approval, pause and override is written to a hash-chained audit log.',
]

const STAGES = ['New', 'Approved', 'Contacted', 'Responded', 'Qualified', 'Negotiating', 'Deal', 'Awaiting Payment', 'Paid', 'Research', 'Quality', 'Delivered', 'Closed']

export function LoginForm({ initial }: { initial: LoginInitial }) {
  const [password, setPassword] = React.useState('')
  const [confirm, setConfirm] = React.useState('')
  const [error, setError] = React.useState<string | null>(null)
  const [busy, setBusy] = React.useState(false)

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    setError(null)
    if (initial.needsSetup && password !== confirm) {
      setError('Passwords do not match.')
      return
    }
    setBusy(true)
    try {
      const endpoint = initial.needsSetup ? '/api/auth/setup' : '/api/auth/login'
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) {
        setError(json.error ?? 'Could not sign in.')
        return
      }
      window.location.href = '/overview'
    } catch {
      setError('Network error — could not reach the Control Center.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="grid min-h-svh lg:grid-cols-[1.05fr_0.95fr]">
      <section className="relative hidden flex-col justify-between overflow-hidden bg-ink p-10 text-ink-foreground lg:flex xl:p-14">
        <div className="paper-lines pointer-events-none absolute inset-0 opacity-[0.07]" aria-hidden />
        <div className="relative">
          <div className="flex items-center gap-3">
            <span className="flex h-10 w-10 items-center justify-center rounded-md border border-white/20 bg-white/5 font-mono text-xs font-bold">
              S2
            </span>
            <div className="leading-tight">
              <p className="text-sm font-semibold tracking-[0.2em]">SKYLINE</p>
              <p className="font-mono text-[10px] tracking-[0.16em] text-white/50 uppercase">Engine 2 · Control Center</p>
            </div>
          </div>

          <h1 className="mt-14 max-w-xl text-[40px] leading-[1.08] font-semibold tracking-tight text-balance xl:text-[48px]">
            One record from first contact to closed.
          </h1>
          <p className="mt-4 max-w-lg text-[15px] leading-relaxed text-white/65">
            A human-controlled, AI-operated acquisition and managed research system. The team finds prospects,
            talks to businesses and agrees standard deals — then stops at the human gates.
          </p>

          <ul className="mt-8 max-w-lg space-y-2.5">
            {RULES.map((rule) => (
              <li key={rule} className="flex gap-3 text-[13px] leading-relaxed text-white/75">
                <span className="mt-[7px] h-1.5 w-1.5 shrink-0 rounded-full bg-[#f1cb95]" aria-hidden />
                {rule}
              </li>
            ))}
          </ul>
        </div>

        <div className="relative">
          <p className="font-mono text-[10px] tracking-[0.16em] text-white/40 uppercase">Record lifecycle</p>
          <div className="mt-3 flex flex-wrap gap-x-1.5 gap-y-2">
            {STAGES.map((s, i) => (
              <React.Fragment key={s}>
                <span className="rounded border border-white/12 bg-white/[0.04] px-2 py-1 font-mono text-[10px] tracking-wide text-white/60 uppercase">
                  {s}
                </span>
                {i < STAGES.length - 1 && <span className="self-center font-mono text-[10px] text-white/25">→</span>}
              </React.Fragment>
            ))}
          </div>
        </div>
      </section>

      <section className="flex items-center justify-center px-5 py-12 sm:px-10">
        <div className="w-full max-w-sm">
          <div className="mb-8 lg:hidden">
            <div className="flex items-center gap-2.5">
              <span className="flex h-9 w-9 items-center justify-center rounded-md bg-ink font-mono text-[11px] font-bold text-ink-foreground">
                S2
              </span>
              <div className="leading-tight">
                <p className="text-[13px] font-semibold tracking-[0.16em]">SKYLINE</p>
                <p className="font-mono text-[9px] tracking-[0.14em] text-muted-foreground uppercase">Engine 2 · Control Center</p>
              </div>
            </div>
          </div>

          <p className="eyebrow">Owner access</p>
          <h2 className="mt-1.5 text-2xl font-semibold tracking-tight">
            {initial.loginBlocked ? 'Password slot missing' : initial.needsSetup ? 'Create your dashboard password' : 'Sign in to the Control Center'}
          </h2>

          {initial.loginBlocked ? (
            <div className="mt-6 rounded-lg border border-destructive/30 bg-danger-soft/60 p-4">
              <div className="flex items-start gap-2.5">
                <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-destructive" />
                <div className="text-sm leading-relaxed text-foreground">
                  <p className="font-medium">Live mode is blocked until the owner password slot is filled.</p>
                  <p className="mt-1 text-muted-foreground">
                    Add <code className="font-mono text-xs">DASHBOARD_PASSWORD</code> to the project environment, then reload.
                  </p>
                </div>
              </div>
            </div>
          ) : (
            <form onSubmit={submit} className="mt-6 space-y-4">
              <p className="text-sm leading-relaxed text-muted-foreground">
                {initial.needsSetup
                  ? 'No DASHBOARD_PASSWORD env slot is set, so create a local password now. It is stored only as a scrypt hash — never in the frontend, logs or git.'
                  : 'Enter the owner password to open the console. Key slots are shown as PRESENT/MISSING only.'}
              </p>
              <Field label="Dashboard password">
                <input
                  type="password"
                  autoComplete={initial.needsSetup ? 'new-password' : 'current-password'}
                  className={inputCls}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  minLength={initial.needsSetup ? 8 : undefined}
                  autoFocus
                  required
                  placeholder="••••••••••••"
                />
              </Field>
              {initial.needsSetup && (
                <Field label="Confirm password" hint="At least 8 characters.">
                  <input
                    type="password"
                    autoComplete="new-password"
                    className={inputCls}
                    value={confirm}
                    onChange={(e) => setConfirm(e.target.value)}
                    minLength={8}
                    required
                  />
                </Field>
              )}
              {error && (
                <p role="alert" className="rounded-md border border-destructive/30 bg-danger-soft px-3 py-2 text-xs text-destructive">
                  {error}
                </p>
              )}
              <Btn type="submit" variant="ink" size="md" disabled={busy || !password} className="w-full">
                <KeyRound className="h-4 w-4" />
                {busy ? 'Please wait…' : initial.needsSetup ? 'Set password & enter' : 'Sign in'}
                <ArrowRight className="h-4 w-4" />
              </Btn>
              <p className="font-mono text-[10px] tracking-[0.1em] text-muted-foreground uppercase">
                Running in {initial.mode} mode
              </p>
            </form>
          )}
        </div>
      </section>
    </div>
  )
}
