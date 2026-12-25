import fs from 'node:fs/promises'
import path from 'node:path'
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib'
import { addAlert } from './alerts'
import { appendAudit } from './audit'
import type { AppContext } from './context'
import { EngineError, PermissionError, StateError } from './errors'
import { fieldLabel } from './engine1Capabilities'
import { assertPermission } from './permissions'
import { addTimeline, transitionRecord } from './records'
import type { Actor, Database, ProspectRecord, ResearchFile, ResearchState } from './types'
import { nextId } from './util'

export interface Engine1JobPayload {
  jobId: string
  orderId: string
  dealId: string
  createdAt: string
  customer: { company: string; country: string }
  order: {
    sku: string
    quantity: number
    industry: string
    target: string
    location: string
    requiredFields: string[]
    requiredFieldLabels: string[]
    deadlineDate: string | null
    catalogueDeadline: string
  }
  output: { dir: string; manifest: string }
  instructions: string
  reworkNote?: string
}

function mockBaseDir(ctx: AppContext): string {
  return path.join(ctx.dataDir, 'engine1-mock')
}

function useMockBridge(ctx: AppContext): boolean {
  return ctx.cfg.mode === 'mock' || !ctx.cfg.engine1OutputDir
}

function bridgeOutDir(ctx: AppContext, jobId: string): string {
  if (useMockBridge(ctx)) return path.join(mockBaseDir(ctx), 'out', jobId)
  return path.join(ctx.cfg.engine1OutputDir as string, 'out', jobId)
}

function bridgeInboxDir(ctx: AppContext): string {
  if (useMockBridge(ctx)) return path.join(mockBaseDir(ctx), 'inbox')
  return path.join(ctx.cfg.engine1OutputDir as string, 'inbox')
}

async function writeJobFile(ctx: AppContext, payload: Engine1JobPayload): Promise<string> {
  const dir = bridgeInboxDir(ctx)
  await fs.mkdir(dir, { recursive: true })
  const file = path.join(dir, `${payload.jobId}.json`)
  await fs.writeFile(file, JSON.stringify(payload, null, 2), 'utf8')
  return file
}

function buildPayload(ctx: AppContext, record: ProspectRecord, jobId: string, reworkNote?: string): Engine1JobPayload {
  const card = record.orderCard!
  const outDir = bridgeOutDir(ctx, jobId)
  return {
    jobId,
    orderId: card.id,
    dealId: card.dealId,
    createdAt: new Date().toISOString(),
    customer: { company: card.customer.company, country: card.customer.country },
    order: {
      sku: card.sku,
      quantity: card.quantity,
      industry: card.industry,
      target: card.target,
      location: card.location,
      requiredFields: card.requiredFields,
      requiredFieldLabels: card.requiredFields.map(fieldLabel),
      deadlineDate: card.deadlineDate,
      catalogueDeadline: card.catalogueDeadline,
    },
    output: { dir: outDir, manifest: path.join(outDir, 'result.json') },
    instructions:
      'Engine 1 discovers companies, researches the requested fields, collects source references, and writes report.pdf, research.csv, rejections.csv and result.json into the output dir. Mark unavailable fields unavailable — never fabricate. Write status "completed" (or "failed") in result.json with a summary and file list.',
    reworkNote,
  }
}

/**
 * Engine 1 bridge. ONLY the system:engine1 role can call it, and ONLY after a human has marked
 * payment verified. It writes the approved order into ENGINE1_OUTPUT_DIR (or the local mock bridge)
 * — it never runs a second research engine.
 */
