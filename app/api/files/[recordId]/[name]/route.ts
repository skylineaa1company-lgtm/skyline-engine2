import fs from 'node:fs/promises'
import path from 'node:path'
import { NextRequest, NextResponse } from 'next/server'
import { isAuthenticated } from '@/lib/auth'
import { getApp } from '@/lib/engine/instance'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const CONTENT_TYPES: Record<string, string> = {
  '.pdf': 'application/pdf',
  '.csv': 'text/csv; charset=utf-8',
  '.json': 'application/json',
}

/** Serves Engine 1 deliverables to the authenticated human team only. */
export async function GET(
  _req: NextRequest,
  context: { params: Promise<{ recordId: string; name: string }> },
) {
  const app = await getApp()
  if (!(await isAuthenticated(app))) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  const { recordId, name } = await context.params
  const db = await app.store.read()
  const record = db.records.find((r) => r.id === recordId)
  if (!record?.research?.outDir) return NextResponse.json({ error: 'No deliverables' }, { status: 404 })

  const safeName = path.basename(name)
  const allowed = new Set(record.research.files.map((f) => f.name))
  if (!allowed.has(safeName)) return NextResponse.json({ error: 'File not found' }, { status: 404 })

  const roots = [path.resolve(app.dataDir), ...(app.cfg.engine1OutputDir ? [path.resolve(app.cfg.engine1OutputDir)] : [])]
  const resolved = path.resolve(record.research.outDir, safeName)
  if (!roots.some((root) => resolved === root || resolved.startsWith(root + path.sep))) {
    return NextResponse.json({ error: 'Forbidden path' }, { status: 403 })
  }
  try {
    const data = await fs.readFile(resolved)
    const ext = path.extname(safeName).toLowerCase()
    return new NextResponse(data, {
      headers: {
        'Content-Type': CONTENT_TYPES[ext] ?? 'application/octet-stream',
        'Content-Disposition': `attachment; filename="${safeName}"`,
        'Cache-Control': 'no-store',
      },
    })
  } catch {
    return NextResponse.json({ error: 'File missing on disk' }, { status: 404 })
  }
}
