import { fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { MemoryRouter, Route, Routes, useLocation } from "react-router"
import StationsPage from "./StationsPage"
import { jsonResponse } from "@/test/stationFixture"
import { filterStations } from "@/test/stationFilterFixture"
import { resetMapMocks } from "@/test/maplibreMock"
import { PENDING_STATION_KEY } from "@/features/sessions/lib/sessionStation"

vi.mock("maplibre-gl", async () => (await import("@/test/maplibreMock")).maplibreMock)
const fetchMock = vi.fn<typeof fetch>()
const RESPONSE = { count: filterStations.length, stations: filterStations }

beforeEach(() => {
  resetMapMocks()
  localStorage.clear()
  fetchMock.mockReset().mockImplementation(async () => jsonResponse(RESPONSE))
  vi.stubGlobal("fetch", fetchMock)
})
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks() })

function JournalProbe() {
  const location = useLocation()
  return <pre data-testid="journal-state">{JSON.stringify(location.state)}</pre>
}

async function searchStations() {
  render(<MemoryRouter initialEntries={["/stations"]}><Routes>
    <Route path="/stations" element={<StationsPage />} />
    <Route path="/sessions" element={<JournalProbe />} />
  </Routes></MemoryRouter>)
  fireEvent.click(screen.getByRole("button", { name: /Advanced Search/ }))
  fireEvent.submit(screen.getByRole("form", { name: "Station search" }))
  await screen.findByRole("article", { name: "Alpha Fast Hub" })
  await screen.findByRole("button", { name: "Select Alpha Fast Hub" })
}
const cardNames = () => screen.queryAllByRole("article").map(card => within(card).getByRole("heading", { level: 3 }).textContent)
const markerNames = () => screen.queryAllByRole("button", { name: /^Select / }).map(button => button.getAttribute("aria-label")?.replace("Select ", ""))
const chip = (name: string) => screen.getByRole("button", { name: new RegExp(`^${name.replace(/[()]/g, "\\$&")}\\b`) })
const status = () => screen.getByRole("status")

it("offers only connector types present in the results, with counts, and lists nearest first", async () => {
  await searchStations()
  const group = screen.getByRole("group", { name: "Connector type" })
  const names = ["CCS2, 3 stations", "Type 2, 2 stations", "CHAdeMO, 1 station", "IEC 60309, 1 station", "Type not reported, 2 stations"]
  const buttons = within(group).getAllByRole("button")
  expect(buttons).toHaveLength(names.length)
  names.forEach((name, index) => expect(buttons[index]).toHaveAccessibleName(name))
  expect(within(group).queryByRole("button", { name: /Bharat|CCS1/ })).not.toBeInTheDocument()
  expect(cardNames()).toEqual(["bravo Mall", "Alpha Fast Hub", "Echo Plaza", "Charlie Depot", "Foxtrot Highway", "Station #6", "Delta Point"])
  expect(status()).toHaveTextContent("7 stations found")
  expect(status()).not.toHaveTextContent("match your filters")
  expect(screen.getByText(/Provider-reported maximum per connector, not a guaranteed charging speed/)).toBeVisible()
})

it("filters by one connector type, keeps the map in sync, and sends no new request", async () => {
  await searchStations()
  fireEvent.click(chip("CCS2"))
  expect(chip("CCS2")).toHaveAttribute("aria-pressed", "true")
  expect(cardNames()).toEqual(["Alpha Fast Hub", "Charlie Depot", "Foxtrot Highway"])
  expect(markerNames()).toEqual(["Alpha Fast Hub", "Charlie Depot", "Foxtrot Highway"])
  expect(status()).toHaveTextContent("3 of 7 returned stations match your filters")
  expect(screen.getByText("1 active")).toBeInTheDocument()
  expect(fetchMock).toHaveBeenCalledTimes(1)
})

it("uses OR across connector types and requires type and power on the same connection", async () => {
  await searchStations()
  fireEvent.click(chip("CHAdeMO"))
  fireEvent.click(chip("Type 2"))
  expect(cardNames()).toEqual(["bravo Mall", "Alpha Fast Hub", "Charlie Depot"])
  fireEvent.click(screen.getByRole("radio", { name: "50 kW and above" }))
  // Alpha has CCS2 at 60 kW but Type 2 only at 7.4 kW; Charlie's CHAdeMO has no power.
  expect(cardNames()).toEqual([])
  expect(screen.getByRole("heading", { name: "No returned stations match your filters" })).toBeVisible()
  expect(markerNames()).toEqual([])
  expect(status()).toHaveTextContent("0 of 7 returned stations match your filters")
  fireEvent.click(chip("CCS2"))
  expect(cardNames()).toEqual(["Alpha Fast Hub", "Foxtrot Highway"])
  const alpha = screen.getByRole("article", { name: "Alpha Fast Hub" })
  expect(within(alpha).getByText("CCS2 · 60 kW").closest("li")).toHaveTextContent("(matches your filters)")
  expect(within(alpha).getByText("Type 2 · 7.4 kW").closest("li")).not.toHaveTextContent("matches your filters")
  expect(fetchMock).toHaveBeenCalledTimes(1)
})

