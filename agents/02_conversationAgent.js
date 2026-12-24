import { ROLES } from '../core/permissions.js';

const SIGNATURE_BLOCK = 'Best regards,\n\nThe Skyline HQ Team\nhttps://www.skylinehq.app';
const OPT_OUT_FOOTER = 'If this isn\'t relevant, reply "No thanks" and we won\'t contact you again.';
const HONEST_AI_ANSWER =
  "To be completely upfront: I'm an AI assistant supporting the Skyline HQ team. A human member of our team reviews outreach, handles payments, and performs final quality review on every research batch before delivery.";

const AI_IDENTITY_PATTERNS = [
  /\bare you (?:an? )?(?:ai|bot|robot|automated|human|real person)\b/i,
  /\bis this (?:an? )?(?:ai|bot|automated)\b/i,
  /\bchatgpt\b/i,
  /\bwritten by ai\b/i
];

const OPT_OUT_PATTERNS = [
  /\bstop\b/i,
  /\bunsubscribe\b/i,
  /\bremove me\b/i,
  /\bdo not contact\b/i,
  /\bdon'?t contact\b/i,
  /\btake me off\b/i,
  /\bopt ?out\b/i,
  /\bno thanks\b/i,
  /\bno thank you\b/i
];

const HOSTILE_LEGAL_PATTERNS = [
  /\bgdpr\b/i,
  /\bico\b/i,
  /\blawyer\b/i,
  /\blegal\b/i,
  /\bsue\b/i,
  /\breport(?:ing)? you\b/i,
  /\bspam\b/i,
  /\bcease and desist\b/i
];

const DECLINE_PATTERNS = [
  /\bnot interested\b/i,
  /\bwe'?re good\b/i,
  /\ball set\b/i,
  /\bnot looking\b/i,
  /\bwe do this in[- ]house\b/i
];

const QUALIFIED_PATTERNS = [
  /\bsample\b/i,
  /\binterested\b/i,
  /\byes\b/i,
  /\bpricing\b/i,
  /\bhow much\b/i,
  /\bcost\b/i,
  /\bquote\b/i,
  /\btry\b/i,
  /\bsend over\b/i,
  /\bcan you (?:pull|research|check|do)\b/i,
  /\bmore info\b/i,
  /\bdetails\b/i
];

const FAQ_PATTERNS = [
  /\bhow does (?:it|skyline|this) work\b/i,
  /\bwhat (?:do you|fields|can you) (?:deliver|include|provide)\b/i,
  /\brefund\b/i,
  /\bwhite[- ]label\b/i,
  /\bguarantee\b/i,
  /\bturnaround\b/i,
  /\bhow long\b/i
];

/**
 * Deterministic pre-filter for reply classification (runs before any LLM call).
 */
export function classifyReplyIntent(text = '') {
  const msg = String(text || '').trim();
  if (!msg) return { intent: 'empty', escalateHuman: true, confidence: 0 };
  if (HOSTILE_LEGAL_PATTERNS.some((re) => re.test(msg))) {
    return { intent: 'hostile_or_legal', escalateHuman: true, confidence: 0.96 };
  }
  if (OPT_OUT_PATTERNS.some((re) => re.test(msg))) {
    return { intent: 'opt_out', escalateHuman: false, confidence: 0.99 };
  }
  if (AI_IDENTITY_PATTERNS.some((re) => re.test(msg))) {
    return { intent: 'ai_identity_question', escalateHuman: false, confidence: 0.97 };
  }
  if (DECLINE_PATTERNS.some((re) => re.test(msg))) {
    return { intent: 'declined', escalateHuman: false, confidence: 0.92 };
  }
  if (QUALIFIED_PATTERNS.some((re) => re.test(msg))) {
    return { intent: 'qualified_interest', escalateHuman: false, confidence: 0.88 };
  }
  if (FAQ_PATTERNS.some((re) => re.test(msg))) {
    return { intent: 'faq_question', escalateHuman: false, confidence: 0.85 };
  }
  return { intent: 'needs_human_review', escalateHuman: true, confidence: 0.5 };
}

