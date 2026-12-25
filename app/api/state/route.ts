import { NextResponse } from 'next/server'
import { getAuthStatus } from '@/lib/auth'
import { getApp } from '@/lib/engine/instance'
import { buildSnapshot } from '@/lib/engine/snapshot'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET() {
  try {
    const app = await getApp()
    const status = await getAuthStatus(app)
    if (!status.authenticated) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    const db = await app.store.read()
    const snapshot = await buildSnapshot(app, db)
    return NextResponse.json(snapshot)
  } catch (err) {
    console.error('[v0] state route error:', (err as Error).message)
    return NextResponse.json({ error: 'Failed to load state' }, { status: 500 })
  }
}
