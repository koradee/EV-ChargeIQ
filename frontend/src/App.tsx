
function App() {
  return (
    <main className="flex min-h-screen items-center justify-center px-6">
      <div className="max-w-xl text-center">
        <span className="rounded-full border border-teal-500/30 bg-teal-500/10 px-4 py-2 text-sm font-medium text-teal-300">
          EV ChargeIQ
        </span>

        <h1 className="mt-8 text-5xl font-bold tracking-tight text-white">
          Smarter EV Charging
        </h1>

        <p className="mt-5 text-lg text-slate-400">
          Discover charging stations, plan charging sessions,
          and manage charging operations in one platform.
        </p>

        <button className="mt-8 rounded-xl bg-teal-400 px-6 py-3 font-semibold text-slate-950 transition hover:bg-teal-300">
          Get Started
        </button>
      </div>
    </main>
  )
}

export default App
