import { useState } from "react";
import type { PlatformId } from "@mpui/core/browser";
import {
  bootstrapFileName,
  bootstrapScript,
  bundleFileName,
  cliCommand,
  downloadTextFile,
} from "../bundle";
import { platformLabels } from "../platform";

interface SelectionPanelProps {
  selectedIds: string[];
  platform: PlatformId;
  onDownloadBundle: () => void;
}

async function copyToClipboard(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

export function SelectionPanel({
  selectedIds,
  platform,
  onDownloadBundle,
}: SelectionPanelProps) {
  const [copied, setCopied] = useState<string | null>(null);
  const count = selectedIds.length;

  const flash = async (key: string, text: string) => {
    if (await copyToClipboard(text)) {
      setCopied(key);
      setTimeout(() => setCopied(null), 1500);
    }
  };

  const command = cliCommand(selectedIds);
  const script = bootstrapScript(selectedIds, platform);
  const fileName = bundleFileName({
    schemaVersion: 1,
    name: "mpui-selection",
    apps: [],
  });

  return (
    <div className={`panel${count > 0 ? " panel--active" : ""}`}>
      <div className="panel__inner">
        <div className="panel__summary">
          <strong>
            {count === 0 ? "No apps selected" : `${count} app${count === 1 ? "" : "s"} selected`}
          </strong>
          <span className="panel__target">
            for {platformLabels[platform]}
          </span>
        </div>

        {count > 0 && (
          <>
            <div className="panel__actions">
              <button className="btn btn--primary" onClick={onDownloadBundle}>
                Download bundle
              </button>
              <button className="btn" onClick={() => flash("cmd", command)}>
                {copied === "cmd" ? "Copied!" : "Copy install command"}
              </button>
              <button
                className="btn"
                onClick={() =>
                  downloadTextFile(bootstrapFileName(platform), script)
                }
              >
                Download script
              </button>
            </div>

            <details className="panel__details">
              <summary>How it works</summary>
              <p>
                The bundle (<code>{fileName}</code>) is a small JSON file listing
                your apps. Install everything in one go with the MPUI CLI — each
                installer is downloaded once, checksum-verified and cached in{" "}
                <code>~/.mpui/cache</code> for fast offline re-installs:
              </p>
              <pre className="panel__code">{command}</pre>
              <p>
                Or run the generated bootstrap script on{" "}
                {platformLabels[platform]}:
              </p>
              <pre className="panel__code">{script}</pre>
            </details>
          </>
        )}
      </div>
    </div>
  );
}