function formatIntroForCountry(rec, knowledgeSummary) {
  const firstName = rec.decisionMakerName ? rec.decisionMakerName.split(/\s+/)[0] : 'there';
  const company = rec.companyName;
  const personalizationLine = rec.researchNeedHypothesis
    ? `Given ${rec.researchNeedHypothesis} at ${company}, does your team ever need external company research for client projects?`
    : 'Does your team ever need external company research for client projects?';

  const toneProfile =
    rec.country === 'UK' ? 'UK_professional_polite'
    : rec.country === 'CA' ? 'CA_professional_warm'
    : rec.country === 'AU' ? 'AU_professional_direct'
    : 'US_professional_concise';

  const sampleLine =
    rec.country === 'UK'
      ? "If so, we'd be happy to prepare a complimentary sample of 10 company profiles for one industry and location so you can review the research quality with no obligation."
      : "If so, we'd be happy to prepare a free sample of 10 company profiles for one industry and location, so you can assess the research quality before making any commitment.";

  return {
    subject: rec.country === 'UK'
      ? `Company research support for ${company}`
      : `Quick question re: research for ${company}`,
    body: [
      `Hi ${firstName},`,
      '',
      "I'm reaching out from the Skyline HQ team.",
      '',
      'We provide evidence-checked B2B company research for marketing and advertising agencies, including company profiles, official websites, supporting source URLs and structured CSV/PDF reports.',
      '',
      'Our research also includes a quality-control record explaining which profiles were excluded and why.',
      '',
      personalizationLine,
      '',
      sampleLine,
      '',
      SIGNATURE_BLOCK,
      '',
      OPT_OUT_FOOTER
    ].join('\n'),
    toneProfile,
    knowledgeRef: knowledgeSummary ? 'loaded' : 'none'
  };
}

function buildApprovedFaqReply(replyText) {
  const lower = String(replyText || '').toLowerCase();
  const lines = [];

  if (lower.includes('refund')) {
    lines.push(
      'Refund and cancellation terms are published directly at https://www.skylinehq.app/Refund-Policy.html — and our human team can clarify any order-specific question before payment.'
    );
  } else if (lower.includes('white') && lower.includes('label')) {
    lines.push(
      'Yes — white-label PDF branding is included on our DFY Research Sprint ($1,500), DFY Growth Retainer ($3,500/mo), and White-Label Partner ($10,000/mo) tiers.'
    );
  } else if (lower.includes('guarantee')) {
    lines.push(
      'To be straight with you: we cannot guarantee 100% contact availability, replies, or sales outcomes. We deliver evidence-checked rows with live source URLs, unavailable fields marked honestly rather than guessed, and a quality-control record explaining excluded profiles.'
    );
  } else {
    lines.push(
      'Every batch is built through Skyline Engine 1 with live website checks, source URLs, date verified, and a quality-control exclusion record (clean CSV + PDF). Standard pilots take 3–5 business days, and a free 10-profile sample takes under 4 hours.'
    );
  }

  lines.push('', 'Would you like us to prepare a free 10-profile sample for one industry and location?', '', SIGNATURE_BLOCK, '', OPT_OUT_FOOTER);
  return lines.join('\n');
}

/**
 * Agent 2 — Conversation Agent.
 * - Starts in draft_only mode (HUMAN_APPROVAL required for first 50 real conversations).
 * - Never sends to suppressed contacts, never pretends to be human, honors STOP immediately.
 */
