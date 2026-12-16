import { act, fireEvent, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { beforeEach, afterEach, expect, it, vi } from "vitest"
import { renderWithRouter as render } from "@/test/renderWithRouter"
import StationsPage from "./StationsPage"
import { stationResponse } from "@/test/stationFixture"

const places = { features: [
  { id: "pune", place_name: "Pune, Maharashtra, India", center: [73.8567, 18.5204] },
  { id: "pune-other", place_name: "Pune, Other region", center: [74, 19] },
] }
const fetcher = vi.fn<typeof fetch>()
beforeEach(() => {
  vi.stubEnv("VITE_MAPTILER_API_KEY", "fixture-key")
  vi.stubEnv("VITE_MAP_STYLE_URL", "")
  fetcher.mockReset().mockImplementation(async url => Response.json(String(url).startsWith("/api/stations") ? stationResponse : places))
  vi.stubGlobal("fetch", fetcher)
})
afterEach(() => vi.unstubAllEnvs())
function find(query = "Pune") {
  fireEvent.change(screen.getByLabelText("City or place name"), { target: { value: query } })
  fireEvent.click(screen.getByRole("button", { name: "Find location" }))
}
function stations() { fireEvent.submit(screen.getByRole("form", { name: "Station search" })) }

it("requires explicit keyboard search and selection, sends correct coordinates, and retains the completed result label", async () => {
  const user = userEvent.setup()
  render(<StationsPage />)
  const input = screen.getByLabelText("City or place name")
  expect(input).toHaveValue("")
  expect(fetcher).not.toHaveBeenCalled()
  await user.type(input, "पुणे")
  expect(fetcher).not.toHaveBeenCalled()
  await user.keyboard("{Enter}")
  const result = await screen.findByRole("radio", { name: "Pune, Maharashtra, India" })
  expect(result).not.toBeChecked()
  stations()
  expect(screen.getByRole("alert")).toHaveTextContent("select a matching place")
  expect(fetcher).toHaveBeenCalledTimes(1)
  result.focus()
  await user.keyboard(" ")
  expect(result).toBeChecked()
  stations()
  await screen.findByRole("article", { name: "Fixture charging station" })
  expect(fetcher.mock.calls[1][0]).toBe("/api/stations?latitude=18.5204&longitude=73.8567&radius_km=10&limit=20")
  expect(screen.getByRole("status")).toHaveTextContent("Pune, Maharashtra, India")
  fireEvent.change(input, { target: { value: "Mumbai" } })
  // Place results are cleared (the station filters below also use radio buttons).
  expect(screen.queryByRole("radio", { name: /Maharashtra/ })).not.toBeInTheDocument()
  expect(screen.getByRole("status")).toHaveTextContent("Pune, Maharashtra, India")
  stations()
  expect(fetcher).toHaveBeenCalledTimes(2)
})
it("validates input before geocoding", () => {
  render(<StationsPage />)
  fireEvent.click(screen.getByRole("button", { name: "Find location" }))
  expect(screen.getByRole("alert")).toHaveTextContent("between 2 and 120")
  expect(screen.getByLabelText("City or place name")).toHaveFocus()
  expect(fetcher).not.toHaveBeenCalled()
})
it("handles empty results", async () => {
  fetcher.mockResolvedValue(Response.json({ features: [] }))
  render(<StationsPage />)
  find()
  expect(await screen.findByText(/No matching places/)).toBeVisible()
  expect(screen.queryByRole("radio")).not.toBeInTheDocument()
})
it("retries a sanitized provider failure", async () => {
  fetcher.mockResolvedValueOnce(new Response("private", { status: 429 }))
  render(<StationsPage />)
  find()
  expect(await screen.findByRole("alert")).toHaveTextContent("Too many location searches")
  fireEvent.click(screen.getByRole("button", { name: "Retry location search" }))
  await screen.findByRole("radio", { name: "Pune, Maharashtra, India" })
  expect(fetcher.mock.calls[1][0]).toBe(fetcher.mock.calls[0][0])
})
it("cancels stale work when editing, cancelling, or switching mode", async () => {
  let finish!: (response: Response) => void
  fetcher.mockImplementation(() => new Promise(resolve => { finish = resolve }))
  render(<StationsPage />)
  find()
  expect(screen.getByRole("button", { name: "Finding location…" })).toBeDisabled()
  fireEvent.change(screen.getByLabelText("City or place name"), { target: { value: "Mumbai" } })
  expect(fetcher.mock.calls[0][1]?.signal?.aborted).toBe(true)
  await act(async () => finish(Response.json(places)))
  expect(screen.queryByRole("radio")).not.toBeInTheDocument()
  find()
  fireEvent.click(screen.getByRole("button", { name: "Cancel location search" }))
  expect(fetcher.mock.calls[1][1]?.signal?.aborted).toBe(true)
  find()
  fireEvent.click(screen.getByRole("button", { name: /Advanced Search/ }))
  expect(fetcher.mock.calls[2][1]?.signal?.aborted).toBe(true)
})
it("works without a geocoding key via Advanced Search and never reuses another mode's coordinates", async () => {
  vi.stubEnv("VITE_MAPTILER_API_KEY", "")
  render(<StationsPage />)
  expect(screen.getByText(/Place search is not configured/)).toBeVisible()
  expect(screen.getByRole("button", { name: "Find location" })).toBeDisabled()
  fireEvent.click(screen.getByRole("button", { name: /Advanced Search/ }))
  expect(screen.getByText(/Search mode: manual coordinates/)).toBeVisible()
  fireEvent.change(screen.getByLabelText("Latitude"), { target: { value: "19" } })
  stations()
  await screen.findByRole("article", { name: "Fixture charging station" })
  expect(fetcher.mock.calls[0][0]).toContain("latitude=19&longitude=73.8567")
  fireEvent.click(screen.getByRole("button", { name: /Advanced Search/ }))
  stations()
  expect(screen.getByRole("alert")).toHaveTextContent("select a matching place")
  expect(fetcher).toHaveBeenCalledTimes(1)
})
it("validates radius in place mode and allows choosing another ambiguous match", async () => {
  render(<StationsPage />)
  find()
  fireEvent.click(await screen.findByRole("radio", { name: "Pune, Other region" }))
  fireEvent.change(screen.getByLabelText("Radius (km)"), { target: { value: "0" } })
  stations()
  expect(screen.getByText(/Enter a radius/)).toBeVisible()
  expect(fetcher).toHaveBeenCalledTimes(1)
  fireEvent.change(screen.getByLabelText("Radius (km)"), { target: { value: "25" } })
  stations()
  await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(2))
  expect(fetcher.mock.calls[1][0]).toBe("/api/stations?latitude=19&longitude=74&radius_km=25&limit=20")
})
