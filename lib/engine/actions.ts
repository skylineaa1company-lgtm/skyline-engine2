import { approve, cancelPendingApprovals, markManualSent, rejectApproval } from './approvals'
import { seedMockProspects, resetMockData, simulateBounce, simulateComplaint, simulateQuoteAcceptance, simulateReply } from './mock'
import { appendAudit } from './audit'
import type { AppContext } from './context'
import { completeMockResearch } from './engine1'
import { ValidationError } from './errors'
import {
  approveQuality,
  closeRecord,
  flagProblem,
  markDelivered,
  markGreyInstructionsSent,
  markPaidVerified,
  resolveEscalation,
  saveQualityChecklist,
  sendBackQuality,
  setSideStatus,
} from './humanOps'
import { logManualReply } from './inbox'
import { tick } from './orchestrator'
import { assertPermission, actors } from './permissions'
import { addSuppression, removeSuppression } from './suppression'
import { addTimeline, requireRecord } from './records'
import { AGENT_ROLES, type AgentKey, type Role } from './types'

type Payload = Record<string, unknown>

function str(p: Payload, key: string): string {
  const v = p[key]
  return typeof v === 'string' ? v : ''
}

function reqStr(p: Payload, key: string): string {
  const v = str(p, key).trim()
  if (!v) throw new ValidationError(`"${key}" is required.`)
  return v
}

function bool(p: Payload, key: string): boolean {
  return Boolean(p[key])
}

function numField(p: Payload, key: string): number | undefined {
  const v = p[key]
  if (v === undefined || v === null || v === '') return undefined
  const n = Number(v)
  if (!Number.isFinite(n)) throw new ValidationError(`"${key}" must be a number.`)
  return n
}

function agentKey(p: Payload): AgentKey {
  const v = str(p, 'agent')
  if (v !== 'prospecting' && v !== 'conversation' && v !== 'sales' && v !== 'order_prep') {
    throw new ValidationError('Unknown agent.')
  }
  return v
}

function ownerControl(ctx: AppContext, p: Payload): void {
  assertPermission(actors.owner, 'control.automation')
  void ctx
  void p
}

/**
 * The single human Control Center action dispatcher. Only reachable behind the dashboard login.
 * Human roles are applied explicitly: payment actions run as the human Payment Coordinator and
 * delivery actions as the human Delivery Coordinator. No agent role is ever granted here.
 */
