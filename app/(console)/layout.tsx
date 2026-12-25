import { redirect } from 'next/navigation'
import type { ReactNode } from 'react'
import { ConsoleProvider } from '@/components/console/provider'
import { ConsoleShell } from '@/components/console/shell'
import { isAuthenticated } from '@/lib/auth'
import { getApp } from '@/lib/engine/instance'

export const dynamic = 'force-dynamic'

export default async function ConsoleLayout({ children }: { children: ReactNode }) {
  const app = await getApp()
  if (!(await isAuthenticated(app))) {
    redirect('/login')
  }
  return (
    <ConsoleProvider>
      <ConsoleShell>{children}</ConsoleShell>
    </ConsoleProvider>
  )
}
