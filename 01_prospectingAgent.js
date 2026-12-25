import { ROLES } from '../core/permissions.js';

const INFLUENCE_BY_TITLE = [
  { keywords: ['founder', 'co-founder', 'ceo', 'chief executive'], level: 'very_high' },
  { keywords: ['owner', 'agency owner', 'principal'], level: 'very_high' },
  { keywords: ['managing director', 'md'], level: 'very_high' },
  { keywords: ['head of operations', 'coo', 'operations director'], level: 'high' },
  { keywords: ['research director', 'head of research', 'vp research'], level: 'high' },
  { keywords: ['head of strategy', 'abm director', 'partnerships director'], level: 'high' },
  { keywords: ['project manager', 'delivery manager'], level: 'medium' }
];

const SEGMENT_KEYWORDS = {
  'B2B marketing agencies': ['b2b marketing', 'b2b agency', 'demand gen', 'growth marketing'],
  'Account-based marketing (ABM) agencies': ['abm', 'account-based', 'account based'],
  'Market research and business intelligence agencies': ['market research', 'business intelligence', 'competitive intelligence'],
  'B2B prospecting and sales research agencies': ['prospecting', 'sales research', 'outbound', 'lead research', 'sdr'],
  'White-label digital agencies': ['white-label', 'white label', 'reseller agency', 'partner agency']
};

export function classifyPurchasingInfluence(title = '') {
  const lower = String(title || '').trim().toLowerCase();
  for (const row of INFLUENCE_BY_TITLE) {
    if (row.keywords.some((k) => lower === k || lower.includes(k))) return row.level;
  }
  return 'low';
}

export function matchBuyerSegment(industry = '', description = '') {
  const hay = `${industry} ${description}`.toLowerCase();
  for (const [segment, words] of Object.entries(SEGMENT_KEYWORDS)) {
    if (words.some((w) => hay.includes(w))) return segment;
  }
  return null;
}

/**
 * Agent 1 — Prospecting Agent.
 * - Discovers & scores buyer candidates strictly against owner-confirmed ICP.
 * - Never invents contact details or treats unverified size/need as confirmed facts.
 * - Routes every saved prospect through the Safety Gate (sourceUrls + suppression_list).
 * - Never sends outreach messages.
 */
