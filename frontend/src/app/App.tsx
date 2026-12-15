import { BrowserRouter, Route, Routes } from "react-router"
import AppLayout from "@/app/layout/AppLayout"
import HomePage from "@/features/home/HomePage"
import StationsPage from "@/features/stations/StationsPage"
import PlannerPage from "@/features/planner/PlannerPage"
import SessionsPage, { SessionsUnavailable } from "@/features/sessions/SessionsPage"
import { clearPendingStation } from "@/features/sessions/lib/sessionStation"
import { AccountsUnavailable } from "@/features/auth/components/AuthUi"
import AccountPage from "@/features/auth/pages/AccountPage"
import ForgotPasswordPage from "@/features/auth/pages/ForgotPasswordPage"
import ResetPasswordPage from "@/features/auth/pages/ResetPasswordPage"
import AuthProvider from "@/features/auth/AuthProvider"
import RequireAuth from "@/features/auth/components/RequireAuth"
import LoginPage from "@/features/auth/pages/LoginPage"
import RegisterPage from "@/features/auth/pages/RegisterPage"
import VerifyEmailPage from "@/features/auth/pages/VerifyEmailPage"

export function AppRoutes() {
  return (
    <Routes>
      <Route element={<AppLayout />}>
        <Route index element={<HomePage />} />
        <Route path="stations" element={<StationsPage />} />
        <Route path="planner" element={<PlannerPage />} />
        <Route path="login" element={<LoginPage />} />
        <Route path="register" element={<RegisterPage />} />
        <Route path="verify-email" element={<VerifyEmailPage />} />
        <Route path="forgot-password" element={<ForgotPasswordPage />} />
        <Route path="reset-password" element={<ResetPasswordPage />} />
        <Route path="account" element={
          <RequireAuth unavailable={<AccountsUnavailable />}>
            {({ user }) => <AccountPage user={user} />}
          </RequireAuth>
        } />
        <Route path="sessions" element={
          <RequireAuth unavailable={<SessionsUnavailable />}>
            {({ user, expireSession }) => <SessionsPage owner={user} onUnauthorized={expireSession} />}
          </RequireAuth>
        } />
      </Route>
    </Routes>
  )
}

export default function App() {
  return (
    <BrowserRouter>
      {/* Signing out also forgets any station chosen for a pending journal entry. */}
      <AuthProvider onSignedOut={clearPendingStation}>
        <AppRoutes />
      </AuthProvider>
    </BrowserRouter>
  )
}
