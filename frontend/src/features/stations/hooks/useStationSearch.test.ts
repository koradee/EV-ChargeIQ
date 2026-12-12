import { act, renderHook } from "@testing-library/react"
import { expect, it, vi } from "vitest"
import { useStationSearch } from "./useStationSearch"
import { jsonResponse, stationResponse } from "@/test/stationFixture"

it("aborts superseded searches and ignores late responses", async () => {
  let first!: (value: Response) => void
  let second!: (value: Response) => void
  const fetchMock = vi.fn<typeof fetch>()
    .mockImplementationOnce(() => new Promise((resolve) => { first = resolve }))
    .mockImplementationOnce(() => new Promise((resolve) => { second = resolve }))
  vi.stubGlobal("fetch", fetchMock)
  const { result } = renderHook(useStationSearch)
  const query = { latitude: 18, longitude: 73, radius_km: 10, limit: 20 }
  act(() => { void result.current.search(query) })
  act(() => { void result.current.search(query) })
  expect(fetchMock).toHaveBeenCalledTimes(1)
  act(() => { void result.current.search({ ...query, latitude: 19 }) })
  expect(fetchMock.mock.calls[0][1]?.signal?.aborted).toBe(true)
  await act(async () => { second(jsonResponse({ count: 0, stations: [] })) })
  await act(async () => { first(jsonResponse(stationResponse)) })
  expect(result.current.state).toMatchObject({ status: "success", query: { latitude: 19 } })
  expect(result.current.data).toMatchObject({ query: { latitude: 19 }, result: { count: 0 } })
})
