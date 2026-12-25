import fs from 'node:fs/promises'
import path from 'node:path'
import { requestApproval } from '../approvals'
import { appendAudit } from '../audit'
import { composeMessage } from '../brain'
import type { AppContext } from '../context'
import { CapError, ValidationError } from '../errors'
import { actors } from '../permissions'
import { PHASE1_COUNTRIES } from '../engine1Capabilities'
import { createRecord } from '../records'
import { SuppressedError } from '../errors'
import { firstOutreachTemplate } from '../templates'
import type { Country, Database, SourceCompany } from '../types'

const MOCK_DATE = '2026-01-01'

function mockSource(
  name: string,
  domain: string,
  industry: string,
  country: Country,
  description: string,
  need: string,
): SourceCompany {
  return {
    name,
    website: `https://${domain}.example`,
    industry,
    country,
    contactRole: 'Public business inbox',
    contactEmail: `hello@${domain}.example`,
    description,
    researchNeed: `Assumption: ${need} (inferred from the public service description — not confirmed by the company).`,
    sourceUrls: [`https://${domain}.example/about`, `https://${domain}.example/services`],
    assumptions: [
      'Fictional mock company used in mock mode — not a real business.',
      'Research need inferred from service description — assumption, not confirmed.',
      'Company size not researched — not populated.',
      'Contact is a public business inbox on the website — no individual contact details.',
    ],
  }
}

/** Clearly fictional agencies for mock mode ($0, deterministic). All domains use .example. */
export const MOCK_SOURCES: SourceCompany[] = [
  mockSource(
    'Alder & Finch B2B Studio',
    'alderfinch',
    'B2B marketing agency',
    'US',
    'A fictional US B2B marketing agency offering demand generation and content services.',
    'may need researched company profiles for ABM campaign targeting',
  ),
  mockSource(
    'Northline Demand Works',
    'northlinedemand',
    'ABM agency',
    'US',
    'A fictional US account-based marketing agency running ABM programmes for software vendors.',
    'may need researched target-account profiles for ABM programmes',
  ),
  mockSource(
    'Bracken & Howe Marketing',
    'brackenhowe',
    'B2B marketing agency',
    'UK',
    'A fictional UK B2B marketing agency serving professional services and technology clients.',
    'may need researched company lists for outbound campaigns',
  ),
  mockSource(
    'Meridian Prospect Research',
    'meridianprospect',
    'Prospecting / sales-research agency',
    'UK',
    'A fictional UK sales-research agency building prospect lists for B2B sales teams.',
    'may need researched profiles to support prospecting projects',
  ),
  mockSource(
    'Maplewick Growth Partners',
    'maplewick',
    'B2B marketing agency',
    'CA',
    'A fictional Canadian B2B marketing agency focused on pipeline growth for mid-market firms.',
    'may need researched company profiles for lead-generation campaigns',
  ),
  mockSource(
    'Harborline Research Collective',
    'harborline',
    'Market-research firm',
    'CA',
    'A fictional Canadian market-research firm covering B2B technology markets.',
    'may need additional researched company profiles for research projects',
  ),
  mockSource(
    'Southern Cross Demand Co.',
    'southerncrossdemand',
    'ABM agency',
    'AU',
    'A fictional Australian account-based marketing agency working with B2B software companies.',
    'may need researched target-account profiles for ABM clients',
  ),
  mockSource(
    'Redgum Research Studio',
    'redgumresearch',
    'White-label agency',
    'AU',
    'A fictional Australian white-label research provider supporting marketing agencies.',
    'may need white-label researched company profiles for agency clients',
  ),
]

export async function loadSourceCompanies(
  ctx: AppContext,
  db: Database,
): Promise<{ companies: SourceCompany[]; source: 'prospecting_mock' | 'prospecting_source_file' }> {
  if (ctx.cfg.mode === 'mock') {
    const today = ctx.now().toISOString().slice(0, 10)
    void MOCK_DATE
    return {
      companies: MOCK_SOURCES.map((c) => ({
        ...c,
        contactEmail: c.contactEmail,
        dateVerified: today,
        sourceUrls: [...c.sourceUrls],
        assumptions: [...(c.assumptions ?? [])],
      })),
      source: 'prospecting_mock',
    }
  }
  const filePath = path.join(ctx.dataDir, 'prospect-sources.json')
  try {
    const raw = await fs.readFile(filePath, 'utf8')
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) {
      throw new ValidationError('prospect-sources.json must contain an array of companies.', 'SOURCE_FILE_INVALID')
    }
    return { companies: parsed as SourceCompany[], source: 'prospecting_source_file' }
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
      return { companies: [], source: 'prospecting_source_file' }
    }
    throw err
  }
}

function validateSource(c: SourceCompany): string | null {
  if (!c.name || !c.website || !c.contactEmail) return 'Missing name, website, or public business contact.'
  if (!PHASE1_COUNTRIES.includes(c.country)) return `Country ${c.country} is outside Phase 1 (US, UK, CA, AU).`
  if (!c.sourceUrls || c.sourceUrls.length === 0) return 'No source URLs recorded.'
  if (!c.industry) return 'Missing industry.'
  if (/@(gmail|yahoo|outlook|hotmail|proton)\./i.test(c.contactEmail)) {
    return 'Contact address looks like a private personal mailbox — only public business contacts are allowed.'
  }
  return null
}

