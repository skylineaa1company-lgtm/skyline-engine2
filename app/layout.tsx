import type { Metadata, Viewport } from 'next'
import { Geist, Geist_Mono } from 'next/font/google'
import './globals.css'

const geistSans = Geist({ subsets: ['latin'], variable: '--font-geist-sans' })
const geistMono = Geist_Mono({ subsets: ['latin'], variable: '--font-geist-mono' })

export const metadata: Metadata = {
  title: 'Skyline Engine 2 — Control Center',
  description:
    'Human-controlled, AI-operated acquisition and managed research operations for Skyline HQ. Private internal console.',
  robots: { index: false, follow: false },
  applicationName: 'Skyline Engine 2',
}

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  colorScheme: 'light',
  themeColor: '#0d1822',
}

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" className={`${geistSans.variable} ${geistMono.variable} bg-background`}>
      <body className="min-h-svh bg-background font-sans text-foreground antialiased">{children}</body>
    </html>
  )
}
