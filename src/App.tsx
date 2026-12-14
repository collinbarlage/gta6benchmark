import { DEV_MODE } from "./lib/env";
import { Link, useLocation } from "./lib/router";
import { Leaderboard } from "./pages/Leaderboard";
import { Privacy } from "./pages/Privacy";
import { Submit } from "./pages/Submit";

const NAV = [
  { to: "/", label: "Leaderboard" },
  { to: "/submit", label: "Submit" },
  { to: "/privacy", label: "Privacy" },
];

export function App() {
  const { pathname } = useLocation();
  const page =
    pathname === "/submit" ? <Submit /> : pathname === "/privacy" ? <Privacy /> : pathname === "/" ? <Leaderboard /> : <NotFound />;

  return (
    <div className="flex min-h-dvh flex-col bg-zinc-950 text-zinc-200">
      {DEV_MODE && (
        <div className="bg-amber-400 px-4 py-1.5 text-center text-xs font-semibold text-zinc-950">
          DEV MODE: duplicate posts allowed, no rate limit. Rows are tagged <code>source: "dev"</code>; remove them with{" "}
          <code>npm run purge:dev</code>.
        </div>
      )}
      <header className="border-b border-zinc-800/80 bg-zinc-950/80 backdrop-blur">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-4 py-3">
          <Link to="/" className="text-lg font-extrabold tracking-tight">
            <span className="bg-gradient-to-r from-pink-500 to-orange-400 bg-clip-text text-transparent">gta6</span>
            <span className="text-white">benchmark</span>
          </Link>
          <nav className="flex gap-1 text-sm">
            {NAV.map((n) => (
              <Link
                key={n.to}
                to={n.to}
                aria-current={pathname === n.to ? "page" : undefined}
                className={`rounded-md px-3 py-1.5 font-medium transition ${
                  pathname === n.to ? "bg-zinc-800 text-white" : "text-zinc-400 hover:text-white"
                }`}
              >
                {n.label}
              </Link>
            ))}
          </nav>
        </div>
      </header>

      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-8">{page}</main>

      <footer className="border-t border-zinc-800/80 text-xs text-zinc-500">
        <div className="mx-auto flex max-w-6xl flex-col gap-2 px-4 py-6 sm:flex-row sm:justify-between">
          <p>
            Community-submitted hardware telemetry only. No game files are hosted or linked here. Not affiliated with
            Rockstar Games or Take-Two Interactive.
          </p>
          <p className="flex gap-4">
            <Link to="/privacy" className="hover:text-zinc-300">
              Privacy
            </Link>
            <Link to="/privacy#delete" className="hover:text-zinc-300">
              Delete my data
            </Link>
          </p>
        </div>
      </footer>
    </div>
  );
}

function NotFound() {
  return (
    <div className="py-20 text-center">
      <p className="text-zinc-400">Page not found.</p>
      <Link to="/" className="link mt-2 inline-block">
        Back to the leaderboard
      </Link>
    </div>
  );
}
