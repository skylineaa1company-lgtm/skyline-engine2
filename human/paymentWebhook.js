import crypto from 'node:crypto';
import { ROLES } from '../core/permissions.js';

/**
 * Generates clean invoice email copy with a PRIVATE placeholder.
 * NEVER stores Grey account numbers, routing numbers, or IBANs in code or GitHub.
 */
export function buildInvoiceEmailText(order) {
  const isFree = Number(order.priceUsd) === 0;
  if (isFree) {
    return [
      `Subject: Free 10-Profile Sample Confirmed — ${order.orderId} (${order.customer})`,
      '',
      `Hi there,`,
      '',
      `We're preparing your complimentary 10-profile sample for ${order.researchTarget} in ${order.location} (${order.orderId}).`,
      `Target turnaround: under 4 hours.`,
      '',
      `You'll receive a clean CSV, PDF report, and a quality-control exclusion record showing which candidates were filtered out and why.`,
      '',
      `Best regards,`,
      `The Skyline HQ Team`,
      `https://www.skylinehq.app`
    ].join('\n');
  }

  return [
    `Subject: Invoice ${order.invoiceId} — ${order.packageName} ($${order.priceUsd} USD) | ${order.orderId}`,
    '',
    `Hi there,`,
    '',
    `Thank you for confirming your research order with Skyline HQ.`,
    '',
    `Order Summary:`,
    `- Order ID: ${order.orderId}`,
    `- Invoice ID: ${order.invoiceId}`,
    `- Package: ${order.packageName} (${order.sku})${order.whiteLabel ? ' [White-Label]' : ''}`,
    `- Scope: ${order.quantity} ${order.researchTarget} profiles — ${order.location}`,
    `- Amount Due: $${order.priceUsd} USD (100% upfront before research starts)`,
    `- Delivery: ${order.deliveryTimeframe === 'weekly' ? 'Weekly batches' : `${order.deliveryTimeframe} business days`} after settled payment`,
    '',
    `Payment Method (${order.recommendedPaymentRail}):`,
    `[PASTE YOUR PRIVATE ${order.recommendedPaymentRail.toUpperCase()} DETAILS HERE — DO NOT COMMIT TO GITHUB]`,
    `Required Transfer Reference: ${order.invoiceId}`,
    '',
    `Please reply once sent — research begins as soon as the transfer settles in our live account. (Refund policy: https://www.skylinehq.app/Refund-Policy.html)`,
    '',
    `Best regards,`,
    `The Skyline HQ Team`,
    `https://www.skylinehq.app`
  ].join('\n');
}

/**
 * Phase 2 Paystack HMAC-SHA512 webhook verifier (stubbed until live key is configured).
 * Never runs unless ENABLE_PAYMENT_WEBHOOK=true AND PAYSTACK_SECRET_KEY is provided via environment.
 */
export function verifyPaystackSignature({ rawBody, signatureHeader, secretKey }) {
  if (!secretKey || !signatureHeader || typeof rawBody !== 'string') return false;
  const computed = crypto.createHmac('sha512', secretKey).update(rawBody, 'utf8').digest('hex');
  const a = Buffer.from(computed, 'utf8');
  const b = Buffer.from(String(signatureHeader).trim(), 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export function handlePaystackWebhook({ rawBody, signatureHeader, env, store, paymentGate, auditLog }) {
  if (env.ENABLE_PAYMENT_WEBHOOK !== 'true') {
    return { ok: false, statusCode: 503, error: 'WEBHOOK_DISABLED_PHASE_1' };
  }
  const secretKey = env.PAYSTACK_SECRET_KEY;
  if (!secretKey) {
    return { ok: false, statusCode: 503, error: 'PAYSTACK_SECRET_NOT_CONFIGURED' };
  }
  if (!verifyPaystackSignature({ rawBody, signatureHeader, secretKey })) {
    auditLog.record({
      actorRole: ROLES.SAFETY_GATE,
      action: 'webhook_signature_rejected',
      details: { provider: 'paystack' }
    });
    return { ok: false, statusCode: 401, error: 'INVALID_WEBHOOK_SIGNATURE' };
  }

  let payload;
  try {
    payload = JSON.parse(rawBody);
  } catch {
    return { ok: false, statusCode: 400, error: 'INVALID_JSON' };
  }

  if (payload.event !== 'charge.success' || payload.data?.status !== 'success') {
    return { ok: true, statusCode: 200, ignored: true, event: payload.event || 'unknown' };
  }

  const meta = payload.data.metadata || {};
  const invoiceId = meta.invoiceId;
  const recordId = meta.recordId;
  const currency = String(payload.data.currency || '').toUpperCase();
  const providerTxnId = String(payload.data.reference || payload.data.id || '');
  const settledMajor = Number(payload.data.amount || 0) / 100;

  if (!invoiceId || !recordId || currency !== 'USD') {
    return { ok: false, statusCode: 422, error: 'UNSUPPORTED_WEBHOOK_METADATA_OR_CURRENCY' };
  }

  const existing = store.findOne('records', (r) => r.recordId === recordId);
  if (!existing) return { ok: false, statusCode: 404, error: 'RECORD_NOT_FOUND' };

  const updated = paymentGate.recordSettledPayment({
    actorRole: ROLES.HUMAN_PAYMENT,
    recordId,
    invoiceId,
    provider: 'paystack_webhook_verified',
    providerTxnId,
    settledAmountUsd: settledMajor,
    verificationSource: 'paystack_hmac_sha512_webhook'
  });

  return { ok: true, statusCode: 200, recordId: updated.recordId, status: updated.status };
}
