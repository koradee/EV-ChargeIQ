import { afterEach, expect, it, vi } from "vitest"
import { canRecordSessions, readSessionStation } from "./sessionStation"

afterEach(() => vi.unstubAllEnvs())
it.each([null, undefined, {}, { sessionStation: null }, { sessionStation: "bad" }])("ignores absent or malformed station state %#", state => {
  expect(readSessionStation(state)).toBeNull()
})
it.each([null, undefined, "123", 0, -1, 1.5, 2147483648, NaN])("does not prefill an invalid or missing station ID (%s)", id => {
  expect(readSessionStation({ sessionStation: { station_name: "Chosen station", external_station_id: id } })).toEqual({ station_name: "Chosen station", external_station_id: null })
})
it("copies only valid station fields, ignoring estimates and other data", () => {
  expect(readSessionStation({ sessionStation: { station_name: "Chosen station", external_station_id: 123, energy_kwh: "36", total_cost_inr: "480" } })).toEqual({ station_name: "Chosen station", external_station_id: 123 })
})
it.each([null, 123, "x".repeat(201)])("leaves an unusable station name blank %#", name => {
  expect(readSessionStation({ sessionStation: { station_name: name, external_station_id: 123 } })?.station_name).toBe("")
})
it("keeps recording disabled in production", () => {
  vi.stubEnv("DEV", false)
  expect(canRecordSessions()).toBe(false)
})
