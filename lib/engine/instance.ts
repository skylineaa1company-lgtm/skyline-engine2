import path from 'node:path'
import { createApp } from './app'
import type { AppContext } from './context'

const globalStore = globalThis as unknown as { __skylineEngine2?: Promise<AppContext> }

/** Process-wide Engine 2 context for the Control Center. */
export function getApp(): Promise<AppContext> {
  if (!globalStore.__skylineEngine2) {
    const dataDir = process.env.DATA_DIR?.trim() || path.join(process.cwd(), 'data')
    globalStore.__skylineEngine2 = createApp({ dataDir, env: process.env as Record<string, string | undefined> }).catch((err) => {
      globalStore.__skylineEngine2 = undefined
      throw err
    })
  }
  return globalStore.__skylineEngine2
}
