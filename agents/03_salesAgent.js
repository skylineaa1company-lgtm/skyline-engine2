import { ROLES } from '../core/permissions.js';

const DISCOUNT_PATTERNS = [
  /\bdiscount\b/i,
  /\b\d{1,2}\s*%\s*off\b/i,
  /\bcheaper\b/i,
  /\blower (?:the )?price\b/i,
  /\bbetter price\b/i,
  /\bbudget is \$\d+/i,
  /\bhalf price\b/i,
  /\bknock (?:off|down)\b/i
];

const CUSTOM_OR_UNSUPPORTED_PATTERNS = [
  /\bpersonal (?:cell|mobile|phone|email)\b/i,
  /\bprivate (?:cell|mobile|phone|email|number)\b/i,
  /\bguarantee(?:d)? (?:sales|meetings|replies|conversion|100%)\b/i,
  /\bcustom (?:sla|contract|api|integration|nda)\b/i,
  /\bexclusiv(?:e|ity)\b/i
];

/**
 * Agent 3 — Sales Agent.
 * - Reads locked pricing.catalog.json (cannot alter prices or invent discounts).
 * - Gathers research scope, recommends approved SKUs, handles standard objections,
 *   escalates discounts / custom requests / deals > $1,500 to human.
 * - Can record `deal_agreed` ONLY on explicit customer acceptance — NEVER `payment_verified`.
 */
