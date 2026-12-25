import {
  extractCountries,
  extractFieldIds,
  extractIndustries,
  extractQuantity,
  extractSku,
} from './engine1Capabilities'
import type { Requirement } from './types'
import { getPackage } from './pricing'

/** Deterministic requirement extraction for mock/dry-run and as a pre-parse for live mode. */
export function extractRequirement(body: string, existing?: Requirement): Requirement {
  const text = body ?? ''
  const quantityFromNumeric = extractQuantity(text)
  const sku = extractSku(text)
  const quantityFromSku = sku ? getPackage(sku).quantity : undefined
  const fields = extractFieldIds(text)
  const countries = extractCountries(text)
  const industries = extractIndustries(text)
  const quantity = quantityFromNumeric ?? quantityFromSku ?? existing?.quantity

  const locationPhrases: string[] = []
  for (const c of countries) {
    if (!existing?.locations?.some((l) => l.includes(c))) locationPhrases.push(c)
  }

  const mergedFields = Array.from(new Set([...(existing?.fields ?? []), ...fields]))
  const mergedLocations = Array.from(new Set([...(existing?.locations ?? []), ...countries]))
  const mergedIndustries = Array.from(new Set([...(existing?.industries ?? []), ...industries]))

  return {
    quantity,
    industries: mergedIndustries.length ? mergedIndustries : undefined,
    locations: mergedLocations.length ? mergedLocations : undefined,
    fields: mergedFields.length ? mergedFields : undefined,
    notes: existing?.notes,
    raw: [existing?.raw, text].filter(Boolean).join('\n---\n').slice(-4000),
    updatedAt: new Date().toISOString(),
  }
}

export function describeRequirement(req: Requirement | undefined, fallbackIndustry: string, fallbackCountry: string): {
  industry: string
  location: string
  fields: string[]
} {
  return {
    industry: req?.industries?.join(', ') || fallbackIndustry,
    location: req?.locations?.join(', ') || fallbackCountry,
    fields: req?.fields?.length ? req.fields : [],
  }
}

export function requirementSummary(req: Requirement | undefined): string {
  if (!req) return 'No requirement recorded yet.'
  const parts: string[] = []
  parts.push(req.quantity ? `${req.quantity} profiles requested` : 'Quantity not stated')
  parts.push(req.industries?.length ? `Industries: ${req.industries.join(', ')}` : 'Industries not stated')
  parts.push(req.locations?.length ? `Locations: ${req.locations.join(', ')}` : 'Locations not stated')
  parts.push(req.fields?.length ? `Fields: ${req.fields.join(', ')}` : 'Fields not stated')
  return parts.join(' · ')
}
