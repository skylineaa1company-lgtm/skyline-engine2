/**
 * Skyline Engine 2 orchestration worker.
 *
 * Production host / Codespace usage (24/7):
 *   node --import tsx scripts/worker.ts
 *
 * Each pass: polls the file/IMAP inbox, polls Engine 1 outputs (or completes mock jobs in mock
 * mode), auto-runs prospecting in dry-run/live when data/prospect-sources.json exists, and
 * dispatches owner alert emails when SMTP is live. Pause All / Mode C stop all agent work.
 */
import path from 'node:path'
import { createApp } from '../lib/engine/app'
import { tick } from '../lib/engine/orchestrator'

async function main(): Promise<void> {
  const dataDir = process.env.DATA_DIR?.trim() || path.join(process.cwd(), 'data')
  const app = await createApp({ dataDir, env: process.env as Record<string, string | undefined> })
  const intervalMs = Number(process.env.WORKER_INTERVAL_MS || 15000)

  console.log(
    `[worker] Skyline Engine 2 started — mode=${app.cfg.mode} inbox=${app.cfg.inboxMode} transport=${app.cfg.emailTransport} interval=${intervalMs}ms`,
  )

  let running = false
  async function runOnce() {
    if (running) return
    running = true
    try {
      const r = await tick(app)
      if (
        r.prospecting ||
        (r.inbox && (r.inbox.processed > 0 || r.inbox.error)) ||
        (r.research && (r.research.completed.length > 0 || r.research.failed.length > 0)) ||
        r.alertsEmailed > 0
      ) {
        console.log(
          `[worker] pass`,
          JSON.stringify({
            skipped: r.skipped,
            prospecting: r.prospecting ? { created: r.prospecting.created, drafts: r.prospecting.drafts.length } : undefined,
            inbox: r.inbox ? { processed: r.inbox.processed, error: r.inbox.error } : undefined,
            research: r.research,
            alertsEmailed: r.alertsEmailed,
          }),
        )
      }
    } catch (err) {
      console.error(`[worker] pass failed: ${(err as Error).message}`)
    } finally {
      running = false
    }
  }

  await runOnce()
  setInterval(runOnce, intervalMs)
}

main().catch((err) => {
  console.error(`[worker] fatal: ${(err as Error).message}`)
  process.exitCode = 1
})