export async function submitOrder(
  ctx: AppContext,
  actor: Actor,
  recordId: string,
  opts: { reworkNote?: string; fromStatus?: 'payment_verified' | 'quality_review' } = {},
): Promise<ResearchState> {
  return ctx.store.mutate(async (db) => {
    assertPermission(actor, 'research.start')
    const record = db.records.find((r) => r.id === recordId)
    if (!record) throw new EngineError('NOT_FOUND', `Record ${recordId} not found`, 404)

    // Engine 1 can never start an unpaid order.
    if (!record.payment || record.payment.status !== 'Verified' || !record.payment.verifiedAt) {
      throw new PermissionError('Engine 1 cannot start unpaid orders — human payment verification is required first.')
    }
    if (!record.orderCard || !record.deal) {
      throw new StateError('No approved order card exists for this record.')
    }
    if (!opts.reworkNote) {
      if (record.status !== 'payment_verified') {
        throw new StateError(`Research can only be released from Payment Verified (currently ${record.status}).`)
      }
      if (record.research && ['submitted', 'processing', 'completed'].includes(record.research.status)) {
        throw new StateError('Duplicate order blocked: research has already been released for this record.')
      }
    } else if (record.status !== 'quality_review') {
      throw new StateError('Rework can only be requested from Quality Review.')
    }

    const jobId = nextId(db, 'JOB')
    const bridge = useMockBridge(ctx) ? 'mock' : 'engine1'
    const payload = buildPayload(ctx, record, jobId, opts.reworkNote)
    await fs.mkdir(payload.output.dir, { recursive: true })
    const inboxFile = await writeJobFile(ctx, payload)

    const research: ResearchState = {
      jobId,
      bridge,
      status: 'processing',
      submittedAt: new Date().toISOString(),
      submittedBy: actor.role,
      outDir: payload.output.dir,
      files: [],
    }
    record.research = research

    transitionRecord(db, actor, record, 'research_processing', {
      title: opts.reworkNote ? `Rework sent to Engine 1 (${jobId})` : `Research released to Engine 1 (${jobId})`,
      detail:
        bridge === 'mock'
          ? `Mock bridge job ${jobId} written (${inboxFile}). No external research engine used.`
          : `Job ${jobId} written to ENGINE1_OUTPUT_DIR/inbox. Waiting for Engine 1 to write out/${jobId}/result.json.`,
      type: 'research_submitted',
      meta: { jobId, bridge },
    })
    appendAudit(db, {
      actor,
      action: 'research.submitted',
      target: record.id,
      detail: `${jobId} → ${bridge} bridge`,
      meta: { jobId, bridge, orderId: record.orderCard.id, dealId: record.deal.id },
    })
    if (opts.reworkNote && record.quality) {
      record.quality.sentBackAt = new Date().toISOString()
      record.quality.sentBackNote = opts.reworkNote
      record.quality.approvedAt = undefined
    }
    return research
  })
}

interface Engine1Manifest {
  jobId: string
  status: 'completed' | 'failed'
  completedAt?: string
  error?: string
  mock?: boolean
  summary?: {
    companies?: number
    unavailableFields?: number
    rejectedCompanies?: number
  }
  files?: { name: string; kind: ResearchFile['kind'] }[]
}

async function readManifest(outDir: string, jobId: string): Promise<Engine1Manifest | null> {
  try {
    const raw = await fs.readFile(path.join(outDir, 'result.json'), 'utf8')
    const parsed = JSON.parse(raw) as Engine1Manifest
    if (parsed.jobId && parsed.jobId !== jobId) return null
    return parsed
  } catch {
    return null
  }
}

async function finalizeFromManifest(
  ctx: AppContext,
  db: Database,
  record: ProspectRecord,
  manifest: Engine1Manifest,
): Promise<void> {
  const research = record.research!
  const outDir = research.outDir!
  if (manifest.status === 'failed') {
    research.status = 'failed'
    research.error = manifest.error ?? 'Engine 1 reported failure'
    addAlert(db, {
      type: 'system',
      title: `Engine 1 job ${research.jobId} failed`,
      detail: research.error,
      recordId: record.id,
    })
    appendAudit(db, {
      actor: { role: 'system:engine1' },
      action: 'research.failed',
      target: record.id,
      detail: research.error,
      meta: { jobId: research.jobId },
    })
    return
  }

  const files: ResearchFile[] = []
  for (const f of manifest.files ?? []) {
    const safeName = path.basename(f.name)
    try {
      const stat = await fs.stat(path.join(outDir, safeName))
      files.push({ name: safeName, kind: f.kind, bytes: stat.size })
    } catch {
      // Missing file is recorded by omission; quality review will see it.
    }
  }

  research.status = 'completed'
  research.completedAt = manifest.completedAt ?? new Date().toISOString()
  research.files = files
  research.summary = {
    companies: manifest.summary?.companies ?? 0,
    unavailableFields: manifest.summary?.unavailableFields ?? 0,
    rejectedCompanies: manifest.summary?.rejectedCompanies ?? 0,
    requestedFields: record.orderCard?.requiredFields ?? [],
    quantity: record.orderCard?.quantity ?? 0,
    mock: manifest.mock,
  }

  // A rework job completes straight back into Quality Review (transition allowed from there).
  if (record.status === 'research_processing') {
    transitionRecord(db, { role: 'system' }, record, 'quality_review', {
      title: 'Engine 1 research complete — ready for human quality review',
      detail: `${files.length} file(s) produced for ${research.jobId}. ${research.summary.unavailableFields} unavailable field(s), ${research.summary.rejectedCompanies} rejected record(s).`,
      type: 'research_completed',
      meta: { jobId: research.jobId, files: files.map((f) => f.name) },
    })
  } else {
    addTimeline(db, record, {
      type: 'research_completed',
      title: 'Reworked research complete — back in Quality Review',
      detail: `${files.length} file(s) produced for ${research.jobId}.`,
      actor: { role: 'system:engine1' },
      meta: { jobId: research.jobId },
    })
  }
  addAlert(db, {
    type: 'research_ready',
    title: `Research ready for quality review — ${record.company.name}`,
    detail: `${research.jobId}: ${files.length} file(s). Human quality review required before delivery.`,
    recordId: record.id,
  })
  appendAudit(db, {
    actor: { role: 'system:engine1' },
    action: 'research.completed',
    target: record.id,
    detail: `${research.jobId} completed (${research.bridge} bridge), ${files.length} files`,
    meta: { jobId: research.jobId, files: files.map((f) => f.name), summary: research.summary },
  })
}

