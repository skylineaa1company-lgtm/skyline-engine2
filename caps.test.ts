import test from 'node:test'
import assert from 'node:assert/strict'
import { approve } from '../lib/engine/approvals'
import { run as runProspecting } from '../lib/engine/agents/prospecting'
import { dispatchAction } from '../lib/engine/actions'
import { assertLlmBudget, getUsage } from '../lib/engine/budget'
import { actors } from '../lib/engine/permissions'
import { db, fileSources, makeApp, SOURCE_A, seedProspects } from './helpers'
import { dayKey } from '../lib/engine/util'

test('paid LLM cap: $2.00/day blocks paid calls BEFORE the call and auto-pauses', async () => {
  const app = await makeApp({
    APP_MODE: 'live',
    LLM_PROVIDER: 'openai',
    LLM_API_KEY: 'sk-test-secret-key-1234567890',
    LLM_MODEL_FAST: 'gpt-test-fast',
    LLM_MODEL_SALES: 'gpt-test-sales',
  })
  assert.equal(app.cfg.llm.active, true)
  assert.equal(app.cfg.llm.paid, true)
  const today = dayKey(new Date())

  // Direct guard: at the limit, before any call.
  const err = await app.store.mutate((d) => {
    getUsage(d, today).llmPaidSpendUsd = 2.0
    try {
      assertLlmBudget(d, { paid: true, estimatedCostUsd: 0.02 })
      return null
    } catch (e) {
      return e
    }
  })
  assert.equal((err as { code?: string }).code, 'CAP_REACHED')
  assert.equal((err as { cap?: string }).cap, 'paid_daily_usd')

  // Through the prospecting agent: record created, no draft, no network call, cap persisted.
  await fileSources(app, [SOURCE_A])
  const res = await runProspecting(app)
  assert.equal(res.capBlocked, true)
  assert.equal(res.drafts.length, 0)
  const d = await db(app)
  assert.equal(d.approvals.length, 0)
  assert.equal(getUsage(d, today).llmPaidSpendUsd, 2.0, 'no extra spend recorded')
  assert.ok(d.settings.autoPause.llm)
  assert.match(d.settings.autoPause.llm!.reason, /Paid LLM daily cap/)
  assert.ok(d.alerts.some((a) => a.type === 'cap_reached'))
  assert.equal(d.audit.some((a) => a.action === 'llm.call'), false, 'no paid call was made')
  assert.equal(JSON.stringify(d).includes('sk-test-secret-key-1234567890'), false)
})

test('free-provider daily request cap blocks free calls and auto-pauses', async () => {
  const app = await makeApp({
    APP_MODE: 'live',
    LLM_PROVIDER: 'groq',
    LLM_API_KEY: 'gsk_test_secret_value_12345',
  })
  assert.equal(app.cfg.llm.active, true)
  assert.equal(app.cfg.llm.paid, false)
  const today = dayKey(new Date())

  await app.store.mutate((d) => {
    d.settings.caps.freeDailyRequests = 1
    getUsage(d, today).llmFreeRequests = 1
  })

  await fileSources(app, [SOURCE_A])
  const res = await runProspecting(app)
  assert.equal(res.capBlocked, true)
  assert.equal(res.drafts.length, 0)
  const d = await db(app)
  assert.ok(d.settings.autoPause.llm)
  assert.match(d.settings.autoPause.llm!.reason, /Free-provider daily request cap/)
  assert.ok(d.alerts.some((a) => a.type === 'cap_reached'))
  assert.equal(getUsage(d, today).llmFreeRequests, 1, 'request count unchanged')
  assert.equal(d.audit.some((a) => a.action === 'llm.call'), false)
})

test('per-inbox daily send cap blocks at the limit and auto-pauses sending', async () => {
  const app = await makeApp()
  const seeded = await seedProspects(app)
  await dispatchAction(app, 'control.setCaps', { perInboxDailySends: 1 })

  await approve(app, actors.owner, seeded.drafts[0].approvalId)

  await assert.rejects(
    () => approve(app, actors.owner, seeded.drafts[1].approvalId),
    (e: unknown) => (e as { code?: string }).code === 'CAP_REACHED' && (e as { cap?: string }).cap === 'per_inbox_daily_sends',
  )
  let d = await db(app)
  assert.equal(d.messages.filter((m) => m.direction === 'outbound').length, 1)
  assert.equal(d.approvals.find((a) => a.id === seeded.drafts[1].approvalId)?.status, 'pending', 'blocked draft stays pending')
  assert.ok(d.settings.autoPause.sends)
  assert.match(d.settings.autoPause.sends!.reason, /Per-inbox daily send cap/)
  assert.ok(d.alerts.some((a) => a.type === 'cap_reached' && /send cap/i.test(a.title)))
  assert.equal(Object.values(d.usage[dayKey(new Date())].sendsByInbox).reduce((a, b) => a + b, 0), 1)

  // Still blocked after clearing auto-pause, because the daily cap itself is reached.
  await dispatchAction(app, 'control.resetAutoPause', { target: 'sends' })
  await assert.rejects(
    () => approve(app, actors.owner, seeded.drafts[2].approvalId),
    (e: unknown) => (e as { cap?: string }).cap === 'per_inbox_daily_sends',
  )
  d = await db(app)
  assert.equal(d.messages.filter((m) => m.direction === 'outbound').length, 1)
})

test('caps are validated and cannot be set to nonsense', async () => {
  const app = await makeApp()
  await assert.rejects(() => dispatchAction(app, 'control.setCaps', { paidDailyUsd: 500 }), /between/)
  await assert.rejects(() => dispatchAction(app, 'control.setCaps', { perInboxDailySends: 0 }), /between 1 and 200/)
  await assert.rejects(() => dispatchAction(app, 'control.setCaps', { freeDailyRequests: 0 }), /at least 1/)
  await assert.rejects(() => dispatchAction(app, 'control.setCaps', { bounceRateAutoPause: 0 }), /between/)
})
