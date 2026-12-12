import type { ChargingSession } from "@/features/sessions/types"
export const sessionFixture: ChargingSession = {
  id: "31a275d9-e620-40a0-a3c7-f2fa67cbd005", station_name: "Pune receipt entry",
  charged_at: "2026-11-01T05:00:00Z", energy_kwh: "36.125", duration_minutes: 80,
  total_cost_inr: "480.25", notes: "Receipt saved", external_station_id: 42,
  created_at: "2026-11-01T06:00:00Z", updated_at: "2026-11-01T06:00:00Z",
}
export function sessionPage(sessions = [sessionFixture], offset = 0) {
  return { sessions, count: sessions.length, limit: 10, offset }
}
