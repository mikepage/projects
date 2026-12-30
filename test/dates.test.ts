import { expect, it } from "vitest"
import { addDays, addMonths, monthWeeks, nextRepeat } from "../src/dates.ts"

it("counts days and months over summer time and new year", () => {
  expect(addDays("2026-03-28", 2)).toBe("2026-03-30")
  expect(addMonths("2026-01", -1)).toBe("2025-12")
  expect(addMonths("2026-12", 1)).toBe("2027-01")
})

it("lays a month out in whole weeks from Monday", () => {
  const weeks = monthWeeks("2026-11") // starts on a Sunday
  expect(weeks).toHaveLength(6)
  expect(weeks[0]![0]).toBe("2026-10-26")
  expect(weeks.at(-1)!.at(-1)).toBe("2026-12-06")
  expect(monthWeeks("2027-02")).toHaveLength(4) // exactly four weeks
})

it("finds the next day of a rhythm, never in the past", () => {
  expect(nextRepeat("2026-12-25", "none", "2026-12-25")).toBeNull()
  // A Friday.
  expect(nextRepeat("2026-12-25", "weekdays", "2026-12-25")).toBe("2026-12-28")
  expect(nextRepeat("2026-12-25", "weekly", "2026-12-25")).toBe("2027-01-01")
  expect(nextRepeat("2026-11-02", "biweekly", "2026-12-25")).toBe("2026-12-28")
  expect(nextRepeat("2026-01-31", "monthly", "2026-01-31")).toBe("2026-02-28")
  // Late by two months, it keeps its day.
  expect(nextRepeat("2026-01-31", "monthly", "2026-03-05")).toBe("2026-03-31")
  expect(nextRepeat("2024-02-29", "yearly", "2024-03-01")).toBe("2025-02-28")
})
