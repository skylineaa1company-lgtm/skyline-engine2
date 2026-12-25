import { getPackage, type Package } from './pricing'
import { AI_ASSIST_LINE, SENDER_NAME, STOP_FOOTER, finalizeMessage, withFooter } from './messaging'
import type { Country, SkuCode } from './types'

function signoff(style: 'best' | 'kind' | 'warm' | 'regards'): string {
  const map = { best: 'Best regards,', kind: 'Kind regards,', warm: 'Warm regards,', regards: 'Regards,' }
  return `${map[style]}\n${SENDER_NAME}\n${AI_ASSIST_LINE}`
}

export function firstOutreachTemplate(company: {
  name: string
  country: Country
}): { subject: string; body: string } {
  const name = company.name
  const base = `Hi ${name} team,`
  let body: string

  if (company.country === 'US') {
    body = `${base}

${name} came up while reviewing B2B marketing agencies in the United States.

Skyline is a self-service research platform plus a managed research service. We build researched company profiles from public business sources, with source references.

If useful, we offer a free sample: 10 profiles delivered in under 4 hours for $0. Paid packages start at $299 for 50 profiles in 3–5 business days.

Would this be relevant for ${name}?

${signoff('best')}`
    return { subject: `Quick question for ${name}`, body: finalizeMessage(body) }
  }

  if (company.country === 'UK') {
    body = `${base}

I hope this is a convenient moment. While reviewing B2B marketing agencies in the United Kingdom, we came across ${name}.

Skyline is a self-service research platform plus a managed research service. We build researched company profiles from public business sources, with source references.

We offer a free sample of 10 profiles, delivered in under 4 hours at no cost. Our paid packages begin at $299 for 50 profiles, delivered in 3–5 business days.

Would you be open to having a look?

${signoff('kind')}`
    return { subject: `A note for ${name} about research support`, body: finalizeMessage(body) }
  }

  if (company.country === 'CA') {
    body = `${base}

I hope your week is going well. While reviewing B2B marketing agencies in Canada, we came across ${name} and thought this might be a good fit.

Skyline is a self-service research platform plus a managed research service. We build researched company profiles from public business sources, with source references included.

There is a free sample — 10 profiles in under 4 hours for $0 — and paid packages start at $299 for 50 profiles in 3–5 business days.

Would that be helpful for your team?

${signoff('warm')}`
    return { subject: `Research support for ${name}?`, body: finalizeMessage(body) }
  }

  // AU — direct
  body = `${base}

Straight to the point: while reviewing B2B marketing agencies in Australia, we came across ${name}.

Skyline is a self-service research platform plus a managed research service. We build researched company profiles from public business sources with source references.

Free sample: 10 profiles, under 4 hours, $0. Paid packages start at $299 for 50 profiles, 3–5 business days.

Worth a look for ${name}?

${signoff('regards')}`
  return { subject: `Research support for ${name}`, body: finalizeMessage(body) }
}

function packageLine(pkg: Package): string {
  return `- ${pkg.sku} ${pkg.name} — ${pkg.priceLabel} — ${pkg.profilesLabel}, ${pkg.deadlineLabel}`
}

export function salesPresentationTemplate(input: {
  company: string
  quantity?: number
  recommended?: Package | null
  industries?: string[]
  locations?: string[]
  fields?: string[]
  missing: string[]
}): { subject: string; body: string } {
  const lines: string[] = []
  lines.push(`Hello ${input.company} team,`)
  lines.push('')
  lines.push('Thanks for getting back to us. Skyline offers four standard packages:')
  lines.push('')
  for (const sku of ['SAMPLE-10', 'PILOT-50', 'PILOT-100', 'SPRINT-150'] as SkuCode[]) {
    lines.push(packageLine(getPackage(sku)))
  }
  lines.push('')
  lines.push(
    'All paid packages are 100% upfront: payment is verified before research begins. Deliverables are a PDF report, a CSV file, and a rejection ledger, released after human quality review.',
  )
  lines.push('')
  if (input.recommended) {
    const p = input.recommended
    lines.push(
      `Based on ${input.quantity} profiles, the standard package that fits is ${p.sku} ${p.name}: ${p.priceLabel} for ${p.profilesLabel}, delivered in ${p.deadlineLabel}.`,
    )
    lines.push('')
  }
  if (input.industries?.length) lines.push(`Industries: ${input.industries.join(', ')}`)
  if (input.locations?.length) lines.push(`Locations: ${input.locations.join(', ')}`)
  if (input.fields?.length) lines.push(`Fields requested: ${input.fields.join(', ')}`)
  if (input.industries?.length || input.locations?.length || input.fields?.length) lines.push('')
  if (input.missing.length > 0) {
    lines.push(`To confirm the right package, could you tell us:`)
    for (const m of input.missing) lines.push(`- ${m}`)
    lines.push('')
  }
  lines.push('Would you like to proceed with one of these standard packages?')
  lines.push('')
  lines.push(signoff('best'))
  return { subject: `Skyline research packages for ${input.company}`, body: finalizeMessage(lines.join('\n')) }
}

