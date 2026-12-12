import { expect, it } from "vitest"
import { emptySession, formatSessionTime, parseSession } from "./sessionForm"
const valid = { ...emptySession, station_name: "Recorded station", charged_at: "2026-11-01T10:30", energy_kwh: "36.125", duration_minutes: "80", total_cost_inr: "0" }
it("preserves decimals and converts local time to an ISO instant", () => {
  const { input, errors } = parseSession(valid)
  expect(errors).toEqual({})
  expect(input).toMatchObject({ energy_kwh: "36.125", total_cost_inr: "0", external_station_id: null, notes: null, duration_minutes: 80, charged_at: new Date(valid.charged_at).toISOString() })
})
it.each([
  ["station_name", " "], ["station_name", "x".repeat(201)], ["charged_at", "2026-02-30T10:30"], ["charged_at", "bad"],
  ["energy_kwh", "0"], ["energy_kwh", "-1"], ["energy_kwh", "1.1234"], ["energy_kwh", "Infinity"], ["energy_kwh", "1000000000"],
  ["total_cost_inr", "-1"], ["total_cost_inr", "1.001"], ["total_cost_inr", "10000000000"],
  ["duration_minutes", "0"], ["duration_minutes", "1.5"], ["duration_minutes", "2147483648"],
  ["external_station_id", "0"], ["external_station_id", "abc"], ["notes", "x".repeat(2001)],
])("rejects invalid %s", (key, value) => { expect(parseSession({ ...valid, [key]: value }).errors).toHaveProperty(key) })
it("formats instants in the browser local timezone", () => {
  const instant = "2026-11-01T05:00:00Z"
  expect(formatSessionTime(instant)).toBe(new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(new Date(instant)))
  expect(formatSessionTime("2026-11-01T10:30:00+05:30")).toBe(formatSessionTime(instant))
})
