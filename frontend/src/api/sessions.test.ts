import { afterEach, expect, it, vi } from "vitest"
import { createSession, deleteSession, disabledMessage, listSessions } from "./sessions"
import { sessionFixture, sessionPage } from "@/test/sessionFixture"

afterEach(() => vi.unstubAllGlobals())
const signal = new AbortController().signal
it("lists via the relative API with pagination and cancellation", async () => {
  const fetcher = vi.fn().mockResolvedValue(Response.json(sessionPage([], 10)))
  vi.stubGlobal("fetch", fetcher)
  expect(await listSessions(10, signal)).toEqual(sessionPage([], 10))
  expect(fetcher).toHaveBeenCalledWith("/api/sessions?limit=10&offset=10", expect.objectContaining({ signal, cache: "no-store" }))
})
it("posts exact decimal strings and deletes without parsing a 204 body", async () => {
  const fetcher = vi.fn().mockResolvedValueOnce(Response.json(sessionFixture)).mockResolvedValueOnce(new Response(null, { status: 204 }))
  vi.stubGlobal("fetch", fetcher)
  const { station_name, charged_at, energy_kwh, duration_minutes, total_cost_inr, notes, external_station_id } = sessionFixture
  const input = { station_name, charged_at, energy_kwh, duration_minutes, total_cost_inr, notes, external_station_id }
  expect(await createSession(input, signal)).toEqual(sessionFixture)
  expect(JSON.parse(fetcher.mock.calls[0][1].body)).toEqual(input)
  await deleteSession(sessionFixture.id, signal)
  expect(fetcher.mock.calls[1][1].method).toBe("DELETE")
})
it.each([403, 422, 404, 500, 503])("sanitizes HTTP %s errors", async status => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ detail: { code: "session_api_disabled", message: "SECRET SQL" } }, { status })))
  await expect(listSessions(0, signal)).rejects.toMatchObject({ status })
  await expect(listSessions(0, signal)).rejects.not.toThrow("SECRET")
  if (status === 403) await expect(listSessions(0, signal)).rejects.toThrow(disabledMessage)
})
it("sanitizes network errors", async () => {
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("SECRET")))
  await expect(listSessions(0, signal)).rejects.toThrow("Could not reach")
})
it.each([{}, sessionPage([{ ...sessionFixture, charged_at: "invalid" }]), { ...sessionPage(), count: 2 }])("rejects malformed responses", async payload => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json(payload)))
  await expect(listSessions(0, signal)).rejects.toThrow("unexpected response")
})