it("filters by provider-reported status without claiming live availability", async () => {
  await searchStations()
  fireEvent.click(screen.getByRole("radio", { name: "Reported non-operational" }))
  expect(cardNames()).toEqual(["Charlie Depot", "Station #6"])
  expect(within(screen.getByRole("article", { name: "Charlie Depot" })).getByText("Reported non-operational")).toBeVisible()
  fireEvent.click(screen.getByRole("radio", { name: "Status unknown" }))
  expect(cardNames()).toEqual(["Delta Point"])
  expect(screen.queryByText(/\b(free|available now|vacant)\b/i)).not.toBeInTheDocument()
})

it("sorts by power and by name, renumbering markers to match the list", async () => {
  const user = userEvent.setup()
  await searchStations()
  await user.selectOptions(screen.getByLabelText("Sort by"), "power")
  expect(cardNames()).toEqual(["Foxtrot Highway", "Delta Point", "Alpha Fast Hub", "Charlie Depot", "bravo Mall", "Echo Plaza", "Station #6"])
  const first = screen.getByRole("article", { name: "Foxtrot Highway" })
  expect(within(first).getByText("Map marker 1")).toBeInTheDocument()
  expect(screen.getAllByRole("button", { name: /^Select / })[0]).toHaveTextContent("1")
  expect(markerNames()[0]).toBe("Foxtrot Highway")
  await user.selectOptions(screen.getByLabelText("Sort by"), "name")
  expect(cardNames()).toEqual(["Alpha Fast Hub", "bravo Mall", "Charlie Depot", "Delta Point", "Echo Plaza", "Foxtrot Highway", "Station #6"])
  // A station without coordinates gets no marker number; the rest stay consecutive.
  expect(within(screen.getByRole("article", { name: "Station #6" })).queryByText(/Map marker/)).not.toBeInTheDocument()
  await user.selectOptions(screen.getByLabelText("Sort by"), "distance")
  expect(cardNames()[0]).toBe("bravo Mall")
  expect(fetchMock).toHaveBeenCalledTimes(1)
})

it("clears a selection (and its popup) when a filter hides that station", async () => {
  await searchStations()
  fireEvent.click(screen.getByRole("button", { name: "Show Alpha Fast Hub on map" }))
  expect(screen.getByRole("region", { name: "Selected station details" })).toHaveTextContent("Alpha Fast Hub")
  expect(screen.getByRole("region", { name: "Selected station details" })).toHaveTextContent("Reported operational")
  fireEvent.click(chip("IEC 60309"))
  expect(cardNames()).toEqual(["Echo Plaza"])
  expect(screen.queryByRole("region", { name: "Selected station details" })).not.toBeInTheDocument()
  expect(screen.queryByRole("button", { name: "Select Alpha Fast Hub" })).not.toBeInTheDocument()
  fireEvent.click(screen.getByRole("button", { name: "Clear all filters" }))
  expect(cardNames()).toHaveLength(7)
  expect(screen.getByRole("article", { name: "Alpha Fast Hub" })).not.toHaveAttribute("aria-current")
  expect(screen.getByRole("button", { name: "Select Alpha Fast Hub" })).toHaveAttribute("aria-pressed", "false")
})

it("keeps a selection that still matches the new filters", async () => {
  await searchStations()
  fireEvent.click(screen.getByRole("button", { name: "Select Foxtrot Highway" }))
  fireEvent.click(chip("CCS2"))
  expect(screen.getByRole("article", { name: "Foxtrot Highway" })).toHaveAttribute("aria-current", "true")
  expect(screen.getByRole("region", { name: "Selected station details" })).toHaveTextContent("Foxtrot Highway")
})

