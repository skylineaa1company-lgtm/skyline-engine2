import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import { approve } from '../lib/engine/approvals'
import { handleInbound } from '../lib/engine/agents/conversation'
import { actors } from '../lib/engine/permissions'
import { buildSnapshot } from '../lib/engine/snapshot'
import { db, makeApp, seedProspects } from './helpers'

const ROOT = process.cwd()

const SECRET_VALUES = {
  LLM_API_KEY: 'sk-live-secret-abc123456789',
  OPENAI_API_KEY: 'sk-openai-secret-987654321000',
  SMTP_PASS: 'sup3rs3cr3t-smtp-pass-value',
  IMAP_PASS: 'im4p-secret-pass-value',
  DASHBOARD_PASSWORD: 'owner-dashboard-password-777',
}

test('.env.example names every plug slot with blank keys, and .env is git-ignored', async () => {
  const example = await fs.readFile(path.join(ROOT, '.env.example'), 'utf8')
  const lines = example.split('\n')
  const values: Record<string, string> = {}
  for (const line of lines) {
    const m = line.match(/^([A-Z0-9_]+)=(.*)$/)
    if (m) values[m[1]] = m[2].trim()
  }
  const required = [
    'LLM_PROVIDER', 'LLM_BASE_URL', 'LLM_API_KEY', 'LLM_MODEL_FAST', 'LLM_MODEL_SALES', 'OPENAI_API_KEY',
    'SMTP_HOST', 'SMTP_PORT', 'SMTP_USER', 'SMTP_PASS', 'SMTP_FROM_NAME', 'SMTP_FROM_ADDRESS',
    'IMAP_HOST', 'IMAP_PORT', 'IMAP_USER', 'IMAP_PASS',
    'DB_ADAPTER', 'MONGODB_URI', 'ENGINE1_OUTPUT_DIR', 'DASHBOARD_PASSWORD', 'DASHBOARD_PORT',
    'SMARTLEAD_API_KEY', 'PAYSTACK_SECRET_KEY', 'PAYSTACK_WEBHOOK_ENABLED', 'EMAIL_VERIFIER_KEY', 'PRODUCTION_HOST',
  ]
  for (const key of required) {
    assert.ok(key in values, `.env.example must define ${key}`)
  }
  const blankKeys = [
    'LLM_PROVIDER', 'LLM_BASE_URL', 'LLM_API_KEY', 'LLM_MODEL_FAST', 'LLM_MODEL_SALES', 'OPENAI_API_KEY',
    'SMTP_HOST', 'SMTP_PORT', 'SMTP_USER', 'SMTP_PASS', 'SMTP_FROM_ADDRESS',
    'IMAP_HOST', 'IMAP_PORT', 'IMAP_USER', 'IMAP_PASS',
    'MONGODB_URI', 'ENGINE1_OUTPUT_DIR', 'DASHBOARD_PASSWORD',
    'SMARTLEAD_API_KEY', 'PAYSTACK_SECRET_KEY', 'EMAIL_VERIFIER_KEY', 'PRODUCTION_HOST',
  ]
  for (const key of blankKeys) {
    assert.equal(values[key], '', `${key} must ship blank in .env.example`)
  }
  assert.equal(values.PAYSTACK_WEBHOOK_ENABLED, 'false')
  assert.equal(values.SMARTLEAD_WEBHOOK_ENABLED, 'false')

  const gitignore = await fs.readFile(path.join(ROOT, '.gitignore'), 'utf8')
  assert.match(gitignore, /^\.env\*$/m, '.env files must be git-ignored')
  assert.match(gitignore, /^\/data\/?$/m, 'runtime data directory must be git-ignored')
  assert.equal(values.APP_MODE, 'mock', 'default mode must be mock')
})

