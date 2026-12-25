import test from 'node:test'
import assert from 'node:assert/strict'
import { approve } from '../lib/engine/approvals'
import { handleInbound } from '../lib/engine/agents/conversation'
import {
  STOP_FOOTER,
  findLinks,
  hasStopFooter,
  validateOutboundMessage,
} from '../lib/engine/messaging'
import { firstOutreachTemplate } from '../lib/engine/templates'
import { actors } from '../lib/engine/permissions'
import { db, makeApp, pendingApprovals, seedProspects } from './helpers'

test('STOP footer is the exact final line of every outreach and sales message', async () => {
  const app = await makeApp()
  const seeded = await seedProspects(app)
  let d = await db(app)
  for (const a of d.approvals) {
    assert.ok(hasStopFooter(a.body), `${a.id} must end with the STOP footer`)
    assert.equal(a.body.trimEnd().split(STOP_FOOTER).pop(), '')
  }

  // Contact the first record, then trigger FAQ + Sales drafts on it.
  const recordId = seeded.drafts[0].recordId
  await approve(app, actors.owner, seeded.drafts[0].approvalId)
  await handleInbound(app, { recordId, body: 'How long does delivery take?' })
  await handleInbound(app, { recordId, body: 'We are interested in 50 profiles for UK fintech companies.' })
  const pending = await pendingApprovals(app, recordId)
  assert.equal(pending.length, 2, `expected FAQ + quote drafts, got ${pending.length}`)
  assert.deepEqual(pending.map((a) => a.kind).sort(), ['faq_reply', 'quote'])
  for (const a of pending) {
    assert.ok(hasStopFooter(a.body), `${a.id} (${a.kind}) must end with the STOP footer`)
    assert.equal(validateOutboundMessage({ subject: a.subject, body: a.body }).ok, true)
  }
  d = await db(app)
  assert.ok(d.approvals.every((a) => hasStopFooter(a.body)))
})

test('first cold email is plain text with no links for all four country tones', () => {
  const tones = [
    { name: 'US Agency', country: 'US' as const },
    { name: 'UK Agency', country: 'UK' as const },
    { name: 'CA Agency', country: 'CA' as const },
    { name: 'AU Agency', country: 'AU' as const },
  ]
  const bodies: string[] = []
  for (const c of tones) {
    const t = firstOutreachTemplate(c)
    const v = validateOutboundMessage(t)
    assert.equal(v.ok, true, `${c.country}: ${v.errors.join('; ')}`)
    assert.equal(findLinks(t.body).length, 0)
    assert.equal(findLinks(t.subject).length, 0)
    assert.ok(!/<\/?[a-z][^>]*>/i.test(t.body), 'plain text only')
    assert.ok(hasStopFooter(t.body))
    assert.match(t.body, /Skyline HQ Team/)
    assert.match(t.body, /self-service research platform plus a managed research service/)
    bodies.push(t.body)
  }
  // Country tone differences are real.
  assert.notEqual(bodies[0], bodies[1])
  assert.notEqual(bodies[1], bodies[2])
  assert.notEqual(bodies[2], bodies[3])
})

test('validator rejects links, HTML, missing footer, and human claims', () => {
  const footer = `\n\nBest regards,\nSkyline HQ Team\n\n${STOP_FOOTER}`
  assert.equal(validateOutboundMessage({ subject: 'Hello', body: `Hi${footer}` }).ok, true)

  const linked = validateOutboundMessage({ subject: 'Hello', body: `See https://skyline.example for details${footer}` })
  assert.equal(linked.ok, false)
  assert.ok(linked.errors.some((e) => /Links/.test(e)))

  const www = validateOutboundMessage({ subject: 'Hello', body: `Visit www.example.com${footer}` })
  assert.equal(www.ok, false)

  const html = validateOutboundMessage({ subject: 'Hello', body: `<p>Hi</p>${footer}` })
  assert.equal(html.ok, false)

  const noFooter = validateOutboundMessage({ subject: 'Hello', body: 'Hi — Skyline HQ Team' })
  assert.equal(noFooter.ok, false)
  assert.ok(noFooter.errors.some((e) => /footer/.test(e)))

  const humanClaim = validateOutboundMessage({ subject: 'Hello', body: `I am a real human, honest.${footer}` })
  assert.equal(humanClaim.ok, false)
  assert.ok(humanClaim.errors.some((e) => /human/i.test(e)))

  const noSignature = validateOutboundMessage({ subject: 'Hello', body: `Hi there\n\n${STOP_FOOTER}` })
  assert.equal(noSignature.ok, false)
  assert.ok(noSignature.errors.some((e) => /Skyline HQ Team/.test(e)))
})
