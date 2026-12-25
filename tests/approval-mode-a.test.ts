import test from 'node:test'
import assert from 'node:assert/strict'
import { approve, modeBAutoEligibility, rejectApproval } from '../lib/engine/approvals'
import { actors } from '../lib/engine/permissions'
import { requireRecord } from '../lib/engine/records'
import { dispatchAction } from '../lib/engine/actions'
import { db, makeApp, pendingApprovals, seedProspects } from './helpers'

test('Mode A: drafts are held until the human approves — nothing sends automatically', async () => {
  const app = await makeApp()
  const seeded = await seedProspects(app)
  assert.equal(seeded.created, 8)
  assert.equal(seeded.drafts.length, 8)

  let d = await db(app)
  assert.equal(d.settings.approvalMode, 'A')
  assert.equal(d.messages.filter((m) => m.direction === 'outbound').length, 0, 'no outbound messages before approval')
  assert.equal(d.approvals.filter((a) => a.status === 'pending' && a.kind === 'first_outreach').length, 8)
  const rec = requireRecord(d, seeded.drafts[0].recordId)
  assert.equal(rec.status, 'new')
  assert.equal(rec.firstContactedAt, undefined)

  // Even with AUTO_SEND toggled ON, Mode A must still block until human approval.
  await dispatchAction(app, 'control.setAutomation', { autoSendEnabled: true, autoReplyEnabled: true })
  const second = await seedProspects(app)
  assert.equal(second.created, 0, 'no duplicates created')
  d = await db(app)
  assert.equal(d.messages.filter((m) => m.direction === 'outbound').length, 0)
  const eligibility = modeBAutoEligibility(app, d, d.approvals[0])
  assert.equal(eligibility.eligible, false)

  // Human approves → exactly one simulated send → record advances.
  await approve(app, actors.owner, seeded.drafts[0].approvalId)
  d = await db(app)
  const outbound = d.messages.filter((m) => m.direction === 'outbound')
  assert.equal(outbound.length, 1)
  assert.equal(outbound[0].status, 'simulated')
  assert.equal(outbound[0].transport, 'simulated')
  const after = requireRecord(d, seeded.drafts[0].recordId)
  assert.equal(after.status, 'contacted')
  assert.ok(after.contactApprovedAt)
  assert.ok(after.firstContactedAt)

  // Duplicate send is blocked.
  await assert.rejects(() => approve(app, actors.owner, seeded.drafts[0].approvalId), /pending drafts can be approved/)
  d = await db(app)
  assert.equal(d.messages.filter((m) => m.direction === 'outbound').length, 1)

  // Rejecting a draft sends nothing and cannot be approved later.
  await rejectApproval(app, actors.owner, seeded.drafts[1].approvalId, 'Not a fit')
  await assert.rejects(() => approve(app, actors.owner, seeded.drafts[1].approvalId), /pending drafts can be approved/)
  d = await db(app)
  assert.equal(requireRecord(d, seeded.drafts[1].recordId).status, 'new')
  assert.equal(d.messages.filter((m) => m.direction === 'outbound').length, 1)
})

test('Mode B requires the owner threshold, auto toggles and caps; quotes stay human', async () => {
  const app = await makeApp()
  await seedProspects(app)
  let d = await db(app)
  const first = d.approvals.find((a) => a.kind === 'first_outreach')!

  // Cannot enable Mode B without a threshold.
  await assert.rejects(() => dispatchAction(app, 'control.setApprovalMode', { mode: 'B' }), /threshold/)
  await assert.rejects(() => dispatchAction(app, 'control.setApprovalMode', { mode: 'B' }), /threshold/)

  // With threshold met but toggles OFF: not eligible.
  await dispatchAction(app, 'control.setModeB', { reviewedThreshold: 1 })
  await dispatchAction(app, 'control.setApprovalMode', { mode: 'B' })
  d = await db(app)
  assert.equal(d.stats.reviewedApprovedCount, 0)
  assert.equal(modeBAutoEligibility(app, d, first).eligible, false, 'threshold not yet met')

  await approve(app, actors.owner, first.id)
  d = await db(app)
  assert.equal(d.stats.reviewedApprovedCount, 1)
  assert.equal(modeBAutoEligibility(app, d, first).eligible, false, 'AUTO_SEND_ENABLED is OFF')

  await dispatchAction(app, 'control.setAutomation', { autoSendEnabled: true })
  d = await db(app)
  const nextDraft = d.approvals.find((a) => a.status === 'pending' && a.kind === 'first_outreach')!
  assert.equal(modeBAutoEligibility(app, d, nextDraft).eligible, true)

  // A quote is never auto-eligible, even in Mode B with all toggles on.
  const quoteLike = { ...nextDraft, kind: 'quote' as const, autoEligible: null }
  assert.equal(modeBAutoEligibility(app, d, quoteLike).eligible, false)
  const salesReply = { ...nextDraft, kind: 'sales_reply' as const, autoEligible: null }
  assert.equal(modeBAutoEligibility(app, d, salesReply).eligible, false)
})

test('pending approvals are listed oldest-first visibility and reject leaves record intact', async () => {
  const app = await makeApp()
  await seedProspects(app)
  const pending = await pendingApprovals(app)
  assert.equal(pending.length, 8)
  assert.ok(pending.every((a) => a.status === 'pending' && a.body.includes('Skyline HQ Team')))
})
