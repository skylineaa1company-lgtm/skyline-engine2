import { ROLES } from '../core/permissions.js';

const FORBIDDEN_FIELDS = ['personal_mobile', 'private_cell', 'password', 'ssn', 'home_address'];

/**
 * Agent 4 — Order Preparation Agent.
 * - Converts `deal_agreed` into a complete, structured research order + INV-### draft.
 * - Validates Engine 1 feasibility (quantity, allowed public fields).
 * - Attaches country-matched payment rail guidance (NO bank/account numbers in code!).
 * - Moves status to `awaiting_payment` and emits clean Human Operations notification card.
 * - NEVER collects payment or triggers Engine 1 fulfillment.
 */
export function createOrderPrepAgent({ store, records, limitsConfig, auditLog }) {
  function nextSequentialId(counterKey, prefix) {
    const counters = store.readAll('counters');
    const existing = counters.find((c) => c.key === counterKey);
    const nextNum = existing ? existing.value + 1 : 1;
    if (existing) {
      store.updateById('counters', 'key', counterKey, (c) => ({ ...c, value: nextNum }));
    } else {
      store.insert('counters', { key: counterKey, value: nextNum });
    }
    return `${prefix}-${String(nextNum).padStart(3, '0')}`;
  }

  function validateEngine1Feasibility(agreedDeal) {
    const issues = [];
    const qty = Number(agreedDeal.quantity);
    if (!Number.isFinite(qty) || qty <= 0) issues.push('Invalid quantity');
    if (qty > 300 && agreedDeal.sku !== 'PARTNER-WL') {
      issues.push(`Quantity ${qty} exceeds standard batch ceiling (300) without PARTNER-WL custom agreement`);
    }
    for (const f of agreedDeal.requiredFields || []) {
      const normalized = String(f).toLowerCase().replace(/\s+/g, '_');
      if (FORBIDDEN_FIELDS.includes(normalized)) {
        issues.push(`Unsupported/forbidden field requested: "${f}"`);
      }
    }
    return { feasible: issues.length === 0, issues };
  }

  function prepareOrder(recordId) {
    const rec = records.getById(recordId);
    if (!rec) throw new Error(`RECORD_NOT_FOUND: ${recordId}`);
    if (rec.status !== 'deal_agreed' || !rec.agreedDeal) {
      throw new Error(`ORDER_PREP_INVALID_STATUS: ${recordId} must be in "deal_agreed" with agreedDeal`);
    }

    const check = validateEngine1Feasibility(rec.agreedDeal);
    if (!check.feasible) {
      throw new Error(`ENGINE1_FEASIBILITY_FAILED: ${check.issues.join('; ')}`);
    }

    const orderId = nextSequentialId('order', 'ORD');
    const invoiceId = nextSequentialId('invoice', 'INV');
    const rail = limitsConfig.paymentRails?.[rec.country] || limitsConfig.paymentRails?.US;

    const order = {
      orderId,
      invoiceId,
      dealRecordId: rec.recordId,
      customer: rec.companyName,
      customerCountry: rec.country,
      customerEmail: rec.publicContactEmail,
      sku: rec.agreedDeal.sku,
      packageName: rec.agreedDeal.packageName,
      researchTarget: rec.agreedDeal.targetIndustry,
      location: rec.agreedDeal.location,
      quantity: rec.agreedDeal.quantity,
      requiredFields: rec.agreedDeal.requiredFields,
      whiteLabel: rec.agreedDeal.whiteLabel,
      priceUsd: rec.agreedDeal.priceUsd,
      deliveryTimeframe: rec.agreedDeal.deliveryBusinessDays,
      customerAgreementRecorded: true,
      recommendedPaymentRail: rail?.method || 'Grey USD ACH',
      directRailSupported: Boolean(rail?.directSupported),
      paymentRailNote: rail?.feeNote || (rail?.requiresBridge ? 'Bridge via Payoneer B2B or Wise -> Grey ACH' : ''),
      paymentStatus: rec.agreedDeal.priceUsd === 0 ? 'free_sample_no_payment' : 'awaiting_payment',
      preparedAt: new Date().toISOString()
    };

    const updated = records.transition({
      recordId,
      toStatus: 'awaiting_payment',
      actorRole: ROLES.ORDER_PREP_AGENT,
      note: `Prepared ${orderId} / ${invoiceId} ($${order.priceUsd})`,
      patch: (c) => {
        c.order = order;
        return c;
      }
    });

    const notificationCard = [
      '────────────────────────────────────────',
      'NEW RESEARCH DEAL — AWAITING PAYMENT',
      `Order: ${order.orderId}  |  Invoice: ${order.invoiceId}`,
      `Amount: $${order.priceUsd} USD`,
      `Customer: ${order.customer} (${order.customerCountry})`,
      `Request: ${order.quantity} ${order.researchTarget} profiles`,
      `Location: ${order.location}`,
      `Package: ${order.packageName} (${order.sku})${order.whiteLabel ? ' [WHITE-LABEL]' : ''}`,
      `Delivery: ${order.deliveryTimeframe === 'weekly' ? 'Weekly' : order.deliveryTimeframe === 'under_4_hours' ? 'Under 4 hours' : `${order.deliveryTimeframe} business days`}`,
      `Agreement: Recorded (${rec.agreedDeal.agreedAt})`,
      `Payment Rail: ${order.recommendedPaymentRail}`,
      `Payment Status: ${order.paymentStatus === 'free_sample_no_payment' ? 'Free Sample ($0)' : 'NOT YET VERIFIED'}`,
      'Human Action Required: Review agreed order, send official payment instructions privately, and verify settled cash before Engine 1 runs.',
      '────────────────────────────────────────'
    ].join('\n');

    auditLog.record({
      actorRole: ROLES.ORDER_PREP_AGENT,
      action: 'order_prepared_human_notified',
      recordId,
      details: { orderId, invoiceId, priceUsd: order.priceUsd, rail: order.recommendedPaymentRail }
    });

    return { record: updated, order, notificationCard };
  }

  return { validateEngine1Feasibility, prepareOrder };
}
