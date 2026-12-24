import crypto from 'node:crypto';

/**
 * Immutable audit log + daily API spend guard ($2/day default, OWNER CONFIRMED).
 */
export function createAuditLog(store, { dailyApiBudgetUsd = 2.0 } = {}) {
  function utcDay(ts = new Date()) {
    return ts.toISOString().slice(0, 10);
  }

  function record({ actorRole, action, recordId = null, details = {}, apiCostUsd = 0 }) {
    const entry = {
      eventId: `EVT-${crypto.randomBytes(6).toString('hex').toUpperCase()}`,
      timestamp: new Date().toISOString(),
      day: utcDay(),
      actorRole,
      action,
      recordId,
      apiCostUsd: Number(apiCostUsd) || 0,
      details
    };
    store.insert('audit_log', entry);
    return entry;
  }

  function getDailySpendUsd(day = utcDay()) {
    return store
      .findMany('audit_log', (e) => e.day === day && e.apiCostUsd > 0)
      .reduce((sum, e) => sum + Number(e.apiCostUsd || 0), 0);
  }

  function assertApiBudgetAvailable(estimatedCostUsd = 0, day = utcDay()) {
    const spent = getDailySpendUsd(day);
    const projected = spent + Number(estimatedCostUsd || 0);
    if (projected > dailyApiBudgetUsd) {
      throw new Error(
        `API_BUDGET_EXCEEDED: spent $${spent.toFixed(4)} + est $${Number(estimatedCostUsd).toFixed(4)} exceeds daily cap $${dailyApiBudgetUsd.toFixed(2)}`
      );
    }
    return { spentUsd: spent, remainingUsd: Number((dailyApiBudgetUsd - projected).toFixed(4)) };
  }

  function forRecord(recordId) {
    return store.findMany('audit_log', (e) => e.recordId === recordId);
  }

  return { record, getDailySpendUsd, assertApiBudgetAvailable, forRecord };
}
