import { createHash } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";

/** Resumable, checksum-verified file downloads. */

export interface DownloadProgress {
  receivedBytes: number;
  totalBytes?: number;
}

export interface DownloadOptions {
  expectedSha256?: string;
  onProgress?: (progress: DownloadProgress) => void;
  /** Continue a previously interrupted download when a .part file exists. */
  resume?: boolean;
  fetchFn?: typeof fetch;
}

export interface DownloadResult {
  path: string;
  sha256: string;
  bytes: number;
}

export class ChecksumError extends Error {
  constructor(
    readonly expected: string,
    readonly actual: string,
    file: string,
  ) {
    super(
      `Checksum mismatch for ${file}: expected ${expected}, got ${actual}`,
    );
  }
}

export async function hashFile(file: string): Promise<string> {
  const hash = createHash("sha256");
  await pipeline(createReadStream(file), hash);
  return hash.digest("hex");
}

export async function downloadFile(
  url: string,
  dest: string,
  options: DownloadOptions = {},
): Promise<DownloadResult> {
  const fetchFn = options.fetchFn ?? globalThis.fetch.bind(globalThis);
  await fs.mkdir(path.dirname(dest), { recursive: true });

  const partFile = `${dest}.part`;
  const resume = options.resume !== false;
  let existingBytes = 0;
  if (resume) {
    try {
      existingBytes = (await fs.stat(partFile)).size;
    } catch {
      existingBytes = 0;
    }
  } else {
    await fs.rm(partFile, { force: true });
  }

  const headers: Record<string, string> = {};
  if (existingBytes > 0) headers.Range = `bytes=${existingBytes}-`;

  const response = await fetchFn(url, { headers });
  if (!response.ok && response.status !== 206) {
    throw new Error(`Download failed (${response.status}) for ${url}`);
  }

  // If the server ignored the Range header, start over.
  const append = existingBytes > 0 && response.status === 206;
  if (!append && existingBytes > 0) existingBytes = 0;

  const lengthHeader = response.headers.get("content-length");
  const contentLength = lengthHeader ? Number(lengthHeader) : undefined;
  const totalBytes =
    contentLength && Number.isFinite(contentLength)
      ? contentLength + (append ? existingBytes : 0)
      : undefined;

  if (!response.body) {
    throw new Error(`Empty response body for ${url}`);
  }

  const out = createWriteStream(partFile, { flags: append ? "a" : "w" });
  let receivedBytes = existingBytes;

  const source = Readable.fromWeb(
    response.body as unknown as import("node:stream/web").ReadableStream,
  );
  source.on("data", (chunk: Buffer) => {
    receivedBytes += chunk.length;
    options.onProgress?.({ receivedBytes, totalBytes });
  });

  await pipeline(source, out);

  const sha256 = await hashFile(partFile);
  if (options.expectedSha256) {
    const expected = options.expectedSha256.toLowerCase();
    if (sha256 !== expected) {
      await fs.rm(partFile, { force: true });
      throw new ChecksumError(expected, sha256, path.basename(dest));
    }
  }

  await fs.rm(dest, { force: true });
  await fs.rename(partFile, dest);
  return { path: dest, sha256, bytes: receivedBytes };
}
