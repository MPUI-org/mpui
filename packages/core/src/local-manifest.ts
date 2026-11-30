import { z } from "zod";

/**
 * Offline ("local") manifests: a YAML file that ships next to its payload on a
 * USB drive / folder and describes how to install from those local files —
 * running bundled installers, copying folders, creating shortcuts, extending
 * PATH or running arbitrary commands, step by step.
 *
 * All file paths in steps are relative to the manifest's directory and may use
 * placeholders like {{home}}, {{desktop}} or {{localappdata}}.
 */

export const LOCAL_MANIFEST_SCHEMA_VERSION = 1;

const pathString = z.string().min(1);

export const localStepSchema = z.discriminatedUnion("type", [
  /** Run a local file (installer, script binary, ...) and wait for it. */
  z.object({
    type: z.literal("run"),
    file: pathString,
    args: z.array(z.string()).default([]),
    cwd: z.string().optional(),
    elevated: z.boolean().default(false),
  }),
  /** Run a raw shell command (the multi-command escape hatch). */
  z.object({
    type: z.literal("command"),
    command: z.string().min(1),
    shell: z.enum(["auto", "cmd", "powershell", "sh"]).default("auto"),
    cwd: z.string().optional(),
    elevated: z.boolean().default(false),
  }),
  /** Copy a file or whole folder (copy-paste step). */
  z.object({
    type: z.literal("copy"),
    from: pathString,
    to: pathString,
    overwrite: z.boolean().default(true),
  }),
  z.object({ type: z.literal("mkdir"), path: pathString }),
  z.object({
    type: z.literal("delete"),
    path: pathString,
    recursive: z.boolean().default(false),
  }),
  /** Create a shortcut: .lnk on Windows, .desktop on Linux, symlink on macOS. */
  z.object({
    type: z.literal("shortcut"),
    name: z.string().min(1),
    target: pathString,
    args: z.string().optional(),
    icon: z.string().optional(),
    cwd: z.string().optional(),
    location: z.enum(["desktop", "startmenu", "startup"]).default("desktop"),
  }),
  /** Add a directory to the user's PATH. */
  z.object({ type: z.literal("path"), dir: pathString }),
  /** Print a message to the user. */
  z.object({ type: z.literal("message"), text: z.string().min(1) }),
]);

export type LocalStep = z.infer<typeof localStepSchema>;
export type LocalStepType = LocalStep["type"];

export const localManifestSchema = z.object({
  schemaVersion: z
    .number()
    .int()
    .positive()
    .default(LOCAL_MANIFEST_SCHEMA_VERSION),
  id: z
    .string()
    .regex(/^[a-z0-9][a-z0-9-]*$/, "id must be lowercase kebab-case"),
  name: z.string().min(1),
  version: z.string().default("1.0"),
  description: z.string().default(""),
  steps: z.array(localStepSchema).min(1),
});

export type LocalManifest = z.infer<typeof localManifestSchema>;

/** Placeholder names usable in step paths (see `expandPlaceholders`). */
export const placeholderNames = [
  "home",
  "manifest_dir",
  "desktop",
  "startmenu",
  "startup",
  "localappdata",
  "appdata",
  "programfiles",
  "temp",
] as const;

export type PlaceholderName = (typeof placeholderNames)[number];

/**
 * Replace `{{name}}` placeholders. Unknown names are an error so typos never
 * silently produce broken paths.
 */
export function expandPlaceholders(
  value: string,
  vars: Record<string, string>,
): string {
  return value.replace(/\{\{\s*([a-z0-9_]+)\s*\}\}/gi, (match, key: string) => {
    const resolved = vars[key.toLowerCase()];
    if (resolved === undefined) {
      throw new Error(
        `Unknown placeholder ${match} (known: ${Object.keys(vars).join(", ")})`,
      );
    }
    return resolved;
  });
}
