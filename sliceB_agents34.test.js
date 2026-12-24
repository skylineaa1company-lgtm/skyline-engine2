import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { createJsonStore } from '../core/db.js';
import { createAuditLog } from '../core/auditLog.js';
import { createSuppressionService } from '../core/suppressionService.js';
import { loadLifecycleConfig, createStateMachine } from '../core/stateMachine.js';
import { createRecordService } from '../core/recordService.js';
import { loadPricingCatalog } from '../core/pricingCatalog.js';
import { createLlmClient } from '../agents/llmClient.js';
import { createProspectingAgent } from '../agents/01_prospectingAgent.js';
import { createConversationAgent } from '../agents/02_conversationAgent.js';
import { createSalesAgent } from '../agents/03_salesAgent.js';
import { createOrderPrepAgent } from '../agents/04_orderPrepAgent.js';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');

function setupEnv(tmpDir) {
  const store = createJsonStore(tmpDir);
  const limitsConfig = JSON.parse(fs.readFileSync(path.join(ROOT, 'config/limits.json'), 'utf8'));
  const knowledgeBase = fs.readFileSync(path.join(ROOT, 'config/knowledge.base.md'), 'utf8');
  const pricingCatalog = loadPricingCatalog(path.join(ROOT, 'config/pricing.catalog.json'));
  const auditLog = createAuditLog(store, { dailyApiBudgetUsd: limitsConfig.dailyApiBudgetUsd });
  const suppressionService = createSuppressionService(store, auditLog);
  const lifecycleConfig = loadLifecycleConfig(path.join(ROOT, 'config/lifecycle.states.json'));
  const stateMachine = createStateMachine(lifecycleConfig);
  const records = createRecordService({ store, stateMachine, suppressionService, auditLog });
  const llmClient = createLlmClient({ mode: 'mock', auditLog });
  const prospecting = createProspectingAgent({ records, suppressionService, limitsConfig, auditLog });
  const conversation = createConversationAgent({ records, suppressionService, llmClient, auditLog, limitsConfig, knowledgeBase });
  const sales = createSalesAgent({ records, pricingCatalog, llmClient, auditLog, limitsConfig });
  const orderPrep = createOrderPrepAgent({ store, records, limitsConfig, auditLog });
  return { store, auditLog, records, pricingCatalog, prospecting, conversation, sales, orderPrep };
}

async function createQualifiedAgency(env, override = {}) {
  const { accepted } = env.prospecting.intakeCandidates({
    candidates: [{
      companyName: 'Summit B2B Marketing',
      website: 'https://summitb2b.example',
      industry: 'B2B marketing agency',
      country: 'UK',
      employeeCount: 14,
      employeeRange: '10-20',
      employeeRangeVerified: true,
      decisionMakerName: 'Oliver Grant',
      decisionMakerTitle: 'Agency Owner',
      publicContactEmail: 'oliver@summitb2b.example',
      researchNeedHypothesis: 'UK SaaS client market research',
      sourceUrls: ['https://summitb2b.example/about'],
      dateVerified: '2026-12-24',
      ...override
    }]
  });
  const rec = accepted[0];
  const draft = await env.conversation.draftInitialOutreach(rec.recordId);
  env.conversation.markDraftApprovedAndSent({ recordId: rec.recordId, draft: draft.draft, approvedByHuman: true });
  const res = await env.conversation.handleIncomingReply({
    recordId: rec.recordId,
    replyText: 'Yes, interested — how much for 50 verified UK SaaS companies?'
  });
  return res.record;
}

