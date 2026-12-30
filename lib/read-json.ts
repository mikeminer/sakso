// SPDX-License-Identifier: AGPL-3.0-only
export async function readJsonResponse<T>(response: Response): Promise<T> {
  const text = await response.text();
  const contentType = response.headers.get("content-type") || "";
  const trimmed = text.trim();

  if (!trimmed || trimmed.startsWith("<") || !contentType.includes("application/json")) {
    throw new Error("Il server non ha risposto correttamente. Riprova.");
  }

  try {
    return JSON.parse(trimmed) as T;
  } catch {
    throw new Error("Il server non ha risposto correttamente. Riprova.");
  }
}
