/**
 * Skyline HQ — Drop-in Lead Quality Gate & Fair-Billing Engine
 * Zero external dependencies. ES Module (Node 18+).
 *
 * Usage:
 *   import { runQualityGate } from './qualityGate.mjs';
 *   const result = runQualityGate(rawCandidates, {
 *     brief: 'B2B SEO and content marketing agencies in Austin, Texas',
 *     targetCity: 'Austin',
 *     targetCountry: 'US',
 *     targetIndustryKeywords: ['marketing', 'advertising', 'seo', 'content', 'agency', 'digital', 'creative'],
 *     bannedIndustryKeywords: ['law firm', 'tax advice', 'accounting', 'medical clinic'],
 *     requireDeliverableEmail: true,
 *     maxDelivered: 10,
 *   });
 *   // result.delivered        -> clean, billable companies
 *   // result.rejectionLedger  -> cut candidates with exact reason codes
 *   // result.creditsCharged   -> ALWAYS equals result.delivered.length
 */

export const ROLE_PREFIXES = new Set([
  'info', 'hello', 'hi', 'hey', 'contact', 'support', 'suppor', 'sales',
  'business', 'biz', 'partners', 'partner', 'office', 'admin', 'team',
  'marketing', 'growth', 'more', 'inquiries', 'inquiry', 'enquiries',
  'enquiry', 'press', 'media', 'pr', 'hr', 'careers', 'jobs', 'billing',
  'finance', 'accounts', 'legal', 'privacy', 'help', 'general', 'mail',
  'service', 'services', 'welcome', 'studio', 'agency', 'london', 'berlin',
  'nyc', 'austin', 'uk', 'us', 'eu', 'hq', 'noreply', 'no-reply', 'donotreply',
]);

export const FAKE_EMAIL_LOCALS = new Set([
  'jdoe', 'johndoe', 'janedoe', 'test', 'testing', 'example', 'sample',
  'user', 'demo', 'placeholder', 'fake', 'none', 'na', 'null', 'undefined',
]);

export const EMAIL_TYPOS = {
  suppor: 'Possible typo for support@',
  inf: 'Truncated local part',
  hell: 'Truncated local part',
  contac: 'Truncated local part',
};

const COUNTRY_DIAL_CODES = {
  US: ['+1', '1'],
  CA: ['+1', '1'],
  UK: ['+44', '44'],
  GB: ['+44', '44'],
  DE: ['+49', '49'],
  ES: ['+34', '34'],
  FR: ['+33', '33'],
  NL: ['+31', '31'],
  IE: ['+353', '353'],
  BR: ['+55', '55'],
};

const COUNTRY_ALIASES = {
  'united states': 'US', usa: 'US', us: 'US',
  'united kingdom': 'UK', uk: 'UK', gb: 'UK', 'great britain': 'UK',
  germany: 'DE', deutschland: 'DE', de: 'DE',
  spain: 'ES', es: 'ES',
  france: 'FR', fr: 'FR',
  netherlands: 'NL', nl: 'NL',
  ireland: 'IE', ie: 'IE',
  canada: 'CA', ca: 'CA',
  brazil: 'BR', br: 'BR',
};

const GENERIC_TITLE_PATTERNS = [
  /^online marketing agency\b/i,
  /^content marketing services\b/i,
  /^seo agency\b/i,
  /^digital marketing agency\b/i,
  /^law\s*&\s*tax advice\b/i,
  /^tram advertising\b/i,
  /^revenue operations software$/i,
  /^home(\s*[-|–—].*)?$/i,
];

const CRM_VENDORS = ['hubspot', 'salesforce', 'pipedrive', 'zoho', 'attio', 'close crm'];

const ACRONYMS = new Set(['seo', 'pr', 'ai', 'b2b', 'b2c', 'hmg', 'hmi', 'ztabs', 'bai']);

export function normalizeCountry(value = '') {
  const key = String(value).trim().toLowerCase();
  return COUNTRY_ALIASES[key] || key.toUpperCase();
}