export function createProspectingAgent({ records, suppressionService = null, limitsConfig, auditLog }) {
  const target = limitsConfig.phase1Target;

  function assessFit(candidate) {
    const reasons = [];
    let score = 0;

    const country = String(candidate.country || '').trim().toUpperCase();
    const countryOk = target.targetCountries.includes(country);
    if (countryOk) {
      score += 25;
      reasons.push(`Country ${country} in Phase 1 test markets`);
    } else {
      reasons.push(`Country ${country || 'unknown'} outside Phase 1 markets`);
    }

    const segment = matchBuyerSegment(candidate.industry, candidate.businessDescription);
    if (segment) {
      score += 30;
      reasons.push(`Segment match: ${segment}`);
    }

    const influence = classifyPurchasingInfluence(candidate.decisionMakerTitle);
    if (influence === 'very_high') {
      score += 25;
      reasons.push(`Decision-maker: ${candidate.decisionMakerTitle} (very high influence)`);
    } else if (influence === 'high') {
      score += 18;
      reasons.push(`Decision-maker: ${candidate.decisionMakerTitle} (high influence)`);
    } else if (influence === 'medium') {
      score += 8;
      reasons.push(`Decision-maker: ${candidate.decisionMakerTitle} (medium influence)`);
    } else {
      reasons.push('No high-influence decision-maker verified yet');
    }

    // Separate verified size from assumption
    const sizeVerified = Boolean(candidate.employeeRangeVerified);
    if (sizeVerified && candidate.employeeCount != null) {
      const inRange =
        candidate.employeeCount >= target.employeeSizeMin &&
        candidate.employeeCount <= target.employeeSizeMax;
      if (inRange) {
        score += 10;
        reasons.push(`Verified size ${candidate.employeeCount} within ${target.employeeSizeMin}-${target.employeeSizeMax}`);
      } else {
        reasons.push(`Verified size ${candidate.employeeCount} outside ${target.employeeSizeMin}-${target.employeeSizeMax}`);
      }
    } else {
      reasons.push('Employee size not independently verified (treated as unknown)');
    }

    if (candidate.publicContactEmail) {
      score += 10;
      reasons.push('Public business contact email present');
    }

    return {
      countryOk,
      segment,
      purchasingInfluence: influence,
      sizeVerified,
      researchNeedVerified: Boolean(candidate.researchNeedVerified),
      score,
      fitPassed: Boolean(countryOk && segment && candidate.publicContactEmail && score >= 60),
      reasons
    };
  }

  function intakeCandidates({ candidates = [], dryRun = false }) {
    const existingCount = records.list().length;
    const cap = target.maxInitialAgencies || 100;
    const results = { accepted: [], suppressed: [], rejected: [], capReached: false };

    for (const raw of candidates) {
      if (existingCount + results.accepted.length >= cap) {
        results.capReached = true;
        results.rejected.push({ companyName: raw.companyName, reason: `PHASE1_CAP_REACHED (${cap})` });
        continue;
      }

      const fit = assessFit(raw);
      if (!fit.fitPassed) {
        results.rejected.push({ companyName: raw.companyName, score: fit.score, reasons: fit.reasons });
        continue;
      }
      if (!raw.sourceUrls || raw.sourceUrls.length === 0) {
        results.rejected.push({ companyName: raw.companyName, reason: 'MISSING_SOURCE_URLS' });
        continue;
      }

      // Check global suppression_list BEFORE even creating a prospect record (never re-add opted-out emails/domains!)
      if (suppressionService) {
        let host = '';
        try { host = new URL(raw.website).hostname.replace(/^www\./, '').toLowerCase(); } catch { host = ''; }
        const hit = suppressionService.isSuppressed({ email: raw.publicContactEmail || '', domain: host });
        if (hit) {
          results.suppressed.push({ companyName: raw.companyName, email: raw.publicContactEmail, reason: hit.reason });
          auditLog.record({
            actorRole: ROLES.SAFETY_GATE,
            action: 'prospect_intake_blocked_suppressed',
            details: { companyName: raw.companyName, email: raw.publicContactEmail, reason: hit.reason }
          });
          continue;
        }
      }

      if (dryRun) {
        results.accepted.push({ companyName: raw.companyName, score: fit.score, segment: fit.segment, dryRun: true });
        continue;
      }

      try {
        const created = records.createProspect({
          actorRole: ROLES.PROSPECTING_AGENT,
          prospect: {
            companyName: raw.companyName,
            website: raw.website,
            industry: fit.segment || raw.industry,
            country: raw.country,
            employeeRange: raw.employeeRange || 'unknown',
            employeeRangeVerified: Boolean(raw.employeeRangeVerified),
            decisionMakerName: raw.decisionMakerName || null,
            decisionMakerTitle: raw.decisionMakerTitle || null,
            publicContactEmail: raw.publicContactEmail,
            businessDescription: raw.businessDescription || '',
            researchNeedHypothesis: raw.researchNeedHypothesis || '',
            researchNeedVerified: Boolean(raw.researchNeedVerified),
            sourceUrls: raw.sourceUrls,
            dateVerified: raw.dateVerified || new Date().toISOString().slice(0, 10)
          }
        });

        const gated = records.approveForContact({
          recordId: created.recordId,
          actorRole: ROLES.SAFETY_GATE
        });

        auditLog.record({
          actorRole: ROLES.PROSPECTING_AGENT,
          action: 'prospect_scored',
          recordId: created.recordId,
          details: { score: fit.score, segment: fit.segment, purchasingInfluence: fit.purchasingInfluence, finalStatus: gated.status }
        });

        if (gated.status === 'opted_out') {
          results.suppressed.push({ recordId: gated.recordId, companyName: gated.companyName });
        } else {
          results.accepted.push(gated);
        }
      } catch (err) {
        results.rejected.push({ companyName: raw.companyName, reason: err.message });
      }
    }

    return results;
  }

  return { assessFit, intakeCandidates };
}