export async function dispatchAction(
  ctx: AppContext,
  action: string,
  payload: Payload = {},
): Promise<unknown> {
  const owner = actors.owner
  const payment = actors.paymentCoordinator
  const delivery = actors.deliveryCoordinator

  switch (action) {
    // ---- Automation controls -----------------------------------------------------
    case 'control.pauseAll': {
      ownerControl(ctx, payload)
      return ctx.store.mutate((db) => {
        assertPermission(owner, 'control.pause')
        const paused = bool(payload, 'value')
        db.settings.pausedAll = paused
        db.settings.pausedAllAt = new Date().toISOString()
        db.settings.pausedAllReason = paused ? str(payload, 'reason') || 'Paused by owner' : undefined
        appendAudit(db, {
          actor: owner,
          action: paused ? 'control.pause_all.on' : 'control.pause_all.off',
          detail: paused ? 'PAUSE ALL ON — whole team stopped instantly' : 'PAUSE ALL OFF — team resumed',
        })
        return { pausedAll: db.settings.pausedAll }
      })
    }
    case 'control.pauseAgent': {
      ownerControl(ctx, payload)
      return ctx.store.mutate((db) => {
        assertPermission(owner, 'control.pause')
        const agent = agentKey(payload)
        const paused = bool(payload, 'paused')
        db.settings.agents[agent].paused = paused
        appendAudit(db, {
          actor: owner,
          action: paused ? 'control.agent.paused' : 'control.agent.resumed',
          target: agent,
          detail: `${agent} agent ${paused ? 'paused' : 'resumed'}`,
        })
        return { agent, paused }
      })
    }
    case 'control.setAutomation': {
      ownerControl(ctx, payload)
      return ctx.store.mutate((db) => {
        assertPermission(owner, 'control.automation')
        if ('autoSendEnabled' in payload) db.settings.autoSendEnabled = bool(payload, 'autoSendEnabled')
        if ('autoReplyEnabled' in payload) db.settings.autoReplyEnabled = bool(payload, 'autoReplyEnabled')
        appendAudit(db, {
          actor: owner,
          action: 'control.automation.updated',
          detail: `auto-send ${db.settings.autoSendEnabled ? 'ON' : 'OFF'}, auto-reply ${db.settings.autoReplyEnabled ? 'ON' : 'OFF'}`,
          meta: { autoSendEnabled: db.settings.autoSendEnabled, autoReplyEnabled: db.settings.autoReplyEnabled },
        })
        return { autoSendEnabled: db.settings.autoSendEnabled, autoReplyEnabled: db.settings.autoReplyEnabled }
      })
    }
    case 'control.setApprovalMode': {
      ownerControl(ctx, payload)
      return ctx.store.mutate((db) => {
        assertPermission(owner, 'control.automation')
        const mode = str(payload, 'mode')
        if (mode !== 'A' && mode !== 'B' && mode !== 'C') throw new ValidationError('Approval mode must be A, B or C.')
        if (mode === 'B') {
          const t = db.settings.modeB.reviewedThreshold
          if (t === null || t < 1) {
            throw new ValidationError(
              'Set a reviewed-count threshold of at least 1 before enabling Mode B.',
              'MODE_B_THRESHOLD_REQUIRED',
            )
          }
        }
        db.settings.approvalMode = mode
        appendAudit(db, {
          actor: owner,
          action: 'control.approval_mode',
          detail: `Approval mode set to ${mode}`,
          meta: { mode },
        })
        return { approvalMode: mode }
      })
    }
    case 'control.setModeB': {
      ownerControl(ctx, payload)
      return ctx.store.mutate((db) => {
        assertPermission(owner, 'control.automation')
        if ('reviewedThreshold' in payload) {
          const raw = payload.reviewedThreshold
          if (raw === null || raw === '' || raw === undefined) {
            db.settings.modeB.reviewedThreshold = null
          } else {
            const n = Number(raw)
            if (!Number.isInteger(n) || n < 1 || n > 100000) {
              throw new ValidationError('Reviewed-count threshold must be a whole number of at least 1.')
            }
            db.settings.modeB.reviewedThreshold = n
          }
        }
        if ('quoteHumanThresholdUsd' in payload) {
          const n = Number(payload.quoteHumanThresholdUsd)
          if (!Number.isFinite(n) || n < 0) throw new ValidationError('Quote threshold must be 0 or more.')
          db.settings.modeB.quoteHumanThresholdUsd = n
        }
        if (db.settings.approvalMode === 'B' && (db.settings.modeB.reviewedThreshold === null || db.settings.modeB.reviewedThreshold < 1)) {
          throw new ValidationError('Mode B requires a reviewed-count threshold of at least 1. Switch to Mode A first.')
        }
        appendAudit(db, {
          actor: owner,
          action: 'control.mode_b.updated',
          detail: `Reviewed threshold: ${db.settings.modeB.reviewedThreshold ?? 'not set'}`,
          meta: { ...db.settings.modeB },
        })
        return db.settings.modeB
      })
    }
    case 'control.setCaps': {
      ownerControl(ctx, payload)
      return ctx.store.mutate((db) => {
        assertPermission(owner, 'control.automation')
        const caps = db.settings.caps
        const paid = numField(payload, 'paidDailyUsd')
        const free = numField(payload, 'freeDailyRequests')
        const sends = numField(payload, 'perInboxDailySends')
        const bounce = numField(payload, 'bounceRateAutoPause')
        if (paid !== undefined) {
          if (paid < 0.01 || paid > 100) throw new ValidationError('Paid daily cap must be between $0.01 and $100.')
          caps.paidDailyUsd = Number(paid.toFixed(2))
        }
        if (free !== undefined) {
          if (!Number.isInteger(free) || free < 1 || free > 100000) throw new ValidationError('Free daily request cap must be a whole number of at least 1.')
          caps.freeDailyRequests = free
        }
        if (sends !== undefined) {
          if (!Number.isInteger(sends) || sends < 1 || sends > 200) throw new ValidationError('Per-inbox daily send cap must be a whole number between 1 and 200.')
          caps.perInboxDailySends = sends
        }
        if (bounce !== undefined) {
          if (bounce <= 0 || bounce > 1) throw new ValidationError('Bounce-rate auto-pause threshold must be between 0.01 and 1.')
          caps.bounceRateAutoPause = bounce
        }
        appendAudit(db, {
          actor: owner,
          action: 'control.caps.updated',
          detail: `Caps: paid $${caps.paidDailyUsd}/day, free ${caps.freeDailyRequests} req/day, ${caps.perInboxDailySends} sends/inbox/day, bounce ${(caps.bounceRateAutoPause * 100).toFixed(1)}%`,
          meta: { ...caps },
        })
        return caps
      })
    }
    case 'control.resetAutoPause': {
      ownerControl(ctx, payload)
      return ctx.store.mutate((db) => {
        assertPermission(owner, 'control.automation')
        const target = str(payload, 'target') || 'all'
        if (target === 'sends' || target === 'all') delete db.settings.autoPause.sends
        if (target === 'llm' || target === 'all') delete db.settings.autoPause.llm
        appendAudit(db, {
          actor: owner,
          action: 'control.auto_pause.reset',
          detail: `Auto-pause cleared (${target})`,
        })
        return db.settings.autoPause
      })
    }
    case 'control.takeover': {
      return ctx.store.mutate((db) => {
        assertPermission(owner, 'control.takeover')
        const record = requireRecord(db, reqStr(payload, 'recordId'))
        record.takeover = { active: true, since: new Date().toISOString(), by: owner.role }
        const cancelled = cancelPendingApprovals(db, record.id, 'Take Over — AI silenced on this conversation', owner)
        addTimeline(db, record, {
          type: 'takeover_on',
          title: 'Human Take Over — AI silenced',
          detail: `AI will not classify, draft or send on this conversation until the owner re-enables it. ${cancelled} pending draft(s) cancelled.`,
          actor: owner,
        })
        appendAudit(db, {
          actor: owner,
          action: 'control.takeover.on',
          target: record.id,
          detail: `Take Over enabled; ${cancelled} pending drafts cancelled`,
        })
        return { takeover: record.takeover }
      })
    }
    case 'control.releaseTakeover': {
      return ctx.store.mutate((db) => {
        assertPermission(owner, 'control.takeover')
        const record = requireRecord(db, reqStr(payload, 'recordId'))
        if (record.takeover) record.takeover.active = false
        addTimeline(db, record, {
          type: 'takeover_off',
          title: 'Take Over released — AI re-enabled by owner',
          detail: 'The AI may act on new replies for this conversation again.',
          actor: owner,
        })
        appendAudit(db, {
          actor: owner,
          action: 'control.takeover.off',
          target: record.id,
          detail: 'Take Over released',
        })
        return { takeover: record.takeover }
      })
    }

    // ---- Approvals -----------------------------------------------------------------
    case 'approval.approve': {
      const res = await approve(ctx, owner, reqStr(payload, 'id'), {
        body: typeof payload.body === 'string' ? payload.body : undefined,
      })
      return res
    }
    case 'approval.reject':
      return rejectApproval(ctx, owner, reqStr(payload, 'id'), str(payload, 'reason') || undefined)
    case 'approval.markManualSent':
      return markManualSent(ctx, owner, reqStr(payload, 'id'))

    // ---- Inbox (manual) ------------------------------------------------------------
    case 'inbox.logReply': {
      return logManualReply(ctx, {
        recordId: str(payload, 'recordId') || undefined,
        from: str(payload, 'from') || undefined,
        subject: str(payload, 'subject') || undefined,
        body: reqStr(payload, 'body'),
      })
    }

    // ---- Human payment operations --------------------------------------------------
    case 'payment.markGreySent':
      return markGreyInstructionsSent(ctx, payment, reqStr(payload, 'recordId'))
    case 'payment.markPaid': {
      const res = await markPaidVerified(ctx, payment, reqStr(payload, 'recordId'), {
        amountUsd: (payload.amountUsd as string | number) ?? '',
        reference: str(payload, 'reference'),
        paidDate: str(payload, 'paidDate'),
        note: str(payload, 'note'),
      })
      return { recordId: res.record.id, status: res.record.status, researchError: res.researchError }
    }

    // ---- Human quality review ------------------------------------------------------
    case 'quality.save':
      return saveQualityChecklist(ctx, owner, reqStr(payload, 'recordId'), {
        checklist: (payload.checklist as Record<string, { checked: boolean; verdict?: 'pass' | 'flag'; note?: string }>) ?? {},
        notes: typeof payload.notes === 'string' ? payload.notes : undefined,
      })
    case 'quality.approve':
      return approveQuality(ctx, owner, reqStr(payload, 'recordId'), typeof payload.notes === 'string' ? payload.notes : undefined)
    case 'quality.sendBack':
      return sendBackQuality(ctx, owner, reqStr(payload, 'recordId'), reqStr(payload, 'note'))

    // ---- Human delivery ------------------------------------------------------------
    case 'delivery.markDelivered':
      return markDelivered(ctx, delivery, reqStr(payload, 'recordId'), {
        method: reqStr(payload, 'method'),
        recipientEmail: reqStr(payload, 'recipientEmail'),
        files: Array.isArray(payload.files) ? (payload.files as string[]) : [],
        note: str(payload, 'note'),
      })
    case 'record.close':
      return closeRecord(ctx, owner, reqStr(payload, 'recordId'))
    case 'record.sideStatus': {
      const status = str(payload, 'status')
      if (status !== 'declined' && status !== 'opted_out' && status !== 'disputed' && status !== 'cancelled') {
        throw new ValidationError('Invalid side status.')
      }
      return setSideStatus(ctx, owner, reqStr(payload, 'recordId'), status, reqStr(payload, 'reason'))
    }
    case 'record.flagProblem':
      return flagProblem(ctx, owner, reqStr(payload, 'recordId'), reqStr(payload, 'detail'))

    // ---- Escalations, suppression, alerts -------------------------------------------
    case 'escalation.resolve':
      await resolveEscalation(ctx, owner, reqStr(payload, 'id'), reqStr(payload, 'resolution'))
      return { ok: true }
    case 'suppression.add':
      return ctx.store.mutate((db) => {
        const type = str(payload, 'type') === 'domain' ? 'domain' : 'email'
        const value = reqStr(payload, 'value')
        const entry = addSuppression(db, owner, {
          type,
          value,
          reason: 'manual',
          permanent: false,
          note: str(payload, 'note') || 'Added manually from Suppression page',
        })
        appendAudit(db, {
          actor: owner,
          action: 'suppression.added',
          target: entry.id,
          detail: `${entry.type} ${entry.normalized} added manually`,
        })
        return entry
      })
    case 'suppression.remove':
      return ctx.store.mutate((db) => {
        const id = reqStr(payload, 'id')
        removeSuppression(db, owner, id)
        appendAudit(db, { actor: owner, action: 'suppression.removed', target: id, detail: 'Manual suppression removed by owner' })
        return { ok: true }
      })
    case 'alerts.markAllRead':
      return ctx.store.mutate((db) => {
        for (const a of db.alerts) a.read = true
        return { ok: true }
      })

    // ---- Orchestrator / Mock Lab ----------------------------------------------------
    case 'tick':
      return tick(ctx)
    case 'mock.seed':
      return seedMockProspects(ctx)
    case 'mock.tick':
      return tick(ctx)
    case 'mock.simulateReply':
      return simulateReply(ctx, { recordId: reqStr(payload, 'recordId'), text: reqStr(payload, 'text'), subject: str(payload, 'subject') || undefined })
    case 'mock.acceptQuote':
      return simulateQuoteAcceptance(ctx, reqStr(payload, 'recordId'))
    case 'mock.completeResearch':
      return completeMockResearch(ctx, reqStr(payload, 'recordId'))
    case 'mock.bounce':
      await simulateBounce(ctx, reqStr(payload, 'recordId'))
      return { ok: true }
    case 'mock.complaint':
      await simulateComplaint(ctx, reqStr(payload, 'recordId'))
      return { ok: true }
    case 'mock.reset':
      await resetMockData(ctx)
      return { ok: true }

    default:
      throw new ValidationError(`Unknown action: ${action}`, 'UNKNOWN_ACTION')
  }
}

export const ROLE_OPTIONS: { value: Role; label: string }[] = [
  ...AGENT_ROLES.map((r) => ({ value: r as Role, label: r })),
  { value: 'system:engine1', label: 'system:engine1' },
  { value: 'system', label: 'system' },
  { value: 'human:owner', label: 'human:owner' },
  { value: 'human:payment_coordinator', label: 'human:payment_coordinator' },
  { value: 'human:delivery_coordinator', label: 'human:delivery_coordinator' },
]
