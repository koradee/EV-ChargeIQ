import { fireEvent, render, screen, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { beforeEach, expect, it, vi } from "vitest"
import PlannerPage from "./PlannerPage"

const fetchMock = vi.fn()
beforeEach(() => { vi.stubGlobal("fetch", fetchMock) })

function calculate() {
  fireEvent.click(screen.getByRole("button", { name: "Calculate estimate" }))
}

it("uses labeled example inputs and calculates only on submission without HTTP requests", async () => {
  const user = userEvent.setup()
  render(<PlannerPage />)
  expect(screen.getByText(/Prefilled values are an example/)).toBeVisible()
  const form = screen.getByRole("form", { name: "Your charging inputs" })
  expect(within(form).getAllByRole("textbox")).toHaveLength(6)
  for (const input of within(form).getAllByRole("textbox")) {
    expect(input).toHaveAccessibleName()
    expect(input).toHaveAccessibleDescription()
    expect(input).toHaveAttribute("inputmode", "decimal")
    expect(input).toHaveClass("min-h-12")
  }
  expect(screen.queryByText("₹480.00")).not.toBeInTheDocument()
  await user.click(screen.getByLabelText("Charging efficiency (%)"))
  await user.keyboard("{Enter}")
  const results = screen.getByRole("status")
  expect(results).toHaveTextContent("36.00 kWh")
  expect(results).toHaveTextContent("40.00 kWh")
  expect(results).toHaveTextContent("1 hour 20 minutes")
  expect(results).toHaveTextContent("₹480.00")
  expect(fetchMock).not.toHaveBeenCalled()
  expect(screen.getByText(/not a prediction of real charging time/)).toBeVisible()
})

it("clears stale results on editing and recalculates only on submission", () => {
  render(<PlannerPage />)
  calculate()
  fireEvent.change(screen.getByLabelText("Electricity tariff (₹/kWh)"), { target: { value: "0" } })
  expect(screen.queryByText("₹480.00")).not.toBeInTheDocument()
  expect(screen.queryByText("₹0.00")).not.toBeInTheDocument()
  expect(screen.getByRole("status")).toHaveTextContent("Results clear whenever an input changes")
  calculate()
  expect(screen.getByRole("status")).toHaveTextContent("₹0.00")
})

it("restores example values and clears the estimate on reset", () => {
  render(<PlannerPage />)
  fireEvent.change(screen.getByLabelText("Battery capacity (kWh)"), { target: { value: "75" } })
  calculate()
  expect(screen.getByRole("status")).toHaveTextContent("45.00 kWh")
  fireEvent.click(screen.getByRole("button", { name: "Reset example" }))
  expect(screen.getByLabelText("Battery capacity (kWh)")).toHaveValue("60")
  expect(screen.getByLabelText("Current charge (%)")).toHaveValue("20")
  expect(screen.getByLabelText("Target charge (%)")).toHaveValue("80")
  expect(screen.getByLabelText("Charger power (kW)")).toHaveValue("30")
  expect(screen.getByLabelText("Electricity tariff (₹/kWh)")).toHaveValue("12")
  expect(screen.getByLabelText("Charging efficiency (%)")).toHaveValue("90")
  expect(screen.queryByText("45.00 kWh")).not.toBeInTheDocument()
  expect(screen.queryByText("₹480.00")).not.toBeInTheDocument()
})

it.each([
  ["Battery capacity (kWh)", "", "finite decimal"],
  ["Battery capacity (kWh)", "0", "greater than 0"],
  ["Current charge (%)", "-1", "between 0 and 100"],
  ["Target charge (%)", "20", "greater than current charge"],
  ["Charger power (kW)", "0", "greater than 0"],
  ["Electricity tariff (₹/kWh)", "-1", "zero or greater"],
  ["Charging efficiency (%)", "101", "at most 100"],
  ["Charger power (kW)", "30kW", "finite decimal"],
])("reports an accessible error for %s", (label, value, message) => {
  render(<PlannerPage />)
  const input = screen.getByLabelText(label)
  fireEvent.change(input, { target: { value } })
  calculate()
  expect(screen.getByRole("alert")).toHaveTextContent("Review the highlighted fields")
  expect(input).toHaveAttribute("aria-invalid", "true")
  expect(input).toHaveAccessibleDescription(expect.stringContaining(message))
  expect(input).toHaveFocus()
  expect(screen.queryByText("₹480.00")).not.toBeInTheDocument()
  fireEvent.click(screen.getByRole("button", { name: "Reset example" }))
  expect(screen.queryByRole("alert")).not.toBeInTheDocument()
})

it("shows a numerical-range error instead of Infinity", () => {
  render(<PlannerPage />)
  fireEvent.change(screen.getByLabelText("Charger power (kW)"), { target: { value: "0.00000000000000000001" } })
  calculate()
  expect(screen.getByRole("alert")).toHaveTextContent("numerical range")
  expect(screen.queryByText("Infinity")).not.toBeInTheDocument()
})

it("displays sub-minute durations explicitly", () => {
  render(<PlannerPage />)
  fireEvent.change(screen.getByLabelText("Target charge (%)"), { target: { value: "20.01" } })
  calculate()
  expect(screen.getByRole("status")).toHaveTextContent("Less than 1 minute")
})
