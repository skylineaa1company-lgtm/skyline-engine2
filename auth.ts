import { createHash, createHmac, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import { cookies } from 'next/headers'
import type { AppMode } from './engine/config'
import type { AppContext } from './engine/context'

export const SESSION_COOKIE = 'skyline_session'
const SESSION_TTL_SECONDS = 12 * 60 * 60

export function hashPassword(password: string): string {
  const salt = randomBytes(16).toString('hex')
  const hash = scryptSync(password, salt, 64).toString('hex')
  return `scrypt$${salt}$${hash}`
}

export function verifyPassword(password: string, stored: string | undefined): boolean {
  if (!stored) return false
  const parts = stored.split('$')
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false
  const [, salt, expected] = parts
  const actual = scryptSync(password, salt, 64)
  const expectedBuf = Buffer.from(expected, 'hex')
  if (actual.length !== expectedBuf.length) return false
  return timingSafeEqual(actual, expectedBuf)
}

export function safeEqual(a: string, b: string): boolean {
  const ha = createHash('sha256').update(a).digest()
  const hb = createHash('sha256').update(b).digest()
  return timingSafeEqual(ha, hb)
}

async function getSessionSecret(app: AppContext): Promise<string> {
  const envSecret = process.env.AUTH_SECRET?.trim()
  if (envSecret && envSecret.length >= 24) return envSecret
  const file = path.join(app.dataDir, '.session-secret')
  try {
    const existing = (await fs.readFile(file, 'utf8')).trim()
    if (existing.length >= 32) return existing
  } catch {
    // generate below
  }
  const secret = randomBytes(48).toString('hex')
  await fs.mkdir(app.dataDir, { recursive: true })
  await fs.writeFile(file, secret, { mode: 0o600 })
  return secret
}

async function sign(app: AppContext, payload: string): Promise<string> {
  const secret = await getSessionSecret(app)
  return createHmac('sha256', secret).update(payload).digest('base64url')
}

export async function createSessionToken(app: AppContext): Promise<string> {
  const payload = Buffer.from(
    JSON.stringify({ sub: 'owner', iat: Math.floor(Date.now() / 1000), exp: Math.floor(Date.now() / 1000) + SESSION_TTL_SECONDS }),
  ).toString('base64url')
  const sig = await sign(app, payload)
  return `${payload}.${sig}`
}

export async function verifySessionToken(app: AppContext, token: string | undefined): Promise<boolean> {
  if (!token) return false
  const [payload, sig] = token.split('.')
  if (!payload || !sig) return false
  const expected = await sign(app, payload)
  if (!safeEqual(sig, expected)) return false
  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as { sub?: string; exp?: number }
    return data.sub === 'owner' && typeof data.exp === 'number' && data.exp > Math.floor(Date.now() / 1000)
  } catch {
    return false
  }
}

export interface AuthStatus {
  authenticated: boolean
  envPasswordPresent: boolean
  localPasswordSet: boolean
  passwordConfigured: boolean
  needsSetup: boolean
  loginBlocked: boolean
  mode: AppMode
}

export async function getAuthStatus(app: AppContext): Promise<AuthStatus> {
  const db = await app.store.read()
  const envPasswordPresent = app.cfg.dashboardPasswordPresent
  const localPasswordSet = Boolean(db.auth.passwordHash)
  const passwordConfigured = envPasswordPresent || localPasswordSet
  const jar = await cookies()
  const authenticated = await verifySessionToken(app, jar.get(SESSION_COOKIE)?.value)
  return {
    authenticated,
    envPasswordPresent,
    localPasswordSet,
    passwordConfigured,
    needsSetup: !passwordConfigured && app.cfg.mode !== 'live',
    loginBlocked: !passwordConfigured && app.cfg.mode === 'live',
    mode: app.cfg.mode,
  }
}

export async function isAuthenticated(app: AppContext): Promise<boolean> {
  const jar = await cookies()
  return verifySessionToken(app, jar.get(SESSION_COOKIE)?.value)
}

export async function setSessionCookie(app: AppContext): Promise<void> {
  const token = await createSessionToken(app)
  const jar = await cookies()
  jar.set(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: SESSION_TTL_SECONDS,
  })
}

export async function clearSessionCookie(): Promise<void> {
  const jar = await cookies()
  jar.set(SESSION_COOKIE, '', { httpOnly: true, sameSite: 'lax', path: '/', maxAge: 0 })
}
