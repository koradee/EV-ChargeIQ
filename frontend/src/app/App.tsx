import { BrowserRouter, Route, Routes } from "react-router"
import AppLayout from "@/app/layout/AppLayout"
import HomePage from "@/features/home/HomePage"
import StationsPage from "@/features/stations/StationsPage"
import PlannerPage from "@/features/planner/PlannerPage"
import SessionsPage from "@/features/sessions/SessionsPage"

export default function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route element={<AppLayout />}>
          <Route index element={<HomePage />} />
          <Route path="stations" element={<StationsPage />} />
          <Route path="planner" element={<PlannerPage />} />
          <Route path="sessions" element={<SessionsPage />} />
        </Route>
      </Routes>
    </BrowserRouter>
  )
}