export function extractDomainRoot(domainOrUrl = '') {
  let host = String(domainOrUrl).trim().toLowerCase();
  host = host.replace(/^https?:\/\//, '').replace(/^www\./, '').split('/')[0];
  if (!host) return '';
  const parts = host.split('.');
  // handle co.uk / com.au style
  if (parts.length >= 3 && ['co', 'com', 'org', 'net'].includes(parts[parts.length - 2])) {
    return parts[parts.length - 3];
  }
  return parts[0] || host;
}

export function humanizeDomain(domainOrUrl = '') {
  const root = extractDomainRoot(domainOrUrl);
  if (!root) return '';
  return root
    .split(/[-_]+/)
    .filter(Boolean)
    .map((w) => (ACRONYMS.has(w) ? w.toUpperCase() : w.charAt(0).toUpperCase() + w.slice(1)))
    .join(' ');
}

export function cleanBrandName({ name = '', ogSiteName = '', domain = '', website = '' }) {
  const candidate = String(ogSiteName || name || '').trim();
  // Strip trailing SEO pipe/dash suffixes: "HMG Creative | Austin Branding Agency"
  const stripped = candidate.split(/\s+[|\-–—]\s+/)[0].trim();
  const isGeneric =
    !stripped ||
    stripped.length > 48 ||
    GENERIC_TITLE_PATTERNS.some((re) => re.test(stripped));

  if (!isGeneric) return { brand: stripped, cleaned: stripped !== name };

  const fallback = humanizeDomain(domain || website);
  return { brand: fallback || stripped || 'Unknown Company', cleaned: true };
}

export function isFakePhone(phone = '') {
  const digits = String(phone).replace(/\D/g, '');
  if (!digits || digits.length < 7) return false;
  if (/5550?1\d{2}$/.test(digits) || digits.includes('5551234') || digits.includes('1234567')) return true;
  if (/^(\d)\1{6,}$/.test(digits)) return true;
  return false;
}

export function phoneMatchesCountry(phone = '', countryCode = '') {
  const p = String(phone).trim();
  if (!p || !countryCode || !p.startsWith('+')) return true; // skip check if local/absent
  const allowed = COUNTRY_DIAL_CODES[countryCode];
  if (!allowed) return true;
  const digits = p.replace(/[^\d+]/g, '');
  return allowed.some((code) => digits.startsWith(code.startsWith('+') ? code : `+${code}`));
}

export function classifyEmail({ email = '', decisionMakerName = '' }) {
  const e = String(email).trim().toLowerCase();
  if (!e || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e)) {
    return { validSyntax: false, badge: 'INVALID', reason: 'MISSING_OR_MALFORMED_EMAIL' };
  }
  const [localRaw, domain] = e.split('@');
  const local = localRaw.split('+')[0];
  const localAlpha = local.replace(/[^a-z]/g, '');

  if (domain.endsWith('example.com') || domain.endsWith('test.com') || FAKE_EMAIL_LOCALS.has(localAlpha)) {
    return { validSyntax: false, badge: 'FAKE_BLOCKED', reason: `PLACEHOLDER_EMAIL (${e})` };
  }
  if (EMAIL_TYPOS[local]) {
    return { validSyntax: false, badge: 'TYPO_SUSPECTED', reason: `${EMAIL_TYPOS[local]} (${e})` };
  }
  if (ROLE_PREFIXES.has(local) || ROLE_PREFIXES.has(local.split(/[._-]/)[0])) {
    return { validSyntax: true, badge: 'ROLE_BASED', reason: null };
  }

  // Only allow NAMED_VERIFIED if decision-maker name aligns with email local part!
  const dmTokens = String(decisionMakerName || '')
    .toLowerCase()
    .replace(/[^a-z\s]/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length >= 2 && t !== 'na');

  if (dmTokens.length > 0) {
    const matchesDm = dmTokens.some((tok) => local.includes(tok) || (tok.length >= 3 && local.startsWith(tok[0]) && local.includes(dmTokens[dmTokens.length - 1])));
    if (!matchesDm) {
      return { validSyntax: true, badge: 'NAME_MISMATCH', reason: `EMAIL_NAME_MISMATCH (${e} vs ${decisionMakerName})` };
    }
    return { validSyntax: true, badge: 'NAMED_VERIFIED', reason: null };
  }

  // No decision-maker found, but non-role mailbox — label honestly as PUBLISHED_UNMATCHED
  return { validSyntax: true, badge: 'ROLE_OR_UNMATCHED', reason: null };
}

export function checkOutreachAngle({ angle = '', techStack = [] }) {
  const a = String(angle || '').trim();
  if (!a || /^(n\/?a|none|null|-)$/i.test(a)) {
    return { ok: false, reason: 'MISSING_OUTREACH_ANGLE' };
  }
  const lowerA = a.toLowerCase();
  const stackStr = (Array.isArray(techStack) ? techStack.join(' ') : String(techStack || '')).toLowerCase();
  // Catch classic AI contradiction: "lacks a CRM ... HubSpot"
  if (/lack(s|ing)?\s+a?\s*(dedicated\s+)?crm/.test(lowerA) && CRM_VENDORS.some((v) => lowerA.includes(v) || stackStr.includes(v))) {
    return { ok: false, reason: 'CONTRADICTORY_OUTREACH_ANGLE (CRM claim conflicts with HubSpot/CRM in stack)' };
  }
  return { ok: true, reason: null };
}

