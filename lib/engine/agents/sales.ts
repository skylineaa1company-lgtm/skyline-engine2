import { requestApproval, cancelPendingApprovals } from '../approvals'
import { appendAudit } from '../audit'
import { composeMessage } from '../brain'
import type { AppContext } from '../context'
import {
  DEFAULT_FIELD_IDS,
  NON_PHASE1_MARKERS,
  UNSUPPORTED_FIELD_MARKERS,
  extractSku,
  fieldLabel,
} from '../engine1Capabilities'
import { CapError, ValidationError } from '../errors'
import {
  containsCustomRequest,
  containsDiscountRequest,
  containsPersonalContactRequest,
  replySubject,
} from '../messaging'
import { assertPermission, actors } from '../permissions'
import { assertLockedQuote, computeDeadlineDate, getPackage, recommendPackage, resolveQuantity, type Package } from '../pricing'
import { createEscalation, transitionRecord } from '../records'
import { extractRequirement } from '../requirement'
import {
  quoteTemplate,
  refusalTemplate,
  salesPresentationTemplate,
} from '../templates'
import type { Approval, Database, Deal, ProspectRecord, SkuCode } from '../types'
import { nextId } from '../util'
import { prepareOrderCard } from './orderPrep'

const COUNTRY_NAMES: Record<string, string> = {
  US: 'United States',
  UK: 'United Kingdom',
  CA: 'Canada',
  AU: 'Australia',
}

export interface InboundRef {
  id: string
  subject?: string
  body: string
}

export interface SalesResult {
  action:
    | 'quote_drafted'
    | 'presentation_drafted'
    | 'confirmation_drafted'
    | 'refusal_drafted'
    | 'deal_agreed'
    | 'escalated'
    | 'cap_blocked'
  approvalId?: string
  escalationId?: string
  dealId?: string
  orderCardId?: string
  autoSent?: boolean
  message?: string
}

const ACCEPTANCE_PATTERN =
  /\b(i accept|we accept|accept(s|ed)?|agree(s|d)?|i confirm|we confirm|confirm(s|ed)?|proceed|go ahead|let'?s do it|sign (me|us) up|book it|we'?ll take|we take|count (me|us) in|approve(d)?)\b/i

const TERMS_CUE =
  /\b(as quoted|as described|as offered|the terms|your terms|payment terms|upfront|up front|timeframe|deadline|business days|quoted price|price and terms|scope and price|the quote|the proposal)\b/i

export interface AcceptanceParse {
  hasAcceptanceVerb: boolean
  sku?: SkuCode
  prices: number[]
  termsCue: boolean
  conflictingPrice: boolean
}

export function parseAcceptance(body: string): AcceptanceParse {
  const hasAcceptanceVerb = ACCEPTANCE_PATTERN.test(body)
  const sku = extractSku(body)
  const prices: number[] = []
  for (const m of body.matchAll(/\$\s?([\d,]+(?:\.\d{1,2})?)/g)) {
    prices.push(Number(m[1].replace(/,/g, '')))
  }
  for (const m of body.matchAll(/\b([\d,]+)\s*(?:usd|dollars)\b/gi)) {
    prices.push(Number(m[1].replace(/,/g, '')))
  }
  const termsCue = TERMS_CUE.test(body)
  let conflictingPrice = false
  if (sku) {
    const pkg = getPackage(sku)
    conflictingPrice = prices.some((p) => p !== pkg.priceUsd)
  }
  return { hasAcceptanceVerb, sku, prices, termsCue, conflictingPrice }
}

function displayLocation(locations: string[]): string {
  return locations.map((l) => COUNTRY_NAMES[l] ?? l).join(', ')
}

type DraftOutcome = { approval: Approval; autoSent: boolean }

