import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { createJsonStore } from '../core/db.js';
import { ROLES } from '../core/permissions.js';
import { createAuditLog } from '../core/auditLog.js';
import { createSuppressionService } from '../core/suppressionService.js';
import { loadLifecycleConfig, createStateMachine } from '../core/stateMachine.js';
import { createRecordService } from '../core/recordService.js';
import { loadPricingCatalog } from '../core/pricingCatalog.js';
import { createPaymentGate } from '../human/paymentGate.js';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');

function setupEnv(tmpDir) {
  const store = createJsonStore(tmpDir);
  const auditLog = createAuditLog(store, { dailyApiBudgetUsd: 2.0 });
  const suppressionService = createSuppressionService(store, auditLog);
  const lifecycleConfig = loadLifecycleConfig(path.join(ROOT, 'config/lifecycle.states.json'));
  const stateMachine = createStateMachine(lifecycleConfig);
  const pricing = loadPricingCatalog(path.join(ROOT, 'config/pricing.catalog.json'));
  const records = createRecordService({ store, stateMachine, suppressionService, auditLog });
  const paymentGate = createPaymentGate({ store, recordService: records, auditLog });
  return { store, auditLog, suppressionService, stateMachine, pricing, records, paymentGate };
}

const sampleProspect = {
  companyName: 'Northstar B2B Agency',
  website: 'https://northstarb2b.example',
  industry: 'B2B marketing agency',
  country: 'US',
  employeeRange: '5-15',
  employeeRangeVerified: true,
  decisionMakerName: 'Alex Rivera',
  decisionMakerTitle: 'Founder',
  publicContactEmail: 'alex@northstarb2b.example',
  sourceUrls: ['https://northstarb2b.example/about'],
  dateVerified: '2026-12-24'
};

