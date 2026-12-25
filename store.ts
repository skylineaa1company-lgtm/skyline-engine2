import fs from 'node:fs/promises'
import path from 'node:path'
import type { Database, Settings } from './types'
import { EngineError } from './errors'

export interface DatabaseAdapter {
  readonly kind: 'json' | 'mongodb'
  load(): Promise<Database | null>
  save(db: Database): Promise<void>
}

export class JsonFileStore implements DatabaseAdapter {
  readonly kind = 'json' as const
  constructor(private readonly filePath: string) {}

  async load(): Promise<Database | null> {
    try {
      const raw = await fs.readFile(this.filePath, 'utf8')
      if (!raw.trim()) return null
      return JSON.parse(raw) as Database
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code
      if (code === 'ENOENT') return null
      throw new EngineError('STORE_READ_FAILED', `Could not read JSON store: ${(err as Error).message}`, 500)
    }
  }

  async save(db: Database): Promise<void> {
    await fs.mkdir(path.dirname(this.filePath), { recursive: true })
    const tmp = `${this.filePath}.${process.pid}.${Date.now()}.tmp`
    await fs.writeFile(tmp, JSON.stringify(db, null, 2), 'utf8')
    await fs.rename(tmp, this.filePath)
  }
}

/** Phase 2 slot. Only used when DB_ADAPTER=mongodb and MONGODB_URI is present. */
export class MongoStore implements DatabaseAdapter {
  readonly kind = 'mongodb' as const
  private client: import('mongodb').MongoClient | null = null

  constructor(private readonly uri: string) {}

  private async collection() {
    if (!this.client) {
      const { MongoClient } = await import('mongodb')
      this.client = new MongoClient(this.uri, { serverSelectionTimeoutMS: 5000 })
      await this.client.connect()
    }
    return this.client.db().collection<Database & { _id: string }>('skyline_state')
  }

  async load(): Promise<Database | null> {
    try {
      const col = await this.collection()
      const doc = await col.findOne({ _id: 'engine2' })
      if (!doc) return null
      const { _id: _ignored, ...db } = doc
      return db as Database
    } catch (err) {
      throw new EngineError(
        'MONGO_READ_FAILED',
        `MongoDB adapter enabled but unavailable: ${(err as Error).message}. Fix MONGODB_URI or switch DB_ADAPTER=json.`,
        500,
      )
    }
  }

  async save(db: Database): Promise<void> {
    const col = await this.collection()
    await col.replaceOne({ _id: 'engine2' }, { ...db, _id: 'engine2' } as Database & { _id: string }, { upsert: true })
  }
}

export interface CreateStoreOptions {
  dataDir: string
  adapter?: 'json' | 'mongodb'
  mongoUri?: string
}

export interface StoreHandle {
  store: Store
  adapterKind: 'json' | 'mongodb'
  fallbackNote?: string
}

export function createStore(opts: CreateStoreOptions): StoreHandle {
  const dataDir = opts.dataDir
  if (opts.adapter === 'mongodb') {
    if (opts.mongoUri) {
      return { store: new Store(new MongoStore(opts.mongoUri), dataDir), adapterKind: 'mongodb' }
    }
    return {
      store: new Store(new JsonFileStore(path.join(dataDir, 'db.json')), dataDir),
      adapterKind: 'json',
      fallbackNote: 'DB_ADAPTER=mongodb but MONGODB_URI is blank — using JSON store instead.',
    }
  }
  return { store: new Store(new JsonFileStore(path.join(dataDir, 'db.json')), dataDir), adapterKind: 'json' }
}

/**
 * Serialised store with atomic mutations: a failed mutation is rolled back and never persisted.
 */
export class Store {
  private queue: Promise<unknown> = Promise.resolve()
  private cache: Database | null = null

  constructor(
    readonly adapter: DatabaseAdapter,
    readonly dataDir: string,
  ) {}

  async read(): Promise<Database> {
    if (this.cache) return this.cache
    const loaded = await this.adapter.load()
    if (loaded) {
      this.cache = loaded
      return loaded
    }
    throw new EngineError('STORE_NOT_INITIALISED', 'Store has not been initialised', 500)
  }

  async initialise(defaults: () => Database): Promise<Database> {
    const loaded = await this.adapter.load()
    if (loaded) {
      this.cache = loaded
      return loaded
    }
    const fresh = defaults()
    await this.adapter.save(fresh)
    this.cache = fresh
    return fresh
  }

  /** Runs fn against a cloned database; persists only when fn completes without throwing. */
  async mutate<T>(fn: (db: Database) => T | Promise<T>): Promise<T> {
    const run = async (): Promise<T> => {
      const current = await this.read()
      const draft = structuredClone(current) as Database
      const result = await fn(draft)
      draft.updatedAt = new Date().toISOString()
      await this.adapter.save(draft)
      this.cache = draft
      return result
    }
    const next = this.queue.then(run, run)
    this.queue = next.catch(() => undefined)
    return next
  }
}

export function defaultSettings(caps: Settings['caps']): Settings {
  return {
    pausedAll: false,
    agents: {
      prospecting: { paused: false },
      conversation: { paused: false },
      sales: { paused: false },
      order_prep: { paused: false },
    },
    autoSendEnabled: false,
    autoReplyEnabled: false,
    approvalMode: 'A',
    modeB: {
      reviewedThreshold: null,
      quoteHumanThresholdUsd: 0,
    },
    caps: { ...caps },
    autoPause: {},
  }
}
