'use client'

import * as React from 'react'
import { Check, Copy } from 'lucide-react'
import { cn } from '@/lib/utils'

export const inputCls =
  'w-full rounded-md border border-input bg-card px-3 py-2 text-sm text-foreground shadow-xs outline-none transition placeholder:text-muted-foreground/70 focus:border-ring focus:ring-2 focus:ring-ring/25 disabled:cursor-not-allowed disabled:opacity-55'

export const monoLabel = 'font-mono text-[10px] uppercase tracking-[0.14em] text-muted-foreground'

export function Panel({
  title,
  eyebrow,
  action,
  children,
  className,
  bodyClassName,
}: {
  title?: React.ReactNode
  eyebrow?: string
  action?: React.ReactNode
  children: React.ReactNode
  className?: string
  bodyClassName?: string
}) {
  return (
    <section className={cn('overflow-hidden rounded-lg border border-border bg-card shadow-[0_1px_0_rgba(15,26,34,0.04)]', className)}>
      {(title || action || eyebrow) && (
        <header className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 border-b border-border px-4 py-3">
          <div className="min-w-0">
            {eyebrow && <p className="eyebrow mb-1">{eyebrow}</p>}
            {title && <h2 className="text-sm font-semibold tracking-tight text-foreground">{title}</h2>}
          </div>
          {action && <div className="flex flex-wrap items-center gap-2">{action}</div>}
        </header>
      )}
      <div className={cn('p-4', bodyClassName)}>{children}</div>
    </section>
  )
}

type BtnVariant = 'primary' | 'ink' | 'outline' | 'ghost' | 'danger' | 'signal'
type BtnSize = 'xs' | 'sm' | 'md'

const btnVariants: Record<BtnVariant, string> = {
  primary: 'bg-primary text-primary-foreground hover:bg-[#1839ab]',
  ink: 'bg-ink text-ink-foreground hover:bg-[#1a2a38]',
  outline: 'border border-border bg-card text-foreground hover:bg-muted',
  ghost: 'text-muted-foreground hover:bg-muted hover:text-foreground',
  danger: 'bg-destructive text-destructive-foreground hover:bg-[#95201a]',
  signal: 'bg-signal text-white hover:bg-[#8a4e00]',
}
const btnSizes: Record<BtnSize, string> = {
  xs: 'h-7 px-2.5 text-xs',
  sm: 'h-8 px-3 text-xs',
  md: 'h-9 px-4 text-sm',
}

export function Btn({
  variant = 'outline',
  size = 'sm',
  className,
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: BtnVariant; size?: BtnSize }) {
  return (
    <button
      type={props.type ?? 'button'}
      className={cn(
        'inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-md font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 disabled:pointer-events-none disabled:opacity-45',
        btnVariants[variant],
        btnSizes[size],
        className,
      )}
      {...props}
    />
  )
}

export type Tone = 'neutral' | 'primary' | 'signal' | 'ok' | 'danger' | 'ink'

const toneSoft: Record<Tone, string> = {
  neutral: 'bg-muted text-foreground',
  primary: 'bg-primary-soft text-primary',
  signal: 'bg-signal-soft text-signal',
  ok: 'bg-ok-soft text-ok',
  danger: 'bg-danger-soft text-destructive',
  ink: 'bg-ink text-ink-foreground',
}

export function Badge({
  tone = 'neutral',
  children,
  className,
  dot,
}: {
  tone?: Tone
  children: React.ReactNode
  className?: string
  dot?: boolean
}) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 rounded px-1.5 py-0.5 font-mono text-[10px] font-medium uppercase tracking-[0.08em]',
        toneSoft[tone],
        className,
      )}
    >
      {dot && <span className="h-1.5 w-1.5 rounded-full bg-current" aria-hidden />}
      {children}
    </span>
  )
}

export const STATUS_TONE: Record<string, Tone> = {
  new: 'neutral',
  contact_approved: 'primary',
  contacted: 'primary',
  responded: 'primary',
  qualified: 'primary',
  negotiating: 'primary',
  deal_agreed: 'signal',
  awaiting_payment: 'signal',
  payment_verified: 'ok',
  research_processing: 'primary',
  quality_review: 'signal',
  delivered: 'ok',
  closed: 'ink',
  declined: 'danger',
  opted_out: 'danger',
  disputed: 'danger',
  cancelled: 'danger',
}

export function StatusBadge({ status, label }: { status: string; label?: string }) {
  return (
    <Badge tone={STATUS_TONE[status] ?? 'neutral'} dot>
      {label ?? status.replace(/_/g, ' ')}
    </Badge>
  )
}

export function AgentBadge({ agent }: { agent: string }) {
  return (
    <span className="inline-flex items-center rounded border border-border bg-background px-1.5 py-0.5 font-mono text-[10px] uppercase tracking-[0.1em] text-muted-foreground">
      {agent.replace(/_/g, ' ')} agent
    </span>
  )
}

