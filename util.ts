import type { Database } from './types'

export function nowIso(ctxNow?: () => Date): string {
  return (ctxNow ? ctxNow() : new Date()).toISOString()
}

/** UTC day key YYYY-MM-DD. */
export function dayKey(date: Date = new Date()): string {
  return date.toISOString().slice(0, 10)
}

export function normalizeEmail(value: string): string {
  return value.trim().toLowerCase().replace(/^mailto:/i, '')
}

export function emailDomain(email: string): string {
  const n = normalizeEmail(email)
  const at = n.lastIndexOf('@')
  return at >= 0 ? n.slice(at + 1) : ''
}

export function normalizeDomain(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/^www\./, '')
    .replace(/\/.*$/, '')
    .replace(/\.$/, '')
}

export function domainFromWebsite(url: string): string {
  return normalizeDomain(url)
}

export function nextId(db: Database, prefix: string, pad = 4): string {
  const current = db.seq[prefix] ?? 0
  const next = current + 1
  db.seq[prefix] = next
  return `${prefix}-${String(next).padStart(pad, '0')}`
}

export function sum(values: number[]): number {
  return values.reduce((a, b) => a + b, 0)
}

export function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value))
}

export function safeJsonClone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

export function isValidIsoDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}/.test(value)) return false
  const d = new Date(value)
  return !Number.isNaN(d.getTime())
}

export function titleCase(value: string): string {
  return value.replace(/\b\w/g, (c) => c.toUpperCase())
}
