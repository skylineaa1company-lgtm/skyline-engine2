import test from 'node:test'
import assert from 'node:assert/strict'
import { approve } from '../lib/engine/approvals'
import { handleInbound } from '../lib/engine/agents/conversation'
import { run as runProspecting } from '../lib/engine/agents/prospecting'
import { dispatchAction } from '../lib/engine/actions'
import { actors } from '../lib/engine/permissions'
import { requireRecord } from '../lib/engine/records'
import { db, makeApp, pendingApprovals, seedAndContact, seedProspects } from './helpers'

const isPaused = (e: unknown) => (e as { code?: string }).code === 'PAUSED'
const outboundCount = async (app: Awaited<ReturnType<typeof makeApp>>) =>
  (await db(app)).messages.filter((m) => m.direction === 'outbound').length

test('Pause All: stops the whole team instantly, and resume restores it', async () => {
  const app = await makeApp()
  const seeded = await seedProspects(app)
  await dispatchAction(app, 'control.pauseAll', { value: true })

  await assert.rejects(() => approve(app, actors.owner, seeded.drafts[0].approvalId), isPaused)
  const skipped = await runProspecting(app)
  assert.match(skipped.skipped ?? '', /Pause All/)
  let d = await db(app)
  assert.equal(d.messages.filter((m) => m.direction === 'outbound').length, 0)
  assert.equal(d.approvals.filter((a) => a.status === 'pending').length, 8, 'drafts remain queued while paused')

  await dispatchAction(app, 'control.pauseAll', { value: false })
  await approve(app, actors.owner, seeded.drafts[0].approvalId)
  assert.equal(await outboundCount(app), 1)

  // Inbound while paused: recorded + alerted, but the team drafts and sends nothing.
  await dispatchAction(app, 'control.pauseAll', { value: true })
  const res = await handleInbound(app, { recordId: seeded.drafts[0].recordId, body: 'How much does it cost?' })
  assert.equal(res.action, 'held_paused')
  assert.equal(await outboundCount(app), 1)
  d = await db(app)
  assert.equal(d.approvals.filter((a) => a.status === 'pending').length, 7)
  assert.ok(d.alerts.some((a) => a.type === 'reply_received' && a.recordId === seeded.drafts[0].recordId))
})

test('per-agent pause stops only that agent', async () => {
  const app = await makeApp()
  const { record } = await seedAndContact(app)

  await dispatchAction(app, 'control.pauseAgent', { agent: 'conversation', paused: true })
  let res = await handleInbound(app, { recordId: record.id, body: 'How long does delivery take?' })
  assert.equal(res.action, 'held_paused')
  assert.equal((await pendingApprovals(app, record.id)).length, 0)

  // Other agents are unaffected: prospecting pause only blocks prospecting.
  await dispatchAction(app, 'control.pauseAgent', { agent: 'prospecting', paused: true })
  const skipped = await runProspecting(app)
  assert.match(skipped.skipped ?? '', /paused/i)
  await dispatchAction(app, 'control.pauseAgent', { agent: 'prospecting', paused: false })
  await dispatchAction(app, 'control.pauseAgent', { agent: 'conversation', paused: false })

  res = await handleInbound(app, { recordId: record.id, body: 'How long does delivery take?' })
  let pending = await pendingApprovals(app, record.id)
  assert.equal(pending.length, 1)
  assert.equal(pending[0].agent, 'conversation')

  // Pausing the owning agent blocks the approved send; resuming lets it through.
  await dispatchAction(app, 'control.pauseAgent', { agent: 'conversation', paused: true })
  await assert.rejects(() => approve(app, actors.owner, pending[0].id), isPaused)
  assert.equal(await outboundCount(app), 1)
  await dispatchAction(app, 'control.pauseAgent', { agent: 'conversation', paused: false })
  await approve(app, actors.owner, pending[0].id)
  assert.equal(await outboundCount(app), 2)
})

test('Take Over silences the AI on one conversation until the owner re-enables it', async () => {
  const app = await makeApp()
  const { record } = await seedAndContact(app)

  await dispatchAction(app, 'control.takeover', { recordId: record.id })
  let res = await handleInbound(app, { recordId: record.id, body: 'Can you tell me more about pricing?' })
  assert.equal(res.action, 'takeover_silent')
  let d = await db(app)
  assert.equal(d.approvals.filter((a) => a.recordId === record.id && a.status === 'pending').length, 0)
  assert.equal(await outboundCount(app), 1)
  assert.equal(requireRecord(d, record.id).takeover?.active, true)

  await dispatchAction(app, 'control.releaseTakeover', { recordId: record.id })
  res = await handleInbound(app, { recordId: record.id, body: 'How long does delivery take?' })
  let pending = await pendingApprovals(app, record.id)
  assert.equal(pending.length, 1, 'AI drafts again after Take Over is released')

  await dispatchAction(app, 'control.takeover', { recordId: record.id })
  await assert.rejects(() => approve(app, actors.owner, pending[0].id))
  assert.equal(await outboundCount(app), 1)
  d = await db(app)
  assert.equal(d.approvals.find((a) => a.id === pending[0].id)?.status, 'superseded')
})

test('approval mode C (paused): nothing sends and agents do not run', async () => {
  const app = await makeApp()
  const seeded = await seedProspects(app)
  await dispatchAction(app, 'control.setApprovalMode', { mode: 'C' })
  await assert.rejects(() => approve(app, actors.owner, seeded.drafts[0].approvalId), isPaused)
  const skipped = await runProspecting(app)
  assert.match(skipped.skipped ?? '', /mode C/i)
  assert.equal(await outboundCount(app), 0)

  await dispatchAction(app, 'control.setApprovalMode', { mode: 'A' })
  await approve(app, actors.owner, seeded.drafts[0].approvalId)
  assert.equal(await outboundCount(app), 1)
})
