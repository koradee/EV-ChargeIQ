import { useLocation } from "react-router"

/** Shows the current path so tests can assert redirects. */
export default function LocationProbe() {
  const location = useLocation()
  return <div data-testid="location">{location.pathname}{location.search}{location.hash}</div>
}
