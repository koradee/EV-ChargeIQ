import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { fireEvent, screen, waitFor } from "@testing-library/react"
import { renderWithRouter as render } from "@/test/renderWithRouter"
import SessionsPage from "./SessionsPage"
import { sessionFixture, sessionPage } from "@/test/sessionFixture"
import { alice, bob } from "@/test/authFixture"
import { MemoryRouter } from "react-router"
import { PENDING_STATION_KEY, savePendingStation } from "@/features/sessions/lib/sessionStation"

const fetcher = vi.fn()
const onUnauthorized = vi.fn()
beforeEach(() => { fetcher.mockReset(); onUnauthorized.mockReset(); localStorage.clear(); vi.stubGlobal("fetch", fetcher) })
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.restoreAllMocks() })
function respond(payload = sessionPage()) { fetcher.mockResolvedValueOnce(Response.json(payload)) }
function fill() {
  for (const [label, value] of [["Station name", "New recorded station"], ["Charging date and time (local time)", "2026-11-01T10:30"], ["Energy delivered (kWh)", "36.125"], ["Duration (minutes)", "80"], ["Total paid (INR)", "0"]]) fireEvent.change(screen.getByLabelText(label), { target: { value } })
}
it("shows loading, renders records and optional details, and labels local time", async () => {
  respond(); render(<SessionsPage owner={alice} onUnauthorized={onUnauthorized} />)
  expect(screen.getByText("Loading sessions…")).toBeVisible()
  expect(await screen.findByText(sessionFixture.station_name)).toBeVisible()
  expect(screen.getByText("36.125 kWh")).toBeVisible()
  expect(screen.getByText("₹480.25")).toBeVisible()
  expect(screen.getByText("80 min")).toBeVisible()
  fireEvent.click(screen.getByText("Notes", { selector: "summary" }))
  expect(screen.getByText("Receipt saved")).toBeVisible()
  expect(screen.getByText("Open Charge Map station ID: 42")).toBeVisible()
  expect(screen.getByText(/Dates shown in local time/)).toBeVisible()
})
it("handles absent optional fields", async () => {
  respond(sessionPage([{ ...sessionFixture, notes: null, external_station_id: null }]))
  render(<SessionsPage owner={alice} onUnauthorized={onUnauthorized} />); await screen.findByText(sessionFixture.station_name)
  expect(screen.queryByText(/Open Charge Map station ID:/)).not.toBeInTheDocument()
})
it("shows empty results and prevents invalid submission with focus", async () => {
  respond(sessionPage([])); render(<SessionsPage owner={alice} onUnauthorized={onUnauthorized} />)
  await screen.findByText("No sessions recorded yet")
  fireEvent.click(screen.getByRole("button", { name: "Save session" }))
  expect(screen.getByLabelText("Station name")).toHaveFocus()
  expect(screen.getByText(/Enter a station name/)).toBeVisible()
  expect(screen.getByRole("alert")).toHaveTextContent("Review the highlighted fields")
  expect(screen.queryByRole("navigation", { name: "Session pagination" })).not.toBeInTheDocument()
  expect(fetcher).toHaveBeenCalledTimes(1)
})
it("creates once, refreshes safely, and clears the form after success", async () => {
  respond(sessionPage([])); render(<SessionsPage owner={alice} onUnauthorized={onUnauthorized} />)
  await screen.findByText("No sessions recorded yet"); fill()
  fetcher.mockResolvedValueOnce(Response.json(sessionFixture)); respond()
  fireEvent.click(screen.getByRole("button", { name: "Save session" }))
  await screen.findByText(sessionFixture.station_name)
  expect(screen.getByLabelText("Station name")).toHaveValue("")
  expect(JSON.parse(fetcher.mock.calls[1][1].body)).toMatchObject({ energy_kwh: "36.125", total_cost_inr: "0", charged_at: new Date("2026-11-01T10:30").toISOString() })
  expect(fetcher).toHaveBeenCalledTimes(3)
})
it("confirms deletion, supports cancel, and refreshes after deletion", async () => {
  respond(); render(<SessionsPage owner={alice} onUnauthorized={onUnauthorized} />); await screen.findByText(sessionFixture.station_name)
  const confirm = vi.spyOn(window, "confirm").mockReturnValue(false)
  fireEvent.click(screen.getByRole("button", { name: /Delete session at/ }))
  expect(fetcher).toHaveBeenCalledTimes(1)
  confirm.mockReturnValue(true)
  fetcher.mockResolvedValueOnce(new Response(null, { status: 204 })); respond(sessionPage([]))
  fireEvent.click(screen.getByRole("button", { name: /Delete session at/ }))
  await screen.findByText("Session deleted.")
  expect(await screen.findByText("No sessions recorded yet")).toBeVisible()
  expect(fetcher.mock.calls[1][1].method).toBe("DELETE")
  expect(screen.getByRole("heading", { name: "Recorded sessions" })).toHaveFocus()
})
it("handles disabled access and retry without rendering a working form", async () => {
  fetcher.mockResolvedValueOnce(Response.json({ detail: { code: "session_api_disabled" } }, { status: 403 }))
  render(<SessionsPage owner={alice} onUnauthorized={onUnauthorized} />)
  expect(await screen.findByRole("alert")).toHaveTextContent("local development")
  expect(screen.queryByRole("button", { name: "Save session" })).not.toBeInTheDocument()
  respond(sessionPage([])); fireEvent.click(screen.getByRole("button", { name: "Retry loading sessions" }))
  expect(await screen.findByText("No sessions recorded yet")).toBeVisible()
})
it("handles network errors and retry", async () => {
  fetcher.mockRejectedValueOnce(new Error("SECRET")); render(<SessionsPage owner={alice} onUnauthorized={onUnauthorized} />)
  expect(await screen.findByRole("alert")).toHaveTextContent("Could not reach")
  respond(); fireEvent.click(screen.getByRole("button", { name: "Retry loading sessions" }))
  await screen.findByText(sessionFixture.station_name)
})
it("paginates and returns to the previous page after deleting its last item", async () => {
  const first = sessionPage(Array.from({ length: 10 }, (_, index) => ({ ...sessionFixture, id: String(index), station_name: `Station ${index}` })))
  respond(first); render(<SessionsPage owner={alice} onUnauthorized={onUnauthorized} />); await screen.findByText("Station 0")
  respond(sessionPage([sessionFixture], 10)); fireEvent.click(screen.getByRole("button", { name: "Next page" }))
  await screen.findByText(sessionFixture.station_name)
  expect(fetcher.mock.calls[1][0]).toContain("offset=10")
  expect(screen.getByRole("button", { name: "Next page" })).toBeDisabled()
  vi.spyOn(window, "confirm").mockReturnValue(true)
  fetcher.mockResolvedValueOnce(new Response(null, { status: 204 })); respond(first)
  fireEvent.click(screen.getByRole("button", { name: /Delete session at/ }))
  await screen.findByText("Station 0")
  expect(fetcher.mock.calls[3][0]).toContain("offset=0")
})
it("preserves input on a rejected save and prevents duplicate mutations", async () => {
  respond(sessionPage([])); render(<SessionsPage owner={alice} onUnauthorized={onUnauthorized} />); await screen.findByText("No sessions recorded yet"); fill()
  let resolve!: (response: Response) => void
  fetcher.mockReturnValueOnce(new Promise<Response>(done => { resolve = done }))
  fireEvent.click(screen.getByRole("button", { name: "Save session" }))
  expect(screen.getByRole("button", { name: "Working…" })).toBeDisabled()
  resolve(Response.json({ detail: "SECRET" }, { status: 422 }))
  expect(await screen.findByRole("alert")).toHaveTextContent("not accepted")
  expect(screen.getByLabelText("Station name")).toHaveValue("New recorded station")
  expect(fetcher).toHaveBeenCalledTimes(2)
})
it("cancels an in-flight read on unmount", async () => {
  fetcher.mockReturnValue(new Promise(() => {}))
  const view = render(<SessionsPage owner={alice} onUnauthorized={onUnauthorized} />)
  await waitFor(() => expect(fetcher).toHaveBeenCalledOnce())
  const signal = fetcher.mock.calls[0][1].signal
  view.unmount()
  expect(signal.aborted).toBe(true)
})
it("does not fetch or show functional controls in a production build", () => {
  vi.stubEnv("DEV", false)
  render(<SessionsPage owner={alice} onUnauthorized={onUnauthorized} />)
  expect(screen.getByText(/Session controls are unavailable here/)).toBeVisible()
  expect(screen.queryByRole("button", { name: "Save session" })).not.toBeInTheDocument()
  expect(fetcher).not.toHaveBeenCalled()
})
it("removes records and controls when access is disabled during a delete", async () => {
  respond(); render(<SessionsPage owner={alice} onUnauthorized={onUnauthorized} />); await screen.findByText(sessionFixture.station_name)
  vi.spyOn(window, "confirm").mockReturnValue(true)
  fetcher.mockResolvedValueOnce(Response.json({}, { status: 403 }))
  fireEvent.click(screen.getByRole("button", { name: /Delete session at/ }))
  expect(await screen.findByRole("alert")).toHaveTextContent("local development")
  expect(screen.queryByText(sessionFixture.station_name)).not.toBeInTheDocument()
  expect(screen.queryByRole("button", { name: "Save session" })).not.toBeInTheDocument()
})
it("reports a failed delete without claiming success or dropping the record", async () => {
  respond(); render(<SessionsPage owner={alice} onUnauthorized={onUnauthorized} />); await screen.findByText(sessionFixture.station_name)
  vi.spyOn(window, "confirm").mockReturnValue(true)
  fetcher.mockResolvedValueOnce(Response.json({ detail: "SECRET" }, { status: 503 }))
  fireEvent.click(screen.getByRole("button", { name: /Delete session at/ }))
  expect(await screen.findByRole("alert")).toHaveTextContent("unavailable")
  expect(screen.getByText(sessionFixture.station_name)).toBeVisible()
  expect(screen.queryByText("Session deleted.")).not.toBeInTheDocument()
})

