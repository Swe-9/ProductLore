import type { Metadata, Viewport } from 'next'
import { Bricolage_Grotesque, Plus_Jakarta_Sans } from 'next/font/google'
import { cookies } from 'next/headers'
import { Providers } from '@/components/providers'
import { type ThemePref, ThemeProvider } from '@/components/theme'
import './globals.css'

// Self-hosted by next/font at build time, so the strict CSP (font-src 'self') still holds.
const body = Plus_Jakarta_Sans({ subsets: ['latin'], variable: '--font-body', display: 'swap' })
const heading = Bricolage_Grotesque({ subsets: ['latin'], variable: '--font-heading', display: 'swap' })

export const metadata: Metadata = {
  title: { default: 'Productlore', template: '%s · Productlore' },
  description: 'The why behind your product: decisions, assumptions and lessons, all in one place.',
  icons: { icon: '/icon.svg' },
}

export const viewport: Viewport = {
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#fdf8ef' },
    { media: '(prefers-color-scheme: dark)', color: '#1c1714' },
  ],
}

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const pref = ((await cookies()).get('productlore_theme')?.value ?? 'system') as ThemePref
  const theme: ThemePref = ['light', 'dark', 'system'].includes(pref) ? pref : 'system'
  const cls = [body.variable, heading.variable, theme === 'dark' ? 'dark' : ''].filter(Boolean).join(' ')
  return (
    <html lang="en" className={cls} suppressHydrationWarning>
      <body className="min-h-screen">
        <ThemeProvider initial={theme}>
          <Providers>{children}</Providers>
        </ThemeProvider>
      </body>
    </html>
  )
}
