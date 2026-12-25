export class EngineError extends Error {
  code: string
  status: number
  constructor(code: string, message: string, status = 400) {
    super(message)
    this.name = 'EngineError'
    this.code = code
    this.status = status
  }
}

export class PermissionError extends EngineError {
  constructor(message: string) {
    super('PERMISSION_DENIED', message, 403)
    this.name = 'PermissionError'
  }
}

export class ValidationError extends EngineError {
  constructor(message: string, code = 'VALIDATION_ERROR') {
    super(code, message, 422)
    this.name = 'ValidationError'
  }
}

export class SuppressedError extends EngineError {
  constructor(message: string) {
    super('SUPPRESSED', message, 409)
    this.name = 'SuppressedError'
  }
}

export class CapError extends EngineError {
  cap: 'paid_daily_usd' | 'free_daily_requests' | 'per_inbox_daily_sends' | 'bounce_rate' | 'auto_paused'
  constructor(cap: CapError['cap'], message: string) {
    super('CAP_REACHED', message, 429)
    this.name = 'CapError'
    this.cap = cap
  }
}

export class NotFoundError extends EngineError {
  constructor(message: string) {
    super('NOT_FOUND', message, 404)
    this.name = 'NotFoundError'
  }
}

export class StateError extends EngineError {
  constructor(message: string) {
    super('INVALID_STATE', message, 409)
    this.name = 'StateError'
  }
}

export class PausedError extends EngineError {
  constructor(message: string) {
    super('PAUSED', message, 423)
    this.name = 'PausedError'
  }
}
