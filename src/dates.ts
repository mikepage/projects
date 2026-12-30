// Calendar days as YYYY-MM-DD strings, counted in UTC so no time zone or
// summer time shifts them.
import type { Repeat } from "../lib/values.ts"

const DAY = 86_400_000
const at = (day: string) => Date.parse(`${day}T00:00:00Z`)
const show = (ms: number) => new Date(ms).toISOString().slice(0, 10)

export const addDays = (day: string, n: number) => show(at(day) + n * DAY)

/** "2026-12" and -1 is "2026-11". */
export const addMonths = (month: string, n: number) => {
  const d = new Date(at(`${month}-01`))
  d.setUTCMonth(d.getUTCMonth() + n)
  return d.toISOString().slice(0, 7)
}

/** The weeks a month touches, Monday first. */
export const monthWeeks = (month: string) => {
  const first = at(`${month}-01`)
  let day = first - ((new Date(first).getUTCDay() + 6) % 7) * DAY
  const weeks: string[][] = []
  while (weeks.length === 0 || show(day).slice(0, 7) === month) {
    weeks.push(Array.from({ length: 7 }, (_, i) => show(day + i * DAY)))
    day += 7 * DAY
  }
  return weeks
}

/** `n` months on, on the same day or the month's last. */
const sameDay = (day: string, n: number) => {
  const month = addMonths(day.slice(0, 7), n)
  const last = addDays(`${addMonths(month, 1)}-01`, -1)
  return `${month}-${day.slice(8)}` < last ? `${month}-${day.slice(8)}` : last
}

/** The first day after `day` in its rhythm that isn't before `today`; null when it doesn't repeat. */
export const nextRepeat = (day: string, repeat: Repeat, today: string): string | null => {
  if (repeat === "none") return null
  const step = (n: number) =>
    repeat === "monthly" ? sameDay(day, n) : repeat === "yearly" ? sameDay(day, 12 * n) : addDays(day, n * { daily: 1, weekdays: 1, weekly: 7, biweekly: 14 }[repeat])
  const weekend = (d: string) => repeat === "weekdays" && [0, 6].includes(new Date(at(d)).getUTCDay())
  let n = 1
  while (step(n) < today || weekend(step(n))) n++
  return step(n)
}

/** The tz cookie when it names a zone Intl knows, else UTC. */
export const timeZoneOf = (cookie: string | undefined) => {
  const zone = decodeURIComponent(/(?:^|;\s*)tz=([^;]+)/.exec(cookie ?? "")?.[1] ?? "")
  try {
    return zone ? new Intl.DateTimeFormat("en", { timeZone: zone }).resolvedOptions().timeZone : "UTC"
  } catch {
    return "UTC"
  }
}

/** The day it is there now. */
export const todayIn = (timeZone: string) => new Intl.DateTimeFormat("en-CA", { timeZone }).format(new Date())
