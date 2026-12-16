import { act, fireEvent, screen, waitFor, within } from "@testing-library/react"
import { renderWithRouter as render } from "@/test/renderWithRouter"
import userEvent from "@testing-library/user-event"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import StationsPage from "./StationsPage"
import { jsonResponse, stationResponse } from "@/test/stationFixture"

const fetchMock = vi.fn<typeof fetch>()

beforeEach(() => {
  // Search-only tests must not initialize WebGL from a developer's local style URL.
  vi.stubEnv("VITE_MAP_STYLE_URL", "")
  fetchMock.mockReset()
  vi.stubGlobal("fetch", fetchMock)
})

afterEach(() => { vi.unstubAllEnvs() })

function submit() {
  fireEvent.submit(screen.getByRole("form", { name: "Station search" }))
}

describe("station explorer", () => {
  it("labels the Pune example and waits for an explicit keyboard submission", async () => {
    fetchMock.mockResolvedValue(jsonResponse(stationResponse))
    const user = userEvent.setup()
    render(<StationsPage />)
    fireEvent.click(screen.getByRole("button", { name: /Advanced Search/ }))
    expect(screen.getByText(/Pune example/)).toHaveTextContent("not your current location")
    expect(fetchMock).not.toHaveBeenCalled()
    await user.clear(screen.getByLabelText("Latitude"))
    await user.type(screen.getByLabelText("Latitude"), "19.1")
    expect(fetchMock).not.toHaveBeenCalled()
    await user.type(screen.getByLabelText("Longitude"), "{Enter}")
    await screen.findByRole("heading", { name: "Fixture charging station" })
    const [url, options] = fetchMock.mock.calls[0]
    expect(String(url)).toBe("/api/stations?latitude=19.1&longitude=73.8567&radius_km=10&limit=20")
    expect(options?.signal).toBeInstanceOf(AbortSignal)
  })

  it("renders station information, attribution, and the availability disclaimer", async () => {
    fetchMock.mockResolvedValue(jsonResponse(stationResponse))
    render(<StationsPage />)
    fireEvent.click(screen.getByRole("button", { name: /Advanced Search/ }))
    submit()
    const card = await screen.findByRole("article", { name: "Fixture charging station" })
    expect(within(card).getByText("Fixture Road, Pune, India")).toBeVisible()
    expect(within(card).getByText("Fixture operator")).toBeVisible()
    expect(within(card).getByText("CCS · 50 kW")).toBeVisible()
    expect(within(card).getByText("2")).toBeVisible()
    expect(within(card).getByText("1.25 km")).toBeVisible()
    // Phase 10A: provider status is worded as reported, never as live availability.
    expect(within(card).getByText("Reported operational")).toBeVisible()
    expect(within(card).getByText(/Fixture data provider/)).toBeVisible()
    fireEvent.click(within(card).getByText("Data license"))
    expect(within(card).getByText("Fixture license")).toBeVisible()
    expect(screen.getByText(/does not establish real-time charger availability/)).toBeVisible()
    expect(screen.getByRole("status")).toHaveTextContent("1 station found")
  })

  it("handles absent optional fields without inventing station details", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ count: 1, stations: [{ id: 12, data_source: "Open Charge Map" }] }))
    render(<StationsPage />)
    fireEvent.click(screen.getByRole("button", { name: /Advanced Search/ }))
    submit()
    await screen.findByRole("heading", { name: "Station #12" })
    expect(screen.getByText("Address not provided")).toBeVisible()
    expect(screen.getByText("Connector details not provided")).toBeVisible()
    expect(screen.getAllByText("Not provided")).toHaveLength(4)
    expect(screen.queryByText(/undefined|NaN/)).not.toBeInTheDocument()
  })

  it("preserves zero distance, power, and charging-point values", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ count: 1, stations: [{
      ...stationResponse.stations[0], distance_km: 0, number_of_charging_points: 0,
      connectors: [{ type: "Type 2", power_kw: 0 }],
    }] }))
    render(<StationsPage />)
    fireEvent.click(screen.getByRole("button", { name: /Advanced Search/ }))
    submit()
    await screen.findByText("0 km")
    expect(screen.getByText("Type 2 · 0 kW")).toBeVisible()
    expect(screen.getByText("0")).toBeVisible()
  })

  it("shows empty results and guidance", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ count: 0, stations: [] }))
    render(<StationsPage />)
    fireEvent.click(screen.getByRole("button", { name: /Advanced Search/ }))
    submit()
    await screen.findByText("No stations found in this area")
    expect(screen.getByRole("status")).toHaveTextContent("0 stations found")
    expect(screen.getByText(/Try a different place/)).toBeVisible()
  })

  it("announces loading, prevents duplicate requests, and cancels on demand", async () => {
    let finish!: (value: Response) => void
    fetchMock.mockImplementation(() => new Promise((resolve) => { finish = resolve }))
    render(<StationsPage />)
    fireEvent.click(screen.getByRole("button", { name: /Advanced Search/ }))
    submit()
    expect(screen.getByRole("status")).toHaveTextContent("Searching for stations")
    expect(screen.getByRole("button", { name: "Searching…" })).toBeDisabled()
    submit()
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const signal = fetchMock.mock.calls[0][1]?.signal
    fireEvent.click(screen.getByRole("button", { name: "Cancel search" }))
    expect(signal?.aborted).toBe(true)
    await act(async () => { finish(jsonResponse(stationResponse)) })
    expect(screen.queryByText("Fixture charging station")).not.toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Search stations" })).toBeEnabled()
  })

  it("shows safe errors and retries the failed query even after editing inputs", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ detail: "private upstream text" }, 503))
    fetchMock.mockResolvedValueOnce(jsonResponse(stationResponse))
    render(<StationsPage />)
    fireEvent.click(screen.getByRole("button", { name: /Advanced Search/ }))
    submit()
    expect(await screen.findByRole("alert")).toHaveTextContent("temporarily unavailable")
    expect(screen.queryByText(/private upstream text/)).not.toBeInTheDocument()
    fireEvent.change(screen.getByLabelText("Latitude"), { target: { value: "20" } })
    fireEvent.click(screen.getByRole("button", { name: "Retry last search" }))
    await screen.findByText("Fixture charging station")
    expect(fetchMock.mock.calls[1][0]).toBe(fetchMock.mock.calls[0][0])
    expect(screen.getByRole("status")).toHaveTextContent("18.5204, 73.8567")
  })

  it.each([
    ["Latitude", "", /Enter a latitude/],
    ["Latitude", "91", /Enter a latitude/],
    ["Latitude", "-91", /Enter a latitude/],
    ["Longitude", "181", /Enter a longitude/],
    ["Longitude", "-181", /Enter a longitude/],
    ["Longitude", "", /Enter a longitude/],
    ["Radius (km)", "0", /Enter a radius/],
    ["Radius (km)", "101", /Enter a radius/],
  ])("validates %s=%s before requesting", (label, value, message) => {
    render(<StationsPage />)
    fireEvent.click(screen.getByRole("button", { name: /Advanced Search/ }))
    const input = screen.getByLabelText(label)
    fireEvent.change(input, { target: { value } })
    submit()
    expect(screen.getByText(message)).toBeVisible()
    expect(input).toHaveAttribute("aria-invalid", "true")
    expect(input).toHaveFocus()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it("submits changed radius and boundary coordinates", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ count: 0, stations: [] }))
    render(<StationsPage />)
    fireEvent.click(screen.getByRole("button", { name: /Advanced Search/ }))
    fireEvent.change(screen.getByLabelText("Latitude"), { target: { value: "-90" } })
    fireEvent.change(screen.getByLabelText("Longitude"), { target: { value: "180" } })
    fireEvent.change(screen.getByLabelText("Radius (km)"), { target: { value: "100" } })
    submit()
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1))
    expect(fetchMock.mock.calls[0][0]).toBe("/api/stations?latitude=-90&longitude=180&radius_km=100&limit=20")
    await screen.findByText("No stations found in this area")
  })

  it("aborts requests when navigating away", () => {
    fetchMock.mockImplementation(() => new Promise(() => {}))
    const { unmount } = render(<StationsPage />)
    fireEvent.click(screen.getByRole("button", { name: /Advanced Search/ }))
    submit()
    const signal = fetchMock.mock.calls[0][1]?.signal
    unmount()
    expect(signal?.aborted).toBe(true)
  })
})
