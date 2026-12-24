/**
 * Least-privilege role definitions.
 * AI agents can NEVER verify payments, issue refunds, alter pricing, or release paid Engine 1 orders.
 */
export const ROLES = Object.freeze({
  PROSPECTING_AGENT: 'prospecting_agent',
  SAFETY_GATE: 'safety_gate',
  CONVERSATION_AGENT: 'conversation_agent',
  SALES_AGENT: 'sales_agent',
  ORDER_PREP_AGENT: 'order_prep_agent',
  ENGINE1_BRIDGE: 'engine1_bridge',
  HUMAN_PAYMENT: 'human_payment',
  HUMAN_QA: 'human_qa',
  HUMAN_ADMIN: 'human_admin'
});

const CAPABILITIES = Object.freeze({
  [ROLES.PROSPECTING_AGENT]: ['create_prospect', 'log_evidence'],
  [ROLES.SAFETY_GATE]: ['approve_contact', 'suppress_contact', 'transition_status'],
  [ROLES.CONVERSATION_AGENT]: ['draft_message', 'record_reply', 'suppress_contact', 'transition_status'],
  [ROLES.SALES_AGENT]: ['quote_approved_sku', 'record_agreement', 'escalate_human', 'suppress_contact', 'transition_status'],
  [ROLES.ORDER_PREP_AGENT]: ['prepare_order', 'draft_invoice', 'notify_human', 'transition_status'],
  [ROLES.ENGINE1_BRIDGE]: ['run_paid_research', 'transition_status'],
  [ROLES.HUMAN_PAYMENT]: ['send_payment_link', 'verify_payment', 'flag_dispute', 'transition_status'],
  [ROLES.HUMAN_QA]: ['approve_qa', 'reject_qa', 'deliver_order', 'close_order', 'flag_dispute', 'transition_status'],
  [ROLES.HUMAN_ADMIN]: ['*']
});

export function canPerform(role, capability) {
  const list = CAPABILITIES[role];
  if (!list) return false;
  return list.includes('*') || list.includes(capability);
}

export function assertCapability(role, capability) {
  if (!canPerform(role, capability)) {
    throw new Error(`PERMISSION_DENIED: role "${role}" cannot perform "${capability}"`);
  }
}