export function createSalesAgent({ records, pricingCatalog, llmClient, auditLog, limitsConfig }) {
  const highTicketUsd = limitsConfig.escalationTriggers?.dealAboveUsd ?? 1500;

  function recommendPackage({ quantity = 50, whiteLabel = false, recurringMonthly = false, sampleOnly = false }) {
    if (sampleOnly || Number(quantity) === 10) return pricingCatalog.getBySku('SAMPLE-10');
    const qty = Number(quantity);
    if (recurringMonthly || qty > 150) {
      if (qty > 300) return pricingCatalog.getBySku('PARTNER-WL');
      return pricingCatalog.getBySku('RETAINER-250');
    }
    if (whiteLabel || qty > 100) return pricingCatalog.getBySku('SPRINT-150');
    if (qty > 50) return pricingCatalog.getBySku('PILOT-100');
    return pricingCatalog.getBySku('PILOT-50');
  }

  function detectEscalation({ message = '', pkg = null }) {
    const reasons = [];
    if (DISCOUNT_PATTERNS.some((re) => re.test(message))) reasons.push('discount_request');
    if (CUSTOM_OR_UNSUPPORTED_PATTERNS.some((re) => re.test(message))) reasons.push('custom_or_unsupported_request');
    if (pkg && Number(pkg.priceUsd) > highTicketUsd) reasons.push(`high_ticket_over_${highTicketUsd}`);
    return reasons;
  }

  async function buildQuoteDraft({ recordId, customerMessage = '', scope }) {
    const rec = records.getById(recordId);
    if (!rec) throw new Error(`RECORD_NOT_FOUND: ${recordId}`);
    if (rec.status !== 'qualified' && rec.status !== 'negotiating') {
      throw new Error(`SALES_INVALID_STATUS: ${recordId} is "${rec.status}" (expected qualified or negotiating)`);
    }

    let current = rec;
    if (rec.status === 'qualified') {
      current = records.transition({
        recordId,
        toStatus: 'negotiating',
        actorRole: ROLES.SALES_AGENT,
        note: 'Entered commercial discussion'
      });
    }

    const pkg = recommendPackage({
      quantity: scope.quantity,
      whiteLabel: Boolean(scope.whiteLabel),
      recurringMonthly: Boolean(scope.recurringMonthly),
      sampleOnly: Boolean(scope.sampleOnly)
    });

    const escalations = detectEscalation({ message: customerMessage, pkg });
    if (escalations.includes('discount_request') || escalations.includes('custom_or_unsupported_request')) {
      const reply = [
        `Hi ${rec.decisionMakerName ? rec.decisionMakerName.split(/\s+/)[0] : 'there'},`,
        '',
        "I'm not authorized to approve custom discounts, unverified private contact fields, or non-standard contract terms automatically.",
        `Our standard approved tier matching ${scope.quantity || pkg.quantityMax} profiles is **${pkg.name} ($${pkg.priceUsd}${pkg.billing === 'monthly' ? '/mo' : ''})** — delivery in ${pkg.deliveryBusinessDays === 'weekly' ? 'weekly batches' : `${pkg.deliveryBusinessDays} business days`}.`,
        '',
        "I've flagged your exact note for a human member of The Skyline HQ Team to review and respond directly.",
        '',
        'Best regards,',
        'The Skyline HQ Team'
      ].join('\n');

      auditLog.record({
        actorRole: ROLES.SALES_AGENT,
        action: 'sales_escalated_to_human',
        recordId,
        details: { escalations, customerMessage, referencedSku: pkg.sku }
      });

      return {
        record: current,
        recommendedSku: pkg.sku,
        approvedPriceUsd: pkg.priceUsd,
        escalateHuman: true,
        escalationReasons: escalations,
        discountGranted: false,
        draftQuote: { status: 'escalated_human_review', body: reply }
      };
    }

    const priceLabel = pkg.priceUsd === 0 ? '$0 (Free Sample)' : `$${pkg.priceUsd}${pkg.billing === 'monthly' ? '/month' : ''}`;
    const deliveryLabel =
      pkg.deliveryBusinessDays === 'under_4_hours' ? 'under 4 hours'
      : pkg.deliveryBusinessDays === 'weekly' ? 'weekly delivery'
      : `${pkg.deliveryBusinessDays} business days`;

    const quoteBody = [
      `Hi ${rec.decisionMakerName ? rec.decisionMakerName.split(/\s+/)[0] : 'there'},`,
      '',
      `Based on your brief (${scope.quantity} ${scope.targetIndustry} profiles in ${scope.location}), the matching approved package is:`,
      '',
      `- Package: ${pkg.name} (${pkg.sku})`,
      `- Approved price: ${priceLabel}`,
      `- Delivery: ${deliveryLabel}`,
      `- Included: ${pkg.deliverables.join(' · ')}`,
      pkg.requiresPaymentVerification ? '- Terms: 100% upfront payment verified before research begins.' : '- Terms: No payment required for the 10-profile test sample.',
      '',
      'Please reply to confirm if you accept the scope, quantity, price, delivery timeframe, and terms above — and our team will prepare the official order.',
      '',
      'Best regards,',
      'The Skyline HQ Team'
    ].join('\n');

    const llmOut = await llmClient.runAgent({
      actorRole: ROLES.SALES_AGENT,
      modelTier: 'sales',
      recordId,
      instructions: 'Quote ONLY from approved pricing catalogue. Never invent discounts or alter terms.',
      input: JSON.stringify({ scope, pkg }),
      mockHandler: async () => quoteBody
    });

    const requiresHighTicketReview = escalations.includes(`high_ticket_over_${highTicketUsd}`);
    return {
      record: current,
      recommendedSku: pkg.sku,
      approvedPriceUsd: pkg.priceUsd,
      escalateHuman: requiresHighTicketReview,
      escalationReasons: escalations,
      discountGranted: false,
      draftQuote: {
        status: requiresHighTicketReview ? 'high_ticket_human_review' : 'draft_pending_approval',
        requiresHumanApproval: true,
        deliveryLabel,
        body: llmOut.text
      }
    };
  }

  function recordExplicitAgreement({
    recordId,
    sku,
    quotedPriceUsd,
    scope,
    customerAcceptanceText,
    termsAccepted = false
  }) {
    // Hard pricing lock — throws immediately if AI or caller attempts ANY unauthorized discount!
    const pkg = pricingCatalog.assertApprovedPrice(sku, quotedPriceUsd);

    if (!scope?.targetIndustry || !scope?.location || !scope?.quantity) {
      throw new Error('INCOMPLETE_SCOPE: targetIndustry, location, and quantity are required');
    }
    if (!termsAccepted || !customerAcceptanceText || String(customerAcceptanceText).trim().length < 3) {
      throw new Error('EXPLICIT_ACCEPTANCE_REQUIRED: customer must explicitly accept scope, quantity, price, timeframe, and terms');
    }

    const agreedDeal = {
      sku: pkg.sku,
      packageName: pkg.name,
      priceUsd: pkg.priceUsd,
      billing: pkg.billing,
      quantity: Number(scope.quantity),
      targetIndustry: String(scope.targetIndustry).trim(),
      location: String(scope.location).trim(),
      requiredFields: scope.requiredFields || ['companyName', 'website', 'industry', 'location', 'publicContact', 'sourceUrls'],
      whiteLabel: Boolean(pkg.whiteLabelIncluded),
      deliveryBusinessDays: pkg.deliveryBusinessDays,
      requiresPaymentVerification: Boolean(pkg.requiresPaymentVerification),
      customerAcceptedExplicitly: true,
      acceptanceEvidenceText: String(customerAcceptanceText).trim(),
      agreedAt: new Date().toISOString()
    };

    const updated = records.transition({
      recordId,
      toStatus: 'deal_agreed',
      actorRole: ROLES.SALES_AGENT,
      note: `Deal agreed: ${pkg.sku} @ $${pkg.priceUsd} (${agreedDeal.quantity} profiles)`,
      extraContext: { agreedDeal },
      patch: (c) => {
        c.agreedDeal = agreedDeal;
        return c;
      }
    });

    return { record: updated, handoffTo: 'order_prep_agent' };
  }

  return { recommendPackage, detectEscalation, buildQuoteDraft, recordExplicitAgreement };
}
