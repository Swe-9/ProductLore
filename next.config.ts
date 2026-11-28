import type { NextConfig } from 'next'
import { networkInterfaces } from 'node:os'

const isDev = process.env.NODE_ENV !== 'production'

/**
 * Dev only: let the app be opened from this machine's LAN address
 * (http://192.168.x.x:3000, printed by `next dev` as "Network") as well as
 * localhost. Without this, Next blocks the dev live-reload connection for that
 * origin and the browser falls into a reload loop.
 */
const devOrigins = isDev
  ? [
      'localhost',
      '127.0.0.1',
      ...Object.values(networkInterfaces())
        .flat()
        .filter((i): i is NonNullable<typeof i> => Boolean(i && i.family === 'IPv4' && !i.internal))
        .map((i) => i.address),
    ]
  : []

// Model output and ingested text are rendered as plain React text (never HTML),
// and the CSP blocks third-party script/image hosts so a poisoned source cannot
// exfiltrate data via injected markup.
const csp = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ''}`,
  "style-src 'self' 'unsafe-inline'",
  // blob: lets the avatar uploader read a picked photo locally before resizing it.
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  "connect-src 'self'",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "object-src 'none'",
].join('; ')

const nextConfig: NextConfig = {
  // Docker uses the standalone server; Vercel builds its own output.
  output: process.env.VERCEL ? undefined : 'standalone',
  poweredByHeader: false,
  allowedDevOrigins: devOrigins,
  devIndicators: { position: 'bottom-right' },
  // Uploads (PDF / Word / Excel / images) go through Server Actions: allow up to the 10 MB file cap.
  experimental: { authInterrupts: true, serverActions: { bodySizeLimit: '11mb' } },
  // File parsers load optional cloud SDKs dynamically; run them as plain Node modules instead of bundling.
  serverExternalPackages: ['pg', '@electric-sql/pglite', '@electric-sql/pglite-socket', '@electric-sql/pglite-pgvector', 'read-excel-file', 'unzipper', 'mammoth', 'unpdf'],
  // Browsers request /favicon.ico by default; serve the SVG logo.
  async rewrites() {
    return [{ source: '/favicon.ico', destination: '/icon.svg' }]
  },
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'Content-Security-Policy', value: csp },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          // Microphone is allowed for this site only (live meeting capture).
          { key: 'Permissions-Policy', value: 'camera=(), microphone=(self), geolocation=()' },
          // Production sites are HTTPS-only: browsers remember to never use plain HTTP.
          ...(isDev || !(process.env.APP_URL ?? '').startsWith('https://') ? [] : [{ key: 'Strict-Transport-Security', value: 'max-age=31536000; includeSubDomains' }]),
        ],
      },
    ]
  },
}

export default nextConfig