export interface ProspectingResult {
  skipped?: string
  capBlocked?: boolean
  source: 'prospecting_mock' | 'prospecting_source_file'
  created: number
  skippedSuppressed: number
  skippedDuplicate: number
  skippedInvalid: number
  drafts: { approvalId: string; recordId: string; autoSent: boolean; autoBlockedReason?: string }[]
}

/**
 * Agent 1 — Prospecting.
 * Finds agencies in the four Phase 1 countries, checks suppression BEFORE creating a record, saves
 * qualified prospects, and prepares a first outreach draft. It cannot contact anyone: its role has
 * no message.send permission, and it only ever drafts through the approval queue.
 */
export async function run(ctx: AppContext, opts: { ignorePause?: boolean } = {}): Promise<ProspectingResult> {
  return ctx.store.mutate(async (db) => {
    const result: ProspectingResult = {
      source: 'prospecting_mock',
      created: 0,
      skippedSuppressed: 0,
      skippedDuplicate: 0,
      skippedInvalid: 0,
      drafts: [],
    }
    if (!opts.ignorePause) {
      if (db.settings.pausedAll) return { ...result, skipped: 'Pause All is ON' }
      if (db.settings.approvalMode === 'C') return { ...result, skipped: 'Approval mode C (paused)' }
      if (db.settings.agents.prospecting.paused) return { ...result, skipped: 'Prospecting agent is paused' }
    }

    const { companies, source } = await loadSourceCompanies(ctx, db)
    result.source = source

    for (const company of companies) {
      const invalid = validateSource(company)
      if (invalid) {
        result.skippedInvalid += 1
        appendAudit(db, {
          actor: actors.prospecting,
          action: 'prospect.skipped_invalid',
          detail: `${company.name ?? 'unknown'}: ${invalid}`,
        })
        continue
      }

      let record
      try {
        record = createRecord(db, actors.prospecting, {
          company: {
            ...company,
            dateVerified: company.dateVerified ?? ctx.now().toISOString().slice(0, 10),
            assumptions: company.assumptions?.length
              ? company.assumptions
              : ['Research need not verified — no assumptions recorded as fact.'],
          },
          source,
        })
      } catch (err) {
        if (err instanceof SuppressedError) {
          result.skippedSuppressed += 1
          appendAudit(db, {
            actor: actors.prospecting,
            action: 'prospect.skipped_suppressed',
            detail: `${company.name} skipped — contact is on the suppression list.`,
            meta: { company: company.name },
          })
          continue
        }
        if ((err as { code?: string }).code === 'DUPLICATE_PROSPECT') {
          result.skippedDuplicate += 1
          continue
        }
        throw err
      }

      result.created += 1

      const mockResult = firstOutreachTemplate({ name: record.company.name, country: record.company.country })
      let composed
      try {
        composed = await composeMessage(ctx, db, {
          agent: 'prospecting',
          tier: 'fast',
          task: 'first_outreach',
          system:
            'Write a short first cold email to a B2B agency. Plain text only. No links, no attachments. Mention that Skyline is a self-service research platform plus a managed research service, the free sample (10 profiles, under 4 hours, $0), and that paid packages start at $299 for 50 profiles in 3–5 business days. Ask whether it is relevant. Match the tone for the country: US concise, UK polite, CA warm, AU direct. Do not invent company size, contacts, interest, clients, results or guarantees.',
          prompt: `Company: ${record.company.name}\nCountry: ${record.company.country}\nIndustry: ${record.company.industry}\nPublic description: ${record.company.description}\nWrite the email body only.`,
          mockResult,
        })
      } catch (err) {
        if (err instanceof CapError) {
          result.capBlocked = true
          appendAudit(db, {
            actor: actors.prospecting,
            action: 'prospect.cap_blocked',
            target: record.id,
            detail: err.message,
          })
          break
        }
        throw err
      }

      const approval = await requestApproval(ctx, db, {
        record,
        agent: 'prospecting',
        kind: 'first_outreach',
        autoEligible: 'low_risk_outreach',
        subject: composed.subject,
        body: composed.body,
        classification: 'first_outreach',
      })
      result.drafts.push({
        approvalId: approval.approval.id,
        recordId: record.id,
        autoSent: approval.autoSent,
        autoBlockedReason: approval.autoBlockedReason,
      })
    }

    if (result.created > 0) db.mock.seeded = true
    return result
  })
}

export interface ProspectingSourceStatus {
  mockCount: number
  sourceFileExists: boolean
}

export async function sourceStatus(ctx: AppContext): Promise<ProspectingSourceStatus> {
  if (ctx.cfg.mode === 'mock') return { mockCount: MOCK_SOURCES.length, sourceFileExists: false }
  try {
    await fs.access(path.join(ctx.dataDir, 'prospect-sources.json'))
    return { mockCount: 0, sourceFileExists: true }
  } catch {
    return { mockCount: 0, sourceFileExists: false }
  }
}
