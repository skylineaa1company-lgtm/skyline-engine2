import { redirect } from 'next/navigation'
import { LoginForm } from '@/components/console/login-form'
import { getAuthStatus } from '@/lib/auth'
import { getApp } from '@/lib/engine/instance'

export const dynamic = 'force-dynamic'

export default async function LoginPage() {
  const app = await getApp()
  const status = await getAuthStatus(app)
  if (status.authenticated) redirect('/overview')
  return (
    <LoginForm
      initial={{ needsSetup: status.needsSetup, loginBlocked: status.loginBlocked, mode: status.mode }}
    />
  )
}