export function Stat({
  label,
  value,
  hint,
  tone,
}: {
  label: string
  value: React.ReactNode
  hint?: React.ReactNode
  tone?: 'signal' | 'danger' | 'ok' | 'primary'
}) {
  return (
    <div className="min-w-0 px-4 py-3">
      <p className={monoLabel}>{label}</p>
      <p
        className={cn(
          'mt-1 font-mono text-[26px] leading-none font-semibold tracking-tight tabular-nums',
          tone === 'signal' && 'text-signal',
          tone === 'danger' && 'text-destructive',
          tone === 'ok' && 'text-ok',
          tone === 'primary' && 'text-primary',
        )}
      >
        {value}
      </p>
      {hint && <p className="mt-1.5 text-xs leading-snug text-muted-foreground">{hint}</p>}
    </div>
  )
}

export function Progress({ value, max, tone }: { value: number; max: number; tone?: 'signal' | 'danger' }) {
  const ratio = max > 0 ? Math.min(1, value / max) : 0
  const autoTone = ratio >= 1 ? 'danger' : ratio >= 0.8 ? 'signal' : undefined
  const finalTone = tone ?? autoTone
  return (
    <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted" role="presentation">
      <div
        className={cn(
          'h-full rounded-full transition-[width]',
          finalTone === 'danger' ? 'bg-destructive' : finalTone === 'signal' ? 'bg-signal' : 'bg-primary',
        )}
        style={{ width: `${Math.max(ratio * 100, value > 0 ? 4 : 0)}%` }}
      />
    </div>
  )
}

export function Toggle({
  checked,
  onChange,
  label,
  disabled,
  danger,
}: {
  checked: boolean
  onChange: (next: boolean) => void
  label: string
  disabled?: boolean
  danger?: boolean
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={cn(
        'relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 disabled:opacity-40',
        checked
          ? danger
            ? 'border-destructive bg-destructive'
            : 'border-primary bg-primary'
          : 'border-border bg-muted',
      )}
    >
      <span
        className={cn(
          'inline-block h-4 w-4 transform rounded-full bg-white shadow-sm transition-transform',
          checked ? 'translate-x-[22px]' : 'translate-x-[3px]',
        )}
      />
    </button>
  )
}

export function Field({
  label,
  hint,
  children,
  className,
}: {
  label: React.ReactNode
  hint?: React.ReactNode
  children: React.ReactNode
  className?: string
}) {
  return (
    <label className={cn('block space-y-1.5', className)}>
      <span className="block text-xs font-medium text-foreground">{label}</span>
      {children}
      {hint && <span className="block text-xs leading-snug text-muted-foreground">{hint}</span>}
    </label>
  )
}

export function Empty({ title, children }: { title: string; children?: React.ReactNode }) {
  return (
    <div className="rounded-md border border-dashed border-border bg-background/60 px-4 py-8 text-center">
      <p className="text-sm font-medium text-foreground">{title}</p>
      {children && <div className="mx-auto mt-1 max-w-md text-xs leading-relaxed text-muted-foreground">{children}</div>}
    </div>
  )
}

export function CopyBlock({ text, label = 'Copy', className }: { text: string; label?: string; className?: string }) {
  const [copied, setCopied] = React.useState(false)
  return (
    <button
      type="button"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text)
          setCopied(true)
          setTimeout(() => setCopied(false), 1600)
        } catch {
          setCopied(false)
        }
      }}
      className={cn(
        'inline-flex items-center gap-1.5 rounded-md border border-border bg-card px-2.5 py-1.5 text-xs font-medium text-foreground transition-colors hover:bg-muted',
        className,
      )}
    >
      {copied ? <Check className="h-3.5 w-3.5 text-ok" /> : <Copy className="h-3.5 w-3.5" />}
      {copied ? 'Copied' : label}
    </button>
  )
}

export function Pre({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <pre
      className={cn(
        'max-h-[420px] overflow-auto rounded-md border border-border bg-background/70 p-3 font-mono text-[12px] leading-relaxed whitespace-pre-wrap text-foreground thin-scroll',
        className,
      )}
    >
      {children}
    </pre>
  )
}

export function PageHeader({
  eyebrow,
  title,
  sub,
  actions,
}: {
  eyebrow: string
  title: string
  sub?: React.ReactNode
  actions?: React.ReactNode
}) {
  return (
    <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
      <div className="min-w-0">
        <p className="eyebrow">{eyebrow}</p>
        <h1 className="mt-1 text-[26px] leading-tight font-semibold tracking-tight text-balance text-foreground">{title}</h1>
        {sub && <p className="mt-1 max-w-2xl text-sm leading-relaxed text-muted-foreground text-pretty">{sub}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  )
}

export function Loading({ label = 'Loading Control Center…' }: { label?: string }) {
  return (
    <div className="flex min-h-svh items-center justify-center bg-background">
      <div className="flex items-center gap-3 text-sm text-muted-foreground">
        <span className="h-2 w-2 rounded-full bg-primary pulse-dot" aria-hidden />
        <span className="font-mono text-xs tracking-wider uppercase">{label}</span>
      </div>
    </div>
  )
}

export function KV({ k, children, mono }: { k: string; children: React.ReactNode; mono?: boolean }) {
  return (
    <div className="flex flex-col gap-0.5 border-b border-border/70 py-2 last:border-b-0 sm:flex-row sm:gap-4">
      <dt className="w-44 shrink-0 font-mono text-[10px] uppercase tracking-[0.12em] text-muted-foreground sm:pt-0.5">{k}</dt>
      <dd className={cn('min-w-0 flex-1 text-sm break-words text-foreground', mono && 'font-mono text-[13px]')}>{children}</dd>
    </div>
  )
}
