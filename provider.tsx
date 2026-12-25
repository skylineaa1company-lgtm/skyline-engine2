'use client'

import * as React from 'react'
import useSWR from 'swr'
import type { Snapshot } from '@/lib/engine/snapshot'
import { cn } from '@/lib/utils'

interface Toast {
  id: number
  tone: 'ok' | 'error' | 'info'
  message: string
}

interface ConsoleCtx {
  data: Snapshot | undefined
  error: Error | undefined
  isLoading: boolean
  refresh: () => Promise<unknown>
  act: <T = unknown>(action: string, payload?: Record<string, unknown>) => Promise<T>
  toasts: Toast[]
  pushToast: (message: string, tone?: Toast['tone']) => void
  dismissToast: (id: number) => void
}

const Ctx = React.createContext<ConsoleCtx | null>(null)

async function fetcher(url: string): Promise<Snapshot> {
  const res = await fetch(url, { cache: 'no-store' })
  if (res.status === 401) {
    window.location.href = '/login'
    throw new Error('Unauthorized')
  }
  if (!res.ok) throw new Error('Failed to load Control Center state')
  return res.json()
}

export function ConsoleProvider({ children }: { children: React.ReactNode }) {
  const { data, error, mutate, isLoading } = useSWR<Snapshot>('/api/state', fetcher, {
    refreshInterval: 3500,
    keepPreviousData: true,
    revalidateOnFocus: true,
    shouldRetryOnError: false,
  })
  const [toasts, setToasts] = React.useState<Toast[]>([])
  const toastId = React.useRef(0)

  const dismissToast = React.useCallback((id: number) => {
    setToasts((prev) => prev.filter((t) => t.id !== id))
  }, [])

  const pushToast = React.useCallback(
    (message: string, tone: Toast['tone'] = 'info') => {
      const id = ++toastId.current
      setToasts((prev) => [...prev.slice(-3), { id, tone, message }])
      window.setTimeout(() => dismissToast(id), tone === 'error' ? 7000 : 4200)
    },
    [dismissToast],
  )

  const act = React.useCallback(
    async <T,>(action: string, payload: Record<string, unknown> = {}): Promise<T> => {
      const res = await fetch('/api/actions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, payload }),
      })
      if (res.status === 401) {
        window.location.href = '/login'
        throw new Error('Session expired')
      }
      const json = await res.json().catch(() => ({}))
      if (!res.ok) {
        const message: string = json?.error?.message ?? `Action failed (${res.status})`
        pushToast(message, 'error')
        throw new Error(message)
      }
      await mutate()
      return json.data as T
    },
    [mutate, pushToast],
  )

  // Heartbeat for dry-run / live: polls the inbox file / IMAP and Engine 1 outputs.
  // Mock mode never auto-advances; the owner drives it from Mock Lab.
  const mode = data?.mode
  React.useEffect(() => {
    if (!mode || mode === 'mock') return
    const id = window.setInterval(() => {
      fetch('/api/tick', { method: 'POST' })
        .then(() => mutate())
        .catch(() => undefined)
    }, 9000)
    return () => window.clearInterval(id)
  }, [mode, mutate])

  const value: ConsoleCtx = {
    data,
    error,
    isLoading,
    refresh: () => mutate(),
    act,
    toasts,
    pushToast,
    dismissToast,
  }

  return (
    <Ctx.Provider value={value}>
      {children}
      <div
        className="pointer-events-none fixed right-4 bottom-4 z-[80] flex w-[min(92vw,380px)] flex-col gap-2"
        aria-live="polite"
      >
        {toasts.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => dismissToast(t.id)}
            className={cn(
              'pointer-events-auto rounded-md border px-4 py-3 text-left text-sm shadow-lg transition',
              t.tone === 'error'
                ? 'border-destructive/40 bg-[#fdf3f1] text-destructive'
                : t.tone === 'ok'
                  ? 'border-ok/30 bg-[#f0faf5] text-ok'
                  : 'border-border bg-card text-foreground',
            )}
          >
            {t.message}
          </button>
        ))}
      </div>
    </Ctx.Provider>
  )
}

export function useConsole(): ConsoleCtx {
  const ctx = React.useContext(Ctx)
  if (!ctx) throw new Error('useConsole must be used inside ConsoleProvider')
  return ctx
}
