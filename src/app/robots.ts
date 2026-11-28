import type { MetadataRoute } from 'next'

/** The app is private: only the sign-in and sign-up pages may be indexed. */
export default function robots(): MetadataRoute.Robots {
  return { rules: [{ userAgent: '*', allow: ['/login', '/signup'], disallow: '/' }] }
}
