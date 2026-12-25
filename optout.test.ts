import test from 'node:test'
import assert from 'node:assert/strict'
import { approve } from '../lib/engine/approvals'
import { handleInbound } from '../lib/engine/agents/conversation'
import { actors } from '../lib/engine/permissions'
import { requireRecord } from '../lib/engine/records'
import { addSuppression, removeSuppression } from '../lib/engine/suppression'
import { db, makeApp, pendingApprovals, seedAndContact, seedProspects } from './helpers'

test('suppression is checked BEFORE a record is created', async () => {
  const app = await makeApp()
  await app.store.mutate((d) => {
    addSuppression(d, actors.conversation, {
      type: 'email',
      value: 'hello@alderfinch.example',
      reason: 'opt_out',
      permanent: true,
      note: 'Pre-suppressed before prospecting',
    })
  })
  const seeded = await seedProspects(app)
  assert.equal(seeded.created, 7)
  assert.equal(seeded.skippedSuppressed, 1)
  const d = await db(app)
  assert.equal(d.records.some((r) => r.company.contactEmail === 'hello@alderfinch.example'), false)
  assert.ok(d.audit.some((a) => a.action === 'prospect.skipped_suppressed'))
})

test('opt-out is suppressed permanently, recorded, and produces ZERO sends', async () => {
  const app = await makeApp()
  const { record } = await seedAndContact(app)

  // A pending FAQ draft exists before the opt-out arrives.
  await handleInbound(app, { recordId: record.id, body: 'How long does delivery take?' })
  let d = await db(app)
  const faq = d.approvals.find((a) => a.kind === 'faq_reply' && a.status === 'pending')
  assert.ok(faq, 'FAQ draft should be pending')
  const outboundBefore = d.messages.filter((m) => m.direction === 'outbound').length
  assert.equal(outboundBefore, 1)

  const res = await handleInbound(app, {
    recordId: record.id,
    body: 'No thanks. Please unsubscribe me and do not contact me again.',
    transport: 'test',
  })
  assert.equal(res.classification, 'opt_out')
  assert.equal(res.suppressed, true)
  assert.equal(res.approvalId, undefined)

  d = await db(app)
  const rec = requireRecord(d, record.id)
  assert.equal(rec.status, 'opted_out')
  assert.ok(rec.consent?.optedOutAt)
  assert.equal(rec.consent?.suppressionReason, 'opt_out')

  const sup = d.suppression.find((s) => s.normalized === rec.company.contactEmail.toLowerCase())
  assert.ok(sup)
  assert.equal(sup?.reason, 'opt_out')
  assert.equal(sup?.permanent, true)

  // The earlier FAQ draft was superseded and can never send.
  const afterFaq = d.approvals.find((a) => a.id === faq.id)
  assert.equal(afterFaq?.status, 'superseded')
  await assert.rejects(() => approve(app, actors.owner, faq!.id), /pending drafts can be approved/)

  // No new draft, no send of any kind after the opt-out.
  assert.equal(d.messages.filter((m) => m.direction === 'outbound').length, outboundBefore)
  assert.equal((await pendingApprovals(app, record.id)).length, 0)
  assert.ok(d.audit.some((a) => a.action === 'consent.opt_out'))
  assert.ok(d.alerts.some((a) => a.type === 'reply_received' && a.recordId === record.id))

  // Suppression is permanent: even the owner cannot remove an opt-out.
  await assert.rejects(
    () => app.store.mutate((x) => removeSuppression(x, actors.owner, sup!.id)),
    /cannot be removed/,
  )
  // And the suppressed contact can never be re-created by prospecting.
  const again = await seedProspects(app)
  assert.equal(again.created, 0)
})

test('hostile/legal reply suppresses, escalates, and sends nothing', async () => {
  const app = await makeApp()
  const { record } = await seedAndContact(app)
  await handleInbound(app, { recordId: record.id, body: 'Can you share pricing?' })
  const res = await handleInbound(app, {
    recordId: record.id,
    body: 'Stop emailing us. Our lawyer will contact you about GDPR compliance if this continues.',
  })
  assert.equal(res.classification, 'hostile_legal')
  assert.equal(res.suppressed, true)
  assert.ok(res.escalationId)
  const d = await db(app)
  const rec = requireRecord(d, record.id)
  assert.equal(rec.status, 'responded')
  assert.ok(rec.escalated)
  assert.ok(d.suppression.some((s) => s.normalized === rec.company.contactEmail.toLowerCase() && s.reason === 'hostile_legal'))
  const esc = d.escalations.find((e) => e.id === res.escalationId)
  assert.equal(esc?.reason, 'hostile_legal')
  assert.equal(esc?.status, 'open')
  assert.equal(d.messages.filter((m) => m.direction === 'outbound').length, 1, 'only the original outreach was sent')
  assert.equal(d.approvals.filter((a) => a.status === 'pending' && a.recordId === record.id).length, 0)
  assert.ok(d.alerts.some((a) => a.type === 'escalation'))
})
