import { z } from "zod";

/**
 * MPUI manifest schema (schemaVersion 1).
 *
 * A manifest describes one installable application and where MPUI can obtain
 * a silent installer for every supported platform/architecture combination.
 * Manifests live in the catalog repository and are fetched as YAML from
 * raw.githubusercontent.com.
 */

export const MANIFEST_SCHEMA_VERSION = 1;

export const platformIds = ["windows", "macos", "linux"] as const;
export type PlatformId = (typeof platformIds)[number];

export const archIds = ["x64", "arm64", "universal"] as const;
export type ArchId = (typeof archIds)[number];

/** Formats that can be installed directly from a downloaded file. */
export const fileFormats = [
  "exe",
  "msi",
  "msix",
  "appx",
  "dmg",
  "pkg",
  "deb",
  "rpm",
  "appimage",
  "archive",
] as const;

/** Formats that delegate to the platform's package manager. */
export const managerFormats = ["winget", "brew", "flatpak", "snap"] as const;

export const artifactFormats = [...fileFormats, ...managerFormats] as const;
export type ArtifactFormat = (typeof artifactFormats)[number];

const sha256Regex = /^[a-fA-F0-9]{64}$/;

export const artifactSchema = z
  .object({
    /** Version string of this artifact (used for cache keys and updates). */
    version: z.string().min(1),
    /** Direct download URL. Required for file formats. */
    url: z.string().min(1).optional(),
    /** Expected SHA-256 of the downloaded file (lower- or uppercase hex). */
    sha256: z.string().regex(sha256Regex).optional(),
    /** Size of the download in bytes (informational). */
    sizeBytes: z.number().int().positive().optional(),
    /** How the artifact is installed. */
    format: z.enum(artifactFormats),
    /** Extra silent-install arguments (exe installers on Windows). */
    silentArgs: z.string().optional(),
    /**
     * Package-manager identifier: winget package id, brew formula/cask,
     * flatpak app id or snap name, depending on `format`.
     */
    packageId: z.string().optional(),
    /** Free-form notes shown by `mpui info`. */
    notes: z.string().optional(),
  })
  .superRefine((value, ctx) => {
    const isManager = (managerFormats as readonly string[]).includes(value.format);
    if (isManager) {
      if (!value.packageId) {
        ctx.addIssue({
          code: "custom",
          message: `packageId is required for format "${value.format}"`,
          path: ["packageId"],
        });
      }
    } else if (!value.url) {
      ctx.addIssue({
        code: "custom",
        message: `url is required for format "${value.format}"`,
        path: ["url"],
      });
    }
  });

export type Artifact = z.infer<typeof artifactSchema>;

/** platform -> arch -> artifact */
export type PlatformArtifacts = Partial<
  Record<PlatformId, Partial<Record<ArchId, Artifact>>>
>;

export const appManifestSchema = z.object({
  schemaVersion: z.number().int().positive().default(MANIFEST_SCHEMA_VERSION),
  id: z
    .string()
    .regex(/^[a-z0-9][a-z0-9-]*$/, "id must be lowercase kebab-case"),
  name: z.string().min(1),
  vendor: z.string().optional(),
  description: z.string().default(""),
  homepage: z.string().optional(),
  license: z.string().optional(),
  categories: z.array(z.string()).default([]),
  tags: z.array(z.string()).default([]),
  platforms: z
    .partialRecord(
      z.enum(platformIds),
      z.partialRecord(z.enum(archIds), artifactSchema),
    )
    .default({}),
});

export type AppManifest = z.infer<typeof appManifestSchema>;

export const catalogAppEntrySchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  vendor: z.string().optional(),
  description: z.string().default(""),
  categories: z.array(z.string()).default([]),
  tags: z.array(z.string()).default([]),
  platforms: z.array(z.enum(platformIds)).default([]),
  /** Latest known version per platform. */
  versions: z.partialRecord(z.enum(platformIds), z.string()).optional(),
  /** Path of the manifest file inside the catalog repository. */
  manifest: z.string().min(1),
});

export type CatalogAppEntry = z.infer<typeof catalogAppEntrySchema>;

export const catalogIndexSchema = z.object({
  schemaVersion: z.number().int().positive().default(MANIFEST_SCHEMA_VERSION),
  generatedAt: z.string().optional(),
  apps: z.array(catalogAppEntrySchema).default([]),
});

export type CatalogIndex = z.infer<typeof catalogIndexSchema>;

export const bundleAppSchema = z.object({
  id: z.string().min(1),
  /** Pin a version; omit to install the latest available one. */
  version: z.string().optional(),
});

export const bundleSchema = z.object({
  schemaVersion: z.number().int().positive().default(MANIFEST_SCHEMA_VERSION),
  name: z.string().default("MPUI bundle"),
  createdAt: z.string().optional(),
  apps: z.array(bundleAppSchema).min(1),
});

export type Bundle = z.infer<typeof bundleSchema>;
export type BundleApp = z.infer<typeof bundleAppSchema>;

/** Pick the artifact for a target platform/arch, tolerating "universal" arch. */
export function selectArtifact(
  manifest: AppManifest,
  platform: PlatformId,
  arch: ArchId,
): Artifact | undefined {
  const byArch = manifest.platforms[platform];
  if (!byArch) return undefined;
  return byArch[arch] ?? byArch.universal;
}
