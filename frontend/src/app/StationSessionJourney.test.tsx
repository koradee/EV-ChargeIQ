import { fireEvent, render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { Link, MemoryRouter, Route, Routes } from "react-router"
import StationCard from "@/features/stations/components/StationCard"
import SessionsPage from "@/features/sessions/SessionsPage"
import HomePage from "@/features/home/HomePage"
import { stationResponse } from "@/test/stationFixture"
import { sessionFixture, sessionPage } from "@/test/sessionFixture"
import { alice } from "@/test/authFixture"

const fetcher = vi.fn()
beforeEach(() => {
  localStorage.clear()
  fetcher.mockReset().mockImplementation(async () => Response.json(sessionPage([])))
  vi.stubGlobal("fetch", fetcher)
})
afterEach(() => vi.unstubAllEnvs())

function journey(initialEntries: React.ComponentProps<typeof MemoryRouter>["initialEntries"] = ["/stations"]) {
  return render(<MemoryRouter initialEntries={initialEntries}>
    <Link to="/sessions">Open blank form</Link>
    <Routes>
      <Route path="/stations" element={<StationCard station={stationResponse.stations[0]} />} />
      <Route path="/sessions" element={<SessionsPage owner={alice} onUnauthorized={vi.fn()} />} />
    </Routes>
  </MemoryRouter>)
}

it("navigates from a station card, prefills only station details, and saves only after review and explicit submission", async () => {
  const user = userEvent.setup()
  journey()
  expect(fetcher).not.toHaveBeenCalled()
  await user.click(screen.getByRole("link", { name: "Record a charge here" }))
  await screen.findByText("No sessions recorded yet")
  expect(screen.getByLabelText("Station name")).toHaveValue("Fixture charging station")
  expect(screen.getByLabelText("Open Charge Map station ID (optional)")).toHaveValue("123")
  expect(screen.getByText(/Station details were copied/)).toBeVisible()
  for (const label of ["Charging date and time (local time)", "Energy delivered (kWh)", "Duration (minutes)", "Total paid (INR)", "Notes (optional)"]) expect(screen.getByLabelText(label)).toHaveValue("")
  expect(fetcher).toHaveBeenCalledTimes(1)
  expect(fetcher.mock.calls[0][1].method).toBeUndefined()
  await user.click(screen.getByRole("button", { name: "Save session" }))
  expect(screen.getByLabelText("Charging date and time (local time)")).toHaveFocus()
  expect(fetcher).toHaveBeenCalledTimes(1)
  for (const [label, value] of [["Station name", "Reviewed station name"], ["Open Charge Map station ID (optional)", "456"], ["Charging date and time (local time)", "2026-11-05T10:30"], ["Energy delivered (kWh)", "36.125"], ["Duration (minutes)", "80"], ["Total paid (INR)", "480.25"]]) fireEvent.change(screen.getByLabelText(label), { target: { value } })
  fetcher.mockResolvedValueOnce(Response.json(sessionFixture))
  await user.click(screen.getByRole("button", { name: "Save session" }))
  await screen.findByText(/Session saved/)
  const posts = fetcher.mock.calls.filter(([, init]) => init.method === "POST")
  expect(posts).toHaveLength(1)
  expect(JSON.parse(posts[0][1].body)).toEqual({ station_name: "Reviewed station name", external_station_id: 456, charged_at: new Date("2026-11-05T10:30").toISOString(), energy_kwh: "36.125", duration_minutes: 80, total_cost_inr: "480.25", notes: null })
  expect(screen.getByLabelText("Station name")).toHaveValue("")
  expect(screen.queryByText(/Station details were copied/)).not.toBeInTheDocument()
})

it.each([null, undefined, "invalid"])("keeps a missing or invalid listing ID optional (%s)", async id => {
  journey([{ pathname: "/sessions", state: { sessionStation: { station_name: "Selected station", external_station_id: id } } }])
  await screen.findByText("No sessions recorded yet")
  expect(screen.getByLabelText("Station name")).toHaveValue("Selected station")
  expect(screen.getByLabelText("Open Charge Map station ID (optional)")).toHaveValue("")
  expect(fetcher).toHaveBeenCalledTimes(1)
})

it("opens a blank form directly and clears station context when navigating to the blank form", async () => {
  journey([{ pathname: "/sessions", state: { sessionStation: { station_name: "Selected station", external_station_id: 123 } } }])
  await screen.findByText("No sessions recorded yet")
  fireEvent.click(screen.getByRole("link", { name: "Open blank form" }))
  await screen.findByText("No sessions recorded yet")
  expect(screen.getByLabelText("Station name")).toHaveValue("")
  expect(screen.getByLabelText("Open Charge Map station ID (optional)")).toHaveValue("")
  expect(screen.queryByText(/Station details were copied/)).not.toBeInTheDocument()
})

it("retains backend-disabled handling after station selection", async () => {
  fetcher.mockResolvedValueOnce(Response.json({ detail: { code: "session_api_disabled" } }, { status: 403 }))
  journey()
  fireEvent.click(screen.getByRole("link", { name: "Record a charge here" }))
  expect(await screen.findByRole("alert")).toHaveTextContent("local development")
  expect(screen.queryByRole("button", { name: "Save session" })).not.toBeInTheDocument()
  expect(fetcher).toHaveBeenCalledTimes(1)
})

it("hides the station recording action and form in production, even with router state", () => {
  vi.stubEnv("DEV", false)
  const view = journey()
  expect(screen.queryByRole("link", { name: "Record a charge here" })).not.toBeInTheDocument()
  view.unmount()
  journey([{ pathname: "/sessions", state: { sessionStation: { station_name: "Selected station", external_station_id: 123 } } }])
  expect(screen.getByText(/Session controls are unavailable here/)).toBeVisible()
  expect(screen.queryByRole("button", { name: "Save session" })).not.toBeInTheDocument()
  expect(fetcher).not.toHaveBeenCalled()
})

it("explains the three capabilities and local-development limitation on the homepage", () => {
  render(<MemoryRouter><HomePage /></MemoryRouter>)
  expect(screen.queryByText(/coming soon/i)).not.toBeInTheDocument()
  expect(screen.getByText(/charge outside the application/)).toBeVisible()
  expect(screen.getByText(/journal is available only in explicitly enabled local development/)).toBeVisible()
  expect(screen.getByRole("link", { name: "Charging Journal" })).toHaveAttribute("href", "/sessions")
})