/** Polls Engine 1 output folders and completes any mock jobs. */
export async function pollResearch(ctx: AppContext): Promise<{ completed: string[]; failed: string[] }> {
  return ctx.store.mutate(async (db) => {
    const completed: string[] = []
    const failed: string[] = []
    for (const record of db.records) {
      const research = record.research
      if (!research || record.status !== 'research_processing') continue
      if (research.bridge === 'mock') {
        await generateMockDeliverables(ctx, db, record)
        if (record.research?.status === 'completed') completed.push(record.id)
        if (record.research?.status === 'failed') failed.push(record.id)
        continue
      }
      const manifest = await readManifest(research.outDir as string, research.jobId)
      if (!manifest) continue
      await finalizeFromManifest(ctx, db, record, manifest)
      const after = record.research
      if (after && after.status === 'completed') completed.push(record.id)
      if (after && after.status === 'failed') failed.push(record.id)
    }
    return { completed, failed }
  })
}

// --- Mock Engine 1 deliverables -----------------------------------------------------

function csvCell(value: string): string {
  if (/[",\n]/.test(value)) return `"${value.replace(/"/g, '""')}"`
  return value
}

function asciiText(value: string): string {
  return value.replace(/[^\x20-\x7E]/g, '-')
}

function wrap(text: string, width = 96): string[] {
  const words = text.split(/\s+/)
  const lines: string[] = []
  let line = ''
  for (const w of words) {
    if ((line + ' ' + w).trim().length > width) {
      if (line) lines.push(line)
      line = w
    } else {
      line = (line + ' ' + w).trim()
    }
  }
  if (line) lines.push(line)
  return lines
}

async function generateMockDeliverables(ctx: AppContext, db: Database, record: ProspectRecord): Promise<void> {
  const research = record.research!
  const card = record.orderCard!
  if (!research?.outDir) throw new EngineError('NO_OUT_DIR', 'Research output directory missing', 500)
  await fs.mkdir(research.outDir, { recursive: true })

  const fields = card.requiredFields.length ? card.requiredFields : ['company_name', 'website']
  const rows: Record<string, string>[] = []
  const rejections: { company: string; website: string; reason: string }[] = []
  let unavailable = 0
  const today = ctx.now().toISOString().slice(0, 10)

  for (let i = 1; i <= card.quantity; i += 1) {
    const pad = String(i).padStart(3, '0')
    const domain = `mock-research-${pad}.example`
    const row: Record<string, string> = {
      company_name: `MOCK Research Company ${pad} (mock data)`,
      website: `https://${domain}`,
      industry: card.industry,
      location: card.location,
      description: 'Mock company record generated by the Engine 1 mock bridge for review only.',
      public_business_contact: `info@${domain}`,
      source_urls: `https://${domain}/about; https://${domain}/services`,
      date_verified: today,
    }
    const unavailableFields: string[] = []
    // Demonstrate honest non-fabrication: every 17th row has an unavailable optional field.
    if (i % 17 === 0 && fields.includes('description')) {
      row.description = 'UNAVAILABLE'
      unavailableFields.push('description')
    }
    if (i % 23 === 0 && fields.includes('public_business_contact')) {
      row.public_business_contact = 'UNAVAILABLE'
      unavailableFields.push('public_business_contact')
    }
    unavailable += unavailableFields.length
    const filtered: Record<string, string> = {}
    for (const f of fields) filtered[f] = row[f] ?? 'UNAVAILABLE'
    filtered.data_status = unavailableFields.length
      ? `unavailable: ${unavailableFields.join(', ')}`
      : 'complete'
    filtered.mock = 'yes'
    rows.push(filtered)

    if (i % 40 === 0) {
      rejections.push({
        company: `MOCK Rejected Company ${pad}`,
        website: `https://mock-rejected-${pad}.example`,
        reason: 'No verifiable public business contact or source reference (mock rejection)',
      })
    }
  }
  if (rejections.length === 0) {
    rejections.push({
      company: 'MOCK Rejected Company 001',
      website: 'https://mock-rejected-001.example',
      reason: 'No verifiable public business source found (mock rejection)',
    })
  }

  // CSV
  const columns = [...fields, 'data_status', 'mock']
  const csvLines = [columns.join(',')]
  for (const row of rows) csvLines.push(columns.map((c) => csvCell(row[c] ?? '')).join(','))
  await fs.writeFile(path.join(research.outDir, 'research.csv'), csvLines.join('\n'), 'utf8')

  // Rejections ledger
  const rejLines = ['company,website,reason']
  for (const r of rejections) rejLines.push([csvCell(r.company), csvCell(r.website), csvCell(r.reason)].join(','))
  await fs.writeFile(path.join(research.outDir, 'rejections.csv'), rejLines.join('\n'), 'utf8')

  // PDF report
  const pdf = await PDFDocument.create()
  const page = pdf.addPage([612, 792])
  const font = await pdf.embedFont(StandardFonts.Helvetica)
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold)
  let y = 742
  const draw = (text: string, size = 10, useBold = false) => {
    for (const line of wrap(asciiText(text))) {
      if (y < 48) return
      page.drawText(line, { x: 48, y, size, font: useBold ? bold : font, color: rgb(0.08, 0.1, 0.12) })
      y -= size + 5
    }
  }
  draw('Skyline Research Report - MOCK DELIVERABLES', 16, true)
  y -= 4
  draw('Generated by the Engine 1 mock bridge in mock mode. Not real research.', 10)
  y -= 6
  draw(`Order: ${card.id}   Deal: ${card.dealId}   Package: ${card.sku}`, 11, true)
  draw(`Customer: ${card.customer.company} (${card.customer.country})`)
  draw(`Quantity agreed: ${card.quantity} profiles   Delivered rows: ${rows.length}`)
  draw(`Industry: ${card.industry}   Location: ${card.location}`)
  draw(`Requested fields: ${fields.map(fieldLabel).join(', ')}`)
  draw(`Unavailable field values (marked UNAVAILABLE): ${unavailable}`)
  draw(`Rejected records in rejection ledger: ${rejections.length}`)
  draw(`Date verified: ${today}`)
  y -= 6
  draw('Sample rows', 11, true)
  for (const row of rows.slice(0, 8)) {
    draw(`${row.company_name} | ${row.website} | ${row.source_urls}`)
  }
  draw('Each row in research.csv includes source_urls and date_verified. Unavailable data is marked UNAVAILABLE, never fabricated.')
  await fs.writeFile(path.join(research.outDir, 'report.pdf'), await pdf.save())

  const manifest: Engine1Manifest = {
    jobId: research.jobId,
    status: 'completed',
    completedAt: new Date().toISOString(),
    mock: true,
    summary: {
      companies: rows.length,
      unavailableFields: unavailable,
      rejectedCompanies: rejections.length,
    },
    files: [
      { name: 'report.pdf', kind: 'pdf' },
      { name: 'research.csv', kind: 'csv' },
      { name: 'rejections.csv', kind: 'rejections' },
    ],
  }
  await fs.writeFile(path.join(research.outDir, 'result.json'), JSON.stringify(manifest, null, 2), 'utf8')

  await finalizeFromManifest(ctx, db, record, manifest)
}

/** Mock Lab: explicitly finish a mock research job. */
export async function completeMockResearch(ctx: AppContext, recordId: string): Promise<ResearchState> {
  return ctx.store.mutate(async (db) => {
    const record = db.records.find((r) => r.id === recordId)
    if (!record) throw new EngineError('NOT_FOUND', 'Record not found', 404)
    if (!record.research) throw new StateError('No research job exists for this record.')
    if (record.research.bridge !== 'mock') {
      throw new StateError('This job uses the real Engine 1 bridge — it completes when Engine 1 writes result.json.')
    }
    if (record.status !== 'research_processing') {
      throw new StateError(`Record is ${record.status}, not Research Processing.`)
    }
    await generateMockDeliverables(ctx, db, record)
    return record.research
  })
}
