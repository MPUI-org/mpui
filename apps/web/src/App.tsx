import { useEffect, useMemo, useState } from "react";
import type { CatalogIndex, PlatformId } from "@mpui/core/browser";
import { AppCard } from "./components/AppCard";
import { SelectionPanel } from "./components/SelectionPanel";
import { catalog, categoriesOf } from "./catalog";
import { buildBundle, downloadBundle } from "./bundle";
import { detectWebTarget, platformLabels } from "./platform";

const REPO_URL = "https://github.com/MPUI-org/mpui";
const CATALOG_REPO_URL = "https://github.com/MPUI-org/mpui-catalog";

export default function App() {
  const [index, setIndex] = useState<CatalogIndex | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<string | null>(null);
  const detected = useMemo(() => detectWebTarget(), []);
  const [platform, setPlatform] = useState<PlatformId>(detected.platform);
  const [selected, setSelected] = useState<Set<string>>(new Set());

  useEffect(() => {
    catalog
      .getIndex()
      .then(setIndex)
      .catch((e: unknown) =>
        setError(e instanceof Error ? e.message : String(e)),
      );
  }, []);

  const toggle = (id: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const categories = useMemo(
    () => (index ? categoriesOf(index) : []),
    [index],
  );

  const filtered = useMemo(() => {
    if (!index) return [];
    const q = query.trim().toLowerCase();
    return index.apps.filter((app) => {
      if (category && !app.categories.includes(category)) return false;
      if (!q) return true;
      return [app.id, app.name, app.description, app.vendor ?? ""]
        .join(" ")
        .toLowerCase()
        .includes(q);
    });
  }, [index, query, category]);

  const selectedIds = useMemo(() => [...selected], [selected]);

  return (
    <div className="page">
      <header className="header">
        <div className="brand">
          <span className="brand__logo" aria-hidden="true">
            ▲
          </span>
          <span className="brand__name">MPUI</span>
          <span className="brand__tag">Multi Platform Universal Installer</span>
        </div>
        <nav className="header__nav">
          <a href={REPO_URL}>GitHub</a>
          <a href={CATALOG_REPO_URL}>Catalog</a>
        </nav>
      </header>

      <section className="hero">
        <h1>
          Pick your apps.
          <br />
          Install them all at once.
        </h1>
        <p className="hero__sub">
          MPUI downloads each installer once, verifies its checksum, caches it
          for offline re-installs, and runs everything silently — on Windows,
          macOS and Linux.
        </p>
        <div className="tabs" role="tablist" aria-label="Target platform">
          {(Object.keys(platformLabels) as PlatformId[]).map((p) => (
            <button
              key={p}
              role="tab"
              aria-selected={p === platform}
              className={`tab${p === platform ? " tab--active" : ""}`}
              onClick={() => setPlatform(p)}
            >
              {platformLabels[p]}
              {p === detected.platform && (
                <span className="tab__hint">detected</span>
              )}
            </button>
          ))}
        </div>
      </section>

      <section className="toolbar">
        <input
          className="search"
          type="search"
          placeholder="Search apps…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <div className="chips">
          <button
            className={`chip${category === null ? " chip--active" : ""}`}
            onClick={() => setCategory(null)}
          >
            All
          </button>
          {categories.map((c) => (
            <button
              key={c}
              className={`chip${category === c ? " chip--active" : ""}`}
              onClick={() => setCategory(c)}
            >
              {c}
            </button>
          ))}
        </div>
      </section>

      <main className="content">
        {error && (
          <div className="state state--error">
            <strong>Could not load the app catalog.</strong>
            <p>{error}</p>
          </div>
        )}
        {!error && !index && (
          <div className="state">Loading app catalog…</div>
        )}
        {index && filtered.length === 0 && (
          <div className="state">No apps match your filters.</div>
        )}
        <div className="grid">
          {filtered.map((entry) => (
            <AppCard
              key={entry.id}
              entry={entry}
              selected={selected.has(entry.id)}
              targetPlatform={platform}
              onToggle={toggle}
            />
          ))}
        </div>
      </main>

      <footer className="footer">
        <p>
          MPUI is open source (MIT). Code:{" "}
          <a href={REPO_URL}>github.com/MPUI-org/mpui</a> · App catalog:{" "}
          <a href={CATALOG_REPO_URL}>github.com/MPUI-org/mpui-catalog</a>
        </p>
      </footer>

      <SelectionPanel
        selectedIds={selectedIds}
        platform={platform}
        onDownloadBundle={() =>
          downloadBundle(buildBundle("MPUI selection", selectedIds))
        }
      />
    </div>
  );
}
