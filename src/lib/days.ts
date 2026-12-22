export type Day = { date: string; count: number; level: number }

export const parseDay = (date: string) => new Date(date + 'T00:00')

export const dayFmt = new Intl.DateTimeFormat('en', { month: 'short', day: 'numeric', year: 'numeric' })

export const describeDay = (day: Day) =>
  `${day.count || 'No'} contribution${day.count === 1 ? '' : 's'} · ${dayFmt.format(parseDay(day.date))}`

const monthFmt = new Intl.DateTimeFormat('en', { month: 'short' })

/** The months, each with the week its first day falls in. */
export const findMonths = (days: (Day | null)[]) =>
  days.flatMap((day, i) => (day?.date.endsWith('-01') ? [{ label: monthFmt.format(parseDay(day.date)), week: Math.floor(i / 7) }] : []))

export function summarize(days: (Day | null)[]) {
  let active = 0
  let streak = 0
  let longest = 0
  let best: Day | null = null
  for (const d of days) {
    if (!d) continue
    if (d.count) {
      active++
      streak++
      longest = Math.max(longest, streak)
      if (!best || d.count > best.count) best = d
    } else {
      streak = 0
    }
  }
  return { active, longest, best }
}
