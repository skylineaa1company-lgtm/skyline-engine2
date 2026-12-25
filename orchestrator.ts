import { addAlert } from './alerts'
import { appendAudit } from './audit'
import { run as runProspecting, sourceStatus, type ProspectingResult } from './agents/prospecting'
import { assertSecondarySender } from './comms'
import type { AppContext } from './context'
import { pollResearch } from './engine1'
import { pollInbox, type PollResult } from './inbox'

export interface TickResult {
  at: string
  skipped?: string
  prospecting?: ProspectingResult
  inbox?: PollResult
  research?: { completed: string[]; failed: string[] }
  alertsEmailed: number
  alertNote?: string
}

/**
 * One orchestration pass. Safe to call from the Control Center heartbeat, a cron/worker, or tests.
 * Pause All / Mode C stop all agent work instantly, but never stop paid Engine 1 research polling.
 */
export async function tick(ctx: AppContext): Promise<TickResult> {
  const at = new Date().toISOString()
  const research = await pollResearch(ctx)
  const db = await ctx.store.read()
  const paused = db.settings.pausedAll || db.settings.approvalMode === 'C'

  if (paused) {
    const alertsEmailed = await dispatchAlertEmails(ctx)
    return { at, skipped: db.settings.pausedAll ? 'Pause All is ON' : 'Approval mode C (paused)', research, alertsEmailed }
  }

  let prospecting: ProspectingResult | undefined
  if (ctx.cfg.mode !== 'mock' && !db.settings.agents.prospecting.paused) {
    const status = await sourceStatus(ctx)
    if (status.sourceFileExists) {
      prospecting = await runProspecting(ctx)
    }
  }

  const inbox = await pollInbox(ctx)
  const alertsEmailed = await dispatchAlertEmails(ctx)
  return { at, prospecting, inbox, research, alertsEmailed }
}

/**
 * Sends stored owner alerts by email when live SMTP + OWNER_ALERT_EMAIL are configured.
 * In mock / dry-run it only marks them as simulated — zero network.
 */
export async function dispatchAlertEmails(ctx: AppContext): Promise<number> {
  const cfg = ctx.cfg
  const live = cfg.mode === 'live' && cfg.emailTransport === 'smtp' && cfg.smtp.configured && Boolean(cfg.ownerAlertEmail)
  if (!live) {
    await ctx.store.mutate((db) => {
      for (const alert of db.alerts) {
        if (alert.emailStatus === 'stored') alert.emailStatus = 'simulated'
      }
    })
    return 0
  }
  const db = await ctx.store.read()
  const pending = db.alerts.filter((a) => a.emailStatus === 'stored').slice(0, 10)
  if (!pending.length) return 0
  let sent = 0
  let nodemailer: typeof import('nodemailer').default | null = null
  try {
    nodemailer = (await import('nodemailer')).default
    assertSecondarySender(ctx, cfg.smtp.fromAddress)
  } catch (err) {
    await ctx.store.mutate((d) => {
      addAlert(d, { type: 'system', title: 'Alert email disabled', detail: (err as Error).message.slice(0, 300) })
    })
    return 0
  }
  const transporter = nodemailer.createTransport({
    host: cfg.smtp.host,
    port: cfg.smtp.port,
    secure: cfg.smtp.port === 465,
    auth: { user: cfg.smtp.user, pass: cfg.smtp.pass },
  })
  const results: { id: string; status: 'sent' | 'failed'; detail?: string }[] = []
  for (const alert of pending) {
    try {
      await transporter.sendMail({
        from: `"${cfg.smtp.fromName} Alerts" <${cfg.smtp.fromAddress}>`,
        to: cfg.ownerAlertEmail,
        subject: `[Skyline Control Center] ${alert.title}`,
        text: `${alert.title}\n\n${alert.detail}\n\nType: ${alert.type}${alert.recordId ? `\nRecord: ${alert.recordId}` : ''}\nAt: ${alert.at}`,
      })
      results.push({ id: alert.id, status: 'sent' })
      sent += 1
    } catch (err) {
      results.push({ id: alert.id, status: 'failed', detail: (err as Error).message.slice(0, 200) })
    }
  }
  await ctx.store.mutate((d) => {
    for (const r of results) {
      const alert = d.alerts.find((a) => a.id === r.id)
      if (alert) alert.emailStatus = r.status
    }
    appendAudit(d, {
      actor: { role: 'system' },
      action: 'alerts.dispatched',
      detail: `${sent} alert email(s) sent to owner`,
      meta: { attempted: results.length, sent },
    })
  })
  return sent
}
