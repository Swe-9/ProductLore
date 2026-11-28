import { env } from '@/lib/env'

/** Today's calendar date (YYYY-MM-DD) in the app time zone (APP_TIMEZONE). Server only. */
export function today(tz: string = env().APP_TIMEZONE): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())
}

/** YYYY-MM-DD shifted by whole days. */
export function addDays(d: string, n: number): string {
  const t = new Date(`${d}T00:00:00Z`)
  t.setUTCDate(t.getUTCDate() + n)
  return t.toISOString().slice(0, 10)
}
