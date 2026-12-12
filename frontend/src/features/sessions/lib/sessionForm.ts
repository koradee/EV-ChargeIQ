import type { SessionInput } from "@/features/sessions/types"

export type SessionFields = Record<keyof SessionInput, string>
export const emptySession: SessionFields = { station_name: "", charged_at: "", energy_kwh: "", duration_minutes: "", total_cost_inr: "", notes: "", external_station_id: "" }
export function parseSession(values: SessionFields): { input?: SessionInput; errors: Partial<SessionFields> } {
  const errors: Partial<SessionFields> = {}
  if (!values.station_name.trim() || values.station_name.length > 200) errors.station_name = "Enter a station name of 1–200 characters."
  const date = new Date(values.charged_at)
  const parts = values.charged_at.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/)
  if (!parts || !Number.isFinite(date.getTime()) || [date.getFullYear(), date.getMonth() + 1, date.getDate(), date.getHours(), date.getMinutes()].some((value, index) => value !== Number(parts[index + 1]))) errors.charged_at = "Enter a valid local date and time (not a skipped daylight-saving time)."
  if (!/^\d{1,9}(\.\d{1,3})?$/.test(values.energy_kwh) || Number(values.energy_kwh) <= 0) errors.energy_kwh = "Enter positive kWh, up to 9 whole digits and 3 decimal places."
  if (!/^\d{1,10}(\.\d{1,2})?$/.test(values.total_cost_inr)) errors.total_cost_inr = "Enter a nonnegative INR amount, up to 10 whole digits and 2 decimal places."
  for (const key of ["duration_minutes", "external_station_id"] as const) {
    if (key === "external_station_id" && values[key] === "") continue
    if (!/^\d+$/.test(values[key]) || Number(values[key]) < 1 || Number(values[key]) > 2147483647) errors[key] = "Enter a whole number from 1 to 2147483647."
  }
  if (values.notes.length > 2000) errors.notes = "Use no more than 2000 characters."
  if (Object.keys(errors).length) return { errors }
  return { errors, input: { ...values, charged_at: date.toISOString(), duration_minutes: Number(values.duration_minutes), external_station_id: values.external_station_id ? Number(values.external_station_id) : null, notes: values.notes || null } }
}
export function formatSessionTime(value: string) {
  return new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(new Date(value))
}