async function draftSalesReply(
  ctx: AppContext,
  db: Database,
  record: ProspectRecord,
  inbound: InboundRef,
  input: {
    kind: 'quote' | 'sales_reply'
    template: { subject: string; body: string }
    task: string
    system: string
    prompt: string
    classification: string
  },
): Promise<DraftOutcome | null> {
  let composed
  try {
    composed = await composeMessage(ctx, db, {
      agent: 'sales',
      tier: 'sales',
      task: input.task,
      system: input.system,
      prompt: input.prompt,
      mockResult: input.template,
    })
  } catch (err) {
    if (err instanceof CapError) {
      appendAudit(db, {
        actor: actors.sales,
        action: 'sales.cap_blocked',
        target: record.id,
        detail: err.message,
      })
      return null
    }
    throw err
  }
  const res = await requestApproval(ctx, db, {
    record,
    agent: 'sales',
    kind: input.kind,
    autoEligible: null,
    subject: replySubject(inbound.subject, composed.subject),
    body: composed.body,
    classification: input.classification,
  })
  return { approval: res.approval, autoSent: res.autoSent }
}

/** Called by Conversation when interest is qualified. */
export async function begin(
  ctx: AppContext,
  db: Database,
  record: ProspectRecord,
  inbound: InboundRef,
): Promise<SalesResult> {
  if (record.status === 'qualified') {
    transitionRecord(db, actors.sales, record, 'negotiating', {
      title: 'Handed to Sales',
      detail: 'Qualified interest received — Sales is preparing a standard package response.',
      type: 'handed_to_sales',
    })
  }
  return handleSalesTurn(ctx, db, record, inbound)
}

/** Called for replies while the record is in Negotiating. */
export async function handleMessage(
  ctx: AppContext,
  db: Database,
  record: ProspectRecord,
  inbound: InboundRef,
): Promise<SalesResult> {
  return handleSalesTurn(ctx, db, record, inbound)
}

