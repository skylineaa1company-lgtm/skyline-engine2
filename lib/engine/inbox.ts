import { createHash } from 'node:crypto'
import fs from 'node:fs/promises'
import { handleInbound, type InboundResult } from './agents/conversation'
import { addAlert } from './alerts'
import { appendAudit } from './audit'
import type { AppContext } from './context'

export interface PollResult {
  processed: number
  results: InboundResult[]
  skipped?: string
  error?: string
}

function fileKey(item: unknown): string {
  return createHash('sha1').update(JSON.stringify(item)).digest('hex')
}

async function seenKeys(ctx: AppContext): Promise<Set<string>> {
  const db = await ctx.store.read()
  return new Set(db.mock.inboxSeen ?? [])
}

async function markSeen(ctx: AppContext, key: string): Promise<void> {
  await ctx.store.mutate((db) => {
    const list = db.mock.inboxSeen ?? []
    if (!list.includes(key)) list.push(key)
    db.mock.inboxSeen = list.slice(-2000)
  })
}

/** File inbox: a JSON array of {from, subject, body, at?, messageId?}. */
async function pollFile(ctx: AppContext): Promise<PollResult> {
  const filePath = ctx.cfg.inboxFilePath
  if (!filePath) return { processed: 0, results: [], skipped: 'INBOX_FILE_PATH is blank' }
  let raw: string
  try {
    raw = await fs.readFile(filePath, 'utf8')
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
      return { processed: 0, results: [], skipped: 'Inbox file not found' }
    }
    throw err
  }
  const parsed = JSON.parse(raw)
  if (!Array.isArray(parsed)) throw new Error('Inbox file must contain a JSON array')
  const seen = await seenKeys(ctx)
  const results: InboundResult[] = []
  for (const item of parsed) {
    const key = fileKey(item)
    if (seen.has(key)) continue
    const it = item as { from?: string; subject?: string; body?: string; at?: string; messageId?: string }
    if (!it.body || typeof it.body !== 'string') {
      await markSeen(ctx, key)
      continue
    }
    try {
      const res = await handleInbound(ctx, {
        from: it.from,
        subject: it.subject,
        body: it.body,
        at: it.at,
        messageId: it.messageId,
        transport: 'file',
      })
      results.push(res)
    } catch (err) {
      await ctx.store.mutate((db) => {
        addAlert(db, {
          type: 'system',
          title: 'Inbox file item failed to process',
          detail: (err as Error).message.slice(0, 300),
        })
      })
    }
    await markSeen(ctx, key)
  }
  return { processed: results.length, results }
}

/** IMAP inbox: polls unseen messages on the secondary mailbox only. */
async function pollImap(ctx: AppContext): Promise<PollResult> {
  const cfg = ctx.cfg
  if (!cfg.imap.configured) return { processed: 0, results: [], skipped: 'IMAP slots are blank' }
  const { ImapFlow } = await import('imapflow')
  const { simpleParser } = await import('mailparser')
  const client = new ImapFlow({
    host: cfg.imap.host as string,
    port: cfg.imap.port,
    secure: true,
    auth: { user: cfg.imap.user as string, pass: cfg.imap.pass as string },
    logger: false,
  })
  const results: InboundResult[] = []
  await client.connect()
  try {
    const lock = await client.getMailboxLock('INBOX')
    try {
      const uids = await client.search({ seen: false }, { uid: true })
      const list = Array.isArray(uids) ? uids.slice(0, 20) : []
      const seen = await seenKeys(ctx)
      for (const uid of list) {
        const message = await client.fetchOne(String(uid), { source: true }, { uid: true })
        if (!message || !message.source) continue
        const parsed = await simpleParser(message.source)
        const key = `imap:${parsed.messageId ?? uid}`
        if (seen.has(key)) {
          await client.messageFlagsAdd(String(uid), ['\\Seen'], { uid: true })
          continue
        }
        const from = parsed.from?.value?.[0]?.address ?? ''
        const body = parsed.text ?? ''
        try {
          const res = await handleInbound(ctx, {
            from,
            subject: parsed.subject ?? '',
            body,
            messageId: parsed.messageId,
            transport: 'imap',
          })
          results.push(res)
        } catch (err) {
          await ctx.store.mutate((db) => {
            addAlert(db, {
              type: 'system',
              title: 'IMAP message failed to process',
              detail: (err as Error).message.slice(0, 300),
            })
          })
        }
        await client.messageFlagsAdd(String(uid), ['\\Seen'], { uid: true })
        await markSeen(ctx, key)
      }
    } finally {
      lock.release()
    }
  } finally {
    await client.logout().catch(() => undefined)
  }
  return { processed: results.length, results }
}

export async function pollInbox(ctx: AppContext): Promise<PollResult> {
  const mode = ctx.cfg.inboxMode
  if (mode === 'manual') return { processed: 0, results: [], skipped: 'Manual inbox mode' }
  if (mode === 'smartlead') {
    return { processed: 0, results: [], skipped: 'Smartlead webhook slot is disabled (Phase 2)' }
  }
  try {
    if (mode === 'file') return await pollFile(ctx)
    if (mode === 'imap') return await pollImap(ctx)
  } catch (err) {
    const message = (err as Error).message.slice(0, 300)
    await ctx.store.mutate((db) => {
      addAlert(db, { type: 'system', title: `Inbox poll failed (${mode})`, detail: message })
      appendAudit(db, { actor: { role: 'system' }, action: 'inbox.poll_failed', detail: message, meta: { mode } })
    })
    return { processed: 0, results: [], error: message }
  }
  return { processed: 0, results: [] }
}

/** Manual inbox: a human pastes a reply they received. */
export async function logManualReply(
  ctx: AppContext,
  input: { recordId?: string; from?: string; subject?: string; body: string },
): Promise<InboundResult> {
  return handleInbound(ctx, { ...input, transport: 'manual_inbox' })
}