export function quoteTemplate(input: {
  company: string
  pkg: Package
  quantity: number
  industry: string
  location: string
  fields: string[]
}): { subject: string; body: string } {
  const { pkg } = input
  const lines = [
    `Hello ${input.company} team,`,
    '',
    `Based on what you shared, the standard package that fits is:`,
    '',
    `${pkg.sku} — ${pkg.name}`,
    `- Profiles: ${input.quantity}`,
    `- Delivery: ${pkg.deadlineLabel}`,
    `- Price: ${pkg.priceLabel}`,
    `- Payment: ${pkg.paymentTerms}`,
    '',
    `Scope: ${input.quantity} researched company profiles — industry: ${input.industry}; location: ${input.location}; fields: ${input.fields.join(', ')}.`,
    '',
    'If you would like to go ahead, please reply confirming that you accept the scope, quantity, price, delivery timeframe, and payment terms. Once you accept, the Skyline HQ team will email payment instructions from support@skylinehq.app before any research begins.',
    '',
    signoff('best'),
  ]
  return {
    subject: `Your Skyline quote — ${pkg.sku} (${pkg.priceLabel})`,
    body: finalizeMessage(lines.join('\n')),
  }
}

export function refusalTemplate(input: {
  company: string
  reason: 'discount' | 'custom' | 'personal_contact'
  pkg: Package | null
  quantity?: number
}): { subject: string; body: string } {
  const lines = [`Hello ${input.company} team,`, '', 'Thank you for your message.', '']
  if (input.reason === 'discount') {
    lines.push(
      'Skyline’s prices are fixed, and we do not offer discounts. Any pricing exception is reviewed only by the human Skyline HQ team, not agreed in conversation.',
    )
  } else if (input.reason === 'personal_contact') {
    lines.push(
      'Skyline researches public business contacts and public sources only. We do not provide private personal contacts, and we do not guess contact details.',
    )
  } else {
    lines.push(
      'Skyline works from its standard packages. Custom scopes are not agreed in conversation and are passed to the human Skyline HQ team for review.',
    )
  }
  if (input.pkg) {
    lines.push('')
    lines.push(
      `The standard package that fits your request is ${input.pkg.sku} ${input.pkg.name}: ${input.pkg.priceLabel} for ${input.pkg.profilesLabel}, delivered in ${input.pkg.deadlineLabel}. ${input.pkg.paymentTerms}`,
    )
  }
  lines.push('')
  lines.push('I’ve flagged your note for the Skyline HQ team.')
  lines.push('')
  lines.push(signoff('best'))
  return {
    subject: `Re: your Skyline enquiry`,
    body: finalizeMessage(lines.join('\n')),
  }
}

export function faqReplyTemplate(company: string, answer: string): { subject: string; body: string } {
  const body = `Hello ${company} team,

Thank you for your question.

${answer}

${signoff('best')}`
  return { subject: `Re: your Skyline question`, body: finalizeMessage(body) }
}

export function identityReplyTemplate(company: string): { subject: string; body: string } {
  const body = `Hello ${company} team,

Thanks for asking directly. You are speaking with the Skyline HQ Team — and yes, this outreach is AI-operated, supervised by humans. We will not pretend to be a person. If you would prefer a human from Skyline HQ to take over this conversation, reply and we will arrange it.

${signoff('best')}`
  return { subject: `Re: your question about this outreach`, body: finalizeMessage(body) }
}

export function followUpTemplate(input: { company: string; sku: string; dealId: string }): {
  subject: string
  body: string
} {
  const body = `Hello ${input.company} team,

Thank you for working with Skyline HQ on order ${input.dealId}. Your ${input.sku} research delivery has been sent.

If anything in the files needs attention, reply to this email and the Skyline HQ team will look into it.

${signoff('best')}`
  return { subject: `Thank you — Skyline order ${input.dealId}`, body: finalizeMessage(body) }
}

export function deliveryNotificationDraft(input: {
  company: string
  dealId: string
  sku: string
  quantity: number
}): { subject: string; body: string } {
  const body = `Hello ${input.company} team,

Your Skyline research order ${input.dealId} (${input.sku}, ${input.quantity} researched profiles) has passed human quality review. The deliverables are being sent to you with this notice.

Deliverables: PDF report, CSV file, and rejection ledger.

If any file is missing, or a field looks wrong, reply to this email or contact support@skylinehq.app and the Skyline HQ team will look into it.

Kind regards,
${SENDER_NAME}`
  return {
    subject: `Your Skyline research delivery — ${input.dealId}`,
    body: withFooter(body),
  }
}

export function greyInstructionsDraft(input: {
  company: string
  dealId: string
  pkg: Package
  quantity: number
  greyAccountDetails?: string
  fromAddress: string
}): { from: string; to: string; subject: string; body: string } {
  const { pkg } = input
  const details =
    input.greyAccountDetails ??
    '[OWNER PLUG SLOT: add your Grey account details in Settings (GREY_ACCOUNT_DETAILS) before sending this draft]'
  const lines = [
    `Hello ${input.company} team,`,
    '',
    'Thank you for confirming your order. Here are the payment details:',
    '',
    `Order reference: ${input.dealId}`,
    `Package: ${pkg.sku} ${pkg.name}`,
    `Profiles: ${input.quantity}`,
    `Amount: ${pkg.priceLabel}`,
    `Delivery after payment verification: ${pkg.deadlineLabel}`,
    `Terms: ${pkg.paymentTerms}`,
    '',
    pkg.priceUsd > 0
      ? `Please send ${pkg.priceLabel} via Grey using the reference "${input.dealId}".`
      : 'No payment is required for the free sample.',
    '',
    `Grey payment details: ${details}`,
    '',
    'Payment is checked by the Skyline HQ team. Research begins once payment is verified.',
    '',
    `Kind regards,\n${SENDER_NAME}\n${input.fromAddress}`,
  ]
  return {
    from: input.fromAddress,
    to: '',
    subject: `Skyline payment instructions — ${input.dealId} (${pkg.sku})`,
    body: lines.join('\n'),
  }
}

export function stopFooter(): string {
  return STOP_FOOTER
}