describe("private journal", () => {
  it("describes the journal as private and shows who is signed in", async () => {
    respond(sessionPage([])); render(<SessionsPage owner={alice} onUnauthorized={onUnauthorized} />)
    expect(screen.getByText("Your charging history is private to your account. Entries are manually reported and are not verified charging transactions.")).toBeVisible()
    expect(screen.getByText(/Local development only/)).toBeVisible()
    expect(screen.getByText(alice.email)).toBeVisible()
    expect(screen.queryByText(/shared/i)).not.toBeInTheDocument()
    await screen.findByText("No sessions recorded yet")
  })

  it("sends the session cookie and adds the CSRF header to create and delete only", async () => {
    respond(sessionPage([])); render(<SessionsPage owner={alice} onUnauthorized={onUnauthorized} />)
    await screen.findByText("No sessions recorded yet"); fill()
    fetcher.mockResolvedValueOnce(Response.json(sessionFixture)); respond()
    fireEvent.click(screen.getByRole("button", { name: "Save session" }))
    await screen.findByText(sessionFixture.station_name)
    vi.spyOn(window, "confirm").mockReturnValue(true)
    fetcher.mockResolvedValueOnce(new Response(null, { status: 204 })); respond(sessionPage([]))
    fireEvent.click(screen.getByRole("button", { name: /Delete session at/ }))
    await screen.findByText("Session deleted.")
    const [list, create, , remove] = fetcher.mock.calls
    for (const [, init] of fetcher.mock.calls) expect(init).toMatchObject({ credentials: "same-origin", cache: "no-store" })
    expect(list[1].headers["X-EVCIQ-CSRF"]).toBeUndefined()
    expect(create[1]).toMatchObject({ method: "POST", headers: expect.objectContaining({ "X-EVCIQ-CSRF": "1", "Content-Type": "application/json" }) })
    expect(remove[1]).toMatchObject({ method: "DELETE", headers: expect.objectContaining({ "X-EVCIQ-CSRF": "1" }) })
    expect(JSON.parse(create[1].body)).not.toHaveProperty("user_id")
  })

  it("treats 401 on load as an expired sign-in and shows no records", async () => {
    fetcher.mockResolvedValueOnce(Response.json({ detail: { code: "not_authenticated" } }, { status: 401 }))
    render(<SessionsPage owner={alice} onUnauthorized={onUnauthorized} />)
    await waitFor(() => expect(onUnauthorized).toHaveBeenCalledOnce())
    expect(screen.queryByRole("listitem")).not.toBeInTheDocument()
  })

  it("treats 401 while saving as an expired sign-in", async () => {
    respond(sessionPage([])); render(<SessionsPage owner={alice} onUnauthorized={onUnauthorized} />)
    await screen.findByText("No sessions recorded yet"); fill()
    fetcher.mockResolvedValueOnce(Response.json({ detail: { code: "not_authenticated" } }, { status: 401 }))
    fireEvent.click(screen.getByRole("button", { name: "Save session" }))
    await waitFor(() => expect(onUnauthorized).toHaveBeenCalledOnce())
  })

  it("distinguishes CSRF rejection from a disabled journal", async () => {
    respond(sessionPage([])); render(<SessionsPage owner={alice} onUnauthorized={onUnauthorized} />)
    await screen.findByText("No sessions recorded yet"); fill()
    fetcher.mockResolvedValueOnce(Response.json({ detail: { code: "csrf_rejected" } }, { status: 403 }))
    fireEvent.click(screen.getByRole("button", { name: "Save session" }))
    expect(await screen.findByRole("alert")).toHaveTextContent("cross-site protection")
    expect(screen.getByRole("button", { name: "Save session" })).toBeVisible()
    expect(screen.getByLabelText("Station name")).toHaveValue("New recorded station")
  })

  it.each(["auth_api_disabled", "session_api_disabled"])("hides the journal when access is disabled (%s)", async code => {
    fetcher.mockResolvedValueOnce(Response.json({ detail: { code } }, { status: 403 }))
    render(<SessionsPage owner={alice} onUnauthorized={onUnauthorized} />)
    expect(await screen.findByRole("alert")).toHaveTextContent("turned off")
    expect(screen.queryByRole("button", { name: "Save session" })).not.toBeInTheDocument()
    expect(onUnauthorized).not.toHaveBeenCalled()
  })

  it("discards the previous user's records and in-flight responses when the account changes", async () => {
    let resolveAlice!: (response: Response) => void
    fetcher.mockReturnValueOnce(new Promise<Response>(done => { resolveAlice = done }))
    const view = render(<SessionsPage owner={alice} onUnauthorized={onUnauthorized} />)
    await waitFor(() => expect(fetcher).toHaveBeenCalledOnce())
    const aliceSignal: AbortSignal = fetcher.mock.calls[0][1].signal
    respond(sessionPage([{ ...sessionFixture, id: "bob-1", station_name: "Bob's station" }]))
    view.rerender(<MemoryRouter><SessionsPage owner={bob} onUnauthorized={onUnauthorized} /></MemoryRouter>)
    expect(aliceSignal.aborted).toBe(true)
    expect(await screen.findByText("Bob's station")).toBeVisible()
    resolveAlice(Response.json(sessionPage([{ ...sessionFixture, station_name: "Alice's private station" }])))
    await new Promise(done => setTimeout(done, 20))
    expect(screen.queryByText("Alice's private station")).not.toBeInTheDocument()
    expect(screen.getByText(bob.email)).toBeVisible()
  })

  it("prefills a pending station saved before sign-in, uses it once, and clears it", async () => {
    savePendingStation({ station_name: "Station chosen before sign-in", external_station_id: 77 })
    respond(sessionPage([])); render(<SessionsPage owner={alice} onUnauthorized={onUnauthorized} />)
    await screen.findByText("No sessions recorded yet")
    expect(screen.getByLabelText("Station name")).toHaveValue("Station chosen before sign-in")
    expect(screen.getByLabelText("Open Charge Map station ID (optional)")).toHaveValue("77")
    expect(screen.getByText(/Station details were copied/)).toBeVisible()
    expect(localStorage.getItem(PENDING_STATION_KEY)).toBeNull()
    expect(fetcher.mock.calls.every(([, init]) => init.method === undefined)).toBe(true) // nothing saved automatically
  })

  it("ignores an expired pending station", async () => {
    savePendingStation({ station_name: "Too old", external_station_id: 1 }, Date.now() - 31 * 60 * 1000)
    respond(sessionPage([])); render(<SessionsPage owner={alice} onUnauthorized={onUnauthorized} />)
    await screen.findByText("No sessions recorded yet")
    expect(screen.getByLabelText("Station name")).toHaveValue("")
    expect(localStorage.getItem(PENDING_STATION_KEY)).toBeNull()
  })
})
