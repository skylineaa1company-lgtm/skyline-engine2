import { getPackage } from './pricing'
import type { Country, SkuCode } from './types'

export interface FieldDef {
  id: string
  label: string
  keywords: string[]
}

/** Fields Engine 1 is treated as able to research. Everything else is flagged unsupported. */
export const SUPPORTED_FIELDS: readonly FieldDef[] = Object.freeze([
  { id: 'company_name', label: 'Company name', keywords: ['company name', 'business name', 'name of the company'] },
  { id: 'website', label: 'Website', keywords: ['website', 'web address', 'domain', 'url'] },
  { id: 'industry', label: 'Industry', keywords: ['industry', 'sector', 'vertical'] },
  { id: 'location', label: 'Location', keywords: ['location', 'country', 'city', 'region', 'headquarters', 'hq'] },
  { id: 'description', label: 'Description', keywords: ['description', 'summary', 'what the company does', 'what they do'] },
  {
    id: 'public_business_contact',
    label: 'Public business contact',
    keywords: ['public business contact', 'business contact', 'public contact', 'general contact', 'contact email', 'contact'],
  },
  { id: 'source_urls', label: 'Source URLs', keywords: ['source urls', 'source url', 'source links', 'sources', 'references', 'evidence'] },
  { id: 'date_verified', label: 'Date verified', keywords: ['date verified', 'verified date', 'verification date', 'last verified'] },
])

export const SUPPORTED_FIELD_IDS: readonly string[] = Object.freeze(SUPPORTED_FIELDS.map((f) => f.id))
export const DEFAULT_FIELD_IDS: string[] = [...SUPPORTED_FIELD_IDS]

export const FIELD_LABELS: Record<string, string> = Object.fromEntries(
  SUPPORTED_FIELDS.map((f) => [f.id, f.label]),
)

export function fieldLabel(id: string): string {
  return FIELD_LABELS[id] ?? id
}

export function labelsForFields(ids: string[]): string[] {
  return ids.map(fieldLabel)
}

export const PHASE1_COUNTRIES: readonly Country[] = Object.freeze(['US', 'UK', 'CA', 'AU'])

export const COUNTRY_PATTERNS: { code: Country; pattern: RegExp }[] = [
  { code: 'US', pattern: /\b(united states|u\.s\.a?\.?|usa|us\b|america|american)\b/i },
  { code: 'UK', pattern: /\b(united kingdom|u\.k\.?|uk\b|britain|british|england|scotland|wales)\b/i },
  { code: 'CA', pattern: /\b(canada|canadian)\b/i },
  { code: 'AU', pattern: /\b(australia|australian|aussie)\b/i },
]

export const NON_PHASE1_MARKERS =
  /\b(germany|france|spain|italy|netherlands|europe|eu\b|india|china|japan|singapore|brazil|mexico|south africa|new zealand|ireland|sweden|norway|denmark|poland|worldwide|global|middle east|africa|asia)\b/i

/** Fields a customer might ask for that Engine 1 does not claim to support. */
export const UNSUPPORTED_FIELD_MARKERS =
  /\b(revenue|annual revenue|turnover|employee count|number of employees|company size|headcount|funding|funding raised|valuation|tech stack|technologies used|technology stack|phone number|direct dial|personal phone|linkedin url|social media|profit|stock price|financials)\b/i

export function extractFieldIds(text: string): string[] {
  const t = text.toLowerCase()
  const found: string[] = []
  for (const def of SUPPORTED_FIELDS) {
    if (def.id === 'public_business_contact' && /\b(private|personal)\s+(email|contact|phone)/.test(t)) continue
    if (def.keywords.some((kw) => t.includes(kw))) found.push(def.id)
  }
  return found
}

export function extractCountries(text: string): Country[] {
  const found: Country[] = []
  for (const { code, pattern } of COUNTRY_PATTERNS) {
    if (pattern.test(text) && !found.includes(code)) found.push(code)
  }
  return found
}

