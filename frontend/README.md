# EV ChargeIQ frontend

React, TypeScript, Vite, Tailwind CSS v4, and shadcn/ui. The station explorer at
`/stations` uses the existing FastAPI station search API. The shared navigation,
home page, and planner are preserved.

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

Never put the provider key in frontend files or `VITE_` variables. No backend
contract, CORS, or authentication changes are needed for the same-origin proxy.

## Search behavior

- Pune coordinates (18.5204, 73.8567) are prefilled and labeled as an example,
  not the user's location. There is no geolocation or automatic initial request.
- Search submits manually entered coordinates and radius, with a fixed limit of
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
- Provider-reported status does not establish real-time charger availability.
  There is no live occupancy, guaranteed pricing, waiting-time estimate, or map.

## Production API routing

**Vite's development proxy is not part of `npm run build`.** Build the frontend
and serve `dist/` behind a host that routes `/api/*` to FastAPI while preserving
that path and its query string. Keep the frontend and API on the same public
origin. The backend URL is deployment configuration; the React app continues to
call `/api/stations` unchanged.

A configurable Nginx example is in [deploy/nginx.conf.template](deploy/nginx.conf.template).
On your deployment host, copy the built assets into `/usr/share/nginx/html`, set
`BACKEND_UPSTREAM` to the backend origin (for example `http://backend:8000`, without
a trailing slash), and render the template:

```sh
export BACKEND_UPSTREAM=http://backend:8000
envsubst '${BACKEND_UPSTREAM}' < deploy/nginx.conf.template > /etc/nginx/conf.d/default.conf
nginx -t
```

Only substitute `BACKEND_UPSTREAM`; preserve Nginx variables such as `$uri` and
`$proxy_host`. Adapt the document root, ports, CA certificate path, and TLS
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

## Validation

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

Desktop/mobile visual browser verification remains outstanding. jsdom tests check
DOM behavior and accessibility attributes, not real layout or overflow. Production
proxy configuration must also be verified in the chosen hosting environment.

References: [Vite server proxy](https://vite.dev/config/server-options#server-proxy)
and [Vitest](https://vitest.dev/guide/).
