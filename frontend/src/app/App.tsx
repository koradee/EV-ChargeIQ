import { BrowserRouter, Route, Routes } from "react-router"
import AppLayout from "@/components/layout/AppLayout"
import HomePage from "@/pages/HomePage"
import StationsPage from "@/pages/StationsPage"
import PlannerPage from "@/pages/PlannerPage"
import SessionsPage from "@/pages/SessionsPage"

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
