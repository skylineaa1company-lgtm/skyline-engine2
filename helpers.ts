import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { approve } from '../lib/engine/approvals'
import { run as runProspecting } from '../lib/engine/agents/prospecting'
import { createApp } from '../lib/engine/app'
import type { AppContext } from '../lib/engine/context'
import { handleInbound } from '../lib/engine/agents/conversation'
import { actors } from '../lib/engine/permissions'
import { requireRecord } from '../lib/engine/records'
import type { Approval, ProspectRecord } from '../lib/engine/types'

export async function makeApp(env: Record<string, string | undefined> = {}): Promise<AppContext> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'skyline-e2e-'))
  return createApp({
    dataDir: dir,
    env: { APP_MODE: 'mock', ...env },
    now: () => new Date(),
  })
}

export async function db(app: AppContext) {
  return app.store.read()
}

export async function getRecord(app: AppContext, id: string): Promise<ProspectRecord> {
  const d = await app.store.read()
  return requireRecord(d, id)
}

export async function pendingApprovals(app: AppContext, recordId?: string): Promise<Approval[]> {
  const d = await app.store.read()
  return d.approvals.filter((a) => a.status === 'pending' && (!recordId || a.recordId === recordId))
}

/** Mock mode: seed the 8 fictional agencies (creates records + pending first-outreach drafts). */
export async function seedProspects(app: AppContext) {
  return runProspecting(app)
}

/** Seed, approve the first outreach draft as the human owner, and return the contacted record. */
export async function seedAndContact(app: AppContext, index = 0) {
  const seeded = await seedProspects(app)
  if (seeded.drafts.length === 0) throw new Error(`No drafts created: ${seeded.skipped ?? 'unknown'}`)
  const draft = seeded.drafts[index]
  await approve(app, actors.owner, draft.approvalId)
  const record = await getRecord(app, draft.recordId)
  return { record, seeded, approvalId: draft.approvalId }
}

export async function fileSources(app: AppContext, companies: unknown[]) {
  await fs.writeFile(path.join(app.dataDir, 'prospect-sources.json'), JSON.stringify(companies, null, 2), 'utf8')
}

export const SOURCE_A = {
  name: 'Fixture Agency One',
  website: 'https://fixture-one.example',
  industry: 'B2B marketing agency',
  country: 'UK',
  contactEmail: 'hello@fixture-one.example',
  description: 'Test fixture agency.',
  researchNeed: 'Assumption: may need research support.',
  sourceUrls: ['https://fixture-one.example/about'],
  assumptions: ['Fixture data for dry-run test.'],
  contactRole: 'Public business inbox',
}

export const SOURCE_B = {
  name: 'Fixture Agency Two',
  website: 'https://fixture-two.example',
  industry: 'ABM agency',
  country: 'US',
  contactEmail: 'hello@fixture-two.example',
  description: 'Test fixture agency two.',
  researchNeed: 'Assumption: may need research support.',
  sourceUrls: ['https://fixture-two.example/about'],
  assumptions: ['Fixture data for dry-run test.'],
}

export const QUALIFIED_FULL =
  "We're interested. We need 50 profiles of UK fintech companies. Fields: company name, website, public business contact, source URLs and date verified."

export const ACCEPT_PILOT_50 =
  'We accept the PILOT-50 quote: 50 profiles, $299, 3-5 business days, 100% upfront payment verified before research begins. Please proceed.'

export async function qualifiedAndQuoted(app: AppContext, index = 0) {
  const { record } = await seedAndContact(app, index)
  await handleInbound(app, { recordId: record.id, subject: 'Re: Skyline', body: QUALIFIED_FULL, transport: 'test' })
  const afterQualified = await getRecord(app, record.id)
  const pending = await pendingApprovals(app)
  const quote = pending.find((a) => a.recordId === record.id && a.kind === 'quote')
  if (!quote) throw new Error('Quote draft was not created')
  return { record: afterQualified, quote }
}
