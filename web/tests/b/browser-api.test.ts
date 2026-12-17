import assert from "node:assert/strict";
import { test } from "node:test";
import { ApiError, requestJson } from "../../src/shared/api/browser";

test("sends account revision and handles a stale account", async (t) => {
  t.mock.method(
    globalThis,
    "fetch",
    async (
      url: string,
      options: { credentials: string; headers: Headers; body: unknown },
    ) => {
      assert.equal(url, "/api/v1/me/playback-state");
      assert.equal(options.credentials, "same-origin");
      assert.equal(options.headers.get("X-Account-Id"), "account-1");
      assert.equal(options.headers.get("X-Session-Revision"), "3");
      assert.equal(options.body, '{"version":0,"data":null}');
      return Response.json(
        { code: "ACCOUNT_CHANGED", message: "账号已切换", requestId: "demo" },
        { status: 409 },
      );
    },
  );
  await assert.rejects(
    requestJson("/me/playback-state", {
      method: "PUT",
      account: { accountId: "account-1", revision: 3 },
      json: { version: 0, data: null },
    }),
    (error: unknown) =>
      error instanceof ApiError && error.code === "ACCOUNT_CHANGED",
  );
});

test("retains a supplied revision and lets the browser encode multipart", async (t) => {
  const form = new FormData();
  form.set("file", new Blob(["demo"]), "demo.txt");
  t.mock.method(
    globalThis,
    "fetch",
    async (_url: string, options: { headers: Headers; body: unknown }) => {
      assert.equal(options.headers.get("X-Session-Revision"), "4");
      assert.equal(options.headers.get("Content-Type"), null);
      assert.equal(options.body, form);
      return new Response(null, { status: 204 });
    },
  );
  assert.equal(
    await requestJson<void>("/session", {
      method: "DELETE",
      headers: { "X-Session-Revision": "4" },
      body: form,
    }),
    undefined,
  );
});
