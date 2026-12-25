export const SENDER_NAME = 'Skyline HQ Team'
export const AI_ASSIST_LINE = 'AI-assisted outreach, supervised by humans.'
export const STOP_FOOTER =
  'If this isn\'t relevant, reply "No thanks" and we won\'t contact you again.'

const LINK_PATTERN = /\bhttps?:\/\/|\bwww\.|\[[^\]]+\]\([^)]+\)|<a\s|mailto:/i
const HTML_PATTERN = /<\/?[a-z][^>]*>/i
const HUMAN_CLAIM_PATTERN =
  /(\bI am (a |an )?(real )?human\b|\bI'm (a |an )?(real )?human\b|\bthis is a real person\b|\bwritten by a human\b|\bspeaking as a human\b)/i

export interface MessageValidation {
  ok: boolean
  errors: string[]
}

export function findLinks(text: string): string[] {
  const matches = text.match(/\bhttps?:\/\/\S+|\bwww\.\S+|mailto:\S+|\[[^\]]+\]\([^)]+\)|<a\s[^>]*>/gi)
  return matches ?? []
}

export function hasStopFooter(body: string): boolean {
  return body.trimEnd().endsWith(STOP_FOOTER)
}

/** Checks every rule that applies to AI-composed outbound email. */
export function validateOutboundMessage(input: { subject: string; body: string }): MessageValidation {
  const errors: string[] = []
  const subject = (input.subject ?? '').trim()
  const body = (input.body ?? '').trim()
  if (!subject) errors.push('Subject is empty')
  if (subject && LINK_PATTERN.test(subject)) errors.push('Subject contains a link')
  if (!body) errors.push('Body is empty')
  if (body && !hasStopFooter(body)) errors.push('Missing required opt-out footer at the end of the message')
  if (body && LINK_PATTERN.test(body)) errors.push('Links are not allowed in outbound messages')
  if (body && HTML_PATTERN.test(body)) errors.push('HTML is not allowed — messages must be plain text')
  if (body && !body.includes(SENDER_NAME)) errors.push('Sender identity "Skyline HQ Team" is missing')
  if (body && HUMAN_CLAIM_PATTERN.test(body)) errors.push('Message claims to be from a human')
  // The footer itself contains required text; check for accidental double footers.
  if (body) {
    const count = body.split(STOP_FOOTER).length - 1
    if (count > 1) errors.push('Footer appears more than once')
  }
  return { ok: errors.length === 0, errors }
}

/** Guarantees a compliant ending: sign-off, then the exact footer as the last line. */
export function finalizeMessage(body: string): string {
  let text = body.replace(/\r\n/g, '\n').trim()
  // remove any existing footer(s) so we can place one exact copy at the end
  text = text.split(STOP_FOOTER).join('').trim()
  if (!text.includes(SENDER_NAME)) {
    text = `${text}\n\nBest regards,\n${SENDER_NAME}\n${AI_ASSIST_LINE}`
  }
  return `${text}\n\n${STOP_FOOTER}`
}

export function stripSubjectPrefixes(subject: string): string {
  return subject.replace(/^((re|fwd?):\s*)+/i, '').trim()
}

export function replySubject(subject: string | undefined, fallback: string): string {
  const base = subject ? stripSubjectPrefixes(subject) : fallback
  if (!base) return fallback
  return /^re:/i.test(subject ?? '') ? (subject as string) : `Re: ${base}`
}

/** Footer-safe plain text for transactional human drafts (Grey instructions, delivery notice). */
export function withFooter(body: string): string {
  return `${body.replace(/\r\n/g, '\n').trim()}\n\n${STOP_FOOTER}`
}

export function containsPersonalContactRequest(text: string): boolean {
  return /\b(personal (email|phone|mobile|contact)|private (email|contact|details)|direct (email|phone) of|home address|mobile number of)\b/i.test(
    text,
  )
}

export function containsDiscountRequest(text: string): boolean {
  return /\b(discount|cheaper|lower (the )?price|reduce (the )?price|best price|coupon|promo|negotiable|can you do .*\$|too expensive|knock off|cut the price)\b/i.test(
    text,
  )
}

export function containsCustomRequest(text: string): boolean {
  return /\b(custom (package|scope|order|quote|report)|bespoke|tailor(ed)? package|outside the packages|different fields|white[\s-]?label (the )?report|unlimited profiles)\b/i.test(
    text,
  )
}
