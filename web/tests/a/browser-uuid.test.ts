import assert from "node:assert/strict";
import { test } from "node:test";
import { browserUuid } from "@/shared/lib/browserUuid";

test("HTTP browsers without randomUUID still generate distinct UUIDs", (t) => {
  const crypto = globalThis.crypto;
  t.mock.getter(globalThis, "crypto", () => ({
    getRandomValues: crypto.getRandomValues.bind(crypto),
  }));
  const id = browserUuid();
  assert.match(
    id,
    /^[a-f0-9]{8}(-[a-f0-9]{4})-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/,
  );
  assert.notEqual(id, browserUuid());
});
