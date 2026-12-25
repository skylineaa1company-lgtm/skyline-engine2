import { assertCapability } from './permissions.js';

/**
 * Global suppression / opt-out list checked BEFORE every initial send AND every follow-up.
 * Matches exact email OR normalized domain when domain-level suppression is set.
 */
export function createSuppressionService(store, auditLog) {
  const norm = (val) => String(val || '').trim().toLowerCase();

  function domainFromEmail(email) {
    const clean = norm(email);
    const at = clean.lastIndexOf('@');
    return at > -1 ? clean.slice(at + 1) : '';
  }

  function isSuppressed({ email = '', domain = '' } = {}) {
    const e = norm(email);
    const d = norm(domain) || domainFromEmail(e);
    const entries = store.readAll('suppression_list');
    return entries.find((item) => {
      if (e && item.email && norm(item.email) === e) return true;
      if (d && item.blockDomain && item.domain && norm(item.domain) === d) return true;
      return false;
    }) || null;
  }

  function suppress({ actorRole, email = '', domain = '', reason = 'opted_out', source = 'manual', blockDomain = false, recordId = null }) {
    assertCapability(actorRole, 'suppress_contact');
    const e = norm(email);
    const d = norm(domain) || domainFromEmail(e);
    if (!e && !d) throw new Error('SUPPRESSION_INVALID: email or domain required');

    const existing = isSuppressed({ email: e, domain: d });
    if (existing) return existing;

    const entry = {
      email: e || null,
      domain: d || null,
      blockDomain: Boolean(blockDomain),
      reason,
      source,
      recordId,
      suppressedAt: new Date().toISOString()
    };
    store.insert('suppression_list', entry);
    auditLog.record({
      actorRole,
      action: 'suppression_added',
      recordId,
      details: { email: entry.email, domain: entry.domain, reason, blockDomain: entry.blockDomain }
    });
    return entry;
  }

  return { isSuppressed, suppress, list: () => store.readAll('suppression_list') };
}
