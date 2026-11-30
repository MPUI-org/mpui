/** Renderer-side types for the API exposed by the desktop preload script. */

interface MpuiDesktopApi {
  doctor(): Promise<{
    node: string;
    platform: string;
    arch: string;
    commands: Record<string, boolean>;
  }>;
  search(query: string): Promise<
    Array<{
      id: string;
      name: string;
      description: string;
      platforms: string[];
    }>
  >;
  cacheList(): Promise<
    Array<{
      id: string;
      version: string;
      sizeBytes: number;
      cachedAt: string;
    }>
  >;
  install(bundle: unknown): Promise<{ items: unknown[] }>;
}

interface Window {
  mpui?: MpuiDesktopApi;
}
