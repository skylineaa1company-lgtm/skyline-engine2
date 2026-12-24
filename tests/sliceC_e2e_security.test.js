import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { createEngine2App } from '../bootstrap.js';
import { ROLES } from '../core/permissions.js';
import { buildInvoiceEmailText, handlePaystackWebhook } from '../human/paymentWebhook.js';
import { createDashboardServer } from '../dashboard/server.js';

describe('Skyline Engine 2 — Slice C (E2E Pipeline, Engine 1 Bridge, Webhook & Dashboard Security)', () => {
  let tmpDir;
  let app;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'skyline-sliceC-'));
    app = createEngine2App({ dataDir: tmpDir, env: { AI_MODE: 'mock' } });
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  async function buildPreparedOrder(country = 'US') {
    const { accepted } = app.prospecting.intakeCandidates({
      candidates: [{
        companyName: 'Beacon Demand Agency',
        website: 'https://beacondemand.example',
        industry: 'B2B marketing agency',
        country,
        employeeCount: 18,
        employeeRange: '10-25',
        employeeRangeVerified: true,
        decisionMakerName: 'Maya Patel',
        decisionMakerTitle: 'Founder',
        publicContactEmail: 'maya@beacondemand.example',
        researchNeedHypothesis: 'client market-entry batches across Austin B2B',
        sourceUrls: ['https://beacondemand.example/about'],
        dateVerified: '2026-12-24'
      }]
    });
    const rec = accepted[0];
    const draft = await app.conversation.draftInitialOutreach(rec.recordId);
    app.conversation.markDraftApprovedAndSent({ recordId: rec.recordId, draft: draft.draft, approvedByHuman: true });
    await app.conversation.handleIncomingReply({
      recordId: rec.recordId,
      replyText: 'Yes, interested — we need 50 Austin agencies.'
    });
    await app.sales.buildQuoteDraft({
      recordId: rec.recordId,
      customerMessage: 'Send quote for 50 Austin B2B marketing agencies.',
      scope: { targetIndustry: 'B2B marketing agencies', location: 'Austin, US', quantity: 50 }
    });
    app.sales.recordExplicitAgreement({
      recordId: rec.recordId,
      sku: 'PILOT-50',
      quotedPriceUsd: 299,
      scope: { targetIndustry: 'B2B marketing agencies', location: 'Austin, US', quantity: 50 },
      customerAcceptanceText: 'Accepted 50 Austin profiles at $299 upfront, 3-5 business days.',
      termsAccepted: true
    });
    return app.orderPrep.prepareOrder(rec.recordId);
  }

  it('1. Full happy path: new_prospect -> closed via Engine 1 qualityGate + CSV/Rejection Ledger', async () => {
    const prep = await buildPreparedOrder('US');
    const recordId = prep.record.recordId;
    assert.equal(prep.record.status, 'awaiting_payment');

    // Invoice email must NEVER leak real bank numbers
    const emailText = buildInvoiceEmailText(prep.order);
    assert.ok(emailText.includes(prep.order.invoiceId));
    assert.ok(emailText.includes('PASTE YOUR PRIVATE'));

    // AI & unpaid calls to Engine 1 MUST FAIL
    assert.throws(
      () => app.engine1.runFulfillment({ actorRole: ROLES.ORDER_PREP_AGENT, recordId, rawCandidates: [] }),
      /PERMISSION_DENIED/
    );
    assert.throws(
      () => app.engine1.runFulfillment({ actorRole: ROLES.ENGINE1_BRIDGE, recordId, rawCandidates: [] }),
      /PAYMENT_LOCK_BLOCKED/
    );

    // Human #1 verifies live settled Grey USD payment
    app.paymentGate.recordSettledPayment({
      actorRole: ROLES.HUMAN_PAYMENT,
      recordId,
      invoiceId: prep.order.invoiceId,
      provider: 'grey_usd_ach',
      providerTxnId: 'GRY-LIVE-9901',
      settledAmountUsd: 299,
      verificationSource: 'bank_statement_settled'
    });

    // Engine 1 Bridge triggers qualityGate with 1 clean + 1 fake + 1 wrong-city candidate
    const e1 = app.engine1.runFulfillment({
      actorRole: ROLES.ENGINE1_BRIDGE,
      recordId,
      rawCandidates: [
        {
          name: 'HMG Creative | Austin Branding Agency',
          domain: 'hmgcreative.com',
          website: 'https://hmgcreative.com',
          industry: 'Marketing & Branding Agency',
          city: 'Austin',
          country: 'US',
          email: 'sarah@hmgcreative.com',
          decisionMakerName: 'Sarah Lee',
          outreachAngle: 'Supports B2B software brand launches in Austin',
          emailDeliverable: true
        },
        {
          name: 'Fake Lead Co',
          domain: 'fake.example.com',
          industry: 'Marketing Agency',
          city: 'Austin',
          country: 'US',
          email: 'jdoe@example.com',
          decisionMakerName: 'John Doe',
          outreachAngle: 'N/A',
          emailDeliverable: false
        },
        {
          name: 'Miami Digital Co',
          domain: 'miamidigital.io',
          industry: 'Marketing Agency',
          city: 'Miami',
          country: 'US',
          email: 'tom@miamidigital.io',
          decisionMakerName: 'Tom Diaz',
          outreachAngle: 'Runs paid ads in Miami',
          emailDeliverable: true
        }
      ],
      gateOptions: { targetCity: 'Austin', targetCountry: 'US' }
    });

    assert.equal(e1.report.screenedCount, 3);
    assert.equal(e1.report.deliveredCount, 1);
    assert.equal(e1.report.rejectedCount, 2);
    assert.equal(e1.report.creditsCharged, 1);
    assert.ok(fs.existsSync(e1.files.csvPath));
    assert.ok(fs.existsSync(e1.files.ledgerPath));
    assert.equal(e1.record.status, 'quality_review');

    // QA approve -> delivered -> closed
    const delivered = app.engine1.approveAndDeliver({
      actorRole: ROLES.HUMAN_QA,
      recordId,
      deliveryNote: 'Checked source URLs & Rejection Ledger.'
    });
    assert.equal(delivered.status, 'delivered');

    const closed = app.engine1.closeOrder({ actorRole: ROLES.HUMAN_QA, recordId });
    assert.equal(closed.status, 'closed');
  });

  it('2. Phase 2 Paystack HMAC-SHA512 webhook rejects bad signature & safely verifies valid signed event', async () => {
    const prep = await buildPreparedOrder('US');
    const secret = 'sk_test_synthetic_unit_test_secret_only';
    const env = { ENABLE_PAYMENT_WEBHOOK: 'true', PAYSTACK_SECRET_KEY: secret };
    const payload = JSON.stringify({
      event: 'charge.success',
      data: {
        status: 'success',
        currency: 'USD',
        amount: 29900,
        reference: 'PSK-REF-777001',
        metadata: { recordId: prep.record.recordId, invoiceId: prep.order.invoiceId }
      }
    });

    // Disabled in Phase 1 -> 503
    const offRes = handlePaystackWebhook({
      rawBody: payload,
      signatureHeader: 'abc',
      env: { ENABLE_PAYMENT_WEBHOOK: 'false' },
      store: app.store,
      paymentGate: app.paymentGate,
      auditLog: app.auditLog
    });
    assert.equal(offRes.statusCode, 503);

    // Bad signature -> 401
    const badSig = handlePaystackWebhook({
      rawBody: payload,
      signatureHeader: '0000bad',
      env,
      store: app.store,
      paymentGate: app.paymentGate,
      auditLog: app.auditLog
    });
    assert.equal(badSig.statusCode, 401);

    // Valid HMAC-SHA512 signature -> 200 & payment_verified
    const goodSig = crypto.createHmac('sha512', secret).update(payload, 'utf8').digest('hex');
    const okRes = handlePaystackWebhook({
      rawBody: payload,
      signatureHeader: goodSig,
      env,
      store: app.store,
      paymentGate: app.paymentGate,
      auditLog: app.auditLog
    });
    assert.equal(okRes.statusCode, 200);
    assert.equal(okRes.status, 'payment_verified');

    // Duplicate replay -> idempotent 200 (never corrupts order)
    const replay = handlePaystackWebhook({
      rawBody: payload,
      signatureHeader: goodSig,
      env,
      store: app.store,
      paymentGate: app.paymentGate,
      auditLog: app.auditLog
    });
    assert.equal(replay.statusCode, 200);
    assert.equal(app.records.getById(prep.record.recordId).status, 'payment_verified');
  });

  it('3. Dashboard server enforces password auth (401 without creds) & serves all 11 tabs + API', async () => {
    const srv = createDashboardServer({
      app,
      password: 'test-password-123',
      host: '127.0.0.1',
      port: 0
    });
    const { port } = await srv.start();
    try {
      const base = `http://127.0.0.1:${port}`;
      // Unauthenticated -> 401
      const unauth = await fetch(`${base}/api/state`);
      assert.equal(unauth.status, 401);

      const authHeader = 'Basic ' + Buffer.from('admin:test-password-123').toString('base64');
      // HTML shell loads with all 11 tabs
      const htmlRes = await fetch(`${base}/`, { headers: { Authorization: authHeader } });
      assert.equal(htmlRes.status, 200);
      const html = await htmlRes.text();
      assert.ok(html.includes('11. Locked Pricing & Policy'));
      assert.ok(html.includes('6. Payment Pending (H1)'));
      assert.ok(!html.includes('OPENAI_API_KEY'));

      // API state returns locked pricing & zero spend
      const stateRes = await fetch(`${base}/api/state`, { headers: { Authorization: authHeader } });
      assert.equal(stateRes.status, 200);
      const json = await stateRes.json();
      assert.equal(json.ok, true);
      assert.equal(json.stats.dailyApiBudgetUsd, 2);
      assert.equal(json.pricingCatalog.packages.length, 6);
    } finally {
      await srv.close();
    }
  });
});
