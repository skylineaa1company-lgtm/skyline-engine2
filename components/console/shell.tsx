'use client'

import * as React from 'react'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import {
  Activity,
  Ban,
  BadgeDollarSign,
  Beaker,
  Building2,
  CalendarDays,
  FlaskConical,
  Handshake,
  IdCard,
  Inbox,
  LayoutDashboard,
  LogOut,
  MessagesSquare,
  PackageCheck,
  Power,
  ScrollText,
  ShieldCheck,
  SlidersHorizontal,
  TriangleAlert,
  Waypoints,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import { useConsole } from './provider'
import { Badge, Loading } from './ui'

interface NavItem {
  href: string
  label: string
  icon: React.ComponentType<{ className?: string }>
  count?: (d: NonNullable<ReturnType<typeof useConsole>['data']>) => number
  tone?: 'signal' | 'danger' | 'primary'
  mockOnly?: boolean
}

const NAV_GROUPS: { label: string; items: NavItem[] }[] = [
  {
    label: 'Operate',
    items: [
      { href: '/overview', label: 'Overview', icon: LayoutDashboard },
      {
        href: '/approvals',
        label: 'Approvals',
        icon: Inbox,
        count: (d) => d.metrics.pendingApprovals,
        tone: 'signal',
      },
      { href: '/conversations', label: 'Conversations', icon: MessagesSquare },
      { href: '/pipeline', label: 'Pipeline', icon: Waypoints },
      { href: '/deal-cards', label: 'Deal Cards', icon: IdCard },
      { href: '/deals', label: 'Agreed Deals', icon: Handshake },
    ],
  },
  {
    label: 'Human gates',
    items: [
      {
        href: '/payments',
        label: 'Payments',
        icon: BadgeDollarSign,
        count: (d) => d.records.filter((r) => r.status === 'awaiting_payment').length,
        tone: 'signal',
      },
      {
        href: '/quality',
        label: 'Quality Review',
        icon: ShieldCheck,
        count: (d) => d.records.filter((r) => r.status === 'quality_review' && !r.quality?.approvedAt).length,
        tone: 'signal',
      },
      {
        href: '/deliveries',
        label: 'Deliveries',
        icon: PackageCheck,
        count: (d) => d.records.filter((r) => r.status === 'quality_review' && r.quality?.approvedAt).length,
        tone: 'signal',
      },
    ],
  },
  {
    label: 'Records',
    items: [
      { href: '/prospects', label: 'Prospects', icon: Building2 },
      { href: '/research', label: 'Research Orders', icon: FlaskConical },
      { href: '/audit', label: 'AI Activity & Costs', icon: ScrollText },
      { href: '/suppression', label: 'Suppression', icon: Ban },
      { href: '/report', label: 'Daily Report', icon: CalendarDays },
    ],
  },
  {
    label: 'System',
    items: [
      { href: '/settings', label: 'Settings', icon: SlidersHorizontal },
      { href: '/mock-lab', label: 'Mock Lab', icon: Beaker, mockOnly: true },
    ],
  },
]

function Sidebar({ pathname }: { pathname: string }) {
  const { data } = useConsole()
  if (!data) return null
  return (
    <nav aria-label="Control Center sections" className="flex flex-col gap-5">
      {NAV_GROUPS.map((group) => {
        const items = group.items.filter((i) => !i.mockOnly || data.canUseMockLab)
        if (!items.length) return null
        return (
          <div key={group.label}>
            <p className="eyebrow px-2 pb-1.5">{group.label}</p>
            <ul className="space-y-0.5">
              {items.map((item) => {
                const count = item.count ? item.count(data) : 0
                const active = pathname === item.href || (item.href !== '/overview' && pathname.startsWith(item.href + '/'))
                const Icon = item.icon
                return (
                  <li key={item.href}>
                    <Link
                      href={item.href}
                      aria-current={active ? 'page' : undefined}
                      className={cn(
                        'group flex items-center gap-2.5 rounded-md px-2 py-1.5 text-[13px] font-medium transition-colors',
                        active
                          ? 'bg-ink text-ink-foreground'
                          : 'text-foreground/80 hover:bg-muted hover:text-foreground',
                      )}
                    >
                      <Icon className={cn('h-4 w-4 shrink-0', active ? 'text-ink-foreground' : 'text-muted-foreground')} />
                      <span className="flex-1 truncate">{item.label}</span>
                      {count > 0 && (
                        <span
                          className={cn(
                            'inline-flex h-5 min-w-5 items-center justify-center rounded px-1 font-mono text-[10px] font-semibold tabular-nums',
                            active
                              ? 'bg-white/15 text-ink-foreground'
                              : item.tone === 'danger'
                                ? 'bg-danger-soft text-destructive'
                                : item.tone === 'signal'
                                  ? 'bg-signal-soft text-signal'
                                  : 'bg-primary-soft text-primary',
                          )}
                        >
                          {count}
                        </span>
                      )}
                    </Link>
                  </li>
                )
              })}
            </ul>
          </div>
        )
      })}
    </nav>
  )
}

function MobileNav({ pathname }: { pathname: string }) {
  const { data } = useConsole()
  if (!data) return null
  const items = NAV_GROUPS.flatMap((g) => g.items).filter((i) => !i.mockOnly || data.canUseMockLab)
  return (
    <nav aria-label="Sections" className="thin-scroll flex gap-1 overflow-x-auto border-b border-border bg-card px-3 py-2 lg:hidden">
      {items.map((item) => {
        const active = pathname === item.href || (item.href !== '/overview' && pathname.startsWith(item.href + '/'))
        return (
          <Link
            key={item.href}
            href={item.href}
            className={cn(
              'shrink-0 rounded-md px-2.5 py-1.5 text-xs font-medium whitespace-nowrap transition-colors',
              active ? 'bg-ink text-ink-foreground' : 'text-muted-foreground hover:bg-muted',
            )}
          >
            {item.label}
          </Link>
        )
      })}
    </nav>
  )
}

export function ConsoleShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname()
  const { data, act, isLoading, error } = useConsole()
  const [busy, setBusy] = React.useState(false)

  if (!data) {
    if (error && !isLoading) {
      return (
        <div className="flex min-h-svh items-center justify-center p-6">
          <div className="max-w-md rounded-lg border border-destructive/30 bg-card p-6 text-center">
            <TriangleAlert className="mx-auto h-6 w-6 text-destructive" />
            <p className="mt-3 text-sm font-semibold">The Control Center could not load its state.</p>
            <p className="mt-1 text-xs text-muted-foreground">Check the server logs, then reload this page.</p>
          </div>
        </div>
      )
    }
    return <Loading />
  }

  const s = data.settings
  const unreadAlerts = data.alerts.filter((a) => !a.read).length
  const autoPaused = s.autoPause.sends || s.autoPause.llm

  async function togglePauseAll() {
    if (!data || busy) return
    setBusy(true)
    try {
      await act('control.pauseAll', { value: !data.settings.pausedAll })
    } catch {
      // toast already shown
    } finally {
      setBusy(false)
    }
  }

  async function logout() {
    await fetch('/api/auth/logout', { method: 'POST' }).catch(() => undefined)
    window.location.href = '/login'
  }

  const modeTone =
    data.mode === 'live'
      ? 'bg-destructive text-white'
      : data.mode === 'dryrun'
        ? 'border border-[#8ea6ff]/50 text-[#c3d0ff]'
        : 'border border-[#e5b36a]/50 text-[#f1cb95]'

  return (
    <div className="min-h-svh bg-background">
      <header className="sticky top-0 z-50 bg-ink text-ink-foreground">
        <div className="mx-auto flex h-14 max-w-[1560px] items-center gap-3 px-3 sm:px-5">
          <Link href="/overview" className="flex min-w-0 items-center gap-2.5">
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-white/20 bg-white/5 font-mono text-[11px] font-bold tracking-tight">
              S2
            </span>
            <span className="min-w-0 leading-tight">
              <span className="block text-[13px] font-semibold tracking-[0.16em]">SKYLINE</span>
              <span className="hidden font-mono text-[9px] tracking-[0.14em] text-white/55 uppercase sm:block">
                Engine 2 · Control Center
              </span>
            </span>
          </Link>

          <div className="ml-auto flex items-center gap-2">
            <span
              className={cn(
                'hidden rounded px-2 py-1 font-mono text-[10px] font-semibold tracking-[0.12em] uppercase sm:inline-flex',
                modeTone,
              )}
            >
              {data.modeLabel}
            </span>
            <Link
              href="/overview#alerts"
              className="relative inline-flex h-8 items-center gap-1.5 rounded-md border border-white/15 px-2.5 text-xs text-white/80 transition-colors hover:bg-white/10"
              aria-label={`${unreadAlerts} unread alerts`}
            >
              <Activity className="h-3.5 w-3.5" />
              <span className="hidden font-mono tabular-nums sm:inline">{unreadAlerts}</span>
            </Link>
            <button
              type="button"
              onClick={togglePauseAll}
              disabled={busy}
              className={cn(
                'inline-flex h-8 items-center gap-2 rounded-md px-3 text-xs font-semibold tracking-wide transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60 disabled:opacity-60',
                s.pausedAll
                  ? 'bg-destructive text-white hover:bg-[#d13a31]'
                  : 'border border-white/25 bg-white/10 text-white hover:bg-white/20',
              )}
              aria-pressed={s.pausedAll}
            >
              <Power className="h-3.5 w-3.5" />
              {s.pausedAll ? 'PAUSED — RESUME ALL' : 'PAUSE ALL'}
            </button>
            <button
              type="button"
              onClick={logout}
              className="inline-flex h-8 items-center gap-1.5 rounded-md px-2 text-xs text-white/65 transition-colors hover:bg-white/10 hover:text-white"
              aria-label="Sign out"
            >
              <LogOut className="h-3.5 w-3.5" />
              <span className="hidden md:inline">Sign out</span>
            </button>
          </div>
        </div>

        {s.pausedAll && (
          <div role="status" className="bg-destructive text-white">
            <div className="mx-auto flex max-w-[1560px] flex-wrap items-center gap-x-2 gap-y-0.5 px-4 py-1.5 text-xs sm:px-5">
              <span className="font-mono text-[10px] font-bold tracking-[0.14em]">PAUSE ALL ON</span>
              <span className="opacity-90">
                Whole team stopped — nothing drafts, sends, replies or releases. {s.pausedAllReason ?? 'Paused by owner'}.
              </span>
            </div>
          </div>
        )}
        {autoPaused && (
          <div role="status" className="border-b border-signal/30 bg-signal-soft text-signal">
            <div className="mx-auto flex max-w-[1560px] flex-wrap items-center gap-x-3 gap-y-0.5 px-4 py-1.5 text-xs sm:px-5">
              <span className="font-mono text-[10px] font-bold tracking-[0.14em]">AUTO-PAUSED</span>
              {s.autoPause.sends && <span>Sending: {s.autoPause.sends.reason}</span>}
              {s.autoPause.llm && <span>LLM: {s.autoPause.llm.reason}</span>}
              <Link href="/settings" className="underline underline-offset-2 hover:no-underline">
                Review in Settings
              </Link>
            </div>
          </div>
        )}
      </header>

      <div className="mx-auto flex max-w-[1560px]">
        <aside className="sticky top-14 hidden h-[calc(100svh-3.5rem)] w-[228px] shrink-0 overflow-y-auto border-r border-border bg-card/70 px-3 py-5 lg:block thin-scroll">
          <Sidebar pathname={pathname} />
          <div className="mt-6 rounded-md border border-border bg-background/70 p-2.5">
            <p className="eyebrow">Inbox</p>
            <p className="mt-1 font-mono text-[11px] break-all text-foreground">{data.usage.inboxKey}</p>
            <p className="mt-0.5 text-[11px] text-muted-foreground">
              {data.usage.inboxSentToday}/{data.usage.inboxCap} sends today ·{' '}
              <span className="font-mono uppercase">{data.transport}</span>
            </p>
          </div>
        </aside>

        <div className="min-w-0 flex-1">
          <MobileNav pathname={pathname} />
          <main className="px-3 py-5 sm:px-6 lg:px-8">{children}</main>
          <footer className="border-t border-border px-6 py-4 text-[11px] text-muted-foreground lg:px-8">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <span className="font-mono tracking-[0.1em] uppercase">Skyline Engine 2</span>
              <span>Humans handle payment and delivery only. Agents never hold those powers.</span>
              <span className="ml-auto font-mono">Mode {data.modeLabel}</span>
            </div>
          </footer>
        </div>
      </div>
    </div>
  )
}
