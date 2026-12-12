import { act, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { behavior, maps, markers, observers, popups, resetMapMocks, setWorkerUrl } from "@/test/maplibreMock"
import workerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url"
import { stationResponse } from "@/test/stationFixture"
import StationMap, { type StationMapProps } from "./StationMap"
import { searchBounds } from "./mapGeometry"

vi.mock("maplibre-gl", async () => (await import("@/test/maplibreMock")).maplibreMock)

const props: StationMapProps = {
  stations: stationResponse.stations,
  query: { latitude: 18.5204, longitude: 73.8567, radius_km: 10, limit: 20 },
  selectedId: null,
  onSelect: vi.fn(),
  visible: true,
}

beforeEach(resetMapMocks)
afterEach(() => { vi.unstubAllEnvs(); vi.useRealTimers() })

it("configures Vite's worker URL before constructing the map", () => {
  render(<StationMap {...props} />)
  expect(setWorkerUrl).toHaveBeenCalledWith(workerUrl)
  expect(maps[0].workerUrlAtCreation).toBe(workerUrl)
  expect(workerUrl).toContain("maplibre-gl-worker")
})

it("adds one station marker per valid coordinate and a distinct search-center marker", () => {
  const station = stationResponse.stations[0]
  render(<StationMap {...props} stations={[
    station,
    { ...station, id: 2, latitude: null },
    { ...station, id: 3, longitude: 181 },
    { ...station, id: 4, latitude: NaN },
    { ...station, id: 5, latitude: 0, longitude: 0 },
    { ...station, id: 6, latitude: 90 },
  ]} />)
  expect(screen.getAllByRole("button", { name: /Select / })).toHaveLength(2)
  expect(screen.getByRole("img", { name: "Search center" })).toBeInTheDocument()
  expect(markers).toHaveLength(3)
  expect(maps[0].fitBounds).toHaveBeenCalledWith(expect.any(Array), expect.objectContaining({ maxZoom: 14, padding: 55 }))
})

it("uses the search radius and center even without results", () => {
  render(<StationMap {...props} stations={[]} />)
  expect(screen.queryByRole("button", { name: /Select / })).not.toBeInTheDocument()
  expect(markers).toHaveLength(1)
  expect(markers[0].setLngLat).toHaveBeenCalledWith([73.8567, 18.5204])
  const bounds = searchBounds(props.query, [])
  expect(bounds[0][0]).toBeLessThan(props.query.longitude)
  expect(bounds[1][1]).toBeGreaterThan(props.query.latitude)
})

it("fits across the antimeridian and clamps polar centers safely", () => {
  const station = { ...stationResponse.stations[0], longitude: -179.9, latitude: 0 }
  const bounds = searchBounds({ ...props.query, latitude: 0, longitude: 179.9 }, [station])
  expect(bounds[1][0] - bounds[0][0]).toBeLessThan(1)
  expect(searchBounds({ ...props.query, latitude: 90 }, [])[1][1]).toBeLessThan(90)
})

it("selects markers, displays safe popup text, highlights selection, and closes details", () => {
  const onSelect = vi.fn()
  const { rerender } = render(<StationMap {...props} onSelect={onSelect} />)
  fireEvent.click(screen.getByRole("button", { name: "Select Fixture charging station" }))
  expect(onSelect).toHaveBeenCalledWith(123)
  rerender(<StationMap {...props} onSelect={onSelect} selectedId={123} />)
  expect(screen.getByRole("button", { name: "Select Fixture charging station" })).toHaveAttribute("aria-pressed", "true")
  expect(screen.getByRole("region", { name: "Selected station details" })).toHaveTextContent("Fixture Road, Pune, India")
  expect(screen.getByText(/CCS \(50 kW\)/)).toBeVisible()
  expect(maps[0].easeTo).toHaveBeenCalledWith(expect.objectContaining({ center: [expect.any(Number), 18.52] }))
  fireEvent.click(screen.getByRole("button", { name: "Close station details" }))
  expect(onSelect).toHaveBeenLastCalledWith(null)
  expect(screen.getByRole("button", { name: "Select Fixture charging station" })).toHaveFocus()
})

it("rounds provider distances in the popup for readability", () => {
  render(<StationMap {...props} stations={[{ ...props.stations[0], distance_km: 5.165435018 }]} selectedId={123} />)
  expect(screen.getByRole("region", { name: "Selected station details" })).toHaveTextContent("5.17 km")
  expect(screen.queryByText(/5.165435018/)).not.toBeInTheDocument()
})

it("reuses the map across searches, removes old markers, and resizes on view changes", () => {
  const { rerender } = render(<StationMap {...props} visible={false} />)
  const firstMarkers = [...markers]
  rerender(<StationMap {...props} query={{ ...props.query, radius_km: 30 }} stations={[]} visible />)
  expect(maps).toHaveLength(1)
  expect(firstMarkers.every((marker) => marker.remove.mock.calls.length === 1)).toBe(true)
  expect(maps[0].resize).toHaveBeenCalled()
  observers[0].callback()
  expect(maps[0].resize).toHaveBeenCalledTimes(2)
})

it("reports asynchronous map failures without raw provider error text", () => {
  render(<StationMap {...props} />)
  act(() => maps[0].emit("error"))
  act(() => maps[0].emit("load"))
  expect(screen.getByRole("alert")).toHaveTextContent("still use the station list")
})

it("handles a WebGL constructor failure", async () => {
  behavior.failConstructor = true
  render(<StationMap {...props} />)
  expect(await screen.findByRole("alert")).toHaveTextContent("could not fully load")
  expect(screen.queryByText("Private style URL")).not.toBeInTheDocument()
})

it("reports a map that never finishes loading", () => {
  vi.useFakeTimers()
  render(<StationMap {...props} />)
  act(() => { vi.advanceTimersByTime(15000) })
  expect(screen.getByRole("alert")).toBeVisible()
})

it("clears the timeout warning when a slow basemap eventually loads", () => {
  vi.useFakeTimers()
  render(<StationMap {...props} />)
  act(() => { vi.advanceTimersByTime(15000) })
  expect(screen.getByRole("alert")).toBeVisible()
  act(() => maps[0].emit("load"))
  expect(screen.queryByRole("alert")).not.toBeInTheDocument()
  expect(screen.queryByText("Loading basemap…")).not.toBeInTheDocument()
})

it("does not request an unconfigured or demo basemap", () => {
  vi.stubEnv("VITE_MAP_STYLE_URL", "")
  render(<StationMap {...props} />)
  expect(screen.getByText(/basemap is not configured/)).toBeVisible()
  expect(maps).toHaveLength(0)
})

it("cleans up map, markers, popup, events, observer, and marker click handlers", () => {
  const onSelect = vi.fn()
  const { unmount } = render(<StationMap {...props} onSelect={onSelect} selectedId={123} />)
  const button = screen.getByRole("button", { name: /Select Fixture/ })
  unmount()
  expect(maps[0].remove).toHaveBeenCalledOnce()
  expect(maps[0].off).toHaveBeenCalledTimes(2)
  expect(observers[0].disconnect).toHaveBeenCalledOnce()
  expect(markers.every((marker) => marker.remove.mock.calls.length === 1)).toBe(true)
  expect(popups[0].remove).toHaveBeenCalledOnce()
  button.click()
  expect(onSelect).not.toHaveBeenCalled()
})
