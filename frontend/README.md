# EV ChargeIQ frontend

React, TypeScript, Vite, Tailwind CSS v4, and shadcn/ui. The station explorer at
`/stations` uses the existing FastAPI station search API. The `/planner` route
calculates charging estimates locally. Both use the shared navigation and layout.

## Development

Start FastAPI on `http://127.0.0.1:8000` using the instructions in
[backend/README.md](../backend/README.md). Keep the Open Charge Map key exclusively
in the backend environment.

In a second terminal, from the repository root:

```powershell
Set-Location frontend
npm ci
npm run dev
```

Open the local URL Vite prints, then navigate to Find Stations. The browser sends
relative `/api/stations` requests. Vite forwards `/api` to `http://127.0.0.1:8000`
without changing the path. For a different development backend, copy
`.env.example` to `.env.local`, change `API_PROXY_TARGET`, and restart Vite. This
setting is read by the dev server and is not a browser API URL.

Never put the Open Charge Map key or other backend secrets in frontend files or `VITE_` variables. No backend
contract, CORS, or authentication changes are needed for the same-origin proxy.

## Search behavior

- The empty city/place field is the default. Select **Find location**, explicitly
  choose one of up to five matches, then select **Search stations**. No match is
  automatically selected. Editing the query cancels pending geocoding and clears
  its selection. Unicode names are supported; add a state/country for ambiguity.
- Advanced Search switches to manual coordinates. Pune coordinates (18.5204,
  73.8567) are prefilled and labeled as an example, not the user's location.
  Switching back requires a fresh place selection. No device/IP geolocation runs.
- Station search submits the active mode's coordinates and radius, with a fixed limit of
  20. Latitude accepts -90 to 90, longitude -180 to 180, and radius greater than
  0 through 100 km. Inputs are validated before requesting.
- No fetching on keystrokes or automatic polling. The submit button is disabled
  during a request; Cancel search aborts it so another query can be submitted.
- The search hook aborts superseded requests and unmounting requests, blocks
  duplicate in-flight queries, and ignores late responses even if abort is ignored
  by a transport. Browser cancellation may not stop provider work already started
  by the backend.
- Retry last search repeats the failed query, even if the editable inputs have
  changed. Results always label the submitted search center and radius.
- Cards display supplied names, addresses, operators, connectors/power, point
  counts, distance, provider status, source, and expandable license text. Missing
  details are labeled as not provided. No stations are invented as a fallback.
  Since Phase 10A cards also show the highest reported power and a number that
  matches the station's map marker (see [Filtering and sorting](#filtering-and-sorting-stations-phase-10a)).
- Provider-reported status does not establish real-time charger availability.
  There is no live occupancy, guaranteed pricing, or waiting-time estimate.

### Filtering and sorting stations (Phase 10A)

After a search, a **Filters** panel narrows and orders the stations that were
returned. Everything runs in the browser on the last response
(`features/stations/lib/stationFilters.ts`, `features/stations/lib/stationSorting.ts`).
No filter, sort or reset change sends another request; a live check confirmed
one `/api/stations` request per search.

**Connector type** (multi-select, OR):
- The options come from the returned stations, with a count of how many
  stations have each type. Nothing is hard-coded, so CCS1 or Bharat DC-001
  appear only when a result actually has them.
- Open Charge Map titles are grouped into familiar names: "CCS (Type 2)" →
  CCS2, "Type 2 (Socket Only/Tethered)" → Type 2, and similarly for CCS1,
  CHAdeMO, Bharat AC/DC-001, GB/T, Type 1 (J1772) and IEC 60309. Anything else
  keeps the provider's wording (trimmed), for example "Type M".
- Missing titles, the literal "Unknown", and stations without any connector
  list fall under **Type not reported**.
- Selecting several types shows stations with **any** of them. Selecting none
  means all types.
- A selected type that a new search lacks stays listed with a count of 0, so
  it can be cleared. Filters carry over between searches.

**Reported charging power** (one choice): Any power, Up to 22 kW, Above 22 kW,
50 kW and above, 100 kW and above.
- The value used is the provider-reported maximum of each connection, not a
  guaranteed charging speed.
- Only values above 0 count. Missing, zero or malformed values are unknown:
  they never match a power range and are never treated as 0 kW. Cards still
  show any provider value as reported.

**Type and power are matched on the same connection.** A station with CCS2 at
60 kW and Type 2 at 7.4 kW does **not** match "Type 2 + 50 kW and above".

**Provider-reported status** (one choice), from Open Charge Map's wording:

| Wording | Shown as |
|---|---|
| Operational | Reported operational |
| Partly Operational | Reported partly operational (included in the operational filter) |
| Not Operational, Temporarily Unavailable, Planned, Removed | Reported non-operational |
| No status, or "Unknown" | Status unknown |

Status is never shown as real-time availability: even an automated "Currently
Available" status is shown only as reported operational.

**Sort** (deterministic, never mutates the response):
- **Nearest first** (default).
- **Highest reported power:** while a connector or power filter is active,
  only matching connections count.
- **Name (A–Z):** case- and accent-insensitive, numbers in natural order.

Unknown values always sort last, and ties go to the nearer station, then the
provider's original order.