it("works from the keyboard: chips toggle with Space and Enter, radios move with the arrow keys", async () => {
  const user = userEvent.setup()
  await searchStations()
  chip("CHAdeMO").focus()
  await user.keyboard(" ")
  expect(chip("CHAdeMO")).toHaveAttribute("aria-pressed", "true")
  await user.keyboard("{Enter}")
  expect(chip("CHAdeMO")).toHaveAttribute("aria-pressed", "false")
  screen.getByRole("radio", { name: "Any power" }).focus()
  await user.keyboard("{ArrowRight}")
  expect(screen.getByRole("radio", { name: "Up to 22 kW" })).toBeChecked()
  expect(cardNames()).toEqual(["bravo Mall", "Alpha Fast Hub", "Echo Plaza"])
  expect(screen.getByLabelText("Sort by").tagName).toBe("SELECT")
})

it("collapses filters behind an accessible toggle on small screens, with an active count", async () => {
  await searchStations()
  const toggle = screen.getByRole("button", { name: /^Filters/ })
  const panel = document.getElementById(toggle.getAttribute("aria-controls")!)!
  expect(toggle).toHaveAttribute("aria-expanded", "false")
  expect(panel).toHaveClass("hidden", "lg:grid")
  fireEvent.click(toggle)
  expect(toggle).toHaveAttribute("aria-expanded", "true")
  expect(panel).toHaveClass("grid")
  fireEvent.click(chip("CCS2"))
  fireEvent.click(screen.getByRole("radio", { name: "Reported operational" }))
  expect(toggle).toHaveAccessibleName("Filters, 2 active")
  fireEvent.click(screen.getByRole("button", { name: "Clear all filters" }))
  expect(screen.queryByRole("button", { name: "Clear all filters" })).not.toBeInTheDocument()
  expect(screen.getByRole("radio", { name: "Any status" })).toBeChecked()
  expect(cardNames()).toHaveLength(7)
})

it("keeps filters across searches and still offers a selected type that the new results lack", async () => {
  await searchStations()
  fireEvent.click(chip("CHAdeMO"))
  fetchMock.mockImplementation(async () => jsonResponse({ count: 1, stations: [filterStations[1]] }))
  fireEvent.change(screen.getByLabelText("Radius (km)"), { target: { value: "30" } })
  fireEvent.submit(screen.getByRole("form", { name: "Station search" }))
  await waitFor(() => expect(status()).toHaveTextContent("Within 30 km"))
  expect(status()).toHaveTextContent("0 of 1 returned station matches your filters")
  expect(chip("CHAdeMO")).toHaveAttribute("aria-pressed", "true")
  expect(chip("CHAdeMO")).toHaveTextContent("0")
  fireEvent.click(chip("CHAdeMO"))
  expect(cardNames()).toEqual(["bravo Mall"])
  expect(fetchMock).toHaveBeenCalledTimes(2)
})

it("explains that filters only narrow the returned results when the provider limit was reached", async () => {
  const twenty = Array.from({ length: 20 }, (_, index) => ({ ...filterStations[index % 7], id: index + 1, name: `Station ${index + 1}` }))
  fetchMock.mockImplementation(async () => jsonResponse({ count: 20, stations: twenty }))
  render(<MemoryRouter><StationsPage /></MemoryRouter>)
  fireEvent.click(screen.getByRole("button", { name: /Advanced Search/ }))
  fireEvent.submit(screen.getByRole("form", { name: "Station search" }))
  await screen.findByRole("article", { name: "Station 1" })
  expect(status()).toHaveTextContent("The provider returned its limit of 20 stations, so more may exist within 10 km. Filters apply only to these results.")
})

it("hands a filtered station to the journal with only its public name and ID, creating nothing", async () => {
  await searchStations()
  fireEvent.click(chip("CCS2"))
  const card = screen.getByRole("article", { name: "Foxtrot Highway" })
  fireEvent.click(within(card).getByRole("link", { name: "Record a charge here" }))
  expect(JSON.parse(screen.getByTestId("journal-state").textContent!)).toEqual({ sessionStation: { station_name: "Foxtrot Highway", external_station_id: 7 } })
  expect(JSON.parse(localStorage.getItem(PENDING_STATION_KEY)!)).toMatchObject({ station_name: "Foxtrot Highway", external_station_id: 7 })
  expect(Object.keys(localStorage)).toEqual([PENDING_STATION_KEY])
  expect(fetchMock.mock.calls.every(([, init]) => !init?.method || init.method === "GET")).toBe(true)
})

it("applies several filter changes made in quick succession without losing any", async () => {
  await searchStations()
  // Two clicks dispatched back to back, before React re-renders: both must apply.
  chip("CHAdeMO").click()
  chip("IEC 60309").click()
  await waitFor(() => expect(cardNames()).toEqual(["Echo Plaza", "Charlie Depot"]))
  expect(chip("CHAdeMO")).toHaveAttribute("aria-pressed", "true")
  expect(chip("IEC 60309")).toHaveAttribute("aria-pressed", "true")
})

