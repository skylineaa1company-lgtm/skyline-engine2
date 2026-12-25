import { SKU_CODES, type SkuCode } from './types'

export interface Package {
  readonly sku: SkuCode
  readonly name: string
  readonly priceUsd: number
  readonly priceLabel: string
  readonly profilesLabel: string
  readonly quantity: number
  readonly quantityMin: number
  readonly quantityMax: number
  readonly deadlineLabel: string
  readonly deadlineBusinessDays: { min: number; max: number } | null
  readonly sampleHours: number | null
  readonly paymentTerms: string
  readonly summary: string
}

const RAW: readonly Package[] = [
  {
    sku: 'SAMPLE-10',
    name: 'Free Sample',
    priceUsd: 0,
    priceLabel: '$0',
    profilesLabel: '10 profiles',
    quantity: 10,
    quantityMin: 10,
    quantityMax: 10,
    deadlineLabel: 'Under 4 hours',
    deadlineBusinessDays: null,
    sampleHours: 4,
    paymentTerms: 'No payment required for the free sample.',
    summary: 'Free Sample: 10 profiles delivered in under 4 hours.',
  },
  {
    sku: 'PILOT-50',
    name: 'Guided Pilot',
    priceUsd: 299,
    priceLabel: '$299',
    profilesLabel: '50 profiles',
    quantity: 50,
    quantityMin: 50,
    quantityMax: 50,
    deadlineLabel: '3–5 business days',
    deadlineBusinessDays: { min: 3, max: 5 },
    sampleHours: null,
    paymentTerms: '100% upfront payment verified before research begins.',
    summary: 'Guided Pilot: 50 profiles in 3–5 business days for $299.',
  },
  {
    sku: 'PILOT-100',
    name: 'Guided Pilot Plus',
    priceUsd: 499,
    priceLabel: '$499',
    profilesLabel: '100 profiles',
    quantity: 100,
    quantityMin: 100,
    quantityMax: 100,
    deadlineLabel: '3–5 business days',
    deadlineBusinessDays: { min: 3, max: 5 },
    sampleHours: null,
    paymentTerms: '100% upfront payment verified before research begins.',
    summary: 'Guided Pilot Plus: 100 profiles in 3–5 business days for $499.',
  },
  {
    sku: 'SPRINT-150',
    name: 'DFY Research Sprint',
    priceUsd: 1500,
    priceLabel: '$1,500',
    profilesLabel: '100–150 profiles',
    quantity: 125,
    quantityMin: 100,
    quantityMax: 150,
    deadlineLabel: '7 business days',
    deadlineBusinessDays: { min: 7, max: 7 },
    sampleHours: null,
    paymentTerms: '100% upfront payment verified before research begins.',
    summary: 'DFY Research Sprint: 100–150 profiles in 7 business days for $1,500.',
  },
]

// Deep-frozen, read-only catalogue. Prices can never be changed at runtime or from the dashboard.
export const CATALOGUE: readonly Package[] = Object.freeze(
  RAW.map((p) => Object.freeze({ ...p })),
)

export const CATALOGUE_RULES = Object.freeze({
  discountPolicy: 'No discounts. The locked catalogue is final.',
  customPolicy: 'No custom packages or private personal contacts through agents. Escalate to a human.',
  paymentRule: '100% upfront payment verified before research begins (free sample excepted).',
  priceChangePolicy: 'Prices are fixed by the owner in code and are read-only in the dashboard.',
})

export function getPackage(sku: SkuCode): Package {
  const found = CATALOGUE.find((p) => p.sku === sku)
  if (!found) throw new Error(`Unknown SKU: ${sku}`)
  return found
}

export function isSkuCode(value: string): value is SkuCode {
  return (SKU_CODES as readonly string[]).includes(value)
}

/** Throws unless the quoted price is exactly the locked catalogue price. */
export function assertLockedQuote(sku: SkuCode, priceUsd: number): Package {
  const pkg = getPackage(sku)
  if (priceUsd !== pkg.priceUsd) {
    throw new Error(`Locked pricing violation: ${sku} must be quoted at $${pkg.priceUsd}, not $${priceUsd}`)
  }
  return pkg
}

/** Recommend a standard package for a requested number of profiles. Returns null when unsupported. */
export function recommendPackage(quantity: number): Package | null {
  if (!Number.isFinite(quantity) || quantity <= 0) return null
  if (quantity <= 10) return getPackage('SAMPLE-10')
  if (quantity <= 50) return getPackage('PILOT-50')
  if (quantity <= 100) return getPackage('PILOT-100')
  if (quantity <= 150) return getPackage('SPRINT-150')
  return null
}

/** Resolve the order quantity for a standard package from a requested number. Null when out of range. */
export function resolveQuantity(sku: SkuCode, requested?: number): number | null {
  const pkg = getPackage(sku)
  if (requested === undefined || requested === null) {
    return sku === 'SPRINT-150' ? pkg.quantity : pkg.quantity
  }
  if (requested < pkg.quantityMin || requested > pkg.quantityMax) return null
  if (sku === 'SPRINT-150') return Math.max(pkg.quantityMin, Math.min(pkg.quantityMax, Math.round(requested)))
  return pkg.quantity
}

function isoDateOnly(d: Date): string {
  return d.toISOString().slice(0, 10)
}

export function addBusinessDays(from: Date, days: number): Date {
  const d = new Date(from.getTime())
  let added = 0
  while (added < days) {
    d.setUTCDate(d.getUTCDate() + 1)
    const dow = d.getUTCDay()
    if (dow !== 0 && dow !== 6) added += 1
  }
  return d
}

/** Latest expected delivery date for a package, computed from a start time. */
export function computeDeadlineDate(sku: SkuCode, from: Date = new Date()): string {
  const pkg = getPackage(sku)
  if (pkg.sampleHours !== null) {
    return new Date(from.getTime() + pkg.sampleHours * 3600_000).toISOString()
  }
  const spec = pkg.deadlineBusinessDays ?? { min: 5, max: 5 }
  return addBusinessDays(from, spec.max).toISOString()
}

/** Read-only display copy for the dashboard and the Knowledge Base. */
export function catalogueForDisplay() {
  return {
    locked: true,
    rules: CATALOGUE_RULES,
    packages: CATALOGUE.map((p) => ({
      sku: p.sku,
      name: p.name,
      priceUsd: p.priceUsd,
      priceLabel: p.priceLabel,
      profilesLabel: p.profilesLabel,
      quantity: p.quantity,
      quantityMin: p.quantityMin,
      quantityMax: p.quantityMax,
      deadlineLabel: p.deadlineLabel,
      paymentTerms: p.paymentTerms,
      summary: p.summary,
    })),
  }
}

export function formatUsd(amount: number): string {
  if (amount === 0) return '$0'
  return `$${amount.toLocaleString('en-US')}`
}
