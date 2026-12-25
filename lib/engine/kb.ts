import { CATALOGUE } from './pricing'

/**
 * Approved Knowledge Base — the ONLY source of facts agents may use.
 * Every statement below is drawn from the approved Skyline Engine 2 document or the locked
 * pricing catalogue. Do not add clients, testimonials, guarantees, results, or features here.
 */
export interface KbEntry {
  readonly id: string
  readonly topic: string
  readonly keywords: readonly string[]
  readonly answer: string
}

const ENTRIES: KbEntry[] = [
  {
    id: 'what_is_skyline',
    topic: 'What Skyline is',
    keywords: ['what is skyline', 'about skyline', 'what do you do', 'skyline platform', 'self-service', 'managed research'],
    answer:
      'Skyline is a self-service research platform plus a managed research service. We help B2B marketing and sales-research teams get researched company profiles built from public business sources, with source references included.',
  },
  {
    id: 'engine1',
    topic: 'Engine 1',
    keywords: ['engine 1', 'engine1', 'how does research work', 'how do you research', 'research engine'],
    answer:
      'Engine 1 is Skyline’s research engine. It discovers companies, researches the requested fields, collects source references, and produces the deliverables: a PDF report, a CSV file, and a rejection ledger.',
  },
  {
    id: 'engine2',
    topic: 'Engine 2',
    keywords: ['engine 2', 'engine2', 'who am i talking to', 'how does your team work', 'operations'],
    answer:
      'Engine 2 is Skyline’s acquisition and operations system. Its AI agents find prospects, communicate with businesses, understand requirements, present Skyline services, and agree standard deals inside locked rules. Humans handle payment verification and research quality control and delivery.',
  },
  {
    id: 'services',
    topic: 'Services and packages',
    keywords: ['services', 'packages', 'what do you offer', 'options', 'products', 'pricing', 'price', 'cost', 'how much', 'quote'],
    answer:
      'Skyline offers four standard packages: Free Sample (10 profiles, under 4 hours, $0), Guided Pilot (50 profiles, 3–5 business days, $299), Guided Pilot Plus (100 profiles, 3–5 business days, $499), and DFY Research Sprint (100–150 profiles, 7 business days, $1,500). Payment terms for paid packages are 100% upfront, verified before research begins.',
  },
  {
    id: 'pricing_locked',
    topic: 'Locked pricing',
    keywords: ['discount', 'cheaper', 'lower price', 'negotiate price', 'deal on price', 'coupon', 'special price'],
    answer:
      'Skyline’s prices are fixed: Free Sample $0, Guided Pilot $299, Guided Pilot Plus $499, DFY Research Sprint $1,500. We do not offer discounts, and agents cannot change prices. Any pricing request outside these packages goes to the Skyline HQ team for review.',
  },
  {
    id: 'delivery',
    topic: 'Delivery expectations',
    keywords: ['delivery', 'how long', 'turnaround', 'deadline', 'when will i get', 'deliverables', 'what do i receive', 'format', 'pdf', 'csv', 'timeline'],
    answer:
      'Deliverables are a PDF report, a CSV file, and a rejection ledger. Free Sample is delivered in under 4 hours. Guided Pilot and Guided Pilot Plus are delivered in 3–5 business days. DFY Research Sprint is delivered in 7 business days. Every order goes through human quality review before delivery.',
  },
  {
    id: 'payment_terms',
    topic: 'Payment terms',
    keywords: ['payment', 'pay', 'upfront', 'invoice', 'how do i pay', 'grey', 'terms'],
    answer:
      'For paid packages, payment is 100% upfront and must be verified before research begins. The Skyline HQ team sends payment instructions directly from support@skylinehq.app once a deal is agreed. The free sample requires no payment.',
  },
  {
    id: 'refund_direction',
    topic: 'Refund policy direction',
    keywords: ['refund', 'money back', 'cancel order', 'chargeback', 'guarantee'],
    answer:
      'Refund requests are reviewed by the human Skyline HQ team against the agreed scope and delivery terms. No refund commitment is made in conversation, and agents cannot promise refunds.',
  },
  {
    id: 'fields_supported',
    topic: 'Fields and data',
    keywords: ['fields', 'what data', 'what columns', 'what information', 'data points', 'profile fields', 'what do you research'],
    answer:
      'Commonly requested fields include company name, website, industry, location, description, public business contact, source URLs, and date verified. If a requested field cannot be researched, it is marked unavailable in the deliverables — it is never fabricated. Any field outside what Engine 1 supports is flagged to the Skyline HQ team before an order is confirmed.',
  },
  {
    id: 'data_sources',
    topic: 'Data sources and contacts',
    keywords: ['where do you get data', 'data source', 'personal email', 'private contact', 'personal contact', 'phone number', 'scrape'],
    answer:
      'Skyline researches public business contacts and public sources only, and includes source URLs. We do not supply private personal contacts or guessed contacts. We cannot guarantee contact availability, replies, or sales.',
  },
  {
    id: 'where_operate',
    topic: 'Countries served (Phase 1)',
    keywords: ['which countries', 'where do you operate', 'usa', 'uk', 'canada', 'australia', 'regions', 'locations'],
    answer:
      'In Phase 1, Skyline works with businesses in the United States, United Kingdom, Canada, and Australia.',
  },
  {
    id: 'who_for',
    topic: 'Who Skyline works with',
    keywords: ['who is this for', 'who do you work with', 'agencies', 'clients', 'fit'],
    answer:
      'Skyline works with B2B marketing agencies, ABM agencies, market-research firms, prospecting and sales-research agencies, and white-label agencies.',
  },
  {
    id: 'limits',
    topic: 'Honest limits',
    keywords: ['can you guarantee', 'guarantee', 'results', 'how many will reply', 'success rate', 'accuracy', 'testimonials', 'case study', 'clients'],
    answer:
      'We do not guarantee contact availability, replies, or sales. We do not publish client results or testimonials in outreach. Research is built from public sources with source references, and unavailable fields are marked unavailable rather than fabricated.',
  },
  {
    id: 'ai_disclosure',
    topic: 'AI disclosure',
    keywords: ['are you ai', 'are you human', 'is this ai', 'is this a bot', 'robot', 'real person', 'chatbot', 'automated', 'human or ai', 'bot'],
    answer:
      'Yes — this outreach is AI-operated on behalf of Skyline HQ, supervised by humans. I’m part of the Skyline HQ Team and I won’t pretend to be a person. If you’d prefer to speak with a human, say so and the Skyline HQ team will pick it up.',
  },
  {
    id: 'free_sample',
    topic: 'Free sample',
    keywords: ['free sample', 'free', 'trial', 'sample', 'try it'],
    answer:
      'The Free Sample is 10 profiles delivered in under 4 hours for $0. It is a standard package and requires no payment.',
  },
  {
    id: 'custom_work',
    topic: 'Custom requests and private contacts',
    keywords: ['custom', 'private contact', 'personal email', 'personal phone', 'custom scope', 'white label', 'white-label'],
    answer:
      'Skyline works from the standard packages listed above. Custom scopes, private personal contacts, and pricing changes are not agreed in conversation — they are passed to the human Skyline HQ team for review.',
  },
  {
    id: 'outreach_how',
    topic: 'Why you were contacted',
    keywords: ['why are you contacting me', 'how did you find me', 'where did you get my email', 'why did i get this'],
    answer:
      'Skyline HQ contacted you at a public business contact address found on your company’s public website or public business listings, because your agency works in B2B marketing or sales research. You can reply “No thanks” and we will not contact you again.',
  },
]