test('no hardcoded provider keys in source code', async () => {
  const files: string[] = []
  async function walk(dir: string) {
    for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
      if (entry.name === 'node_modules' || entry.name === '.next' || entry.name === '.git' || entry.name === 'data') continue
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) await walk(full)
      else if (/\.(ts|tsx|mjs|js|json)$/.test(entry.name) && !full.includes(`${path.sep}tests${path.sep}`)) files.push(full)
    }
  }
  await walk(ROOT)
  for (const file of files) {
    const text = await fs.readFile(file, 'utf8')
    assert.doesNotMatch(text, /\b(sk-[A-Za-z0-9]{20,}|gsk_[A-Za-z0-9]{20,}|sk-proj-[A-Za-z0-9]{10,})/, `possible hardcoded API key in ${file}`)
  }
})

test('secrets never appear in the database, audit log, alerts or the frontend snapshot', async () => {
  const app = await makeApp({
    LLM_API_KEY: SECRET_VALUES.LLM_API_KEY,
    OPENAI_API_KEY: SECRET_VALUES.OPENAI_API_KEY,
    SMTP_HOST: 'smtp.zoho.example',
    SMTP_PORT: '587',
    SMTP_USER: 'outreach@secondary.example',
    SMTP_PASS: SECRET_VALUES.SMTP_PASS,
    SMTP_FROM_ADDRESS: 'outreach@secondary.example',
    IMAP_HOST: 'imap.zoho.example',
    IMAP_PORT: '993',
    IMAP_USER: 'outreach@secondary.example',
    IMAP_PASS: SECRET_VALUES.IMAP_PASS,
    DASHBOARD_PASSWORD: SECRET_VALUES.DASHBOARD_PASSWORD,
    SECONDARY_DOMAIN: 'secondary.example',
  })
  const seeded = await seedProspects(app)
  await approve(app, actors.owner, seeded.drafts[0].approvalId)
  await handleInbound(app, { recordId: seeded.drafts[0].recordId, body: 'How long does delivery take?' })
  const d = await db(app)
  const snap = await buildSnapshot(app, d)

  const haystacks: [string, string][] = [
    ['db', JSON.stringify(d)],
    ['snapshot', JSON.stringify(snap)],
    ['audit', JSON.stringify(d.audit)],
    ['alerts', JSON.stringify(d.alerts)],
    ['messages', JSON.stringify(d.messages)],
    ['approval bodies', JSON.stringify(d.approvals.map((a) => a.body))],
  ]
  for (const [label, text] of haystacks) {
    for (const [name, secret] of Object.entries(SECRET_VALUES)) {
      assert.equal(text.includes(secret), false, `${label} leaked ${name}`)
    }
  }

  // Key status is PRESENT/MISSING only in the snapshot.
  const keyPlugs = snap.plugs.filter((p) => /key|password|pass|smtp|imap/i.test(p.key))
  assert.ok(keyPlugs.length > 0)
  for (const plug of keyPlugs) {
    assert.ok(['PRESENT', 'MISSING'].includes(plug.status))
  }
  assert.equal(snap.plugs.find((p) => p.key === 'dashboard_password')?.status, 'PRESENT')
  assert.equal(snap.plugs.find((p) => p.key === 'llm_api_key')?.status, 'MISSING', 'provider provider blank → key not active')
  assert.equal(snap.plugs.find((p) => p.key === 'openai_api_key')?.status, 'PRESENT')

  // Snapshot contains no secret-bearing fields.
  const forbiddenKeys = ['passwordHash', 'apiKey', 'smtpPass', 'imapPass', 'llmApiKey', 'pass', 'secret']
  const scan = (obj: unknown, pathStr = 'snapshot'): void => {
    if (!obj || typeof obj !== 'object') return
    for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
      assert.equal(forbiddenKeys.includes(k), false, `snapshot exposes field ${pathStr}.${k}`)
      scan(v, `${pathStr}.${k}`)
    }
  }
  scan(snap)

  // Mock and dry-run still work with every plug blank.
  const blankApp = await makeApp()
  const res = await seedProspects(blankApp)
  assert.equal(res.created, 8)
  assert.equal(blankApp.cfg.emailTransport, 'dryrun')
})
