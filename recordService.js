import crypto from 'node:crypto';
import { assertCapability } from './permissions.js';

/**
 * Single-record lifecycle service.
 * One unique record follows a business from new_prospect -> qualified -> deal_agreed -> order -> closed.
 */
export function createRecordService({ store, stateMachine, suppressionService, auditLog }) {
  const norm = (val) => String(val || '').trim().toLowerCase();

  function generateId(prefix = 'SKY') {
    return `${prefix}-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
  }

  function isValidEmail(email) {
    return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(String(email || '').trim());
  }

  function isValidUrl(url) {
    try {
      const u = new URL(url);
      return u.protocol === 'https:' || u.protocol === 'http:';
    } catch {
      return false;
    }
  }

  function createProspect({ actorRole, prospect }) {
    assertCapability(actorRole, 'create_prospect');

    const required = ['companyName', 'website', 'industry', 'country', 'sourceUrls', 'dateVerified'];
    for (const field of required) {
      const val = prospect[field];
      if (!val || (Array.isArray(val) && val.length === 0)) {
        throw new Error(`MISSING_PROSPECT_FIELD: "${field}" is required`);
      }
    }
    if (!isValidUrl(prospect.website)) {
      throw new Error(`INVALID_WEBSITE_URL: "${prospect.website}"`);
    }
    for (const url of prospect.sourceUrls) {
      if (!isValidUrl(url)) throw new Error(`INVALID_SOURCE_URL: "${url}"`);
    }
    if (prospect.publicContactEmail && !isValidEmail(prospect.publicContactEmail)) {
      throw new Error(`INVALID_EMAIL: "${prospect.publicContactEmail}"`);
    }

    const websiteHost = new URL(prospect.website).hostname.replace(/^www\./, '').toLowerCase();
    const dup = store.findOne('records', (r) => {
      const hostMatch = r.websiteHost === websiteHost;
      const emailMatch = prospect.publicContactEmail && r.publicContactEmail &&
        norm(r.publicContactEmail) === norm(prospect.publicContactEmail);
      return hostMatch || emailMatch;
    });
    if (dup) {
      throw new Error(`DUPLICATE_PROSPECT: matches existing record ${dup.recordId}`);
    }

    const now = new Date().toISOString();
    const record = {
      recordId: generateId('PROS'),
      status: 'new_prospect',
      companyName: String(prospect.companyName).trim(),
      website: prospect.website.trim(),
      websiteHost,
      industry: String(prospect.industry).trim(),
      country: String(prospect.country).trim().toUpperCase(),
      employeeRange: prospect.employeeRange || 'unknown',
      employeeRangeVerified: Boolean(prospect.employeeRangeVerified),
      decisionMakerName: prospect.decisionMakerName || null,
      decisionMakerTitle: prospect.decisionMakerTitle || null,
      publicContactEmail: prospect.publicContactEmail ? norm(prospect.publicContactEmail) : null,
      businessDescription: prospect.businessDescription || '',
      researchNeedHypothesis: prospect.researchNeedHypothesis || '',
      researchNeedVerified: Boolean(prospect.researchNeedVerified),
      sourceUrls: [...new Set(prospect.sourceUrls)],
      dateVerified: prospect.dateVerified,
      suppressed: false,
      conversations: [],
      agreedDeal: null,
      payment: null,
      order: null,
      qa: null,
      delivery: null,
      statusHistory: [{ from: null, to: 'new_prospect', actorRole, at: now, note: 'Discovered' }],
      createdAt: now,
      updatedAt: now
    };

    store.insert('records', record);
    auditLog.record({
      actorRole,
      action: 'prospect_created',
      recordId: record.recordId,
      details: { companyName: record.companyName, country: record.country, websiteHost }
    });
    return record;
  }

  function approveForContact({ recordId, actorRole }) {
    assertCapability(actorRole, 'approve_contact');
    const rec = store.findOne('records', (r) => r.recordId === recordId);
    if (!rec) throw new Error(`RECORD_NOT_FOUND: ${recordId}`);

    const hit = suppressionService.isSuppressed({
      email: rec.publicContactEmail || '',
      domain: rec.websiteHost
    });
    if (hit) {
      return transition({
        recordId,
        toStatus: 'opted_out',
        actorRole,
        note: `Blocked by suppression_list (${hit.reason})`
      });
    }

    if (!rec.sourceUrls || rec.sourceUrls.length === 0) {
      throw new Error('EVIDENCE_REQUIRED: cannot approve contact without sourceUrls');
    }

    return transition({
      recordId,
      toStatus: 'contact_approved',
      actorRole,
      note: 'Passed source & suppression checks'
    });
  }

  function transition({ recordId, toStatus, actorRole, note = '', extraContext = {}, patch = null }) {
    const rec = store.findOne('records', (r) => r.recordId === recordId);
    if (!rec) throw new Error(`RECORD_NOT_FOUND: ${recordId}`);

    // Block sending to any suppressed contact even if previously approved.
    if (toStatus === 'contacted') {
      const hit = suppressionService.isSuppressed({
        email: rec.publicContactEmail || '',
        domain: rec.websiteHost
      });
      if (hit) {
        throw new Error(`SUPPRESSED_CONTACT_BLOCKED: ${rec.recordId} is on suppression_list (${hit.reason})`);
      }
    }

    const context = {
      paymentVerifiedAt: rec.payment?.verifiedAt || null,
      agreedDeal: extraContext.agreedDeal || rec.agreedDeal,
      ...extraContext
    };

    stateMachine.validateTransition({
      fromStatus: rec.status,
      toStatus,
      actorRole,
      context
    });

    const updated = store.updateById('records', 'recordId', recordId, (curr) => {
      const now = new Date().toISOString();
      const next = patch ? patch(curr) : curr;
      next.status = toStatus;
      if (toStatus === 'opted_out') next.suppressed = true;
      next.statusHistory.push({ from: rec.status, to: toStatus, actorRole, at: now, note });
      next.updatedAt = now;
      return next;
    });

    auditLog.record({
      actorRole,
      action: 'status_transition',
      recordId,
      details: { from: rec.status, to: toStatus, note }
    });
    return updated;
  }

  function getById(recordId) {
    return store.findOne('records', (r) => r.recordId === recordId);
  }

  function list(predicate = () => true) {
    return store.findMany('records', predicate);
  }

  return { createProspect, approveForContact, transition, getById, list };
}