export function evaluateCandidate(raw, opts = {}) {
  const reasons = [];
  const warnings = [];
  const targetCity = String(opts.targetCity || '').trim().toLowerCase();
  const targetCountry = normalizeCountry(opts.targetCountry || '');
  const requireDeliverableEmail = opts.requireDeliverableEmail !== false;
  const maxAgeDays = opts.maxAgeDays ?? 30;
  const now = opts.now ? new Date(opts.now) : new Date();

  // 1. Clean brand name
  const { brand, cleaned } = cleanBrandName(raw);
  if (cleaned) warnings.push(`Brand cleaned from "${raw.name}" to "${brand}"`);

  // 2. Deliverability flag from verifier / pipeline
  const deliverable = raw.emailDeliverable !== false && raw.deliverabilityStatus !== 'NOT_DELIVERABLE';
  if (requireDeliverableEmail && !deliverable) {
    reasons.push('NOT_DELIVERABLE_EMAIL');
  }

  // 3. Email classification & fake blocker
  const emailCheck = classifyEmail({ email: raw.email, decisionMakerName: raw.decisionMakerName });
  if (!emailCheck.validSyntax) reasons.push(emailCheck.reason);
  if (emailCheck.badge === 'NAME_MISMATCH') reasons.push(emailCheck.reason);

  // 4. Phone sanity & country match
  const candCountry = normalizeCountry(raw.country || '');
  let phone = raw.phone || '';
  if (phone && isFakePhone(phone)) {
    warnings.push(`Removed fake phone placeholder (${phone})`);
    reasons.push(`FAKE_PHONE (${phone})`);
    phone = '';
  } else if (phone && candCountry && !phoneMatchesCountry(phone, candCountry)) {
    reasons.push(`PHONE_COUNTRY_MISMATCH (${phone} vs ${raw.country})`);
  }

  // 5. Location lock (city + country)
  if (targetCity && raw.city && !String(raw.city).toLowerCase().includes(targetCity)) {
    reasons.push(`WRONG_CITY (got "${raw.city}", wanted "${opts.targetCity}")`);
  }
  if (targetCountry && candCountry && candCountry !== targetCountry) {
    reasons.push(`WRONG_COUNTRY (got "${raw.country}", wanted "${opts.targetCountry}")`);
  }

  // 6. Industry guard
  const textBlob = `${raw.name || ''} ${raw.industry || ''} ${raw.description || ''}`.toLowerCase();
  for (const ban of opts.bannedIndustryKeywords || []) {
    if (textBlob.includes(ban.toLowerCase())) {
      reasons.push(`OFF_INDUSTRY (matched "${ban}")`);
      break;
    }
  }
  if ((opts.targetIndustryKeywords || []).length > 0) {
    const matched = opts.targetIndustryKeywords.some((kw) => textBlob.includes(kw.toLowerCase()));
    if (!matched) reasons.push('INDUSTRY_NOT_MATCHED');
  }

  // 7. Outreach angle check
  const angleCheck = checkOutreachAngle({ angle: raw.outreachAngle, techStack: raw.techStack });
  if (!angleCheck.ok) {
    if (opts.rejectMissingAngle !== false) reasons.push(angleCheck.reason);
    else warnings.push(angleCheck.reason);
  }

  // 8. Completeness / freshness
  if (typeof raw.completeness === 'number' && raw.completeness < (opts.minCompleteness ?? 50)) {
    reasons.push(`LOW_COMPLETENESS (${raw.completeness}%)`);
  }
  if (raw.verifiedAt) {
    const ageDays = (now - new Date(raw.verifiedAt)) / 86_400_000;
    if (ageDays > maxAgeDays) {
      warnings.push(`Record verified ${Math.round(ageDays)}d ago — consider re-running`);
    }
  }

  const passed = reasons.length === 0;
  return {
    passed,
    reasons,
    warnings,
    lead: {
      ...raw,
      brandName: brand,
      rawTitle: raw.name,
      emailBadge: emailCheck.badge,
      emailDeliverable: deliverable,
      phone,
      countryCode: candCountry,
    },
  };
}

export function runQualityGate(rawCandidates = [], opts = {}) {
  const maxDelivered = opts.maxDelivered ?? 10;
  const delivered = [];
  const rejectionLedger = [];
  const seenDomains = new Set();

  for (const cand of rawCandidates) {
    const domainKey = String(cand.domain || cand.website || '').toLowerCase().replace(/^https?:\/\/(www\.)?/, '').split('/')[0];
    if (domainKey && seenDomains.has(domainKey)) {
      rejectionLedger.push({
        company: cand.name || domainKey,
        domain: domainKey,
        reasons: ['DUPLICATE_DOMAIN'],
      });
      continue;
    }

    const res = evaluateCandidate(cand, opts);
    if (res.passed && delivered.length < maxDelivered) {
      if (domainKey) seenDomains.add(domainKey);
      delivered.push(res.lead);
    } else if (!res.passed) {
      rejectionLedger.push({
        company: res.lead.brandName,
        rawTitle: cand.name,
        domain: domainKey || '—',
        city: cand.city || '—',
        reasons: res.reasons,
      });
    }
  }

  // Fair billing law: ONLY delivered, passed leads consume credits!
  return {
    brief: opts.brief || '',
    generatedAt: (opts.now ? new Date(opts.now) : new Date()).toISOString(),
    screenedCount: rawCandidates.length,
    deliveredCount: delivered.length,
    rejectedCount: rejectionLedger.length,
    creditsCharged: delivered.length,
    delivered,
    rejectionLedger,
  };
}