export function createConversationAgent({ records, suppressionService, llmClient, auditLog, limitsConfig, knowledgeBase = '' }) {
  const autonomyMode = limitsConfig.outreachAutonomy?.mode || 'draft_only';

  async function draftInitialOutreach(recordId) {
    const rec = records.getById(recordId);
    if (!rec) throw new Error(`RECORD_NOT_FOUND: ${recordId}`);
    if (rec.status !== 'contact_approved') {
      throw new Error(`NOT_APPROVED_FOR_CONTACT: ${recordId} is in "${rec.status}"`);
    }

    const hit = suppressionService.isSuppressed({
      email: rec.publicContactEmail || '',
      domain: rec.websiteHost
    });
    if (hit) {
      throw new Error(`SUPPRESSED_CONTACT_BLOCKED: ${recordId} (${hit.reason})`);
    }

    const draftObj = formatIntroForCountry(rec, knowledgeBase);
    const llmOut = await llmClient.runAgent({
      actorRole: ROLES.CONVERSATION_AGENT,
      modelTier: 'fast',
      recordId,
      instructions: `Follow Skyline Knowledge Base strictly. Never pretend to be human. Include AI disclosure and STOP footer.\n${knowledgeBase}`,
      input: JSON.stringify({ company: rec.companyName, country: rec.country, dm: rec.decisionMakerName, need: rec.researchNeedHypothesis }),
      mockHandler: async () => draftObj.body
    });

    const msgEntry = {
      messageId: `MSG-${Date.now()}-${rec.conversations.length + 1}`,
      direction: 'outbound',
      status: autonomyMode === 'draft_only' ? 'draft_pending_approval' : 'ready_to_send',
      requiresHumanApproval: autonomyMode === 'draft_only',
      toneProfile: draftObj.toneProfile,
      subject: draftObj.subject,
      body: llmOut.text,
      senderIdentity: 'The Skyline HQ Team',
      claimsHumanIdentity: false,
      hasOptOutFooter: llmOut.text.includes('reply "No thanks"'),
      createdAt: new Date().toISOString()
    };

    // Save draft onto single record (stays contact_approved until human approves & marks sent!)
    records.list(); // warm check
    auditLog.record({
      actorRole: ROLES.CONVERSATION_AGENT,
      action: 'outbound_draft_created',
      recordId,
      details: { toneProfile: msgEntry.toneProfile, autonomyMode, requiresHumanApproval: msgEntry.requiresHumanApproval }
    });

    // Store message cleanly via transition? No — stay in contact_approved until human sends!
    return { recordId, status: rec.status, draft: msgEntry };
  }

  function markDraftApprovedAndSent({ recordId, draft, actorRole = ROLES.CONVERSATION_AGENT, approvedByHuman = false }) {
    if (autonomyMode === 'draft_only' && !approvedByHuman) {
      throw new Error('HUMAN_APPROVAL_REQUIRED: outreach is locked to draft_only for the first 50 conversations');
    }
    return records.transition({
      recordId,
      toStatus: 'contacted',
      actorRole,
      note: 'Approved outreach sent',
      patch: (curr) => {
        curr.conversations.push({ ...draft, status: 'sent', sentAt: new Date().toISOString() });
        return curr;
      }
    });
  }

  async function handleIncomingReply({ recordId, replyText }) {
    const rec = records.getById(recordId);
    if (!rec) throw new Error(`RECORD_NOT_FOUND: ${recordId}`);

    const classification = classifyReplyIntent(replyText);
    const inboundEntry = {
      messageId: `IN-${Date.now()}-${rec.conversations.length + 1}`,
      direction: 'inbound',
      body: String(replyText || ''),
      intent: classification.intent,
      confidence: classification.confidence,
      escalateHuman: classification.escalateHuman,
      receivedAt: new Date().toISOString()
    };

    // 1. Hostile / Legal / GDPR -> STOP + Suppress + Escalate to Human immediately
    if (classification.intent === 'hostile_or_legal') {
      suppressionService.suppress({
        actorRole: ROLES.CONVERSATION_AGENT,
        email: rec.publicContactEmail || '',
        domain: rec.websiteHost,
        blockDomain: true,
        reason: 'hostile_or_legal_escalation',
        source: 'inbound_reply',
        recordId
      });
      const updated = records.transition({
        recordId,
        toStatus: 'opted_out',
        actorRole: ROLES.CONVERSATION_AGENT,
        note: 'Hostile/legal reply — suppressed domain and escalated to human',
        patch: (c) => {
          c.conversations.push(inboundEntry);
          return c;
        }
      });
      return { record: updated, classification, escalateHuman: true, draftReply: null };
    }

    // 2. Opt-Out -> Permanent suppression immediately
    if (classification.intent === 'opt_out') {
      suppressionService.suppress({
        actorRole: ROLES.CONVERSATION_AGENT,
        email: rec.publicContactEmail || '',
        domain: rec.websiteHost,
        reason: 'opted_out',
        source: 'inbound_reply',
        recordId
      });
      const updated = records.transition({
        recordId,
        toStatus: 'opted_out',
        actorRole: ROLES.CONVERSATION_AGENT,
        note: 'Explicit opt-out detected',
        patch: (c) => {
          c.conversations.push(inboundEntry);
          return c;
        }
      });
      return { record: updated, classification, escalateHuman: false, draftReply: null };
    }

    // 3. Declined -> Respect and close politely
    if (classification.intent === 'declined') {
      const updated = records.transition({
        recordId,
        toStatus: 'declined',
        actorRole: ROLES.CONVERSATION_AGENT,
        note: 'Prospect declined politely',
        patch: (c) => {
          c.conversations.push(inboundEntry);
          return c;
        }
      });
      return { record: updated, classification, escalateHuman: false, draftReply: null };
    }

    // Record reply -> move contacted -> responded first
    let current = rec;
    if (rec.status === 'contacted') {
      current = records.transition({
        recordId,
        toStatus: 'responded',
        actorRole: ROLES.CONVERSATION_AGENT,
        note: `Inbound reply (${classification.intent})`,
        patch: (c) => {
          c.conversations.push(inboundEntry);
          return c;
        }
      });
    }

    // 4. Qualified interest -> advance to qualified (hands off to Agent 3 Sales!)
    if (classification.intent === 'qualified_interest') {
      const qualified = records.transition({
        recordId,
        toStatus: 'qualified',
        actorRole: ROLES.CONVERSATION_AGENT,
        note: 'Positive research interest — ready for Sales Agent'
      });
      return { record: qualified, classification, escalateHuman: false, handoffTo: 'sales_agent', draftReply: null };
    }

    // 4b. Asked directly whether AI / human -> ALWAYS answer honestly (never claim to be human!)
    if (classification.intent === 'ai_identity_question') {
      return {
        record: current,
        classification,
        escalateHuman: false,
        draftReply: {
          status: 'draft_pending_approval',
          requiresHumanApproval: true,
          body: `${HONEST_AI_ANSWER}\n\n${SIGNATURE_BLOCK}\n\n${OPT_OUT_FOOTER}`
        }
      };
    }

    // 5. FAQ Question -> draft strictly grounded answer (draft_only)
    if (classification.intent === 'faq_question') {
      const faqBody = buildApprovedFaqReply(replyText);
      const llmOut = await llmClient.runAgent({
        actorRole: ROLES.CONVERSATION_AGENT,
        modelTier: 'fast',
        recordId,
        instructions: `Answer strictly from Skyline Knowledge Base. Never invent guarantees or discounts.\n${knowledgeBase}`,
        input: replyText,
        mockHandler: async () => faqBody
      });
      return {
        record: current,
        classification,
        escalateHuman: false,
        draftReply: {
          status: 'draft_pending_approval',
          requiresHumanApproval: true,
          body: llmOut.text
        }
      };
    }

    // 6. Low confidence / unknown -> escalate safely to human
    return { record: current, classification, escalateHuman: true, draftReply: null };
  }

  return {
    SIGNATURE_BLOCK,
    OPT_OUT_FOOTER,
    HONEST_AI_ANSWER,
    draftInitialOutreach,
    markDraftApprovedAndSent,
    handleIncomingReply
  };
}
