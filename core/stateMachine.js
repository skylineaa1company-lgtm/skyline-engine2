import fs from 'node:fs';
import { assertCapability } from './permissions.js';

export function loadLifecycleConfig(configPath = './config/lifecycle.states.json') {
  return JSON.parse(fs.readFileSync(configPath, 'utf8'));
}

/**
 * Strict lifecycle validator — prevents skipping stages (e.g., deal_agreed -> research_processing)
 * and enforces least-privilege role gates (e.g., AI can NEVER set payment_verified).
 */
export function createStateMachine(lifecycleConfig) {
  const allStatuses = new Set([...lifecycleConfig.mainStatuses, ...lifecycleConfig.exitStatuses]);

  function assertValidStatus(status) {
    if (!allStatuses.has(status)) {
      throw new Error(`INVALID_STATUS: "${status}" is not in lifecycle.states.json`);
    }
  }

  function requiredRolesFor(fromStatus, toStatus) {
    const map = lifecycleConfig.roleRequiredForTransition || {};
    return map[`${fromStatus}->${toStatus}`] || map[`*->${toStatus}`] || null;
  }

  function validateTransition({ fromStatus, toStatus, actorRole, context = {} }) {
    assertValidStatus(fromStatus);
    assertValidStatus(toStatus);
    assertCapability(actorRole, 'transition_status');

    if (fromStatus === toStatus) {
      throw new Error(`NOOP_TRANSITION: already in "${fromStatus}"`);
    }

    const allowedTargets = lifecycleConfig.transitions[fromStatus] || [];
    if (!allowedTargets.includes(toStatus)) {
      throw new Error(`ILLEGAL_TRANSITION: "${fromStatus}" -> "${toStatus}" is not allowed`);
    }

    const requiredRoles = requiredRolesFor(fromStatus, toStatus);
    if (requiredRoles && !requiredRoles.includes(actorRole)) {
      throw new Error(
        `ROLE_BLOCKED_TRANSITION: "${actorRole}" cannot transition "${fromStatus}" -> "${toStatus}" (requires: ${requiredRoles.join(', ')})`
      );
    }

    // Hard business invariant: NEVER enter research_processing without settled payment verification.
    if (toStatus === 'research_processing' && !context.paymentVerifiedAt) {
      throw new Error('PAYMENT_GATE_BLOCKED: cannot start research_processing without paymentVerifiedAt');
    }

    // Hard business invariant: payment_verified requires a verified transaction ID & amount match.
    if (toStatus === 'payment_verified') {
      if (!context.providerTxnId || !context.expectedAmountUsd || !context.settledAmountUsd) {
        throw new Error('PAYMENT_PROOF_REQUIRED: providerTxnId, expectedAmountUsd, and settledAmountUsd are required');
      }
      if (Number(context.settledAmountUsd) !== Number(context.expectedAmountUsd)) {
        throw new Error(
          `PAYMENT_AMOUNT_MISMATCH: expected $${context.expectedAmountUsd}, settled $${context.settledAmountUsd}`
        );
      }
    }

    // Hard business invariant: deal_agreed requires explicit scope, sku, price, and acceptance flag.
    if (toStatus === 'deal_agreed') {
      const d = context.agreedDeal || {};
      if (!d.sku || d.priceUsd === undefined || !d.quantity || !d.customerAcceptedExplicitly) {
        throw new Error('INCOMPLETE_DEAL_AGREEMENT: sku, priceUsd, quantity, and explicit customer acceptance required');
      }
    }

    return true;
  }

  return { allStatuses, validateTransition, requiredRolesFor };
}