**The list and the map show the same stations.** Hidden stations lose their
markers. Marker numbers follow the list order, and each card shows its
marker's number. A selected station that a filter hides is deselected, its
popup closes, and it stays unselected when the filter is removed. The map is
never re-created; it re-frames on the remaining stations or keeps a still-visible
selection centred.

**The summary** reads, for example, "8 of 20 returned stations match your
filters". When the provider returned its limit (20), it also says more
stations may exist within the radius and that filters apply only to these
results. With no matches, the list explains that filters only narrow the
returned stations and offers **Clear all filters**.

**Layout and accessibility:**
- Below 1024 px the filter groups sit behind a **Filters** button, which shows
  the active count ("Filters, 2 active").
- Sorting and **Clear all filters** stay visible, and every control is at
  least 44 px tall.
- Connector options are toggle buttons (`aria-pressed`). Power and status are
  native radio groups (arrow keys work), and sorting is a native `<select>`.

Tests: `lib/stationFilters.test.ts` and `lib/stationSorting.test.ts` (matching
rules, unknown values, ordering) and `StationsPage.filters.test.tsx` (UI,
counts, the map in sync, selection clearing, keyboard, mobile toggle, no extra
requests, the journal handoff, and quick successive clicks).

### Place search configuration and limits

Configure `VITE_MAPTILER_API_KEY` in ignored `frontend/.env.local` with your
authorized **public browser MapTiler key**. It may be the same authorized public
key used for the basemap, but must be set explicitly: credentials are never
extracted from `VITE_MAP_STYLE_URL`. Never use an administrative token or Open
Charge Map key. Restart Vite after configuration changes. Production needs this
value at build time and a rebuild when it changes. All `VITE_` values are public.

Restrict the key's allowed HTTP origins to the local hosts and production domains
you actually use. Origin restrictions mitigate misuse, not disclosure. Confirm
the account plan permits your intended use, remaining request quota, and origin
restrictions in the MapTiler dashboard before live verification or deployment.
A working basemap alone does not prove geocoding access or available quota.

The typed client directly calls MapTiler's documented
`/geocoding/{encoded-query}.json` endpoint with `autocomplete=false` and `limit=5`.
It sends no IP proximity parameter or user credentials/cookies. Queries accept
2–120 Unicode characters after trimming and reject control characters. Matching
places are searched worldwide. Response longitude/latitude pairs are validated
and converted to named fields before using the unchanged `/api/stations` client.
The location label is frontend display context and is not sent to FastAPI.

Requests have a 10-second timeout, cancellation, stale-response protection,
duplicate prevention, sanitized errors, and explicit retry. HTTP 429 displays a
wait-before-retrying message; no automatic retries or polling occur. Cancellation
does not guarantee that a request already received by the provider is unbilled.
Missing configuration leaves manual coordinate search available.

Search text and network information reach MapTiler when the user submits a place
search or retries it. No persistent search history or location database is added.
MapTiler/OSM attribution remains visible, including when the basemap is unavailable.
Geocoding goes directly from the browser; no new proxy/backend endpoint, SDK, or
dependency is introduced. Permit `https://api.maptiler.com` in deployment CSP
`connect-src` if a CSP is used. Existing production `/api` routing still applies
to Open Charge Map station discovery; Vite's proxy only works in development.

Direct geocoding is billed per API request, sharing account request allowance
with third-party map tile traffic. Published Free limits and paid prices can
change; Free is restricted to noncommercial use and commercial R&D, not general
commercial production. Account quota exhaustion can also affect basemap service.
Do not assume a public key grants unlimited requests or a particular account plan.
No general per-second geocoding allowance was confirmed during planning; handle
rate limiting and consult the provider/account for applicable limits.

