import { beforeEach, expect, it, vi } from "vitest"
import { searchStations } from "./stations"
import { jsonResponse } from "@/test/stationFixture"

const fetchMock = vi.fn<typeof fetch>()
const query = { latitude: 0, longitude: 0, radius_km: 10, limit: 20 }

beforeEach(() => {
  fetchMock.mockReset()
  vi.stubGlobal("fetch", fetchMock)
})

it.each([422, 429, 502, 503, 504, 500])("handles HTTP %s without exposing response text", async (status) => {
  fetchMock.mockResolvedValue(jsonResponse({ detail: "private response" }, status))
  await expect(searchStations(query, new AbortController().signal)).rejects.toThrow()
  await expect(searchStations(query, new AbortController().signal)).rejects.not.toThrow("private response")
})

it("provides a useful network failure message", async () => {
  fetchMock.mockRejectedValue(new TypeError("Failed to fetch"))
  await expect(searchStations(query, new AbortController().signal)).rejects.toThrow("Check your connection")
})

it.each([
  null, {}, { count: 1, stations: [] }, { count: 0, stations: {} },
  { count: 1, stations: [null] },
  { count: 1, stations: [{ id: 1, data_source: "Open Charge Map", connectors: {} }] },
  { count: 1, stations: [{ id: 1, data_source: "Open Charge Map", name: {} }] },
  { count: 1, stations: [{ id: 1, data_source: "Open Charge Map", latitude: 91 }] },
])("rejects malformed API data %#", async (body) => {
  fetchMock.mockResolvedValue(jsonResponse(body))
  await expect(searchStations(query, new AbortController().signal)).rejects.toThrow("unexpected response")
})

it("handles a production server mistakenly returning HTML", async () => {
  fetchMock.mockResolvedValue(new Response("<!doctype html>"))
  await expect(searchStations(query, new AbortController().signal)).rejects.toThrow("unexpected response")
})
