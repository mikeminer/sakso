// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { DEFAULT_SAKSO_SOURCE_URL, saksoSourceUrl } from "../lib/source-url.ts";

test("defaults to the public Sakso repository", () => {
  assert.equal(saksoSourceUrl({}), DEFAULT_SAKSO_SOURCE_URL);
});

test("prefers SAKSO_SOURCE_URL when it is an http(s) URL", () => {
  assert.equal(
    saksoSourceUrl({ SAKSO_SOURCE_URL: "https://example.test/sakso-src" }),
    "https://example.test/sakso-src",
  );
});

test("falls back when the configured source URL is invalid", () => {
  assert.equal(saksoSourceUrl({ SAKSO_SOURCE_URL: "javascript:alert(1)" }), DEFAULT_SAKSO_SOURCE_URL);
  assert.equal(saksoSourceUrl({ SAKSO_SOURCE_URL: "not a url" }), DEFAULT_SAKSO_SOURCE_URL);
});