describe('Skyline Engine 2 — M1 Foundation Security & Lifecycle Suite', () => {
  let tmpDir;
  let env;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'skyline-e2-'));
    env = setupEnv(tmpDir);
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('1. Rejects missing sourceUrls & duplicate prospects', () => {
    assert.throws(
      () => env.records.createProspect({
        actorRole: ROLES.PROSPECTING_AGENT,
        prospect: { ...sampleProspect, sourceUrls: [] }
      }),
      /MISSING_PROSPECT_FIELD/
    );
    const created = env.records.createProspect({
      actorRole: ROLES.PROSPECTING_AGENT,
      prospect: sampleProspect
    });
    assert.equal(created.status, 'new_prospect');
    assert.throws(
      () => env.records.createProspect({
        actorRole: ROLES.PROSPECTING_AGENT,
        prospect: { ...sampleProspect, companyName: 'Northstar Duplicate' }
      }),
      /DUPLICATE_PROSPECT/
    );
  });

  it('2. Blocks suppressed/opted-out contacts at gate and before send', () => {
    const rec = env.records.createProspect({
      actorRole: ROLES.PROSPECTING_AGENT,
      prospect: sampleProspect
    });
    env.suppressionService.suppress({
      actorRole: ROLES.CONVERSATION_AGENT,
      email: sampleProspect.publicContactEmail,
      reason: 'opted_out',
      recordId: rec.recordId
    });
    const blocked = env.records.approveForContact({
      recordId: rec.recordId,
      actorRole: ROLES.SAFETY_GATE
    });
    assert.equal(blocked.status, 'opted_out');
    assert.equal(blocked.suppressed, true);
  });

  it('3. Locked pricing catalog matches owner-confirmed values & blocks discounts', () => {
    const p50 = env.pricing.assertApprovedPrice('PILOT-50', 299);
    assert.equal(p50.quantityMax, 50);
    assert.equal(env.pricing.getBySku('PILOT-100').priceUsd, 499);
    assert.equal(env.pricing.getBySku('SPRINT-150').priceUsd, 1500);
    assert.equal(env.pricing.getBySku('RETAINER-250').priceUsd, 3500);
    assert.equal(env.pricing.getBySku('PARTNER-WL').priceUsd, 10000);
    assert.throws(() => env.pricing.assertApprovedPrice('PILOT-50', 199), /UNAPPROVED_PRICE/);
    assert.throws(() => env.pricing.assertApprovedPrice('CUSTOM-999', 50), /UNAPPROVED_SKU/);
  });

  it('4. Blocks skipping payment and blocks AI roles from marking payment_verified', () => {
    const rec = env.records.createProspect({ actorRole: ROLES.PROSPECTING_AGENT, prospect: sampleProspect });
    env.records.approveForContact({ recordId: rec.recordId, actorRole: ROLES.SAFETY_GATE });
    env.records.transition({ recordId: rec.recordId, toStatus: 'contacted', actorRole: ROLES.CONVERSATION_AGENT });
    env.records.transition({ recordId: rec.recordId, toStatus: 'responded', actorRole: ROLES.CONVERSATION_AGENT });
    env.records.transition({ recordId: rec.recordId, toStatus: 'qualified', actorRole: ROLES.CONVERSATION_AGENT });
    env.records.transition({ recordId: rec.recordId, toStatus: 'negotiating', actorRole: ROLES.SALES_AGENT });
    env.records.transition({
      recordId: rec.recordId,
      toStatus: 'deal_agreed',
      actorRole: ROLES.SALES_AGENT,
      extraContext: { agreedDeal: { sku: 'PILOT-50', priceUsd: 299, quantity: 50, customerAcceptedExplicitly: true } },
      patch: (c) => ({ ...c, agreedDeal: { sku: 'PILOT-50', priceUsd: 299, quantity: 50, customerAcceptedExplicitly: true } })
    });

    // Cannot jump deal_agreed -> research_processing!
    assert.throws(
      () => env.records.transition({
        recordId: rec.recordId,
        toStatus: 'research_processing',
        actorRole: ROLES.ENGINE1_BRIDGE
      }),
      /ILLEGAL_TRANSITION/
    );

    env.records.transition({
      recordId: rec.recordId,
      toStatus: 'awaiting_payment',
      actorRole: ROLES.ORDER_PREP_AGENT
    });

    // Sales Agent CANNOT verify payment!
    assert.throws(
      () => env.paymentGate.recordSettledPayment({
        actorRole: ROLES.SALES_AGENT,
        recordId: rec.recordId,
        invoiceId: 'INV-001',
        providerTxnId: 'GREY-TXN-1',
        settledAmountUsd: 299
      }),
      /PERMISSION_DENIED/
    );

    // Screenshot CANNOT verify payment!
    assert.throws(
      () => env.paymentGate.recordSettledPayment({
        actorRole: ROLES.HUMAN_PAYMENT,
        recordId: rec.recordId,
        invoiceId: 'INV-001',
        providerTxnId: 'GREY-TXN-1',
        settledAmountUsd: 299,
        verificationSource: 'screenshot'
      }),
      /UNVERIFIED_PROOF_REJECTED/
    );

    // Wrong settled amount ($200 vs $299) BLOCKED!
    assert.throws(
      () => env.paymentGate.recordSettledPayment({
        actorRole: ROLES.HUMAN_PAYMENT,
        recordId: rec.recordId,
        invoiceId: 'INV-001',
        providerTxnId: 'GREY-TXN-1',
        settledAmountUsd: 200
      }),
      /PAYMENT_AMOUNT_MISMATCH/
    );
  });

  it('5. Full valid happy path + duplicate txn ID guard across orders', () => {
    const rec = env.records.createProspect({ actorRole: ROLES.PROSPECTING_AGENT, prospect: sampleProspect });
    env.records.approveForContact({ recordId: rec.recordId, actorRole: ROLES.SAFETY_GATE });
    env.records.transition({ recordId: rec.recordId, toStatus: 'contacted', actorRole: ROLES.CONVERSATION_AGENT });
    env.records.transition({ recordId: rec.recordId, toStatus: 'responded', actorRole: ROLES.CONVERSATION_AGENT });
    env.records.transition({ recordId: rec.recordId, toStatus: 'qualified', actorRole: ROLES.CONVERSATION_AGENT });
    env.records.transition({ recordId: rec.recordId, toStatus: 'negotiating', actorRole: ROLES.SALES_AGENT });
    env.records.transition({
      recordId: rec.recordId,
      toStatus: 'deal_agreed',
      actorRole: ROLES.SALES_AGENT,
      extraContext: { agreedDeal: { sku: 'PILOT-50', priceUsd: 299, quantity: 50, customerAcceptedExplicitly: true } },
      patch: (c) => ({ ...c, agreedDeal: { sku: 'PILOT-50', priceUsd: 299, quantity: 50, customerAcceptedExplicitly: true } })
    });
    env.records.transition({ recordId: rec.recordId, toStatus: 'awaiting_payment', actorRole: ROLES.ORDER_PREP_AGENT });

    const paid = env.paymentGate.recordSettledPayment({
      actorRole: ROLES.HUMAN_PAYMENT,
      recordId: rec.recordId,
      invoiceId: 'INV-001',
      providerTxnId: 'GREY-ACH-9991',
      settledAmountUsd: 299
    });
    assert.equal(paid.status, 'payment_verified');

    // Idempotent retry on same record is safe.
    const retry = env.paymentGate.recordSettledPayment({
      actorRole: ROLES.HUMAN_PAYMENT,
      recordId: rec.recordId,
      invoiceId: 'INV-001',
      providerTxnId: 'GREY-ACH-9991',
      settledAmountUsd: 299
    });
    assert.equal(retry.status, 'payment_verified');

    // Reusing same transaction ID on a SECOND order is BLOCKED!
    const rec2 = env.records.createProspect({
      actorRole: ROLES.PROSPECTING_AGENT,
      prospect: { ...sampleProspect, companyName: 'Second Agency', website: 'https://second.example', publicContactEmail: 'hi@second.example' }
    });
    env.records.approveForContact({ recordId: rec2.recordId, actorRole: ROLES.SAFETY_GATE });
    env.records.transition({ recordId: rec2.recordId, toStatus: 'contacted', actorRole: ROLES.CONVERSATION_AGENT });
    env.records.transition({ recordId: rec2.recordId, toStatus: 'responded', actorRole: ROLES.CONVERSATION_AGENT });
    env.records.transition({ recordId: rec2.recordId, toStatus: 'qualified', actorRole: ROLES.CONVERSATION_AGENT });
    env.records.transition({ recordId: rec2.recordId, toStatus: 'negotiating', actorRole: ROLES.SALES_AGENT });
    env.records.transition({
      recordId: rec2.recordId,
      toStatus: 'deal_agreed',
      actorRole: ROLES.SALES_AGENT,
      extraContext: { agreedDeal: { sku: 'PILOT-50', priceUsd: 299, quantity: 50, customerAcceptedExplicitly: true } },
      patch: (c) => ({ ...c, agreedDeal: { sku: 'PILOT-50', priceUsd: 299, quantity: 50, customerAcceptedExplicitly: true } })
    });
    env.records.transition({ recordId: rec2.recordId, toStatus: 'awaiting_payment', actorRole: ROLES.ORDER_PREP_AGENT });
    assert.throws(
      () => env.paymentGate.recordSettledPayment({
        actorRole: ROLES.HUMAN_PAYMENT,
        recordId: rec2.recordId,
        invoiceId: 'INV-002',
        providerTxnId: 'GREY-ACH-9991',
        settledAmountUsd: 299
      }),
      /DUPLICATE_TRANSACTION_ID/
    );

    // Finish first order through Engine 1 -> QA -> delivered -> closed.
    env.records.transition({ recordId: rec.recordId, toStatus: 'research_processing', actorRole: ROLES.ENGINE1_BRIDGE });
    env.records.transition({ recordId: rec.recordId, toStatus: 'quality_review', actorRole: ROLES.ENGINE1_BRIDGE });
    env.records.transition({ recordId: rec.recordId, toStatus: 'delivered', actorRole: ROLES.HUMAN_QA });
    const closed = env.records.transition({ recordId: rec.recordId, toStatus: 'closed', actorRole: ROLES.HUMAN_QA });
    assert.equal(closed.status, 'closed');
    assert.equal(closed.statusHistory.length, 13);
  });

  it('6. Daily $2.00 API budget cap blocks overspend', () => {
    env.auditLog.record({ actorRole: ROLES.CONVERSATION_AGENT, action: 'llm_call', apiCostUsd: 1.5 });
    assert.equal(env.auditLog.assertApiBudgetAvailable(0.4).remainingUsd, 0.1);
    assert.throws(() => env.auditLog.assertApiBudgetAvailable(0.6), /API_BUDGET_EXCEEDED/);
  });
});
