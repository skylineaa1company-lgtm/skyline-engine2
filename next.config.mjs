/** @type {import('next').NextConfig} */

// Baseline response headers for the deployed Control Center.
// (The v0 chat preview strips framing/CSP headers so the app can render in its iframe;
// on a real deployment these apply, including to anything that embeds the console.)
const baseHeaders = [
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'X-Frame-Options', value: 'SAMEORIGIN' },
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
  {
    // Report-only starter policy: tighten and switch to enforcing once verified in production.
    key: 'Content-Security-Policy-Report-Only',
    value:
      "default-src 'self'; img-src 'self' data: https:; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'; connect-src 'self'; frame-ancestors 'self'; base-uri 'self'; form-action 'self'",
  },
]

const nextConfig = {
  serverExternalPackages: [
    '@openai/agents',
    'openai',
    'nodemailer',
    'imapflow',
    'mailparser',
    'mongodb',
    'pdf-lib',
  ],
  async headers() {
    const headers = [...baseHeaders]
    if (process.env.NODE_ENV === 'production') {
      headers.push({ key: 'Strict-Transport-Security', value: 'max-age=63072000' })
    }
    return [{ source: '/(.*)', headers }]
  },
}

export default nextConfig
