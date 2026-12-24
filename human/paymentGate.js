import { assertCapability } from '../core/permissions.js';

/**
 * Human #1 Payment Coordinator Gate.
 * - Phase 1 rail: Grey USD/GBP settled balance verification (no screenshot acceptance!).
 * - Enforces idempotency so a single transaction ID can NEVER credit two orders or double-trigger Engine 1.
 */
export function createPaymentGate({ store, recordService, auditLog }) {
  function recordSettledPayment({
    actorRole,
    recordId,
    invoiceId,
    provider = 'grey_usd_ach',
    providerTxnId,
    settledAmountUsd,
    verificationSource = 'bank_statement_settled'
  }) {
    assertCapability(actorRole, 'verify_payment');

    if (verificationSource === 'screenshot' || verificationSource === 'customer_message') {
      throw new Error(
        `UNVERIFIED_PROOF_REJECTED: "${verificationSource}" is never accepted as proof of payment`
      );
    }
    if (!providerTxnId || !invoiceId) {
      throw new Error('PAYMENT_FIELDS_REQUIRED: providerTxnId and invoiceId are required');
    }

    const rec = recordService.getById(recordId);
    if (!rec) throw new Error(`RECORD_NOT_FOUND: ${recordId}`);
    if (!rec.agreedDeal) throw new Error('DEAL_REQUIRED: no agreedDeal on record');

    // Idempotency check across ALL records (prevents reusing one bank transfer on two orders).
    const reused = store.findOne(
      'records',
      (r) => r.payment?.providerTxnId === providerTxnId && r.recordId !== recordId
    );
    if (reused) {
      throw new Error(`DUPLICATE_TRANSACTION_ID: "${providerTxnId}" already used on ${reused.recordId}`);
    }
    if (rec.payment?.providerTxnId === providerTxnId && rec.status === 'payment_verified') {
      return rec; // Safe idempotent retry on the exact same order.
    }

    const expectedAmountUsd = Number(rec.agreedDeal.priceUsd);
    const settled = Number(settledAmountUsd);
    const verifiedAt = new Date().toISOString();

    const updated = recordService.transition({
      recordId,
      toStatus: 'payment_verified',
      actorRole,
      note: `Settled ${provider} txn ${providerTxnId} ($${settled})`,
      extraContext: {
        providerTxnId,
        expectedAmountUsd,
        settledAmountUsd: settled
      },
      patch: (curr) => {
        curr.payment = {
          invoiceId,
          provider,
          providerTxnId,
          expectedAmountUsd,
          settledAmountUsd: settled,
          verificationSource,
          verifiedByRole: actorRole,
          verifiedAt
        };
        return curr;
      }
    });

    auditLog.record({
      actorRole,
      action: 'payment_verified_settled',
      recordId,
      details: { invoiceId, provider, providerTxnId, settledAmountUsd: settled, verificationSource }
    });
    return updated;
  }

  return { recordSettledPayment };
}
