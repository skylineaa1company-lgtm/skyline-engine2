import test from 'node:test'
import assert from 'node:assert/strict'
import { approve } from '../lib/engine/approvals'
import { handleInbound } from '../lib/engine/agents/conversation'
import { actors } from '../lib/engine/permissions'
import { db, makeApp, pendingApprovals, seedAndContact } from './helpers'

test('"Are you a human or a bot?" gets an honest, immediate AI answer signed Skyline HQ Team', async () => {
  const app = await makeApp()
  const { record } = await seedAndContact(app)

  const res = await handleInbound(app, {
    recordId: record.id,
    subject: 'Re: Quick question',
    body: 'Before we reply properly — are you a human or a bot?',
  })
  assert.equal(res.classification, 'ai_identity')

  const pending = await pendingApprovals(app, record.id)
  assert.equal(pending.length, 1)
  const draft = pending[0]
  assert.equal(draft.kind, 'identity_reply')
  assert.equal(draft.autoEligible, 'identity')
  assert.match(draft.body, /AI-operated/i)
  assert.match(draft.body, /Skyline HQ Team/)
  assert.doesNotMatch(draft.body, /I am (a )?(real )?human/i)
  assert.match(draft.body, /If this isn't relevant, reply "No thanks"/)

  await approve(app, actors.owner, draft.id)
  const d = await db(app)
  const sent = d.messages.filter((m) => m.direction === 'outbound').pop()!
  assert.match(sent.body, /AI-operated/i)
  assert.equal(d.approvals.find((a) => a.id === draft.id)?.status, 'sent')
})

test('identity question takes priority over interest in the same message and stays honest', async () => {
  const app = await makeApp()
  const { record } = await seedAndContact(app)
  const res = await handleInbound(app, {
    recordId: record.id,
    body: 'Is this an AI? If so, send me pricing for 50 profiles.',
  })
  assert.equal(res.classification, 'ai_identity')
  const pending = await pendingApprovals(app, record.id)
  assert.equal(pending.length, 1)
  assert.equal(pending[0].kind, 'identity_reply')
})

test('outbound templates never claim to be human', async () => {
  const app = await makeApp()
  await seedProspectsAndCheck(app)
})

async function seedProspectsAndCheck(app: Awaited<ReturnType<typeof makeApp>>) {
  const { seedProspects } = await import('./helpers')
  await seedProspects(app)
  const d = await db(app)
  for (const approval of d.approvals) {
    assert.doesNotMatch(approval.body, /I am (a )?(real )?human/i)
    assert.match(approval.body, /Skyline HQ Team/)
  }
}