export const KB_ENTRIES: readonly KbEntry[] = Object.freeze(ENTRIES.map((e) => Object.freeze(e)))

export function findKbEntry(id: string): KbEntry | undefined {
  return KB_ENTRIES.find((e) => e.id === id)
}

function normalise(text: string): string {
  return text.toLowerCase().replace(/\s+/g, ' ').trim()
}

/** Simple deterministic KB match used for mock/dry-run FAQ replies. */
export function findFaqAnswer(text: string): { entry: KbEntry; score: number } | null {
  const t = normalise(text)
  let best: { entry: KbEntry; score: number } | null = null
  for (const entry of KB_ENTRIES) {
    let score = 0
    for (const kw of entry.keywords) {
      if (t.includes(kw)) score += kw.split(' ').length * 2
    }
    // token overlap with topic words
    for (const word of normalise(entry.topic).split(' ')) {
      if (word.length > 4 && t.includes(word)) score += 1
    }
    if (score > 0 && (!best || score > best.score)) best = { entry, score }
  }
  return best
}

/** Facts block injected into live agent instructions. */
export function kbFactsForPrompt(): string {
  return KB_ENTRIES.map((e) => `## ${e.topic}\n${e.answer}`).join('\n\n')
}

export function pricingFactsForPrompt(): string {
  return CATALOGUE.map((p) => `- ${p.sku} ${p.name}: ${p.priceLabel} — ${p.profilesLabel}, ${p.deadlineLabel}. ${p.paymentTerms}`).join('\n')
}
