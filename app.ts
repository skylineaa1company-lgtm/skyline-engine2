import path from 'node:path'
import { resolveConfig, type EnvMap } from './config'
import type { AppContext } from './context'
import { createStore, defaultSettings } from './store'
import type { Database } from './types'

export interface CreateAppOptions {
  dataDir: string
  env: EnvMap
  now?: () => Date
}

export function createInitialDatabase(ctx: Pick<AppContext, 'cfg' | 'now'>): Database {
  const now = ctx.now().toISOString()
  return {
    schemaVersion: 1,
    createdAt: now,
    updatedAt: now,
    seq: {},
    settings: defaultSettings({ ...ctx.cfg.defaultCaps }),
    auth: {},
    stats: { reviewedApprovedCount: 0 },
    records: [],
    approvals: [],
    escalations: [],
    messages: [],
    suppression: [],
    audit: [],
    alerts: [],
    usage: {},
    mock: { seeded: false },
  }
}

/** Builds an isolated Engine 2 context. Tests use a temporary DATA_DIR; the app uses one singleton. */
export async function createApp(opts: CreateAppOptions): Promise<AppContext> {
  const dataDir = path.resolve(opts.env.DATA_DIR?.trim() || opts.dataDir)
  const cfg = resolveConfig(opts.env, dataDir)
  cfg.dataDir = dataDir
  const handle = createStore({
    dataDir,
    adapter: cfg.dbAdapter,
    mongoUri: cfg.mongoUri,
  })
  const ctx: AppContext = {
    cfg,
    dataDir,
    store: handle.store,
    storeFallbackNote: handle.fallbackNote,
    now: opts.now ?? (() => new Date()),
  }
  await handle.store.initialise(() => createInitialDatabase(ctx))
  return ctx
}
