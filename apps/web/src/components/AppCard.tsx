import type { CatalogAppEntry, PlatformId } from "@mpui/core/browser";
import { platformLabels } from "../platform";

interface AppCardProps {
  entry: CatalogAppEntry;
  selected: boolean;
  targetPlatform: PlatformId;
  onToggle: (id: string) => void;
}

export function AppCard({
  entry,
  selected,
  targetPlatform,
  onToggle,
}: AppCardProps) {
  const version = entry.versions?.[targetPlatform];
  const supported = entry.platforms.includes(targetPlatform);

  return (
    <label
      className={[
        "card",
        selected ? "card--selected" : "",
        supported ? "" : "card--unsupported",
      ]
        .filter(Boolean)
        .join(" ")}
    >
      <input
        type="checkbox"
        className="card__check"
        checked={selected}
        disabled={!supported}
        onChange={() => onToggle(entry.id)}
      />
      <div className="card__body">
        <div className="card__title">
          <span>{entry.name}</span>
          {version && <span className="card__version">v{version}</span>}
        </div>
        {entry.vendor && <div className="card__vendor">{entry.vendor}</div>}
        <p className="card__desc">{entry.description}</p>
        <div className="card__badges">
          {entry.platforms.map((platform) => (
            <span
              key={platform}
              className={`badge${platform === targetPlatform ? " badge--active" : ""}`}
            >
              {platformLabels[platform]}
            </span>
          ))}
          {entry.categories.slice(0, 2).map((category) => (
            <span key={category} className="badge badge--cat">
              {category}
            </span>
          ))}
        </div>
      </div>
    </label>
  );
}
