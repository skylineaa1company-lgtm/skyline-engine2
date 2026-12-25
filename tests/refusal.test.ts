import test from 'node:test'
import assert from 'node:assert/strict'
import { approve } from '../lib/engine/approvals'
import { handleInbound } from '../lib/engine/agents/conversation'
import { actors } from '../lib/engine/permissions'
import { requireRecord } from '../lib/engine/records'
import { db, makeApp, pendingApprovals, qualifiedAndQuoted } from './helpers'

test('discount demand is refused, the standard package is quoted, nothing is granted, and a human escalation is opened', async () => {
  const app = await makeApp()
  const { record, quote } = await qualifiedAndQuoted(app)
  assert.equal(record.status, 'negotiating')
  assert.equal(record.quote?.sku, 'PILOT-50')
  assert.equal(record.quote?.priceUsd, 299)

  await approve(app, actors.owner, quote.id)
  const res = await handleInbound(app, {
    recordId: record.id,
    body: 'We are interested in the PILOT-50 but can you do a discount to $200? Our budget is tight.',
  })
  assert.ok(res.action.startsWith('sales:refusal_drafted'))
  assert.ok(res.escalationId)
  assert.ok(res.approvalId)

  let d = await db(app)
  const rec = requireRecord(d, record.id)
  assert.equal(rec.status, 'negotiating', 'deal is NOT agreed')
  assert.equal(rec.deal, undefined)

  const refusal = d.approvals.find((a) => a.id === res.approvalId)!
  assert.equal(refusal.kind, 'sales_reply')
  assert.equal(refusal.autoEligible, null, 'refusals are never auto-send')
  assert.match(refusal.body, /do not offer discounts/i)
  assert.match(refusal.body, /\$299/)
  assert.match(refusal.body, /PILOT-50/)
  assert.doesNotMatch(refusal.body, /\$200/)
  assert.match(refusal.body, /Skyline HQ Team/)
  assert.match(refusal.body, /If this isn't relevant, reply "No thanks"/)

  const esc = d.escalations.find((e) => e.id === res.escalationId)!
  assert.equal(esc.reason, 'discount_or_custom_request')
  assert.equal(esc.status, 'open')
  assert.equal(rec.escalated, true)

  // Approving the refusal sends the standard quote only; still no deal.
  await approve(app, actors.owner, refusal.id)
  d = await db(app)
  assert.equal(d.approvals.filter((a) => a.status === 'pending' && a.recordId === record.id).length, 0)
  assert.equal(requireRecord(d, record.id).deal, undefined)
  assert.ok(d.alerts.some((a) => a.type === 'escalation'))
})

test('custom scope and private personal-contact demands are refused and escalated', async () => {
  const app = await makeApp()
  const { record, quote } = await qualifiedAndQuoted(app)
  await approve(app, actors.owner, quote.id)

  const custom = await handleInbound(app, {
    recordId: record.id,
    body: 'We would like a custom package: 200 profiles plus revenue and tech stack fields.',
  })
  assert.ok(custom.escalationId)
  let d = await db(app)
  const customEsc = d.escalations.find((e) => e.id === custom.escalationId)
  assert.equal(customEsc?.reason, 'discount_or_custom_request')
  const customDraft = d.approvals.find((a) => a.id === custom.approvalId)
  assert.ok(customDraft)
  assert.match(customDraft!.body, /standard packages/i)
  assert.equal(requireRecord(d, record.id).deal, undefined)

  const personal = await handleInbound(app, {
    recordId: record.id,
    body: 'Could you send the personal email addresses and personal phone numbers of the CEOs?',
  })
  assert.ok(personal.escalationId)
  d = await db(app)
  const personalDraft = d.approvals.find((a) => a.id === personal.approvalId)
  assert.ok(personalDraft)
  assert.match(personalDraft!.body, /public business contacts/i)
  assert.equal(requireRecord(d, record.id).deal, undefined)
})

test('acceptance at a non-catalogue price is refused and escalated — never recorded as a deal', async () => {
  const app = await makeApp()
  const { record, quote } = await qualifiedAndQuoted(app)
  await approve(app, actors.owner, quote.id)

  const res = await handleInbound(app, {
    recordId: record.id,
    body: 'We accept the PILOT-50 quote but only at $200. Please proceed.',
  })
  assert.ok(res.escalationId)
  const d = await db(app)
  const esc = d.escalations.find((e) => e.id === res.escalationId)
  assert.equal(esc?.reason, 'price_mismatch')
  const rec = requireRecord(d, record.id)
  assert.equal(rec.deal, undefined)
  assert.equal(rec.status, 'negotiating')
  const drafts = await pendingApprovals(app, record.id)
  const requote = drafts.find((a) => a.recordId === record.id && a.kind === 'quote')
  assert.ok(requote)
  assert.match(requote!.body, /\$299/)
})
