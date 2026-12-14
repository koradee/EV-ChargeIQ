import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { canRecordSessions, clearPendingStation, PENDING_STATION_KEY, PENDING_STATION_MAX_AGE_MS, readPendingStation, readSessionStation, savePendingStation } from "./sessionStation"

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

describe("pending station handoff storage", () => {
  const now = Date.parse("2026-12-14T10:00:00Z")
  beforeEach(() => localStorage.clear())

  it("stores only the public station name, ID and a timestamp, and reads it back", () => {
    savePendingStation({ station_name: "Pune Fast Hub", external_station_id: 123 }, now)
    expect(JSON.parse(localStorage.getItem(PENDING_STATION_KEY)!)).toEqual({ station_name: "Pune Fast Hub", external_station_id: 123, saved_at: now })
    expect(readPendingStation(now + 60_000)).toEqual({ station_name: "Pune Fast Hub", external_station_id: 123 })
    expect(Object.keys(localStorage)).toEqual([PENDING_STATION_KEY])
    expect(sessionStorage.length).toBe(0)
  })

  it("expires after 30 minutes and removes the stale value", () => {
    savePendingStation({ station_name: "Old station", external_station_id: null }, now)
    expect(readPendingStation(now + PENDING_STATION_MAX_AGE_MS)).not.toBeNull()
    expect(readPendingStation(now + PENDING_STATION_MAX_AGE_MS + 1)).toBeNull()
    expect(localStorage.getItem(PENDING_STATION_KEY)).toBeNull()
  })

  it.each([
    "not json", "null", "[]", JSON.stringify({ station_name: "x" }),
    JSON.stringify({ station_name: "x", external_station_id: 1, saved_at: now, password: "secret" }),
    JSON.stringify({ station_name: "", external_station_id: 1, saved_at: now }),
    JSON.stringify({ station_name: "x".repeat(201), external_station_id: 1, saved_at: now }),
    JSON.stringify({ station_name: "bad\u0000name", external_station_id: 1, saved_at: now }),
    JSON.stringify({ station_name: "x", external_station_id: -5, saved_at: now }),
    JSON.stringify({ station_name: "x", external_station_id: "12", saved_at: now }),
    JSON.stringify({ station_name: "x", external_station_id: 1, saved_at: now + 10 * 60_000 }),
    JSON.stringify({ station_name: "x", external_station_id: 1, saved_at: "now" }),
  ])("discards tampered or malformed data %#", raw => {
    localStorage.setItem(PENDING_STATION_KEY, raw)
    expect(readPendingStation(now)).toBeNull()
    expect(localStorage.getItem(PENDING_STATION_KEY)).toBeNull()
  })

  it("does not save unusable names, normalizes bad IDs to null, and clears on request", () => {
    savePendingStation({ station_name: "   ", external_station_id: 1 }, now)
    expect(localStorage.getItem(PENDING_STATION_KEY)).toBeNull()
    savePendingStation({ station_name: "Station", external_station_id: 2147483648 }, now)
    expect(readPendingStation(now)).toEqual({ station_name: "Station", external_station_id: null })
    clearPendingStation()
    expect(localStorage.getItem(PENDING_STATION_KEY)).toBeNull()
  })
})
