// SPDX-License-Identifier: AGPL-3.0-only
export const DEFAULT_SAKSO_SOURCE_URL = "https://github.com/mikeminer/sakso";

export function saksoSourceUrl(
  env: Record<string, string | undefined> = process.env,
): string {
  const raw = (env.SAKSO_SOURCE_URL || env.NEXT_PUBLIC_SAKSO_SOURCE_URL || "").trim();
  if (!raw) return DEFAULT_SAKSO_SOURCE_URL;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol === "http:" || parsed.protocol === "https:") return parsed.toString();
  } catch {
    // Ignore invalid values and keep the public repository URL.
  }
  return DEFAULT_SAKSO_SOURCE_URL;
}