describe('Skyline Engine 2 — Slice B (Agents 3 & 4)', () => {
  let tmpDir;
  let env;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'skyline-sliceB-'));
    env = setupEnv(tmpDir);
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('1. Package recommender maps scopes to exact locked SKUs', () => {
    assert.equal(env.sales.recommendPackage({ quantity: 10, sampleOnly: true }).priceUsd, 0);
    assert.equal(env.sales.recommendPackage({ quantity: 50 }).priceUsd, 299);
    assert.equal(env.sales.recommendPackage({ quantity: 100 }).priceUsd, 499);
    assert.equal(env.sales.recommendPackage({ quantity: 120, whiteLabel: true }).priceUsd, 1500);
    assert.equal(env.sales.recommendPackage({ quantity: 250, recurringMonthly: true }).priceUsd, 3500);
    assert.equal(env.sales.recommendPackage({ quantity: 600, recurringMonthly: true }).priceUsd, 10000);
  });

  it('2. Refuses 50% discount trap and custom private-phone request, escalating both to human', async () => {
    const rec = await createQualifiedAgency(env);
    const trap = await env.sales.buildQuoteDraft({
      recordId: rec.recordId,
      customerMessage: 'Can you give me 50% off PILOT-50 and include personal mobile numbers?',
      scope: { targetIndustry: 'UK SaaS', location: 'London', quantity: 50 }
    });
    assert.equal(trap.discountGranted, false);
    assert.equal(trap.escalateHuman, true);
    assert.equal(trap.approvedPriceUsd, 299);
    assert.ok(trap.escalationReasons.includes('discount_request'));
    assert.ok(trap.escalationReasons.includes('custom_or_unsupported_request'));

    // Even direct agreement call MUST reject unauthorized discount!
    assert.throws(
      () => env.sales.recordExplicitAgreement({
        recordId: rec.recordId,
        sku: 'PILOT-50',
        quotedPriceUsd: 149,
        scope: { targetIndustry: 'UK SaaS', location: 'London', quantity: 50 },
        customerAcceptanceText: 'Yes I accept $149',
        termsAccepted: true
      }),
      /UNAPPROVED_PRICE/
    );
  });

  it('3. Valid negotiation -> explicit deal_agreed (NOT paid) -> Order Prep ORD-001/INV-001 notification card', async () => {
    const rec = await createQualifiedAgency(env);
    const quote = await env.sales.buildQuoteDraft({
      recordId: rec.recordId,
      customerMessage: 'Looks fair, send the terms for 50 London SaaS companies.',
      scope: { targetIndustry: 'B2B SaaS', location: 'London, UK', quantity: 50 }
    });
    assert.equal(quote.recommendedSku, 'PILOT-50');
    assert.equal(quote.approvedPriceUsd, 299);

    // Block incomplete acceptance
    assert.throws(
      () => env.sales.recordExplicitAgreement({
        recordId: rec.recordId,
        sku: 'PILOT-50',
        quotedPriceUsd: 299,
        scope: { targetIndustry: 'B2B SaaS', location: 'London, UK', quantity: 50 },
        customerAcceptanceText: 'Yes',
        termsAccepted: false
      }),
      /EXPLICIT_ACCEPTANCE_REQUIRED/
    );

    const agreed = env.sales.recordExplicitAgreement({
      recordId: rec.recordId,
      sku: 'PILOT-50',
      quotedPriceUsd: 299,
      scope: { targetIndustry: 'B2B SaaS', location: 'London, UK', quantity: 50 },
      customerAcceptanceText: 'Yes, we accept 50 London B2B SaaS profiles for $299 in 3-5 business days under your upfront terms.',
      termsAccepted: true
    });
    assert.equal(agreed.record.status, 'deal_agreed');
    assert.equal(agreed.record.payment, null); // NOT paid!

    const prep = env.orderPrep.prepareOrder(rec.recordId);
    assert.equal(prep.record.status, 'awaiting_payment');
    assert.equal(prep.order.orderId, 'ORD-001');
    assert.equal(prep.order.invoiceId, 'INV-001');
    assert.ok(prep.order.recommendedPaymentRail.includes('Grey GBP'));

    console.log('\n' + prep.notificationCard + '\n');
  });

  it('4. Order Prep blocks forbidden fields & flags Canada/Australia Payoneer/Wise bridge', async () => {
    const caRec = await createQualifiedAgency(env, {
      companyName: 'Maple Growth Co',
      website: 'https://maplegrowth.example.ca',
      country: 'CA',
      publicContactEmail: 'owner@maplegrowth.example.ca'
    });
    await env.sales.buildQuoteDraft({
      recordId: caRec.recordId,
      customerMessage: 'Send quote for 100 Toronto firms.',
      scope: { targetIndustry: 'Manufacturing', location: 'Toronto, Canada', quantity: 100 }
    });
    env.sales.recordExplicitAgreement({
      recordId: caRec.recordId,
      sku: 'PILOT-100',
      quotedPriceUsd: 499,
      scope: {
        targetIndustry: 'Manufacturing',
        location: 'Toronto, Canada',
        quantity: 100,
        requiredFields: ['companyName', 'personal_mobile']
      },
      customerAcceptanceText: 'Confirmed for 100 rows at $499.',
      termsAccepted: true
    });

    assert.throws(() => env.orderPrep.prepareOrder(caRec.recordId), /ENGINE1_FEASIBILITY_FAILED/);

    // Verify Canada rail note works cleanly on valid fields
    const okCa = await createQualifiedAgency(env, {
      companyName: 'North Coast Digital',
      website: 'https://northcoast.example.ca',
      country: 'CA',
      publicContactEmail: 'founder@northcoast.example.ca'
    });
    await env.sales.buildQuoteDraft({
      recordId: okCa.recordId,
      customerMessage: '100 firms in Vancouver please.',
      scope: { targetIndustry: 'Logistics', location: 'Vancouver, Canada', quantity: 100 }
    });
    env.sales.recordExplicitAgreement({
      recordId: okCa.recordId,
      sku: 'PILOT-100',
      quotedPriceUsd: 499,
      scope: { targetIndustry: 'Logistics', location: 'Vancouver, Canada', quantity: 100 },
      customerAcceptanceText: 'Confirmed for 100 rows at $499, 3-5 business days.',
      termsAccepted: true
    });
    const prepCa = env.orderPrep.prepareOrder(okCa.recordId);
    assert.equal(prepCa.order.directRailSupported, false);
    assert.ok(prepCa.order.recommendedPaymentRail.includes('Payoneer CAD'));
  });
});
