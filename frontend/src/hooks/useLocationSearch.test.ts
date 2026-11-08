import { act, renderHook } from "@testing-library/react"
import { afterEach, expect, it, vi } from "vitest"
import { useLocationSearch } from "./useLocationSearch"

afterEach(() => vi.unstubAllEnvs())
it("deduplicates, aborts superseded searches, ignores late responses, and aborts on unmount", async () => {
  vi.stubEnv("VITE_MAPTILER_API_KEY", "fixture-key")
  let first!: (value: Response) => void
  let second!: (value: Response) => void
  const fetcher = vi.fn<typeof fetch>()
    .mockImplementationOnce(() => new Promise(resolve => { first = resolve }))
    .mockImplementationOnce(() => new Promise(resolve => { second = resolve }))
    .mockImplementation(() => new Promise(() => {}))
  vi.stubGlobal("fetch", fetcher)
  const { result, unmount } = renderHook(useLocationSearch)
  expect(fetcher).not.toHaveBeenCalled()
  act(() => { void result.current.search("Pune") })
  act(() => { void result.current.search("Pune") })
  expect(fetcher).toHaveBeenCalledTimes(1)
  act(() => { void result.current.search("Mumbai") })
  expect(fetcher.mock.calls[0][1]?.signal?.aborted).toBe(true)
  await act(async () => { second(Response.json({ features: [] })) })
  await act(async () => { first(Response.json({ features: [{ id: "p", place_name: "Pune", center: [73, 18] }] })) })
  expect(result.current.state).toEqual({ status: "success", query: "Mumbai", locations: [] })
  act(() => { void result.current.search("Delhi") })
  act(() => result.current.cancel())
  expect(result.current.state.status).toBe("idle")
  expect(fetcher.mock.calls[2][1]?.signal?.aborted).toBe(true)
  act(() => { void result.current.search("Delhi") })
  unmount()
  expect(fetcher.mock.calls[3][1]?.signal?.aborted).toBe(true)
})