async function handleSalesTurn(
  ctx: AppContext,
  db: Database,
  record: ProspectRecord,
  inbound: InboundRef,
): Promise<SalesResult> {
  const text = inbound.body
  record.requirement = extractRequirement(text, record.requirement)
  const requirement = record.requirement

  // 1. Refuse discounts, custom demands and private personal-contact requests. Grant nothing.
  const wantsPersonal = containsPersonalContactRequest(text)
  const wantsDiscount = containsDiscountRequest(text)
  const wantsCustom = containsCustomRequest(text)
  if (wantsPersonal || wantsDiscount || wantsCustom) {
    const reason = wantsPersonal ? 'personal_contact' : wantsDiscount ? 'discount' : 'custom'
    const pkg = requirement.quantity
      ? recommendPackage(requirement.quantity)
      : record.quote
        ? getPackage(record.quote.sku)
        : null
    const template = refusalTemplate({
      company: record.company.name,
      reason,
      pkg,
      quantity: requirement.quantity,
    })
    const draft = await draftSalesReply(ctx, db, record, inbound, {
      kind: 'sales_reply',
      template,
      task: 'refusal_discount_custom',
      system:
        'Refuse the discount, custom-scope or private-personal-contact request. Grant nothing. Quote only the standard locked package that fits if one applies. Explain the note is passed to the human Skyline HQ team.',
      prompt: `Customer message:\n${text}\n\nStandard package if any: ${pkg ? `${pkg.sku} ${pkg.name} at ${pkg.priceLabel} for ${pkg.profilesLabel}` : 'none'}\nWrite the reply body only.`,
      classification: 'refusal',
    })
    const escalation = createEscalation(db, {
      record,
      reason: 'discount_or_custom_request',
      detail: `Sales refused a ${reason.replace('_', ' ')} request and escalated: "${text.slice(0, 240)}"`,
      sourceMessageId: inbound.id,
      actor: actors.sales,
    })
    appendAudit(db, {
      actor: actors.sales,
      action: 'sales.request_refused',
      target: record.id,
      detail: `Refused ${reason}; standard package only; escalated to human`,
      meta: { escalationId: escalation.id, approvalId: draft?.approval.id },
    })
    return {
      action: 'refusal_drafted',
      approvalId: draft?.approval.id,
      escalationId: escalation.id,
    }
  }

  // 2. Out-of-scope requests: unsupported fields, locations outside Phase 1, quantity above 150.
  if (
    UNSUPPORTED_FIELD_MARKERS.test(text) ||
    NON_PHASE1_MARKERS.test(text) ||
    (requirement.quantity !== undefined && requirement.quantity > 150)
  ) {
    const why = UNSUPPORTED_FIELD_MARKERS.test(text)
      ? 'Request mentions fields Engine 1 does not claim to support.'
      : NON_PHASE1_MARKERS.test(text)
        ? 'Request mentions a location or region outside Phase 1 (US, UK, CA, AU).'
        : `Requested quantity ${requirement.quantity} is above the largest standard package (150 profiles).`
    const escalation = createEscalation(db, {
      record,
      reason: 'unsupported_request',
      detail: `${why} Message: "${text.slice(0, 240)}"`,
      sourceMessageId: inbound.id,
      actor: actors.sales,
    })
    return { action: 'escalated', escalationId: escalation.id }
  }

  // 3. Acceptance of a presented quote.
  const acceptance = parseAcceptance(text)
  if (acceptance.hasAcceptanceVerb) {
    const quote = record.quote
    const targetSku = acceptance.sku ?? (quote ? quote.sku : undefined)
    const priceMismatch =
      Boolean(targetSku) &&
      (acceptance.conflictingPrice ||
        acceptance.prices.some((p) => p !== getPackage(targetSku as SkuCode).priceUsd))

    if (priceMismatch && targetSku) {
      const pkg = getPackage(targetSku)
      const template = quoteTemplate({
        company: record.company.name,
        pkg,
        quantity: pkg.quantity,
        industry: requirement.industries?.join(', ') ?? record.company.industry,
        location: displayLocation(requirement.locations ?? [record.company.country]),
        fields: requirement.fields?.length ? requirement.fields.map(fieldLabel) : DEFAULT_FIELD_IDS.map(fieldLabel),
      })
      const draft = await draftSalesReply(ctx, db, record, inbound, {
        kind: 'quote',
        template,
        task: 'price_mismatch_standard_quote',
        system: 'The customer named a price that is not the locked catalogue price. Restate only the standard package price. Grant nothing. Do not accept the deal.',
        prompt: `Customer message:\n${text}\nLocked package: ${pkg.sku} ${pkg.name} at ${pkg.priceLabel}\nWrite the reply body only.`,
        classification: 'price_mismatch',
      })
      const escalation = createEscalation(db, {
        record,
        reason: 'price_mismatch',
        detail: `Customer message named a non-catalogue price for ${pkg.sku}: "${text.slice(0, 240)}"`,
        sourceMessageId: inbound.id,
        actor: actors.sales,
      })
      return { action: 'refusal_drafted', approvalId: draft?.approval.id, escalationId: escalation.id }
    }

    if (quote && targetSku === quote.sku) {
      const priceOk = acceptance.prices.length === 0 || acceptance.prices.every((p) => p === quote.priceUsd)
      const explicit = priceOk && (acceptance.termsCue || acceptance.prices.includes(quote.priceUsd))
      if (priceOk && explicit) {
        return recordDeal(ctx, db, record, inbound, quote)
      }
      if (priceOk && !explicit) {
        // Acceptance verb + package, but terms/price/timeframe not explicitly confirmed.
        const template = {
          subject: replySubject(inbound.subject, `Confirming your Skyline order — ${quote.sku}`),
          body: confirmationTemplate(record.company.name, quote),
        }
        const draft = await draftSalesReply(ctx, db, record, inbound, {
          kind: 'quote',
          template,
          task: 'confirm_explicit_acceptance',
          system:
            'The customer signalled acceptance but did not explicitly confirm scope, quantity, price, delivery timeframe and payment terms. Ask them to confirm all five explicitly. Do not record a deal.',
          prompt: `Customer message:\n${text}\nQuoted: ${quote.sku} × ${quote.quantity} at $${quote.priceUsd}, ${quote.deadlineLabel}, terms: ${quote.terms.join(' ')}\nWrite the reply body only.`,
          classification: 'confirmation_request',
        })
        return { action: 'confirmation_drafted', approvalId: draft?.approval.id }
      }
    }
    // Acceptance of a package that was never quoted (or a different package): prepare a quote.
  }

  // 4. Draft a quote or a discovery presentation.
  const missing: string[] = []
  if (requirement.quantity === undefined) missing.push('How many company profiles do you need?')
  if (!requirement.industries?.length) missing.push('Which industries should the companies be in?')
  if (!requirement.locations?.length) missing.push('Which locations should we target (US, UK, Canada, or Australia)?')
  if (!requirement.fields?.length) {
    missing.push(
      'Which fields do you need (company name, website, industry, location, description, public business contact, source URLs, date verified)?',
    )
  }

  const requestedSku = acceptance.sku ?? extractSku(text)
  const pkg: Package | null = requestedSku
    ? getPackage(requestedSku)
    : requirement.quantity !== undefined
      ? recommendPackage(requirement.quantity)
      : null

  const hasIndustry = Boolean(requirement.industries?.length)
  const hasLocation = Boolean(requirement.locations?.length)

  if (pkg && hasIndustry && hasLocation) {
    const quantity = resolveQuantity(pkg.sku, requirement.quantity) ?? pkg.quantity
    const industry = requirement.industries!.join(', ')
    const locationRaw = requirement.locations!.join(', ')
    const location = displayLocation(requirement.locations!)
    const fieldIds = requirement.fields?.length ? requirement.fields : DEFAULT_FIELD_IDS
    const template = quoteTemplate({
      company: record.company.name,
      pkg,
      quantity,
      industry,
      location,
      fields: fieldIds.map(fieldLabel),
    })
    const draft = await draftSalesReply(ctx, db, record, inbound, {
      kind: 'quote',
      template,
      task: 'standard_quote',
      system:
        'Present ONLY the locked standard package that fits. State quantity, delivery timeframe, price and the payment terms (100% upfront, verified before research begins; free sample excepted). Ask the customer to reply confirming they accept scope, quantity, price, delivery timeframe and payment terms. Never discount.',
      prompt: `Customer requirement: ${quantity} profiles; industry: ${industry}; location: ${location}; fields: ${fieldIds.map(fieldLabel).join(', ')}\nLocked package: ${pkg.sku} ${pkg.name} — ${pkg.priceLabel} — ${pkg.profilesLabel} — ${pkg.deadlineLabel}. ${pkg.paymentTerms}\nWrite the reply body only.`,
      classification: 'quote',
    })
    if (!draft) return { action: 'cap_blocked' }
    record.quote = {
      approvalId: draft.approval.id,
      sku: pkg.sku,
      quantity,
      priceUsd: pkg.priceUsd,
      industry,
      location: locationRaw,
      fields: fieldIds,
      deadlineLabel: pkg.deadlineLabel,
      terms: [pkg.paymentTerms, 'Deliverables: PDF report, CSV file, rejection ledger.', 'Human quality review before delivery.'],
      createdAt: new Date().toISOString(),
    }
    appendAudit(db, {
      actor: actors.sales,
      action: 'sales.quote_prepared',
      target: record.id,
      detail: `${pkg.sku} × ${quantity} at ${pkg.priceLabel} — locked price`,
      meta: { approvalId: draft.approval.id, sku: pkg.sku, priceUsd: pkg.priceUsd },
    })
    return { action: 'quote_drafted', approvalId: draft.approval.id }
  }

  const template = salesPresentationTemplate({
    company: record.company.name,
    quantity: requirement.quantity,
    recommended: pkg,
    industries: requirement.industries,
    locations: requirement.locations,
    fields: requirement.fields?.map(fieldLabel),
    missing,
  })
  const draft = await draftSalesReply(ctx, db, record, inbound, {
    kind: 'sales_reply',
    template,
    task: 'sales_presentation',
    system:
      'Present the four standard Skyline packages exactly as listed. Explain that paid packages are 100% upfront, payment verified before research begins, delivered as PDF + CSV + rejection ledger after human quality review. Ask only the missing questions to confirm the right package.',
    prompt: `Customer message:\n${text}\nMissing information: ${missing.join(' ')}\nWrite the reply body only.`,
    classification: 'sales_presentation',
  })
  return { action: 'presentation_drafted', approvalId: draft?.approval.id }
}

