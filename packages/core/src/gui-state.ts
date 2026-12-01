import type { MpuiEvent } from "./events.js";

/**
 * GUI installer state: a pure, testable reducer that turns engine events into
 * a serializable state document. The GUI front-ends (native window on
 * Windows, browser page elsewhere) poll the document and render it.
 */

export type GuiAppPhase =
  | "waiting"
  | "resolving"
  | "downloading"
  | "installing"
  | "done"
  | "failed"
  | "skipped";

export interface GuiAppStatus {
  id: string;
  name: string;
  phase: GuiAppPhase;
  message?: string;
}

export interface GuiState {
  title: string;
  phase: "waiting" | "installing" | "done";
  apps: GuiAppStatus[];
  /** 0..100 */
  overallPercent: number;
  /** One-line status shown under the progress bar. */
  message: string;
  ok: boolean;
}

export interface GuiFinishItem {
  id: string;
  name: string;
  status: "installed" | "skipped" | "failed";
  message?: string;
}

export class GuiStateTracker {
  private readonly apps: GuiAppStatus[];
  private phase: "waiting" | "installing" | "done" = "waiting";
  private message = "Preparing…";
  private ok = true;

  constructor(
    readonly title: string,
    apps: { id: string; name?: string }[],
  ) {
    this.apps = apps.map((app) => ({
      id: app.id,
      name: app.name ?? app.id,
      phase: "waiting",
    }));
  }

  /** Move from the ready state to actively working. */
  begin(message = "Starting…"): void {
    this.phase = "installing";
    this.message = message;
  }

  private find(id: string | undefined): GuiAppStatus | undefined {
    return this.apps.find((app) => app.id === id);
  }

  apply(event: MpuiEvent): void {
    switch (event.type) {
      case "resolve": {
        const app = this.find(event.app);
        if (app && app.phase === "waiting") app.phase = "resolving";
        this.message = `Resolving ${event.app}…`;
        break;
      }
      case "cache-hit": {
        const app = this.find(event.app);
        if (app) app.message = "using cached installer";
        break;
      }
      case "download-start": {
        const app = this.find(event.app);
        if (app) {
          app.phase = "downloading";
          app.message = "downloading";
        }
        this.message = `Downloading ${event.app}…`;
        break;
      }
      case "download-progress": {
        const app = this.find(event.app);
        if (app && event.totalBytes) {
          const pct = Math.round((event.receivedBytes / event.totalBytes) * 100);
          app.message = `downloading ${pct}%`;
        }
        break;
      }
      case "download-done": {
        const app = this.find(event.app);
        if (app) app.message = "downloaded";
        break;
      }
      case "install-start": {
        const app = this.find(event.app);
        if (app) {
          app.phase = "installing";
          app.message = `installing (${event.method})`;
        }
        this.message = `Installing ${event.app}…`;
        break;
      }
      case "elevation-required": {
        const app = this.find(event.app);
        if (app) {
          app.phase = "installing";
          app.message = "waiting for admin approval (UAC)";
        }
        this.message = "Waiting for administrator approval (UAC prompt)…";
        break;
      }
      case "install-done": {
        const app = this.find(event.app);
        if (app) {
          app.phase = "done";
          app.message = "installed";
        }
        break;
      }
      case "step-failed":
      case "error": {
        const message = event.message;
        const app = this.find("app" in event ? event.app : undefined);
        if (app) {
          app.phase = "failed";
          app.message = message;
        }
        this.ok = false;
        this.message = message;
        break;
      }
      case "warn":
        this.message = event.message;
        break;
      default:
        break;
    }
  }

  finish(items: GuiFinishItem[]): void {
    for (const item of items) {
      const app = this.find(item.id);
      if (!app) continue;
      app.phase =
        item.status === "installed"
          ? "done"
          : item.status === "skipped"
            ? "skipped"
            : "failed";
      app.message = item.message ?? item.status;
      if (item.status === "failed") this.ok = false;
    }
    this.phase = "done";
    this.message = this.ok ? "All apps installed." : "Finished with errors.";
  }

  get state(): GuiState {
    const terminal = this.apps.filter((app) =>
      ["done", "failed", "skipped"].includes(app.phase),
    ).length;
    return {
      title: this.title,
      phase: this.phase,
      apps: this.apps.map((app) => ({ ...app })),
      overallPercent:
        this.apps.length === 0
          ? 100
          : Math.round((terminal / this.apps.length) * 100),
      message: this.message,
      ok: this.ok,
    };
  }
}
