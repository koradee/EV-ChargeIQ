// Matches backend/app/schemas/charging_session.py. Decimal amounts travel as strings.
export type SessionInput = {
  station_name: string
  charged_at: string
  energy_kwh: string
  duration_minutes: number
  total_cost_inr: string
  notes: string | null
  external_station_id: number | null
}
export type ChargingSession = SessionInput & { id: string; created_at: string; updated_at: string }
export type SessionPage = { sessions: ChargingSession[]; count: number; limit: number; offset: number }