References: [REST API](https://docs.maptiler.com/cloud/api/geocoding/),
[key restrictions](https://docs.maptiler.com/guides/developer/credentials/api-key/),
[pricing](https://www.maptiler.com/cloud/pricing/),
[terms, including proxy restrictions](https://www.maptiler.com/terms/cloud/),
[privacy](https://www.maptiler.com/privacy-policy/).

Phase 8B verification uses mocked geocoding/station responses in automated tests
and real Edge browser checks. The browser basemap is a synthetic background style,
so these checks verify MapLibre interaction but do not establish live street/label
rendering or Indian geocoding accuracy. Live geocoding was not attempted: the
explicit geocoding key was absent at inspection and the user requested mocked
verification. Account plan, remaining quota, and allowed origins remain unverified.

Validation on November 8, 2026: 215 frontend tests and 138 backend tests passed,
including nine PostgreSQL checks in the dedicated test database. ESLint,
`tsc -b`, and the production build passed; npm audit reported zero vulnerabilities.
Headless Edge checks at 320, 375, 768, 1024, and 1440 px covered Unicode place
input, explicit selection, station coordinates, result labels, Advanced Search,
map/card selection, session handoff, empty results, and rate-limit retry. No
horizontal overflow or uncaught browser exceptions were observed. Production
checks confirmed the missing-key fallback and no session form/API requests.
The existing large MapLibre chunk warning and backend TestClient/httpx deprecation
warning remain. These checks are not a screen-reader or cross-browser certification.

## Interactive station map (Phase 4C)

MapLibre GL JS is the only new runtime dependency. It and its CSS load in a
separate chunk after the first completed station search, not on unrelated pages.
The map uses the same completed response as the cards; panning and zooming never
request station data. The current UI limit of 20 also bounds station marker count.
The last completed response is retained, hidden during subsequent requests, so
the same map instance survives searches, errors, retries, and cancellation.

Desktop shows cards and map side by side. Mobile has List / Map buttons. Select
**Show on map** on a card or select a numbered marker to highlight both, center
the map, and open details. Marker buttons and card buttons support the keyboard;
closing details clears the shared selection. The map resizes when revealed and
when its container changes size. Search fitting includes the center, the radius
bounds, and returned station coordinates, with padding and zoom limits. The blue
dot is the supplied search center, never a detected user location.

Stations with missing/invalid coordinates remain in the list and have no marker.
The Mercator map supports latitudes up to approximately +/-85.051129 degrees;
polar station positions are omitted from the map, and polar search centers are
clamped to its edge with a visible explanation. Antimeridian fitting keeps nearby
stations together. API distance is from the search center, not driving distance
or travel time. Map errors leave cards and search controls usable.

### Basemap setup: MapTiler Cloud

No demo tiles, borrowed keys, or default public tile service are used. Until a
style URL is configured, Map view explains that the basemap is unavailable and
the station list still works. **Production basemap setup remains required.**

1. Create a MapTiler Cloud account and select a plan suitable for your deployment.
   Its current free plan covers noncommercial use and commercial research and
   development, not a production commercial service. Review the current account
   quotas and overage rates before deploying. With MapLibre, tile requests count
   against the provider's third-party-library usage limits; panning can request
   additional tiles. There is no promise of unlimited/free production usage.
2. Create a dedicated **browser/public map key**, restricted to your development
   and production HTTP origins. Never use an administrative/secret token or the
   backend Open Charge Map key here. All `VITE_` values are visible in browser
   assets and requests.
3. Choose an authorized MapTiler style (including a dark custom style if desired)
   and copy its MapLibre style URL into untracked `frontend/.env.local`:

   ```dotenv
   VITE_MAP_STYLE_URL=https://api.maptiler.com/maps/streets-v4/style.json?key=YOUR_PUBLIC_MAP_KEY
   ```

   This is a documented style endpoint with a placeholder, not a working key.
   Restart Vite after changing it. In production set `VITE_MAP_STYLE_URL` during
   `npm run build` and rebuild when it changes. Do not commit `.env.local` or keys.
4. Keep MapLibre's expanded source attribution visible. For MapTiler styles the
   UI also displays its linked logo, including on free accounts. MapTiler and
   OpenStreetMap text credits come from the style sources. Open Charge Map
   station attribution is displayed separately in cards, popups, and map caption.
5. Check your deployed site's CSP and network permissions: style, tile, glyph,
   sprite, and logo URLs must be permitted. The MapLibre worker is explicitly
   imported with Vite's `?worker&url` and registered through `setWorkerUrl()` before
   map creation. Vite serves it from the local frontend origin in development and
   emits a hashed worker asset in production. Serve that asset as JavaScript from
   the same frontend origin and allow `worker-src 'self'` in your CSP; do not route
   worker asset requests to the SPA HTML fallback or an unrelated CDN origin.
   Validate WebGL support, allowed origins, quota, and attribution in a real
   browser. No production basemap or tile connectivity was verified in this phase.

MapLibre 6.16.0's default worker lookup resolves `maplibre-gl-worker.mjs` relative
to its runtime module URL. Vite's dependency optimization and production chunking
relocate that module, so the default lookup points to a file that was not emitted
beside it. This causes `Worker failed to load` even when style and sprite requests
succeed. The explicit worker import fixes the asset graph without changing the
MapTiler style, API key, worker pool, or map interactions. No manual worker copy or
Vite proxy exception is required. See the
[official MapLibre Vite setup](https://maplibre.org/maplibre-gl-js/docs/).

A different authorized MapLibre style can be supplied through the same variable,
but its licensing, attribution, browser-safe authentication, and hosting/CORS
requirements must be checked for that provider. Source attribution is retained;
the extra MapTiler logo is automatically used for `api.maptiler.com` style URLs.

Provider references reviewed October 31, 2026:
[MapLibre integration](https://docs.maptiler.com/maplibre/),
[API keys and origin restrictions](https://docs.maptiler.com/guides/developer/credentials/api-key/),
[attribution](https://docs.maptiler.com/guides/map-design/attribution/add-attribution/),
[terms](https://www.maptiler.com/terms/cloud/),
[current plans and usage limits](https://www.maptiler.com/cloud/pricing/).

## Production API routing

**Vite's development proxy is not part of `npm run build`.** Build the frontend
and serve `dist/` behind a host that routes `/api/*` to FastAPI while preserving
that path and its query string. Keep the frontend and API on the same public
origin. The backend URL is deployment configuration; the React app continues to
call `/api/stations` unchanged.

A configurable Nginx example is in [deploy/nginx.conf.template](deploy/nginx.conf.template).
On your deployment host, copy the built assets into `/usr/share/nginx/html`, set
`BACKEND_UPSTREAM` to the backend origin (for example `http://backend:8000`, without
a trailing slash) and `MAP_ORIGIN` to the map provider origin, and render the template:

```sh
export BACKEND_UPSTREAM=http://backend:8000
export MAP_ORIGIN=https://api.maptiler.com
envsubst '${BACKEND_UPSTREAM} ${MAP_ORIGIN}' < deploy/nginx.conf.template > /etc/nginx/conf.d/default.conf
nginx -t
```

Only substitute those two; preserve Nginx variables such as `$uri`, `$host` and
`$scheme`. Since Phase 9F the template also:

- **Sets a Content-Security-Policy for the app:** `'self'` scripts and styles,
  with no inline or eval'd code. Map tiles, styles, sprites, glyphs and
  geocoding are allowed only from `MAP_ORIGIN`. MapLibre's worker loads from a
  same-origin file.
- **Adds standard security headers:** `X-Content-Type-Options`,
  `Referrer-Policy: strict-origin-when-cross-origin` (which keeps MapTiler
  origin-restricted keys working), `Permissions-Policy`, `X-Frame-Options` and
  `Cross-Origin-Opener-Policy`.
- **Sends HSTS on HTTPS only.**
- **Forwards the public `Host`, `X-Forwarded-For` and `X-Forwarded-Proto`** for
  the backend's trusted-proxy checks; see `PRODUCTION_READINESS.md`.

The CSP was verified in a real browser against a production build served with
exactly these headers: maps, tiles, fonts, geocoding, sign-in, the journal and
account pages all worked, with no CSP violations. Nginx itself was not run. Adapt the document root, ports, CA certificate path, and TLS
termination to your host. For an HTTPS backend, use a trusted certificate; the
template enables upstream TLS verification. Keep provider credentials in FastAPI,
not Nginx or the frontend. The template has not been deployed or validated against
a running Nginx instance in this phase.

For other hosting providers, configure an equivalent server-side rewrite/proxy:
`/api/*` goes to the backend **before** the SPA fallback; other application paths
such as `/stations` serve `index.html`. Confirm direct URL navigation works.
`npm run preview` is a local build inspection tool, not the production API router.
If the host mistakenly returns HTML for `/api/stations`, the UI reports an invalid
response rather than treating it as station data. A separate browser API origin
would require an explicit client/CORS design change; it is not configured here.

## Charging Planner (Phase 5)

Open `/planner` or choose **Charging Planner** in the header. Enter usable battery
capacity in kWh, current and target charge percentages, assumed charger power in
kW, your electricity tariff in INR/kWh, and charging efficiency. Select
**Calculate estimate** (or submit with Enter). Results appear immediately in the
browser, with no loading request. Editing any input clears the results until you
calculate again. **Reset example** restores all six example values and clears
results and errors. Nothing is persisted.

The prefilled 60 kWh / 20% / 80% / 30 kW / INR12 per kWh / 90% values are an
illustration, not known vehicle specifications, a station's power, or a live tariff.

### Formulas

```text
battery_energy_kwh = battery_capacity_kwh * (target_soc - current_soc) / 100
input_energy_kwh   = battery_energy_kwh / (efficiency_percent / 100)
duration_hours     = input_energy_kwh / charger_power_kw
cost_inr           = input_energy_kwh * tariff_inr_per_kwh
```

For the example: **36.00 kWh** added to the battery, **40.00 kWh** drawn from the
charger, **1 hour 20 minutes** idealized duration, and **₹480.00** estimated
electricity cost. Calculations retain JavaScript number precision; only display
values are rounded. Energy and INR cost use two decimal places. Time is rounded
to the nearest whole minute with hour carry; positive durations below one minute
display **Less than 1 minute**.

### Assumptions and validation

Duration is an idealized constant-power estimate, not a prediction of actual
charging time. Actual time can be longer due to battery charging curves, vehicle
power limits, temperature, and charger behavior. Efficiency is a single assumed
value for the entire session. Cost uses only the entered energy tariff, excluding
session/parking fees and additional taxes or charges. There is no telemetry,
hardware connection, station-specific power lookup, real-time tariff access,
backend endpoint, or external API call for this calculator.

Capacity and charger power must be positive; current charge is 0–100%; target
must exceed current charge and be at most 100%; tariff is nonnegative; efficiency
must be greater than 0 and at most 100%. The form accepts plain decimal notation
with a period (including fractional values), trims surrounding whitespace, and
rejects blanks, non-finite values, exponent/hexadecimal notation, grouping commas,
and unit suffixes. Invalid values are not clamped.

No arbitrary upper capacity, power, or tariff limits are imposed. Values and
derived results must remain finite and representable. Numerical underflow of a
positive result is rejected, as are durations whose rounded minute count exceeds
JavaScript's maximum safe integer (9,007,199,254,740,991). These are numerical
safeguards, not EV specification limits.

Unit tests cover formulas, precision, validation, zero tariff, 100% efficiency,
duration formatting, and numerical extremes. Planner interaction tests cover
accessible labels/errors, keyboard submission, reset, clearing stale results,
and the absence of network requests. Run them with the frontend commands below.
Planner desktop/mobile verification was completed during Phase 7 in Edge at
320, 375, 768, 1024, and 1440 px. DOM tests alone do not verify rendered layout.

## My Charging Sessions (Phase 6B)

`/sessions`, linked as **My Sessions**, records manually entered charging details.
It uses relative `/api/sessions` requests through the existing Vite development
proxy; there are no new dependencies or frontend credentials. The backend access
guard is unchanged and remains authoritative.

Session controls and requests are available only in Vite development mode on
`localhost`, `127.0.0.1`, or `[::1]`. Production builds (including `vite preview`)
and non-local hosts show an informational page without fetching records or
rendering create/delete controls. This UI restriction is not authentication.
Do not publicly expose the Vite development server or session backend, including
through a tunnel or proxy. Do not enable the backend session API in production.

For local use, follow [backend setup](../backend/README.md) to configure PostgreSQL,
apply Alembic migrations, and explicitly enable the existing development-only
backend settings. Start FastAPI on loopback, then run `npm run dev` here and visit
`http://localhost:5173/sessions` (use the port Vite reports). The default `/api`
proxy targets `http://127.0.0.1:8000`; keep its target local. A `403` response
explains disabled access and hides session controls and previously displayed
records. Never change the backend guard to make a public deployment work.

The page lists ten records per page in backend newest-charging-date order.
The API supplies a page count, not a total: a full final page may be followed by
an empty page. Previous/Next and Refresh make this explicit. Offset pagination
can shift during concurrent changes. Successful creation refreshes page one;
deletion refreshes the current page, or the previous page when its last record
was deleted. Deletion uses the browser's accessible native confirmation dialog.

Energy and cost are sent as decimal strings, never calculated from inferred
tariffs. The form enforces the documented backend bounds (including 3 decimal
places for energy and 2 for cost); backend validation remains authoritative.
The date/time input uses the browser's local timezone and sends an ISO timestamp
with `Z`. Displayed dates are labeled local time and show the browser timezone.
Skipped daylight-saving times are rejected; repeated hours select the browser's
earlier occurrence. No custom timezone selection is provided.

Requests are cancelled on unmount; list refreshes cancel stale reads. Mutations
are locked against duplicate submissions and are never automatically retried.
Cancellation or a network failure cannot undo a server-side commit: refresh and
check the list before repeating a save. Form data is kept on failed saves and
is not persisted in local storage. Error responses never display raw server
bodies. Since Phase 9D the journal requires a signed-in account and shows only
that account's records (see [Accounts and private journal](#accounts-and-private-journal-phase-9d)).
Entries are manually reported, not verified charging transactions. There is no
editing.

Session component/API tests mock HTTP responses and cover list/create/delete,
confirmation, validation, local time, pagination, failures/retry, disabled access,
production UI restrictions, and cancellation. Phase 7 additionally verified the
live local frontend-to-PostgreSQL flow using a disposable record; the component
tests themselves remain mocked and do not establish live persistence.

### Station-to-journal journey (Phase 6C)

The homepage now describes **Find a station → optionally estimate charging →
charge outside the application → record the completed session**. The planner
remains an independent, optional calculator; its estimates are never recorded
as actual measurements.

On local development hosts, station cards offer **Record a charge here**. This
navigates to `/sessions` with the selected station name and Open Charge Map ID
in React Router state. Both values can be reviewed and edited before submission.
Absent/invalid IDs stay blank and optional; missing or overlong listing names
stay blank for the driver to enter. No station lookup, new API, or database
schema change is introduced. Router state supplies unverified convenience values,
not proof that charging occurred. It does not include planner estimates.

Charging start date/time, energy added to the battery, duration, actual reported
total payment, and optional notes must still be entered manually. Field hints
distinguish battery energy from electricity drawn at the charger and explain
that payment is the driver's reported amount including applicable fees. No
record is created until **Save session** is explicitly submitted and validated.
The source notice and prefill clear after a successful save. Opening `/sessions`
directly without station state, or using **My Sessions** in navigation, opens a
blank form. A browser history entry may retain its station context. No draft
or measured value is saved to browser storage or added to URL parameters; since
Phase 9D only the public station name and ID may be held for up to 30 minutes
while you sign in (see [Station handoff](#station-handoff-through-sign-in)).

The station action uses the same local-development check as the sessions page;
production builds hide the action. The backend guard and disabled-access
handling are unchanged. The homepage's journal link leads to the informational
page in production, without fetching records or exposing recording controls.

Phase 6C verification: 169 frontend tests passed, lint and production build passed;
backend regression tests passed 129 with 9 PostgreSQL tests skipped because
`TEST_DATABASE_URL` was not configured. A real headless Edge browser verified
station-card navigation, station prefill, blank measured fields, editing,
validation, explicit submission, list refresh, and deletion with mocked API
responses. Screenshots were inspected at desktop/mobile sizes; session pages
had no horizontal overflow at 320, 390, 768, and 1440 px widths. Homepage and
station-card mobile overflow checks also passed. Production preview verified
the absent recording action/form and no session API requests. These checks do
not establish live PostgreSQL persistence, basemap connectivity, or coverage of
every browser/device. The existing MapLibre bundle-size warning remains.

## Accounts and private journal (Phase 9D)

> **Status:** local development only. Sign-in, registration and the private
> journal work with the Vite development server on `localhost` and a backend
> that has its development-only APIs enabled. Production builds show an
> "Accounts aren't available here yet" page and make no account requests,
> unless they were built with `VITE_ACCOUNTS_ENABLED=true` (Phase 9F). That
> flag only changes what the UI offers; the backend still decides access, and
> keeps production authentication off unless `AUTH_PRODUCTION_ENABLED=true`.
> Public authentication is **not** available. Since Phase 9E there is password
> recovery, password change and account deletion (see
> [Account lifecycle](#account-lifecycle-phase-9e)). Real email delivery has not
> been tested with a live provider.

### Routes

| Route | What it does |
|---|---|
| `/login` | Sign in. Already signed-in visitors go straight to their return path. |
| `/register` | Create an account, then a "Check your email" page. |
| `/verify-email#token=…` | Confirms the address from the emailed link. |
| `/sessions` | The private journal. Requires a signed-in, verified account. |
| `/`, `/stations`, `/planner` | Unchanged and public. They keep working even when accounts are unavailable. |

### How it works

- **No credentials in JavaScript.**
  - The backend sets an HttpOnly, `SameSite=Strict` session cookie, which the
    browser sends automatically on same-origin requests
    (`credentials: "same-origin"`).
  - The app never reads, stores or logs passwords, cookies or tokens.
  - The signed-in user's id and email live only in React state.
- **One shared request helper.** `src/lib/http.ts` handles every API call:
  - no caching;
  - `Accept: application/json`;
  - `X-EVCIQ-CSRF: 1` on every `POST` and `DELETE`;
  - only the HTTP status, the backend's `detail.code` and `Retry-After` reach
    the UI; server messages are never shown;
  - cancelled requests stay cancelled instead of being reported as errors.
- **Sign-in state.** `features/auth/AuthProvider.tsx` calls
  `GET /api/auth/me` once at startup; StrictMode's double mount reuses the same
  request. The outcome becomes one of these states:

  | Outcome | State | What the user sees |
  |---|---|---|
  | `401` | signed out | **Sign in** and **Create account** |
  | `403` | accounts disabled | no sign-up promises |
  | network error, `503` or malformed reply | unknown | a retry button; never treated as signed out |
  | production build | unavailable | nothing; no request is made |

  Every sign-in, sign-out and expiry advances an identity counter, so a slow
  earlier response can never restore a previous user.
- **Protected routes.** `RequireAuth` renders the journal only for a confirmed
  user.
  - While checking, it shows "Checking your sign-in…" and nothing private.
  - Anonymous visitors are redirected to `/login` with a return path.
  - After sign-out, visitors go home.
- **Return paths.** Only `/`, `/stations`, `/planner` and `/sessions` are
  accepted, by exact match, from router state or `?returnTo=`. Anything else
  falls back to `/sessions`, which also prevents redirect loops. Rejected
  examples:
  - external URLs and `//host`;
  - backslash and encoded variants;
  - query strings;
  - the auth pages themselves.
- **Login.**
  - Email (`autocomplete="username"`) and password (`current-password`) fields,
    with a show/hide toggle. Paste and password managers both work.
  - Double-submit is prevented.
  - Wrong passwords and unknown accounts get one generic message.
  - Unverified accounts get a resend button.
  - Rate limits show the `Retry-After` wait.
  - A **Forgot password?** link leads to `/forgot-password` (Phase 9E).
- **Registration.**
  - Fields: email, password and confirmation (`new-password`).
  - The 15–128 character rule is explained in plain words and counted the same
    way as the backend (Unicode NFKC). There are no composition rules and no
    `maxlength` truncation.
  - Success always shows the same "Check your email" page, which offers a
    resend, so it never reveals whether an address is already registered.
  - Passwords are cleared from state after submission.
- **Email verification.** The token arrives in the URL fragment, which
  browsers never send to servers. The page:
  - reads it once and immediately replaces the history entry to remove it;
  - keeps it only in memory and submits it once (StrictMode-safe);
  - never renders, stores or logs it;
  - lets a network failure be retried with the same token while the tab stays
    open;
  - offers a new link when the token is rejected as invalid, expired or reused.

  It never signs you in automatically.
- **Header.**
  - Signed out: **Sign in** and **Create account**. Create account is hidden
    between 768 and 1279 px so the navigation stays on one line; it is still
    in the mobile menu and on the sign-in page.
  - Signed in: an account menu with the email, **My Sessions**, **Sign out** and
    **Sign out of all devices**. Escape closes it and returns focus, and a click
    outside also closes it. It works on desktop and inside the mobile menu.
  - While the check is loading, a fixed-size placeholder prevents layout shift.

### Private journal

- The page says: "Your charging history is private to your account. Entries
  are manually reported and are not verified charging transactions." It keeps
  the local-development notice and shows who is signed in.
- Create, list, pagination, delete, validation, decimal and date handling are
  unchanged. `POST` and `DELETE` carry the CSRF header.
- **401** means the sign-in has expired. The app clears its sign-in state, and
  you are sent to `/login` with "Your session has ended" and a return path back
  to the journal.
- **403** `csrf_rejected` explains the origin problem and keeps your form.
  Other 403 codes (`session_api_disabled`, `auth_api_disabled`) hide the
  journal.
- All private state is keyed by the account id. Switching accounts or signing
  out unmounts it and aborts in-flight requests, so one user's records can't
  reappear for another.

### Station handoff through sign-in

**Record a charge here** → (sign in or register if needed) → `/sessions` with
the station prefilled → you enter the measured values → **Save session**.

- When already signed in, the station travels in React Router state.
- Because a verification email link may open a new tab, the click also stores
  a pending station in `localStorage` (`evciq.pendingStation`). It holds only
  the public station name, its Open Charge Map ID and a timestamp.
- It is validated on every read: exact keys, sane values, at most 30 minutes
  old. It is removed once the journal uses it, when it expires, when it is
  invalid, and on sign-out.
- Nothing is saved until you submit the form.

### Browser storage rules

| Stored in the browser | Never stored in the browser |
|---|---|
| The pending station (public name and ID, at most 30 minutes) | Passwords, session cookies (HttpOnly, unreadable), auth or verification tokens, password hashes, charging records, or the user's identity |

Tests assert these rules.

### Local setup

1. Configure the backend as described in
   [backend/README.md](../backend/README.md#charging-session-ownership-phase-9c),
   using a database migrated to `0003` and these settings:
   - `APP_ENV=development`
   - `ENABLE_DEV_SESSION_API=true`
   - `ENABLE_DEV_AUTH_API=true`
   - `AUTH_APP_ORIGIN=http://localhost:5173`
   - your own `AUTH_RATE_LIMIT_SECRET`
   - `AUTH_EMAIL_ADAPTER=dev_outbox`
2. Run `npm run dev` and open **`http://localhost:5173`**, not
   `127.0.0.1:5173`. The CSRF check compares the browser's Origin with
   `AUTH_APP_ORIGIN` exactly.
3. Register. Then open the newest file in `backend/.dev-outbox/` and open its
   `http://localhost:5173/verify-email#token=…` link in the same browser.
4. Sign in. The journal shows only your records.

During development Vite's own dev server adds a CORS header for localhost
origins. The backend itself grants no CORS.

### Tests

The tests mock `fetch` with a small router (`src/test/api.ts`) and render the
real routes and provider in StrictMode (`src/test/authFixture.tsx`):

| File | Covers |
|---|---|
| `src/lib/http.test.ts` | Request headers, credentials and caching; error codes; `Retry-After`; network, malformed and cancelled requests |
| `features/auth/lib/authLib.test.ts` | The return-path allowlist (including open-redirect attempts), fragment tokens, password length |
| `features/auth/api/auth.test.ts` | Endpoint contracts, payload validation, error messages |
| `features/auth/AuthProvider.test.tsx` | Single startup check under StrictMode, 401/403/network/503, retry, sign-in and sign-out, stale responses, storage |
| `LoginPage`, `RegisterPage` and `VerifyEmailPage` tests | Autocomplete, visibility toggles, validation, double submit, generic errors, resend, rate limits, redirects, token cleanup, StrictMode |
| `app/AuthJourney.test.tsx` | Protected redirect, no flash of private content, checking and error states, expiry, sign-out, account switching, station handoff through sign-in and through registration in a new tab, no secrets in storage or the console |
| `app/layout/AppHeader.test.tsx` | Signed-out, loading, disabled and production states; account menu keyboard and outside-click behavior; sign out everywhere; failed sign-out; mobile menu |
| `features/sessions/SessionsPage.test.tsx` | All earlier journal tests, plus the CSRF header, 401 and 403 handling, account switching with aborted requests, and pending-station prefill and expiry |

**Live browser check (2026-12-14).** This ran in the built-in browser against a
real backend and a **disposable** PostgreSQL schema in `ev_chargeiq_test`,
which was dropped afterwards. The application database was not touched. One
full pass covered:

- a real coordinate station search;
- **Record a charge here** → redirect to sign-in, with the pending station
  stored;
- registration with validation and focus handling;
- the dev-outbox link opened in a new tab: one verification request, the token
  removed from the address bar, history and the DOM;
- a wrong password, then a successful sign-in;
- `/sessions` with the station prefilled and the pending data cleared;
- an explicit save (`201`);
- a server-side session deletion → redirect with "Your session has ended";
- a `?returnTo=//evil.example` sign-in landing on `/sessions`;
- the account menu, including Escape and focus return;
- sign-out from the mobile menu: the server then returned `401`, and storage
  was empty.

There was no horizontal overflow at 320, 375, 768, 1024 or 1440 px. The header
fits on one row at 1024 and 1440 px; at 768 px the four navigation links wrap,
as they did before Phase 9D. The only console errors were the browser's own
network log lines for expected `401` responses.

## Account lifecycle (Phase 9E)

| Route | What it does |
|---|---|
| `/forgot-password` | Takes an email address and always shows the same "Check your email" message, whether or not the address has an account. Explains rate limits; links back to sign-in. |
| `/reset-password#token=…` | Reads the token once, removes it from the address bar and history straight away, and keeps it only in memory. It is never rendered, stored or logged, and is sent only when you submit. Asks for a new password and confirmation, each with show/hide. A network failure keeps the token so you can retry in the same tab; a rejected link offers a new one. Never signs you in. |
| `/account` (protected) | Shows your email and verification date. Has three sections: **Change password**, **Sign out of all devices**, and a separate red **Delete account** danger zone. |

- **Change password:** asks for the current password plus a new one and its
  confirmation. On success, every session is revoked; the app clears all
  private state and sends you to sign in with "Your password was changed…".
- **Delete account:** requires your current password and typing `DELETE`; the
  button stays disabled until both are entered. The page explains that the
  journal is deleted permanently and that older backups are not affected.
  Only after the server confirms (204) does the app sign out and show "Your
  account and its charging history were deleted."
- **Unknown results:** if the server can't be reached, a change or deletion is
  never reported as successful. The page says the result is unknown.
- **Expired or changed sessions:** a 401 or 409 response ends the session and
  sends you to sign in.
- **The account menu** links to **Account settings**.

Tests: `PasswordRecovery.test.tsx`, `AccountPage.test.tsx`, and additions to
the login, provider, API and header tests.

**Live check (2026-12-15).** This ran against a disposable backend and schema
(`127.0.0.1:5174`, separate from your real localhost session). One pass went:

1. register, verify and sign in;
2. record a charge;
3. change the password (a wrong current password was rejected first) and sign
   in again; the old password was refused;
4. forgot password, then reset; the token was removed from the address bar
   and the page;
5. sign in with the reset password;
6. delete the account.

A second disposable user's account and record, and a legacy archive row, were
unchanged afterwards (same SHA-256 digests). There was no horizontal overflow
on `/account`, `/forgot-password` or `/reset-password` at 320, 375, 768, 1024 or
1440 px.

## Validation commands

```powershell
npm test
npm run lint
npm run build
npm audit
```

`npm run test:watch` starts interactive test watch mode. Vitest, jsdom, React
Testing Library, its DOM peer, user-event, and jest-dom were added as development
only dependencies because the repository previously had no frontend test runner.
They test API parsing and errors, rendering, null/missing fields, keyboard
submission, validation, loading, empty results, retry, cancellation, and stale
response protection. All HTTP requests in these tests are mocked; they do not
contact FastAPI or Open Charge Map and do not prove live connectivity.

Map tests mock MapLibre and cover valid/invalid coordinates, empty results,
card/marker synchronization, mobile view switching, resizing, map reuse, load
failures, and cleanup. Existing station search tests remain in the suite. No
automated test fetches real station data or basemap tiles.

Desktop/mobile and live map-interaction checks were completed in the Phase 7
audit described below. jsdom tests check DOM behavior and accessibility attributes,
not WebGL, rendered tiles, layout, or overflow. Production proxy and basemap
configuration must also be verified in the chosen hosting environment. Vite
reports a large map chunk: MapLibre is deliberately lazy-loaded; the warning is
not suppressed.

## Phase 7 audit and targeted polish

The audit preserved the existing feature scope and backend guard. Changes:

- Replaced vague homepage headline/HTML title with the actual purpose.
- Removed a fixed body minimum width that caused horizontal scrolling when a
  desktop scrollbar reduced the available width at a 320 px viewport.
- Made station name and charging date/time fields full-width, shortened session
  hints and notices, and moved detailed energy/time assumptions into an accessible
  disclosure. Validation failures now also announce an error summary.
- Reduced session-card spacing, made notes expandable, and hid pagination for
  short first pages. Save/delete restores keyboard focus to the results heading.
- Kept map popups inside the map at every requested viewport, rounded popup
  distances to two decimal places, and restored focus to the selected marker
  after closing details. A basemap that finishes after the loading timeout now
  clears that warning; actual map errors still retain their warning.
- Tightened session API response checks to reject out-of-contract numeric values.
- Removed unused template assets, `App.css`, and `ComingSoon.tsx` after confirming
  they had no consumers. No application dependencies or database tables were added.

Validation: **179 frontend tests**, ESLint, TypeScript (via build), and the Vite
production build passed. `npm audit` reported zero vulnerabilities. The backend
passed **138 tests**, including real PostgreSQL integration/migration tests in the
dedicated test database. A PyPI release-metadata vulnerability check covered all
37 installed Python packages; only the local pip 25.0.1 installer had reported
advisories. The local installer was upgraded to 26.3 and its advisory check was
clear; application dependency pins were unchanged. This is a known-advisory check,
not a guarantee that dependencies contain no vulnerabilities.
The configured credentials and common token patterns were checked against 147
Git-history blobs with no matches. Local environment files are ignored, and the
application's local database login is not a PostgreSQL superuser. These targeted
checks do not replace a full independent security review.

Real Edge browser checks used live Open Charge Map, MapTiler styles/tiles and the
locally enabled FastAPI/PostgreSQL API. They verified search, basemap streets and
labels, marker/popup selection, prefill, planner estimates/reset, and creation,
retrieval and confirmed deletion of a unique disposable session. Only the audit
record was deleted; a database check confirmed zero audit records remained.
All pages were checked at **320, 375, 768, 1024, and 1440 px**, with no horizontal
overflow after the fix and map popup bounds checked at all five widths. Screenshots
were reviewed before/after and kept outside the repository. Production preview
showed no session form and made no session API requests at all five widths.

Keyboard/focus behavior, error announcements, labels, touch targets and
reduced-motion handling were reviewed. This is not a formal WCAG certification
or cross-browser/device guarantee. The large lazy-loaded MapLibre chunk and the
backend's existing TestClient deprecation warning remain. No public deployment,
provider-key origin restrictions, TLS/proxy hardening, or external rate limiting
was verified. Session recording remains unauthenticated local-development data.

References: [Vite server proxy](https://vite.dev/config/server-options#server-proxy)
and [Vitest](https://vitest.dev/guide/).
