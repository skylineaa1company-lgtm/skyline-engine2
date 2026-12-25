import type { Alert, AlertType, Database } from './types'
import { nextId } from './util'

export interface AlertInput {
  type: AlertType
  title: string
  detail: string
  recordId?: string
}

export function addAlert(db: Database, input: AlertInput): Alert {
  const alert: Alert = {
    id: nextId(db, 'ALT'),
    at: new Date().toISOString(),
    type: input.type,
    title: input.title,
    detail: input.detail,
    recordId: input.recordId,
    read: false,
    emailStatus: 'stored',
  }
  db.alerts.push(alert)
  if (db.alerts.length > 500) db.alerts.splice(0, db.alerts.length - 500)
  return alert
}

export const ALERT_LABELS: Record<AlertType, string> = {
  reply_received: 'Reply received',
  deal_agreed: 'Deal agreed',
  bounce_complaint: 'Bounce / complaint',
  escalation: 'Escalation',
  cap_reached: 'Cap reached',
  payment_verified: 'Payment verified',
  research_ready: 'Research ready for quality review',
  takeover: 'Take over',
  system: 'System',
}
