import { createHash } from 'node:crypto'
import type { Actor, AuditEntry, Database, Role } from './types'

const SECRET_KEY_PATTERN =
  /(pass(word)?|secret|token|api[_-]?key|apikey|authorization|cookie|credential|private[_-]?key|smtp_pass|imap_pass)/i

const SECRET_VALUE_PATTERN =
  /(sk-[A-Za-z0-9_-]{12,}|gsk_[A-Za-z0-9]{12,}|xox[baprs]-[A-Za-z0-9-]{10,}|Bearer\s+[A-Za-z0-9._-]{12,}|-----BEGIN [A-Z ]*PRIVATE KEY-----)/

/** Strips anything that looks like a secret before it can reach the audit log. */
export function redactValue(value: unknown, depth = 0): unknown {
  if (depth > 6) return '[depth-limit]'
  if (value === null || value === undefined) return value
  if (typeof value === 'string') {
    return SECRET_VALUE_PATTERN.test(value) ? '[redacted]' : value
  }
  if (typeof value !== 'object') return value
  if (Array.isArray(value)) return value.map((v) => redactValue(v, depth + 1))
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    out[k] = SECRET_KEY_PATTERN.test(k) ? '[redacted]' : redactValue(v, depth + 1)
  }
  return out
}

export function computeEntryHash(prevHash: string, entry: Omit<AuditEntry, 'hash' | 'id'>): string {
  const payload = [
    prevHash,
    entry.seq,
    entry.at,
    entry.actor,
    entry.action,
    entry.target ?? '',
    entry.detail ?? '',
    JSON.stringify(entry.meta ?? {}),
  ].join('|')
  return createHash('sha256').update(payload).digest('hex')
}

export interface AuditInput {
  actor: Actor | Role
  action: string
  target?: string
  detail?: string
  meta?: Record<string, unknown>
  at?: string
}

/** Append-only, hash-chained audit entry. There is no update or delete function. */
export function appendAudit(db: Database, input: AuditInput): AuditEntry {
  const actorRole: Role = typeof input.actor === 'string' ? input.actor : input.actor.role
  const prev = db.audit.length > 0 ? db.audit[db.audit.length - 1] : null
  const prevHash = prev ? prev.hash : 'GENESIS'
  const seq = (db.seq.aud ?? 0) + 1
  const at = input.at ?? new Date().toISOString()
  const cleanedMeta = input.meta ? (redactValue(input.meta) as Record<string, unknown>) : undefined
  const core = {
    seq,
    at,
    actor: actorRole,
    action: input.action,
    target: input.target,
    detail: input.detail ? (redactValue(input.detail) as string) : undefined,
    meta: cleanedMeta,
    prevHash,
  }
  const hash = computeEntryHash(prevHash, core)
  db.seq.aud = seq
  const entry: AuditEntry = {
    id: `AUD-${String(seq).padStart(6, '0')}`,
    ...core,
    hash,
  }
  db.audit.push(entry)
  return entry
}

export function verifyAuditChain(db: Database): { ok: boolean; brokenAt?: string } {
  let prevHash = 'GENESIS'
  for (const entry of db.audit) {
    if (entry.prevHash !== prevHash) return { ok: false, brokenAt: entry.id }
    const { hash, id: _id, ...core } = entry
    if (computeEntryHash(prevHash, core) !== hash) return { ok: false, brokenAt: entry.id }
    prevHash = hash
  }
  return { ok: true }
}


