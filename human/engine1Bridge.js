import fs from 'node:fs';
import path from 'node:path';
import { assertCapability } from '../core/permissions.js';
import { runQualityGate } from './qualityGate.mjs';

function csvEscape(v) {
  const s = String(v ?? '');
  if (/[",\n\r]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

function toDeliveredCsv(delivered = []) {
  const cols = [
    'brandName', 'website', 'industry', 'city', 'countryCode',
    'decisionMakerName', 'decisionMakerTitle', 'email', 'emailBadge',
    'phone', 'outreachAngle', 'sourceUrl', 'verifiedAt'
  ];
  const lines = [cols.join(',')];
  for (const row of delivered) {
    lines.push(cols.map((c) => csvEscape(row[c] ?? (Array.isArray(row.sourceUrls) ? row.sourceUrls[0] : ''))).join(','));
  }
  return lines.join('\n') + '\n';
}

/**
 * Human #2 Research Ops — Engine 1 Fulfillment Bridge.
 * - Uses the standalone copy of Skyline Engine 1's qualityGate.mjs (zero external deps).
 * - Hard-blocks AI roles AND unpaid paid orders (must be payment_verified with txn ID!).
 * - Saves clean CSV + Rejection Ledger JSON inside data/deliveries/<orderId>/.
 * - Separates QA review from final customer delivery & closeout.
 */
export function createEngine1Bridge({ dataDir, recordService, auditLog }) {
  const deliveriesDir = path.join(dataDir, 'deliveries');
  fs.mkdirSync(deliveriesDir, { recursive: true });

  function runFulfillment({
    actorRole,
    recordId,
    rawCandidates,
    gateOptions = {}
  }) {
    assertCapability(actorRole, 'run_paid_research');

    const rec = recordService.getById(recordId);
    if (!rec) throw new Error(`RECORD_NOT_FOUND: ${recordId}`);
    if (!rec.order || !rec.agreedDeal) {
      throw new Error(`ORDER_REQUIRED: ${recordId} has no prepared order`);
    }

    if (rec.status !== 'payment_verified' || !rec.payment?.providerTxnId) {
      throw new Error(
        `PAYMENT_LOCK_BLOCKED: order ${rec.order.orderId} ($${rec.agreedDeal.priceUsd}) cannot trigger Engine 1 before payment_verified`
      );
    }

    // Move to research_processing
    recordService.transition({
      recordId,
      toStatus: 'research_processing',
      actorRole,
      note: `Engine 1 started for ${rec.order.orderId}`
    });

    const report = runQualityGate(rawCandidates || [], {
      brief: `${rec.order.quantity} ${rec.order.researchTarget} in ${rec.order.location}`,
      targetCity: gateOptions.targetCity || '',
      targetCountry: gateOptions.targetCountry || '',
      targetIndustryKeywords: gateOptions.targetIndustryKeywords || [],
      bannedIndustryKeywords: gateOptions.bannedIndustryKeywords || [],
      requireDeliverableEmail: gateOptions.requireDeliverableEmail !== false,
      rejectMissingAngle: gateOptions.rejectMissingAngle !== false,
      maxDelivered: rec.order.quantity,
      ...gateOptions
    });

    const outDir = path.join(deliveriesDir, rec.order.orderId);
    fs.mkdirSync(outDir, { recursive: true });
    const csvPath = path.join(outDir, `${rec.order.orderId}_delivered.csv`);
    const ledgerPath = path.join(outDir, `${rec.order.orderId}_rejection_ledger.json`);
    const summaryPath = path.join(outDir, `${rec.order.orderId}_qa_summary.json`);

    fs.writeFileSync(csvPath, toDeliveredCsv(report.delivered), 'utf8');
    fs.writeFileSync(ledgerPath, JSON.stringify(report.rejectionLedger, null, 2), 'utf8');
    fs.writeFileSync(summaryPath, JSON.stringify({
      orderId: rec.order.orderId,
      invoiceId: rec.order.invoiceId,
      screenedCount: report.screenedCount,
      deliveredCount: report.deliveredCount,
      rejectedCount: report.rejectedCount,
      creditsCharged: report.creditsCharged,
      generatedAt: report.generatedAt
    }, null, 2), 'utf8');

    const updated = recordService.transition({
      recordId,
      toStatus: 'quality_review',
      actorRole,
      note: `Engine 1 finished: ${report.deliveredCount} delivered / ${report.rejectedCount} rejected`,
      patch: (c) => {
        c.delivery = {
          orderId: rec.order.orderId,
          screenedCount: report.screenedCount,
          deliveredCount: report.deliveredCount,
          rejectedCount: report.rejectedCount,
          creditsCharged: report.creditsCharged,
          csvPath,
          ledgerPath,
          summaryPath,
          qaApproved: false,
          generatedAt: report.generatedAt
        };
        return c;
      }
    });

    auditLog.record({
      actorRole,
      action: 'engine1_batch_completed_qa_pending',
      recordId,
      details: {
        orderId: rec.order.orderId,
        screened: report.screenedCount,
        delivered: report.deliveredCount,
        rejected: report.rejectedCount
      }
    });

    return { record: updated, report, files: { csvPath, ledgerPath, summaryPath } };
  }

  function approveAndDeliver({ actorRole, recordId, deliveryNote = '', proofRef = '' }) {
    assertCapability(actorRole, 'deliver_order');
    const rec = recordService.getById(recordId);
    if (!rec) throw new Error(`RECORD_NOT_FOUND: ${recordId}`);
    if (rec.status !== 'quality_review' || !rec.delivery) {
      throw new Error(`QA_REQUIRED: ${recordId} must be in quality_review before delivery`);
    }
    const deliveredAt = new Date().toISOString();
    const updated = recordService.transition({
      recordId,
      toStatus: 'delivered',
      actorRole,
      note: `QA approved & delivered (${rec.delivery.deliveredCount} rows)`,
      patch: (c) => {
        c.delivery.qaApproved = true;
        c.delivery.qaApprovedByRole = actorRole;
        c.delivery.deliveredAt = deliveredAt;
        c.delivery.deliveryNote = String(deliveryNote || '').trim();
        c.delivery.proofRef = String(proofRef || '').trim();
        return c;
      }
    });
    return updated;
  }

  function closeOrder({ actorRole, recordId, outcomeNote = 'Completed and closed.' }) {
    assertCapability(actorRole, 'close_order');
    return recordService.transition({
      recordId,
      toStatus: 'closed',
      actorRole,
      note: outcomeNote
    });
  }

  return { runFulfillment, approveAndDeliver, closeOrder };
}