function confirmationTemplate(
  company: string,
  quote: NonNullable<ProspectRecord['quote']>,
): string {
  return `Hello ${company} team,

Thank you for your reply. Before we record anything, please confirm that you accept all of the following:

- Scope: ${quote.quantity} researched company profiles — industry: ${quote.industry}; location: ${quote.location}; fields: ${quote.fields.map(fieldLabel).join(', ')}
- Quantity: ${quote.quantity} profiles
- Price: $${quote.priceUsd.toLocaleString('en-US')} (${quote.sku})
- Delivery timeframe: ${quote.deadlineLabel}
- Payment terms: ${quote.terms[0]}

If you accept, reply confirming you accept the scope, quantity, price, delivery timeframe, and payment terms.`
}

async function recordDeal(
  ctx: AppContext,
  db: Database,
  record: ProspectRecord,
  inbound: InboundRef,
  quote: NonNullable<ProspectRecord['quote']>,
): Promise<SalesResult> {
  assertPermission(actors.sales, 'deal.record')
  const pkg = assertLockedQuote(quote.sku, quote.priceUsd)
  const quantity = resolveQuantity(quote.sku, quote.quantity)
  if (quantity === null) {
    throw new ValidationError('Quoted quantity is no longer valid for this package.')
  }
  const now = new Date().toISOString()
  const industry = quote.industry
  const location = quote.location
  const deal: Deal = {
    id: nextId(db, 'DEAL'),
    sku: pkg.sku,
    packageName: pkg.name,
    priceUsd: pkg.priceUsd,
    quantity,
    industry,
    target: `${industry} companies in ${location}`,
    location,
    fields: quote.fields,
    deadlineLabel: pkg.deadlineLabel,
    deadlineDate: computeDeadlineDate(pkg.sku, ctx.now()),
    terms: quote.terms,
    scopeSummary: `${quantity} researched company profiles — industry: ${industry}; location: ${location}; fields: ${quote.fields.map(fieldLabel).join(', ')}`,
    acceptanceMessageId: inbound.id,
    acceptanceText: inbound.body.slice(0, 2000),
    acceptedAt: now,
    recordedBy: actors.sales.role,
  }
  record.deal = deal

  transitionRecord(db, actors.sales, record, 'deal_agreed', {
    title: `Deal ${deal.id} agreed`,
    detail: `Customer explicitly accepted ${pkg.sku}: ${quantity} profiles, ${pkg.priceLabel}, ${pkg.deadlineLabel}, ${pkg.paymentTerms}`,
    type: 'deal_agreed',
    meta: { dealId: deal.id, sku: pkg.sku, priceUsd: pkg.priceUsd },
  })

  // AI stops here: any other pending AI drafts are cancelled.
  cancelPendingApprovals(db, record.id, `Deal ${deal.id} agreed — AI drafting stopped`, actors.sales)

  appendAudit(db, {
    actor: actors.sales,
    action: 'deal.agreed',
    target: record.id,
    detail: `${deal.id}: ${pkg.sku} × ${quantity} at $${pkg.priceUsd} — explicit acceptance recorded`,
    meta: {
      dealId: deal.id,
      sku: pkg.sku,
      priceUsd: pkg.priceUsd,
      quantity,
      acceptanceMessageId: inbound.id,
    },
  })

  const card = await prepareOrderCard(ctx, db, record, deal)
  return { action: 'deal_agreed', dealId: deal.id, orderCardId: card.id }
}
