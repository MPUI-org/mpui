/** Update checking for MPUI executables (shared by CLI, app window, doctor). */

export interface UpdateCheck {
  current: string;
  latest?: string;
  updateAvailable: boolean;
  /** Set when the check itself failed (offline, rate limited, ...). */
  error?: string;
  checkedAt: string;
}

const RELEASES_URL =
  process.env.MPUI_RELEASES_URL ??
  "https://api.github.com/repos/MPUI-org/mpui/releases";

export function parseVersion(version: string): number[] {
  return version.replace(/^v/i, "").split(".").map((n) => Number(n) || 0);
}

/** True when `candidate` is a strictly newer semver-ish version. */
export function isNewerVersion(candidate: string, current: string): boolean {
  const a = parseVersion(candidate);
  const b = parseVersion(current);
  for (let i = 0; i < 3; i += 1) {
    const diff = (a[i] ?? 0) - (b[i] ?? 0);
    if (diff !== 0) return diff > 0;
  }
  return false;
}

/** Check GitHub releases for a newer MPUI. Never throws. */
export async function checkForUpdate(
  current: string,
  options: { releasesUrl?: string; timeoutMs?: number } = {},
): Promise<UpdateCheck> {
  const checkedAt = new Date().toISOString();
  const url = `${options.releasesUrl ?? RELEASES_URL}/releases/latest`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? 8000);
  try {
    const response = await fetch(url, {
      headers: {
        accept: "application/vnd.github+json",
        "user-agent": `mpui/${current}`,
      },
      signal: controller.signal,
    });
    if (response.status === 404) {
      // No releases published yet — not an error.
      return { current, updateAvailable: false, checkedAt };
    }
    if (!response.ok) {
      return {
        current,
        updateAvailable: false,
        error: `update check failed (${response.status})`,
        checkedAt,
      };
    }
    const data = (await response.json()) as { tag_name?: string };
    const latest = (data.tag_name ?? "").replace(/^v/i, "") || undefined;
    return {
      current,
      latest,
      updateAvailable: latest ? isNewerVersion(latest, current) : false,
      checkedAt,
    };
  } catch (error) {
    return {
      current,
      updateAvailable: false,
      error: (error as Error).message,
      checkedAt,
    };
  } finally {
    clearTimeout(timer);
  }
}
