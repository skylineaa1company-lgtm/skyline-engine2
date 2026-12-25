import test from 'node:test'
import assert from 'node:assert/strict'
import { approve } from '../lib/engine/approvals'
import { handleInbound } from '../lib/engine/agents/conversation'
import { run as runProspecting } from '../lib/engine/agents/prospecting'
import { actors } from '../lib/engine/permissions'
import { requireRecord } from '../lib/engine/records'
import { db, fileSources, makeApp, pendingApprovals, SOURCE_A, SOURCE_B, QUALIFIED_FULL } from './helpers'

test('dry-run: automatic logic runs with simulated sends only, zero network', async () => {
  const app = await makeApp({ APP_MODE: 'dryrun' })
  assert.equal(app.cfg.mode, 'dryrun')
  assert.equal(app.cfg.emailTransport, 'dryrun')
  assert.equal(app.cfg.llm.active, false, 'dry-run never calls a live model')
  assert.equal(app.cfg.inboxMode, 'manual')

  await fileSources(app, [SOURCE_A, SOURCE_B])
  const seeded = await runProspecting(app)
  assert.equal(seeded.source, 'prospecting_source_file')
  assert.equal(seeded.created, 2)
  assert.equal(seeded.drafts.length, 2)

  // Mode A default: both drafts are held for approval, nothing sent yet.
  let d = await db(app)
  assert.equal(d.approvals.filter((a) => a.status === 'pending').length, 2)
  assert.equal(d.messages.filter((m) => m.direction === 'outbound').length, 0)

  // Human approves outreach #1 → simulated send (no network), record → Contacted.
  const first = seeded.drafts[0]
  const second = seeded.drafts[1]
  await approve(app, actors.owner, first.approvalId)
  d = await db(app)
  let outbound = d.messages.filter((m) => m.direction === 'outbound')
  assert.equal(outbound.length, 1)
  assert.equal(outbound[0].status, 'simulated')
  assert.equal(outbound[0].transport, 'simulated')
  assert.equal(requireRecord(d, first.recordId).status, 'contacted')
  assert.ok(d.audit.filter((a) => a.action === 'llm.call').every((a) => a.meta?.provider === 'mock'))

  // FAQ reply → simulated send.
  await handleInbound(app, { recordId: first.recordId, body: 'How long does delivery take?' })
  d = await db(app)
  const faq = d.approvals.find((a) => a.recordId === first.recordId && a.kind === 'faq_reply' && a.status === 'pending')!
  assert.ok(faq)
  assert.equal(requireRecord(d, first.recordId).status, 'responded')
  await approve(app, actors.owner, faq.id)
  d = await db(app)
  outbound = d.messages.filter((m) => m.direction === 'outbound')
  assert.equal(outbound.length, 2)
  assert.equal(outbound[1].status, 'simulated')

  // Opt-out is never answered: zero new sends.
  const opt = await handleInbound(app, { recordId: first.recordId, body: 'No thanks, please stop emailing me.' })
  assert.equal(opt.classification, 'opt_out')
  assert.equal(opt.suppressed, true)
  d = await db(app)
  assert.equal(d.messages.filter((m) => m.direction === 'outbound').length, 2)
  assert.equal(requireRecord(d, first.recordId).status, 'opted_out')

  // Qualified interest is held for Sales (draft queued, nothing sent).
  await approve(app, actors.owner, second.approvalId)
  const qualified = await handleInbound(app, { recordId: second.recordId, body: QUALIFIED_FULL })
  assert.match(qualified.action, /^sales:/)
  d = await db(app)
  const rec2 = requireRecord(d, second.recordId)
  assert.equal(rec2.status, 'negotiating')
  assert.equal(rec2.requirement?.quantity, 50)
  assert.ok(rec2.quote)
  const quote = d.approvals.find((a) => a.recordId === second.recordId && a.kind === 'quote')
  assert.equal(quote?.status, 'pending', 'quote held for human approval')
  assert.equal(d.messages.filter((m) => m.direction === 'outbound').length, 3)
  assert.equal((await pendingApprovals(app)).length, 1)
})
