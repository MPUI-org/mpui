/** Typed events emitted by the MPUI engine while resolving/installing. */

export type MpuiEvent =
  | { type: "resolve"; app: string }
  | { type: "cache-hit"; app: string; path: string }
  | { type: "download-start"; app: string; url: string }
  | {
      type: "download-progress";
      app: string;
      url: string;
      receivedBytes: number;
      totalBytes?: number;
    }
  | { type: "download-done"; app: string; path: string; sha256: string }
  | { type: "verify-failed"; app: string; expected: string; actual: string }
  | { type: "install-start"; app: string; method: string }
  | { type: "install-done"; app: string; exitCode: number }
  | { type: "elevation-required"; app: string }
  | { type: "step-start"; index: number; kind: string; detail: string }
  | { type: "step-done"; index: number; kind: string }
  | { type: "step-failed"; index: number; kind: string; message: string }
  | { type: "warn"; message: string }
  | { type: "error"; app?: string; message: string };

export type MpuiEventHandler = (event: MpuiEvent) => void;

export const noopEventHandler: MpuiEventHandler = () => {};
