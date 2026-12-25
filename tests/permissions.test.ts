import test from 'node:test'
import assert from 'node:assert/strict'
import { AGENT_FORBIDDEN, can, PERMISSION_MATRIX } from '../lib/engine/permissions'
import { verifyAuditChain } from '../lib/engine/audit'
import { approve } from '../lib/engine/approvals'
import { actors } from '../lib/engine/permissions'
import { db, makeApp, seedProspects } from './helpers'
import { dispatchAction } from '../lib/engine/actions'

test('permission matrix: agents can never contact incorrectly, mark paid, release research, or mark delivered', () => {
  for (const { role, permission } of AGENT_FORBIDDEN) {
    assert.equal(can(role, permission), false, `${role} must not have ${permission}`)
  }
  assert.equal(can('agent:prospecting', 'message.send'), false)
  assert.equal(can('agent:prospecting', 'prospect.create'), true)
  assert.equal(can('agent:conversation', 'message.send'), true)
  assert.equal(can('agent:conversation', 'payment.mark_paid'), false)
  assert.equal(can('agent:sales', 'deal.record'), true)
  assert.equal(can('agent:sales', 'payment.mark_paid'), false)
  assert.equal(can('agent:order_prep', 'order.prepare'), true)
  assert.equal(can('agent:order_prep', 'research.start'), false)
  assert.equal(can('system:engine1', 'research.start'), true)
  assert.equal(can('system:engine1', 'payment.mark_paid'), false)

  assert.equal(can('human:payment_coordinator', 'payment.mark_paid'), true)
  assert.equal(can('human:owner', 'payment.mark_paid'), false)
  assert.equal(can('human:delivery_coordinator', 'delivery.mark_delivered'), true)
  assert.equal(can('human:owner', 'delivery.mark_delivered'), false)
  assert.equal(can('human:owner', 'approval.decide'), true)
  assert.equal(can('agent:sales', 'approval.decide'), false)
  assert.equal(can('human:payment_coordinator', 'delivery.mark_delivered'), false)

  // Sanity: every role has an explicit row.
  for (const role of Object.keys(PERMISSION_MATRIX)) {
    assert.ok(Array.isArray(PERMISSION_MATRIX[role as keyof typeof PERMISSION_MATRIX]))
  }
})

test('audit log is hash-chained, append-only, and records every LLM call', async () => {
  const app = await makeApp()
  const seeded = await seedProspects(app)
  let d = await db(app)
  assert.ok(d.audit.length > 0)
  assert.equal(verifyAuditChain(d).ok, true)

  const llmCalls = d.audit.filter((a) => a.action === 'llm.call')
  assert.equal(llmCalls.length, seeded.created)
  for (const call of llmCalls) {
    assert.equal(call.meta?.provider, 'mock')
    assert.equal(call.meta?.requestCount, 1)
    assert.equal(call.meta?.costUsd, 0)
    assert.ok(call.meta?.model)
  }

  await approve(app, actors.owner, seeded.drafts[0].approvalId)
  await dispatchAction(app, 'control.pauseAll', { value: true })
  await dispatchAction(app, 'control.pauseAll', { value: false })
  d = await db(app)
  assert.equal(verifyAuditChain(d).ok, true)
  assert.ok(d.audit.some((a) => a.action === 'approval.approved'))
  assert.ok(d.audit.some((a) => a.action === 'message.sent'))
  assert.ok(d.audit.some((a) => a.action === 'control.pause_all.on'))
  assert.ok(d.audit.some((a) => a.action === 'control.pause_all.off'))

  // Tamper detection: editing an earlier entry breaks the chain.
  d.audit[1].detail = 'tampered'
  assert.equal(verifyAuditChain(d).ok, false)
})
