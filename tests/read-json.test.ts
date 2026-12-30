// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { readJsonResponse } from "../lib/read-json.ts";

test("reads a JSON API payload", async () => {
  const response = new Response(JSON.stringify({ title: "Me at the zoo" }), {
    headers: { "content-type": "application/json" },
  });
  const data = await readJsonResponse<{ title: string }>(response);
  assert.equal(data.title, "Me at the zoo");
});

test("turns an HTML error page into an Italian error", async () => {
  const response = new Response("<!DOCTYPE html><html><body>500</body></html>", {
    status: 500,
    headers: { "content-type": "text/html; charset=utf-8" },
  });

  await assert.rejects(
    () => readJsonResponse(response),
    (error: unknown) => error instanceof Error && error.message === "Il server non ha risposto correttamente. Riprova.",
  );
});
