import type { ResolvedConfig } from './config'
import type { Database } from './types'
import type { Store } from './store'

export interface AppContext {
  cfg: ResolvedConfig
  dataDir: string
  store: Store
  storeFallbackNote?: string
  now: () => Date
  /** Test hook: overrides the date used for deadline calculations. */
  newDb?: () => Database
}

export type Ctx = AppContext
