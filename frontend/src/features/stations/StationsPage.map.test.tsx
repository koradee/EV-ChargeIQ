import { act, fireEvent, screen, waitFor } from "@testing-library/react"
import { renderWithRouter as render } from "@/test/renderWithRouter"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import StationsPage from "./StationsPage"
import { jsonResponse, stationResponse } from "@/test/stationFixture"
import { maps, resetMapMocks } from "@/test/maplibreMock"

vi.mock("maplibre-gl", async () => (await import("@/test/maplibreMock")).maplibreMock)
const fetchMock = vi.fn<typeof fetch>()

beforeEach(() => {
  resetMapMocks()
  fetchMock.mockReset().mockImplementation(async () => jsonResponse(stationResponse))
  vi.stubGlobal("fetch", fetchMock)
})
afterEach(() => { vi.unstubAllEnvs() })

async function search() {
  fireEvent.submit(screen.getByRole("form", { name: "Station search" }))
  await screen.findByRole("button", { name: "Select Fixture charging station" })
}

it("synchronizes card and marker selection and mobile List / Map controls without refetching", async () => {
  render(<StationsPage />)
  fireEvent.click(screen.getByRole("button", { name: /Advanced Search/ }))
  await search()
  const card = screen.getByRole("article", { name: "Fixture charging station" })
  fireEvent.click(screen.getByRole("button", { name: "Show Fixture charging station on map" }))
  expect(card).toHaveAttribute("aria-current", "true")
  expect(screen.getByRole("button", { name: "Map" })).toHaveAttribute("aria-pressed", "true")
  expect(screen.getByRole("button", { name: "Select Fixture charging station" })).toHaveAttribute("aria-pressed", "true")
  fireEvent.click(screen.getByRole("button", { name: "Close station details" }))
  expect(card).not.toHaveAttribute("aria-current")
  fireEvent.click(screen.getByRole("button", { name: "Select Fixture charging station" }))
  expect(card).toHaveAttribute("aria-current", "true")
  fireEvent.click(screen.getByRole("button", { name: "List" }))
  expect(screen.getByRole("button", { name: "List" })).toHaveAttribute("aria-pressed", "true")
  expect(document.getElementById("station-list-view")).toHaveClass("block")
  expect(document.getElementById("station-map-view")).toHaveClass("hidden")
  expect(fetchMock).toHaveBeenCalledTimes(1)
})

it("keeps station cards usable when map loading fails", async () => {
  render(<StationsPage />)
  fireEvent.click(screen.getByRole("button", { name: /Advanced Search/ }))
  await search()
  act(() => maps[0].emit("error"))
  expect(screen.getByRole("alert")).toHaveTextContent("still use the station list")
  expect(screen.getByRole("article", { name: "Fixture charging station" })).toBeInTheDocument()
  expect(screen.getByRole("button", { name: "Search stations" })).toBeEnabled()
})

it("reuses the map for another search and clears the old selection", async () => {
  render(<StationsPage />)
  fireEvent.click(screen.getByRole("button", { name: /Advanced Search/ }))
  await search()
  fireEvent.click(screen.getByRole("button", { name: "Show Fixture charging station on map" }))
  fireEvent.change(screen.getByLabelText("Radius (km)"), { target: { value: "30" } })
  await search()
  await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Within 30 km"))
  expect(maps).toHaveLength(1)
  expect(screen.getByRole("button", { name: "Select Fixture charging station" })).toHaveAttribute("aria-pressed", "false")
  expect(fetchMock).toHaveBeenCalledTimes(2)
})