export function extractQuantity(text: string): number | undefined {
  const t = text.toLowerCase()
  const numeric = t.match(
    /(\d{1,4})\s*(?:qualified\s+)?(?:company\s+|agency\s+|business\s+)?(?:profiles?|companies|company|records?|leads?|rows?|accounts?|entries|contacts?)\b/,
  )
  if (numeric) {
    const n = Number(numeric[1])
    if (Number.isFinite(n) && n > 0) return n
  }
  if (/\bguided pilot plus\b|\bpilot plus\b|\bpilot-100\b/.test(t)) return 100
  if (/\bguided pilot\b|\bpilot-50\b/.test(t)) return 50
  if (/\bdfy research sprint\b|\bresearch sprint\b|\bsprint-150\b/.test(t)) return 150
  if (/\bfree sample\b|\bsample-10\b/.test(t)) return 10
  const plain = t.match(/\b(\d{2,4})\s*(?:profiles?|records?|rows?)\b/)
  if (plain) return Number(plain[1])
  return undefined
}

const INDUSTRY_TERMS = [
  'B2B SaaS',
  'SaaS',
  'fintech',
  'healthtech',
  'healthcare',
  'manufacturing',
  'e-commerce',
  'ecommerce',
  'logistics',
  'cybersecurity',
  'martech',
  'edtech',
  'professional services',
  'marketing agencies',
  'software',
  'real estate',
]

export function extractIndustries(text: string): string[] {
  const t = ` ${text.toLowerCase()} `
  const found: string[] = []
  if (/\bb2b saas\b/.test(t)) found.push('B2B SaaS')
  else if (/\bsaas\b/.test(t)) found.push('SaaS')
  for (const term of INDUSTRY_TERMS) {
    if (term === 'B2B SaaS' || term === 'SaaS') continue
    if (t.includes(term) && !found.some((f) => f.toLowerCase() === term)) found.push(term)
  }
  const generic = text.match(/\bin (?:the )?([a-z][a-z &-]{2,30}?) (?:industry|sector|space)\b/i)
  if (generic && !found.length) found.push(generic[1].trim())
  return found
}

export function extractSku(text: string): SkuCode | undefined {
  const t = text.toLowerCase()
  if (/\bsprint-150\b|\bdfy research sprint\b|\bresearch sprint\b/.test(t)) return 'SPRINT-150'
  if (/\bpilot-100\b|\bguided pilot plus\b|\bpilot plus\b/.test(t)) return 'PILOT-100'
  if (/\bpilot-50\b|\bguided pilot\b/.test(t)) return 'PILOT-50'
  if (/\bsample-10\b|\bfree sample\b/.test(t)) return 'SAMPLE-10'
  return undefined
}

export interface Engine1OrderInput {
  sku: SkuCode
  quantity: number
  fields: string[]
  industry: string
  location: string
}

/** Validates that Engine 1 can support the agreed quantity and fields. Flags anything unsupported. */
export function validateOrderAgainstEngine1(input: Engine1OrderInput): {
  supported: boolean
  issues: string[]
  checkedFields: string[]
} {
  const issues: string[] = []
  const pkg = getPackage(input.sku)
  if (input.quantity < pkg.quantityMin || input.quantity > pkg.quantityMax) {
    issues.push(
      `Quantity ${input.quantity} is outside the ${input.sku} range (${pkg.quantityMin}–${pkg.quantityMax}).`,
    )
  }
  if (!input.fields.length) {
    issues.push('No requested fields were recorded for this order.')
  }
  for (const f of input.fields) {
    if (!SUPPORTED_FIELD_IDS.includes(f)) {
      issues.push(`Field "${f}" is not in the Engine 1 supported field manifest.`)
    }
  }
  if (!input.industry || !input.industry.trim()) {
    issues.push('Target industry is missing.')
  }
  const countries = extractCountries(input.location)
  if (countries.length === 0) {
    issues.push('Target location is missing a Phase 1 country.')
  } else if (countries.some((c) => !PHASE1_COUNTRIES.includes(c))) {
    issues.push('Target location is outside the Phase 1 countries (US, UK, CA, AU).')
  }
  if (NON_PHASE1_MARKERS.test(input.location)) {
    issues.push('Target location mentions a region outside Phase 1 (US, UK, CA, AU only).')
  }
  return {
    supported: issues.length === 0,
    issues,
    checkedFields: input.fields.map(fieldLabel),
  }
}
